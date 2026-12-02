// ==UserScript==
// @name         YouTube — Screenshot
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  One-click capture of the current video frame at its decoded resolution, to the clipboard or as a PNG download.
// @author       gokhancvs
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-screenshot.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-screenshot.user.js
// ==/UserScript==

(() => {
  'use strict';

  if (window.__ytShotInstalled) return;
  window.__ytShotInstalled = true;

  const MODE_KEY = 'ytShot.mode';
  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: {
      clipboard: { label: 'Copy to clipboard', action: 'Copy screenshot to clipboard' },
      download: { label: 'Download', action: 'Download screenshot' },
      notLoaded: 'Could not take a screenshot: the video has not loaded yet.',
      drm: 'Could not take a screenshot: this video is DRM-protected.',
      drmFrame: 'Could not take a screenshot: the frame is protected (DRM).',
      failed: (detail) => `Could not take a screenshot: ${detail}`,
      copied: (size, ad) => `Copied to clipboard · ${size}${ad ? ' (ad)' : ''}`,
      copyFailed: (detail) => `Could not copy to clipboard: ${detail}`,
      downloaded: (size, ad) => `Downloaded · ${size}${ad ? ' (ad)' : ''}`,
      buttonLabel: (action) => `${action} (right-click to choose the mode)`,
      modeChanged: (label) => `Screenshot mode: ${label}`,
      menuLabel: 'Screenshot mode',
    },
    tr: {
      clipboard: { label: 'Panoya kopyala', action: 'Ekran görüntüsünü panoya kopyala' },
      download: { label: 'İndir', action: 'Ekran görüntüsünü indir' },
      notLoaded: 'Ekran görüntüsü alınamadı: video henüz yüklenmedi.',
      drm: 'Ekran görüntüsü alınamadı: bu video DRM korumalı.',
      drmFrame: 'Ekran görüntüsü alınamadı: kare korumalı (DRM).',
      failed: (detail) => `Ekran görüntüsü alınamadı: ${detail}`,
      copied: (size, ad) => `Panoya kopyalandı · ${size}${ad ? ' (reklam)' : ''}`,
      copyFailed: (detail) => `Panoya kopyalanamadı: ${detail}`,
      downloaded: (size, ad) => `İndirildi · ${size}${ad ? ' (reklam)' : ''}`,
      buttonLabel: (action) => `${action} (mod seçimi için sağ tık)`,
      modeChanged: (label) => `Ekran görüntüsü modu: ${label}`,
      menuLabel: 'Ekran görüntüsü modu',
    },
  };
  const pageLanguage = (document.documentElement.lang || navigator.language || '').toLowerCase();
  const t = STRINGS[pageLanguage.startsWith('tr') ? 'tr' : 'en'];
  const MODES = { clipboard: t.clipboard, download: t.download };
  const TOAST_MS = 3500;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // --- Mode persistence -----------------------------------------------------

  const readMode = () => {
    try {
      const value = localStorage.getItem(MODE_KEY);
      return Object.hasOwn(MODES, value) ? value : 'clipboard';
    } catch {
      return 'clipboard';
    }
  };

  let mode = readMode();

  const writeMode = (value) => {
    mode = value;
    try {
      localStorage.setItem(MODE_KEY, value);
    } catch {
      // Storage may be blocked; the choice then lasts for this page only.
    }
  };

  // --- Small DOM helpers (no innerHTML: YouTube enforces Trusted Types) ------

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    for (const child of children) node.append(child);
    return node;
  };

  const svg = (pathData, size = 24) => {
    const root = document.createElementNS(SVG_NS, 'svg');
    root.setAttribute('viewBox', '0 0 24 24');
    root.setAttribute('width', String(size));
    root.setAttribute('height', String(size));
    root.setAttribute('fill', 'none');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('fill', 'white');
    path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('clip-rule', 'evenodd');
    root.append(path);
    return root;
  };

  // Outline icons in the same 24x24, 2px-stroke style as the delhi-modern player icons.
  const ICON_CAMERA =
    'M9 3h6l1.83 2H20a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3.17L9 3Z' +
    'M4 7v12h16V7h-4.05l-1.83-2H9.88L8.05 7H4Z' +
    'M12 8.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9Z' +
    'M12 10.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 1 1 0-5Z';
  const ICON_CHECK = 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z';
  const SUCCESS_ICON_MS = 2000;

  // --- Toast ------------------------------------------------------------------

  let toastNode = null;
  let toastTimer = 0;

  const toast = (message) => {
    if (!toastNode) {
      toastNode = el('div', { role: 'status', 'aria-live': 'polite', class: 'yt-shot-toast' });
      toastNode.style.cssText =
        'position:fixed;bottom:28px;left:24px;z-index:9999;max-width:min(460px,85vw);padding:14px 20px;' +
        'border-radius:12px;background:var(--yt-spec-inverted-background,#212121);' +
        'color:var(--yt-spec-text-primary-inverse,#fff);font:14px Roboto,Arial,sans-serif;' +
        'box-shadow:0 4px 16px #0003;pointer-events:none;';
    }
    toastNode.textContent = message;
    // A fixed element under <body> is invisible while another element is fullscreen.
    const host = document.fullscreenElement || document.body;
    if (toastNode.parentNode !== host) host.append(toastNode);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastNode?.remove(), TOAST_MS);
  };

  // --- File name --------------------------------------------------------------

  const slugify = (title) => {
    const slug = String(title || '')
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase()
      .replace(/ı/g, 'i')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100)
      .replace(/-+$/g, '');
    return slug || 'youtube';
  };

  const timestamp = (seconds) => {
    const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(Math.floor(total / 3600))}-${pad(Math.floor((total % 3600) / 60))}-${pad(total % 60)}`;
  };

  const videoTitle = (player) => {
    try {
      const title = player?.getVideoData?.()?.title;
      if (title) return title;
    } catch {
      // Fall through to the DOM title.
    }
    return document.querySelector('ytd-watch-metadata h1')?.textContent?.trim() || '';
  };

  // --- Capture ----------------------------------------------------------------

  const findPlayer = () => document.querySelector('#movie_player');

  const capture = (player) => {
    const video = player?.querySelector('video.html5-main-video') || player?.querySelector('video');
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      toast(t.notLoaded);
      return;
    }
    if (video.mediaKeys) {
      toast(t.drm);
      return;
    }

    // Read the size once; the stream (and so the size) may change while encoding.
    const width = video.videoWidth;
    const height = video.videoHeight;
    const isAd = player.classList.contains('ad-showing');
    const name = `${slugify(videoTitle(player))}.${timestamp(video.currentTime)}.${width}x${height}.png`;

    let blobPromise;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(video, 0, 0, width, height);
      blobPromise = new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))),
          'image/png',
        );
      });
    } catch (error) {
      toast(
        error?.name === 'SecurityError'
          ? t.drmFrame
          : t.failed(error?.message || error),
      );
      return;
    }

    const size = `${width}×${height}`;

    if (mode === 'clipboard') {
      // Pass the Promise itself so the click's user activation is still valid.
      let write;
      try {
        write = navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      } catch (error) {
        write = Promise.reject(error);
      }
      write.then(
        () => {
          flashSuccess();
          toast(t.copied(size, isAd));
        },
        (error) => toast(t.copyFailed(error?.message || error?.name || error)),
      );
      return;
    }

    blobPromise.then(
      (blob) => {
        const url = URL.createObjectURL(blob);
        const link = el('a', { href: url, download: name });
        link.click();
        // Revoking immediately can cancel the download, so wait a moment.
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        flashSuccess();
        toast(t.downloaded(size, isAd));
      },
      (error) => toast(t.failed(error?.message || error)),
    );
  };

  // --- Button -----------------------------------------------------------------

  const button = el('button', { class: 'ytp-button ytp-yt-shot-button', 'aria-haspopup': 'menu' }, [
    el('div', { class: 'ytp-yt-shot-icon', style: 'display:flex;align-items:center;justify-content:center;width:100%;height:100%' }, [
      svg(ICON_CAMERA),
    ]),
  ]);

  // Briefly swap the camera for a check mark, so success is visible even where the
  // toast is not in view (fullscreen, or with the eyes on the video).
  const iconPath = button.querySelector('path');
  let iconTimer = 0;
  const flashSuccess = () => {
    iconPath.setAttribute('d', ICON_CHECK);
    clearTimeout(iconTimer);
    iconTimer = setTimeout(() => iconPath.setAttribute('d', ICON_CAMERA), SUCCESS_ICON_MS);
  };

  // YouTube binds its tooltip to each native button, so a foreign button gets none.
  // Draw one with the player's own tooltip classes, placed the way native ones are.
  const tooltipText = el('span', { class: 'ytp-tooltip-text' });
  // No aria-hidden here: YouTube's CSS fades out tooltips that carry aria-hidden="true".
  // The button's aria-label already carries the same text for screen readers.
  const tooltip = el('div', { class: 'ytp-tooltip ytp-bottom ytp-yt-shot-tooltip', 'data-layer': '4', role: 'presentation' }, [
    el('div', { class: 'ytp-tooltip-text-wrapper' }, [el('div', { class: 'ytp-tooltip-bottom-text' }, [tooltipText])]),
  ]);
  const TOOLTIP_GAP = 22;

  const hideTooltip = () => tooltip.remove();

  const showTooltip = () => {
    const player = button.closest('#movie_player');
    if (!player || popup) return;
    tooltip.style.cssText = 'visibility:hidden;';
    player.append(tooltip);
    const playerRect = player.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const left = Math.min(
      Math.max(buttonRect.left + buttonRect.width / 2 - tooltip.offsetWidth / 2 - playerRect.left, 12),
      playerRect.width - tooltip.offsetWidth - 12,
    );
    const top = buttonRect.top - playerRect.top - TOOLTIP_GAP - tooltip.offsetHeight;
    tooltip.style.cssText = `left:${left}px;top:${top}px;`;
  };

  button.addEventListener('mouseenter', showTooltip);
  button.addEventListener('mouseleave', hideTooltip);
  button.addEventListener('focus', () => button.matches(':focus-visible') && showTooltip());
  button.addEventListener('blur', hideTooltip);

  const syncLabels = () => {
    const action = MODES[mode].action;
    button.setAttribute('data-tooltip-title', action);
    button.setAttribute('data-title-no-tooltip', action);
    button.setAttribute('aria-label', t.buttonLabel(action));
    tooltipText.textContent = action;
  };
  syncLabels();

  // --- Mode popup -------------------------------------------------------------

  let popup = null;

  const closePopup = () => {
    if (!popup) return;
    popup.remove();
    popup = null;
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutsidePointer, true);
    document.removeEventListener('keydown', onPopupKey, true);
  };

  const choose = (value) => {
    writeMode(value);
    syncLabels();
    closePopup();
    toast(t.modeChanged(MODES[value].label));
    button.focus();
  };

  function onOutsidePointer(event) {
    if (popup && !popup.contains(event.target) && !button.contains(event.target)) closePopup();
  }

  function onPopupKey(event) {
    if (!popup) return;
    const items = [...popup.querySelectorAll('.ytp-menuitem')];
    const index = items.indexOf(document.activeElement);
    if (event.key === 'Escape') {
      closePopup();
      button.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if ((event.key === 'Enter' || event.key === ' ') && index >= 0) {
      choose(items[index].dataset.mode);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  const openPopup = (player) => {
    const menu = el('div', { class: 'ytp-panel-menu', role: 'menu' });
    for (const [value, info] of Object.entries(MODES)) {
      const selected = value === mode;
      const item = el(
        'div',
        {
          class: 'ytp-menuitem',
          role: 'menuitemradio',
          tabindex: '0',
          'aria-checked': String(selected),
          'data-mode': value,
        },
        // Same shape as the quality menu: YouTube's CSS draws the check for aria-checked="true".
        [el('div', { class: 'ytp-menuitem-label' }, [info.label])],
      );
      item.addEventListener('click', () => choose(value));
      menu.append(item);
    }

    popup = el('div', { class: 'ytp-popup ytp-yt-shot-menu', 'data-layer': '6', role: 'dialog', 'aria-label': t.menuLabel }, [
      el('div', { class: 'ytp-popup-content' }, [el('div', { class: 'ytp-panel' }, [menu])]),
    ]);
    popup.style.cssText = 'position:absolute;visibility:hidden;';
    // Keep clicks inside the menu from reaching the player (play/pause).
    for (const type of ['click', 'dblclick', 'contextmenu']) {
      popup.addEventListener(type, (event) => event.stopPropagation());
    }
    player.append(popup);

    // .ytp-panel is absolutely positioned, so the popup needs the menu's size set explicitly.
    // Centre it above the button, inside the player.
    const width = Math.ceil(menu.offsetWidth);
    const height = Math.ceil(menu.offsetHeight);
    const playerRect = player.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const left = Math.min(
      Math.max(buttonRect.left + buttonRect.width / 2 - width / 2 - playerRect.left, 12),
      playerRect.width - width - 12,
    );
    const bottom = playerRect.bottom - buttonRect.top + 12;
    // Stack like the settings menu; its z-index comes from the .ytp-settings-menu rule.
    const settingsMenu = player.querySelector('.ytp-settings-menu');
    const zIndex = (settingsMenu && getComputedStyle(settingsMenu).zIndex) || 'auto';
    popup.style.cssText =
      `position:absolute;left:${left}px;bottom:${bottom}px;right:auto;top:auto;` +
      `width:${width}px;height:${height}px;z-index:${zIndex === 'auto' ? 6000 : zIndex};`;

    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('keydown', onPopupKey, true);
    popup.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
  };

  const togglePopup = () => {
    hideTooltip();
    if (popup) {
      closePopup();
      return;
    }
    const player = button.closest('#movie_player') || findPlayer();
    if (player) openPopup(player);
  };

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    if (event.shiftKey) {
      togglePopup();
      return;
    }
    closePopup();
    capture(button.closest('#movie_player') || findPlayer());
  });
  button.addEventListener('contextmenu', (event) => {
    // Stop YouTube's own player context menu from opening as well.
    event.preventDefault();
    event.stopPropagation();
    togglePopup();
  });

  // --- Placement and re-insertion --------------------------------------------

  const controlsObserver = new MutationObserver(() => {
    if (!button.isConnected) ensure();
  });
  let observedControls = null;
  let waiter = null;
  let waitFrame = 0;

  const stopWaiting = () => {
    waiter?.disconnect();
    waiter = null;
    cancelAnimationFrame(waitFrame);
    waitFrame = 0;
  };

  function ensure() {
    const player = findPlayer();
    const controls = player?.querySelector('.ytp-right-controls');
    const anchor = controls?.querySelector('.ytp-subtitles-button') || controls?.querySelector('.ytp-settings-button');
    if (!anchor) return false;

    if (!button.isConnected) {
      closePopup();
      hideTooltip();
      anchor.parentNode.insertBefore(button, anchor);
    }

    // Watch only the controls bar and its parent, so a rebuilt bar is noticed.
    if (observedControls !== controls) {
      controlsObserver.disconnect();
      controlsObserver.observe(controls, { childList: true, subtree: true });
      if (controls.parentNode) controlsObserver.observe(controls.parentNode, { childList: true });
      observedControls = controls;
    }
    stopWaiting();
    return true;
  }

  // Temporary wait for a /watch player whose controls do not exist yet (first load,
  // background tab). Checks are coalesced to one per frame, so a hidden tab costs
  // nothing until it is shown. It stops once the button is placed or on navigation.
  const ensureOrWait = () => {
    if (ensure() || waiter || location.pathname !== '/watch') return;
    waiter = new MutationObserver(() => {
      if (waitFrame) return;
      waitFrame = requestAnimationFrame(() => {
        waitFrame = 0;
        ensure();
      });
    });
    waiter.observe(document.body, { childList: true, subtree: true });
  };

  const onNavigate = () => {
    closePopup();
    hideTooltip();
    stopWaiting();
    ensureOrWait();
  };
  const onFullscreen = () => {
    closePopup();
    if (toastNode?.isConnected) toast(toastNode.textContent);
  };

  document.addEventListener('yt-navigate-finish', onNavigate);
  document.addEventListener('yt-player-updated', onNavigate);
  document.addEventListener('fullscreenchange', onFullscreen);

  // --- Cleanup ----------------------------------------------------------------

  const teardown = () => {
    document.removeEventListener('yt-navigate-finish', onNavigate);
    document.removeEventListener('yt-player-updated', onNavigate);
    document.removeEventListener('fullscreenchange', onFullscreen);
    window.removeEventListener('pagehide', onPageHide);
    controlsObserver.disconnect();
    stopWaiting();
    closePopup();
    clearTimeout(toastTimer);
    clearTimeout(iconTimer);
    toastNode?.remove();
    hideTooltip();
    button.remove();
    delete window.__ytShotInstalled;
    delete window.__ytShotTeardown;
  };

  // Keep everything alive when the page enters the back/forward cache.
  function onPageHide(event) {
    if (!event.persisted) teardown();
  }

  window.addEventListener('pagehide', onPageHide);
  window.__ytShotTeardown = teardown;

  ensureOrWait();
})();
