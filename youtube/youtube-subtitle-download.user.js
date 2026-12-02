// ==UserScript==
// @name         YouTube — Subtitle Download
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.1
// @description  Choose any available subtitle track of a YouTube video and download it as SRT.
// @author       gokhancvs
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// @icon         https://www.google.com/s2/favicons?domain=youtube.com
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-subtitle-download.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-subtitle-download.user.js
// ==/UserScript==

(() => {
  'use strict';

  if (window.__ytSubtitleDownloadInstalled) return;
  window.__ytSubtitleDownloadInstalled = true;

  const ID = 'yt-subtitle-download';

  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: {
      locale: 'en',
      automatic: 'Automatic',
      manual: 'Manual',
      button: (code, busy) => `${busy ? 'Downloading…' : 'Subtitles'} ${code}`,
      ariaLabel: (name, busy) => `${busy ? 'Downloading' : 'Download'} ${name} subtitles`,
      title: (name, automatic) => `Download ${automatic ? 'automatic ' : ''}${name} subtitles as SRT`,
      started: (name) => `${name} subtitle download started.`,
      pickerLabel: 'Subtitle language',
      pickerTitle: 'Choose an available subtitle track',
      noUrl: 'No valid subtitle URL was found for the selected language.',
      noPlayer: 'Could not retrieve subtitles. Reload the video and try again.',
      noResponse: (code) => `YouTube did not return a subtitle file. Enable ${code} subtitles in the player and try again.`,
      empty: 'Subtitles are empty; no file was downloaded.',
      failed: 'Could not download subtitles.',
    },
    tr: {
      locale: 'tr',
      automatic: 'Otomatik',
      manual: 'Manuel',
      button: (code, busy) => `${busy ? 'İndiriliyor…' : 'Altyazı'} ${code}`,
      ariaLabel: (name, busy) => (busy ? `${name} altyazı indiriliyor` : `${name} altyazıyı indir`),
      title: (name, automatic) => `${name} ${automatic ? 'otomatik ' : ''}altyazıyı SRT olarak indir`,
      started: (name) => `${name} altyazı indirmesi başladı.`,
      pickerLabel: 'Altyazı dili',
      pickerTitle: 'Mevcut bir altyazı parçası seçin',
      noUrl: 'Seçilen dil için geçerli bir altyazı adresi bulunamadı.',
      noPlayer: 'Altyazılar alınamadı. Videoyu yenileyip tekrar deneyin.',
      noResponse: (code) => `YouTube altyazı dosyası döndürmedi. Oynatıcıda ${code} altyazıyı açıp tekrar deneyin.`,
      empty: 'Altyazı boş; dosya indirilmedi.',
      failed: 'Altyazılar indirilemedi.',
    },
  };
  const pageLanguage = () => (document.documentElement.lang || navigator.language || '').toLowerCase();
  // Read lazily: this script runs at document-start, before <html lang> may be set.
  const strings = () => STRINGS[pageLanguage().startsWith('tr') ? 'tr' : 'en'];
  const languageCode = code => typeof code === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(code) ? code.toLowerCase() : '';
  const videoId = () => location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') : null;
  const cache = new Map();
  const nativeFetch = window.fetch;
  let activeJob = null;
  let queued = false;
  let selection = null;

  function availableTracks(tracks = []) {
    return tracks.filter(t => languageCode(t.languageCode) && !t.translationLanguage);
  }

  function trackIdentity(track) {
    // Signed URLs can refresh while the user keeps the same selection.
    return JSON.stringify([languageCode(track.languageCode), track.kind || '', track.vssId || '',
      captionRequest(track.baseUrl)?.name || '']);
  }

  function languageName(code) {
    try { return new Intl.DisplayNames([strings().locale], { type: 'language' }).of(code) || code.toUpperCase(); }
    catch { return code.toUpperCase(); }
  }

  function trackLabel(track) {
    const code = languageCode(track.languageCode);
    const name = track.name?.simpleText || track.name?.runs?.map(run => run.text || '').join('') || '';
    return `${languageName(code)} (${code.toUpperCase()}) — ${track.kind === 'asr' ? strings().automatic : strings().manual}${name ? ` · ${name}` : ''}`;
  }

  function chooseTrack(tracks = [], metadata = {}) {
    const available = availableTracks(tracks);
    const preferManual = list => list.find(t => t.kind !== 'asr') || list[0];
    // Language priority takes precedence over manual versus automatic captions.
    for (const preferred of ['tr', 'en']) {
      const track = preferManual(available.filter(t => languageCode(t.languageCode).split('-')[0] === preferred));
      if (track) return track;
    }

    // ASR is a useful source-language hint. If absent, use YouTube's default
    // caption for its default audio track when neither Turkish nor English exists.
    const audio = metadata.audioTracks?.[metadata.defaultAudioTrackIndex ?? 0];
    const defaultTrack = tracks[audio?.defaultCaptionTrackIndex];
    const source = available.find(t => t.kind === 'asr') || (available.includes(defaultTrack) ? defaultTrack : null);
    if (source) {
      const code = languageCode(source.languageCode);
      const sameLanguage = available.filter(t => languageCode(t.languageCode) === code);
      return preferManual(sameLanguage);
    }
    // Some videos expose no source-language hint. Use the first available
    // manual track, then ASR, without inventing or requesting a translation.
    return preferManual(available);
  }

  function trackPresentation(track, busy = false) {
    const code = languageCode(track.languageCode) || 'und';
    const name = languageName(code);
    const t = strings();
    return {
      code,
      label: t.button(code.toUpperCase(), busy),
      ariaLabel: t.ariaLabel(name, busy),
      title: t.title(name, track.kind === 'asr'),
      started: t.started(name),
    };
  }

  function timestamp(ms) {
    ms = Math.max(0, Math.round(ms));
    return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  }

  function toSrt(cues) {
    return cues.filter(c => c.text.trim() && Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
      .map((c, i) => `${i + 1}\n${timestamp(c.start)} --> ${timestamp(c.end)}\n${c.text.replace(/\r/g, '').replace(/\n\s*\n/g, '\n').trim()}\n`).join('\n');
  }

  function jsonCues(data) {
    const events = (data.events || []).filter(e => e.segs && Number.isFinite(e.tStartMs));
    const cues = [];
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      const text = e.segs.map(s => s.utf8 || '').join('');
      if (!text.trim()) continue;
      const next = events.slice(i + 1).find(n => n.tStartMs > e.tStartMs && n.segs.some(s => s.utf8?.trim()));
      let end = e.tStartMs + (Number(e.dDurationMs) || (next ? next.tStartMs - e.tStartMs : 2000));
      if (next) end = Math.min(end, next.tStartMs);
      // JSON3 automatic captions may append words to the preceding window.
      if (e.aAppend && cues.length) {
        const previous = cues[cues.length - 1];
        previous.text += text;
        previous.end = Math.max(previous.end, end);
      } else {
        cues.push({ start: e.tStartMs, end, text });
      }
    }
    return cues;
  }

  function parseCaptions(body) {
    if (!body?.trim()) throw new Error('YouTube returned an empty subtitle response.');
    if (body.trim().startsWith('{')) return toSrt(jsonCues(JSON.parse(body)));
    const doc = new DOMParser().parseFromString(body, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('Could not parse the subtitle response.');
    // srv3 uses milliseconds; legacy timedtext uses seconds.
    const nodes = [...doc.querySelectorAll('p[t], text[start]')];
    return toSrt(nodes.map((node, index) => {
      const legacy = node.tagName === 'text';
      const scale = legacy ? 1000 : 1;
      const start = Number(node.getAttribute(legacy ? 'start' : 't')) * scale;
      const duration = Number(node.getAttribute(legacy ? 'dur' : 'd')) * scale;
      const next = nodes[index + 1];
      const nextStart = next ? Number(next.getAttribute(legacy ? 'start' : 't')) * scale : start + 2000;
      for (const br of node.querySelectorAll('br')) br.replaceWith(doc.createTextNode('\n'));
      return { start, end: duration > 0 ? start + duration : nextStart, text: node.textContent || '' };
    }));
  }

  function captionRequest(raw) {
    try {
      const url = new URL(raw, location.href);
      if (url.protocol !== 'https:' || !/(^|\.)youtube\.com$/.test(url.hostname) || url.pathname !== '/api/timedtext') return null;
      const language = languageCode(url.searchParams.get('lang'));
      if (!language || url.searchParams.has('tlang')) return null;
      return { url, id: url.searchParams.get('v'), language, kind: url.searchParams.get('kind') || '', name: url.searchParams.get('name') || '' };
    } catch { return null; }
  }

  function key(track) {
    return JSON.stringify([track.id, track.language, track.kind || '', track.name || '']);
  }

  function remember(raw, body) {
    const request = captionRequest(raw);
    if (!request || request.id !== videoId()) return;
    try {
      const srt = parseCaptions(body);
      if (!srt) return;
      cache.set(key(request), srt);
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    } catch { /* A failed response must never disrupt the player. */ }
  }

  // Observe only caption responses. Native player requests can contain session
  // parameters absent from captionTracks.baseUrl. Never change native requests.
  // After teardown a wrapper that another script has wrapped again cannot be
  // unhooked, so `patched` turns every wrapper into a plain pass-through.
  let patched = true;
  const fetchWrapper = function (...args) {
    const promise = nativeFetch.apply(this, args);
    if (!patched) return promise;
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || String(args[0]);
    if (captionRequest(url)) {
      promise.then(response => {
        if (response.ok) response.clone().text().then(body => remember(url, body)).catch(() => {});
      }).catch(() => {});
    }
    return promise;
  };
  window.fetch = fetchWrapper;
  const originalOpen = XMLHttpRequest.prototype.open;
  const xhrUrls = new WeakMap();
  const openWrapper = function (...args) {
    if (patched) xhrUrls.set(this, String(args[1]));
    return originalOpen.apply(this, args);
  };
  XMLHttpRequest.prototype.open = openWrapper;
  const originalSend = XMLHttpRequest.prototype.send;
  const sendWrapper = function (...args) {
    if (patched && captionRequest(xhrUrls.get(this))) this.addEventListener('load', () => {
      if (this.status !== 200) return;
      if (this.responseType === 'json') remember(xhrUrls.get(this), JSON.stringify(this.response));
      else if (!this.responseType || this.responseType === 'text') remember(xhrUrls.get(this), this.responseText);
    }, { once: true });
    return originalSend.apply(this, args);
  };
  XMLHttpRequest.prototype.send = sendWrapper;

  function currentData() {
    const id = videoId();
    if (!id) return null;
    const player = document.getElementById('movie_player');
    let response;
    try { response = player?.getPlayerResponse?.(); } catch { /* player loading */ }
    if (response?.videoDetails?.videoId !== id) response = window.ytInitialPlayerResponse;
    if (response?.videoDetails?.videoId !== id) return null;
    const captions = response.captions?.playerCaptionsTracklistRenderer;
    const tracks = availableTracks(captions?.captionTracks);
    if (selection?.id !== id) selection = null;
    const selected = selection && tracks.find(track => trackIdentity(track) === selection.key);
    if (!selected) selection = null;
    const track = selected || chooseTrack(captions?.captionTracks, captions);
    return { id, player, tracks, track, title: response.videoDetails.title || id };
  }

  function assertCurrent(job) {
    if (job.signal.aborted || videoId() !== job.id) throw new DOMException('The video changed.', 'AbortError');
  }

  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException('Cancelled.', 'AbortError'));
      const abort = () => { clearTimeout(timer); reject(new DOMException('Cancelled.', 'AbortError')); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  async function downloadCaptions(data, job) {
    const request = captionRequest(data.track.baseUrl);
    if (!request || request.id !== data.id || request.language !== languageCode(data.track.languageCode)) throw new Error(strings().noUrl);
    const cacheKey = key(request);
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const controller = new AbortController();
    const abort = () => controller.abort();
    job.signal.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 6000);
    try {
      const url = new URL(request.url);
      url.searchParams.set('fmt', 'json3');
      const response = await nativeFetch.call(window, url.href, { credentials: 'same-origin', signal: controller.signal });
      if (response.ok) {
        const srt = parseCaptions(await response.text());
        if (srt) return srt;
      }
    } catch { /* Let the native player obtain its current caption request. */ }
    finally {
      clearTimeout(timeout);
      job.signal.removeEventListener('abort', abort);
    }
    assertCurrent(job);
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const player = data.player;
    if (!player?.setOption || !player?.getOption) throw new Error(strings().noPlayer);
    const previous = player.getOption('captions', 'track') || {};
    let selected;
    try {
      player.loadModule?.('captions');
      await wait(250, job.signal);
      const tracks = player.getOption('captions', 'tracklist') || [];
      selected = tracks.find(t => t.languageCode === data.track.languageCode && (t.kind || '') === (data.track.kind || '') && (!data.track.vssId || t.vssId === data.track.vssId)) || data.track;
      // Reselecting causes a fresh, authenticated caption request even if CC was on.
      player.setOption('captions', 'track', {});
      player.setOption('captions', 'track', selected);
      for (let i = 0; i < 60; i++) {
        assertCurrent(job);
        if (cache.has(cacheKey)) return cache.get(cacheKey);
        await wait(200, job.signal);
      }
      throw new Error(strings().noResponse(trackPresentation(data.track).code.toUpperCase()));
    } finally {
      if (videoId() === data.id) {
        const now = player.getOption('captions', 'track');
        if (now?.languageCode === selected?.languageCode && (now?.kind || '') === (selected?.kind || '') && !now?.translationLanguage) {
          player.setOption('captions', 'track', previous);
        }
      }
    }
  }

  function fileName(title, language) {
    const slug = title.normalize('NFKD').toLowerCase()
      .replace(/\p{M}/gu, '').replace(/\u0131/g, 'i')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
      .slice(0, 100).replace(/-+$/g, '') || 'youtube';
    return `${slug}.${languageCode(language) || 'und'}.srt`;
  }

  function notify(message, error = false) {
    if (tornDown) return;
    let toast = document.getElementById(`${ID}-status`);
    if (!toast) {
      toast = document.createElement('div');
      toast.id = `${ID}-status`;
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.style.cssText = 'position:fixed;bottom:28px;left:24px;z-index:9999;max-width:min(460px,85vw);padding:14px 20px;border-radius:12px;background:var(--yt-spec-inverted-background,#212121);color:var(--yt-spec-text-primary-inverse,#fff);font:14px Roboto,Arial,sans-serif;box-shadow:0 4px 16px #0003;pointer-events:none;';
    }
    // A fixed element under <body> is invisible while another element is fullscreen.
    const host = document.fullscreenElement || document.body;
    if (toast.parentNode !== host) host.append(toast);
    toast.textContent = message;
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.remove(), error ? 10000 : 4500);
  }

  async function onClick(event) {
    event.preventDefault();
    event.stopPropagation();
    if (activeJob) return;
    const data = currentData();
    if (!data?.track) { schedule(); return; }
    const controller = new AbortController();
    const job = { id: data.id, signal: controller.signal, controller };
    activeJob = job;
    schedule();
    try {
      const srt = await downloadCaptions(data, job);
      assertCurrent(job);
      if (!srt.trim()) throw new Error(strings().empty);
      const url = URL.createObjectURL(new Blob([srt], { type: 'application/x-subrip;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName(data.title, data.track.languageCode);
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      notify(trackPresentation(data.track).started);
    } catch (error) {
      if (error.name !== 'AbortError') notify(error.message || strings().failed, true);
    } finally {
      if (activeJob === job) activeJob = null;
      schedule();
    }
  }

  function onLanguageChange(event) {
    if (activeJob) return;
    const data = currentData();
    if (!data?.tracks.some(track => trackIdentity(track) === event.target.value)) return;
    selection = { id: data.id, key: event.target.value };
    render();
  }

  function render() {
    const data = currentData();
    let wrapper = document.getElementById(ID);
    if (!data?.track) { wrapper?.remove(); giveUpWhenLate(); return; }
    const row = document.querySelector('ytd-watch-metadata #top-level-buttons-computed, ytd-video-primary-info-renderer #top-level-buttons-computed');
    if (!row) { giveUpWhenLate(); return; }
    // Match data, not UI text: YouTube's Share label in Turkish and English.
    const share = [...row.querySelectorAll('button')].find(button => /^(payla\u015f|share)$/i.test(button.getAttribute('aria-label') || button.textContent.trim()));
    if (!share) { giveUpWhenLate(); return; }
    let anchor = share;
    while (anchor.parentElement && anchor.parentElement !== row) anchor = anchor.parentElement;
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.id = ID;
      wrapper.style.cssText = 'display:inline-flex;align-items:center;gap:0;flex:none;margin-inline-start:8px;vertical-align:middle;';
      const style = document.createElement('style');
      style.textContent = `
        #${ID} > button { flex:none;width:auto; }
        #${ID} [data-subtitle-picker] { position:relative;flex:none;box-sizing:border-box;width:40px;min-width:40px;padding:0;border-start-start-radius:0;border-end-start-radius:0; }
        #${ID} [data-subtitle-picker][hidden] { display:none; }
        #${ID} [data-subtitle-picker]::before { content:'';position:absolute;inset-block:8px;inset-inline-start:0;width:1px;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.3)); }
        #${ID} [data-subtitle-picker]:focus-within { outline:2px solid var(--yt-spec-text-primary,#0f0f0f);outline-offset:-2px; }
        #${ID} [data-subtitle-picker] select { position:absolute;inset:0;z-index:2;box-sizing:border-box;width:100%;height:100%;margin:0;opacity:0;cursor:pointer; }
        #${ID} [data-subtitle-picker] select:disabled { cursor:default; }
      `;
      const picker = document.createElement('span');
      picker.dataset.subtitlePicker = '';
      const select = document.createElement('select');
      select.setAttribute('aria-label', strings().pickerLabel);
      select.title = strings().pickerTitle;
      select.addEventListener('change', onLanguageChange);
      const button = document.createElement('button');
      button.type = 'button';
      // Share can now be icon-only (40px wide). Our button always has text.
      button.className = share.className.split(/\s+/).map(name => {
        if (name === 'ytSpecButtonShapeNextIconButton') return 'ytSpecButtonShapeNextIconLeading';
        if (name === 'yt-spec-button-shape-next--icon-button') return 'yt-spec-button-shape-next--icon-leading';
        return name;
      }).join(' ');
      picker.className = button.className;
      const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chevron.setAttribute('viewBox', '0 0 24 24');
      chevron.setAttribute('width', '20');
      chevron.setAttribute('height', '20');
      chevron.setAttribute('fill', 'currentColor');
      chevron.setAttribute('aria-hidden', 'true');
      const chevronPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      chevronPath.setAttribute('d', 'm7 10 5 5 5-5-1-1-4 4-4-4z');
      chevron.append(chevronPath);
      picker.append(chevron, select);
      const icon = document.createElement('span');
      icon.className = share.firstElementChild?.className || '';
      icon.setAttribute('aria-hidden', 'true');
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '24');
      svg.setAttribute('height', '24');
      svg.setAttribute('fill', 'currentColor');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M11 3h2v10.17l3.59-3.58L18 11l-6 6-6-6 1.41-1.41L11 13.17V3zM5 19h14v2H5z');
      svg.append(path);
      icon.append(svg);
      const label = document.createElement('span');
      label.className = share.querySelector('[class*="ButtonTextContent"], [class*="button-text-content"]')?.className ||
        (share.className.includes('ytSpecButtonShapeNext')
          ? 'ytSpecButtonShapeNextButtonTextContent' : 'yt-spec-button-shape-next__button-text-content');
      label.dataset.subtitleLabel = '';
      button.append(icon, label);
      for (const feedback of share.querySelectorAll('yt-touch-feedback-shape, yt-light-shape')) {
        button.append(feedback.cloneNode(true));
        picker.append(feedback.cloneNode(true));
      }
      button.addEventListener('click', onClick);
      wrapper.append(style, button, picker);
    }
    if (anchor.nextElementSibling !== wrapper) anchor.after(wrapper);
    watchRow(row);
    const button = wrapper.querySelector('button');
    const busy = activeJob?.id === data.id;
    const select = wrapper.querySelector('select');
    const picker = wrapper.querySelector('[data-subtitle-picker]');
    const multipleLanguages = new Set(data.tracks.map(track => languageCode(track.languageCode))).size > 1;
    picker.hidden = !multipleLanguages;
    picker.style.opacity = busy ? '0.5' : '';
    button.style.borderStartEndRadius = multipleLanguages ? '0' : '';
    button.style.borderEndEndRadius = multipleLanguages ? '0' : '';
    const options = data.tracks.map(track => [trackIdentity(track), trackLabel(track)]);
    const signature = JSON.stringify(options);
    // Keep the native menu and keyboard focus intact during periodic renders.
    if (select.dataset.tracks !== signature) {
      select.replaceChildren(...options.map(([value, label]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        return option;
      }));
      select.dataset.tracks = signature;
    }
    const selectedValue = trackIdentity(data.track);
    if (select.value !== selectedValue) select.value = selectedValue;
    select.disabled = !!busy;
    const presentation = trackPresentation(data.track, busy);
    const label = presentation.label;
    const labelNode = button.querySelector('[data-subtitle-label]');
    if (labelNode.textContent !== label) labelNode.textContent = label;
    button.disabled = !!busy;
    button.setAttribute('aria-busy', String(!!busy));
    button.setAttribute('aria-label', presentation.ariaLabel);
    button.title = presentation.title;
  }

  let renderTimer = 0;
  let tornDown = false;
  function schedule() {
    if (queued || tornDown) return;
    queued = true;
    renderTimer = setTimeout(() => { queued = false; render(); }, 120);
  }

  // --- Placement and re-insertion --------------------------------------------

  // Once the button is placed, watch only the button row and its parent, so a
  // rebuilt or re-ordered row is noticed. render() is a no-op when nothing moved.
  const rowObserver = new MutationObserver(schedule);
  let observedRow = null;

  function watchRow(row) {
    stopWaiting();
    if (observedRow === row) return;
    rowObserver.disconnect();
    rowObserver.observe(row, { childList: true });
    if (row.parentNode) rowObserver.observe(row.parentNode, { childList: true });
    observedRow = row;
  }

  // Temporary wait on /watch, until the button row, the Share button and the
  // player's caption data all exist. Player data can arrive without a DOM
  // mutation, so a slow retry runs beside the observer. Both stop once the
  // button is placed, or after WAIT_MS of visible time for videos without
  // captions. A hidden tab keeps waiting until it is shown.
  const WAIT_MS = 20000;
  let waiter = null;
  let retryTimer = 0;
  let deadline = 0;

  function stopWaiting() {
    waiter?.disconnect();
    waiter = null;
    clearInterval(retryTimer);
    retryTimer = 0;
  }

  function giveUpWhenLate() {
    if (waiter && !document.hidden && Date.now() > deadline) stopWaiting();
  }

  function startWaiting() {
    if (location.pathname !== '/watch') { stopWaiting(); return; }
    deadline = Date.now() + WAIT_MS;
    schedule();
    if (waiter) return;
    waiter = new MutationObserver(schedule);
    waiter.observe(document, { childList: true, subtree: true });
    retryTimer = setInterval(schedule, 1000);
  }

  function onNavigateStart() {
    activeJob?.controller.abort();
    selection = null;
    document.getElementById(ID)?.remove();
    cache.clear();
  }

  function onVisibilityChange() {
    if (!document.hidden && !document.getElementById(ID)?.isConnected) startWaiting();
  }

  document.addEventListener('yt-navigate-start', onNavigateStart);
  document.addEventListener('yt-navigate-finish', startWaiting);
  document.addEventListener('yt-page-data-updated', startWaiting);
  document.addEventListener('yt-player-updated', startWaiting);
  document.addEventListener('DOMContentLoaded', startWaiting);
  document.addEventListener('visibilitychange', onVisibilityChange);

  // --- Cleanup ----------------------------------------------------------------

  function teardown() {
    tornDown = true;
    document.removeEventListener('yt-navigate-start', onNavigateStart);
    document.removeEventListener('yt-navigate-finish', startWaiting);
    document.removeEventListener('yt-page-data-updated', startWaiting);
    document.removeEventListener('yt-player-updated', startWaiting);
    document.removeEventListener('DOMContentLoaded', startWaiting);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    activeJob?.controller.abort();
    stopWaiting();
    rowObserver.disconnect();
    observedRow = null;
    clearTimeout(renderTimer);
    clearTimeout(notify.timer);
    document.getElementById(ID)?.remove();
    document.getElementById(`${ID}-status`)?.remove();
    cache.clear();
    patched = false;
    if (window.fetch === fetchWrapper) window.fetch = nativeFetch;
    if (XMLHttpRequest.prototype.open === openWrapper) XMLHttpRequest.prototype.open = originalOpen;
    if (XMLHttpRequest.prototype.send === sendWrapper) XMLHttpRequest.prototype.send = originalSend;
    delete window.__ytSubtitleDownloadInstalled;
    delete window.__ytSubtitleDownloadTeardown;
  }

  // Keep everything alive when the page enters the back/forward cache.
  function onPageHide(event) {
    if (!event.persisted) teardown();
  }

  window.addEventListener('pagehide', onPageHide);
  window.__ytSubtitleDownloadTeardown = teardown;

  startWaiting();
})();
