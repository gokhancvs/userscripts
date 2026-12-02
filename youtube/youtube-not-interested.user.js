// ==UserScript==
// @name         YouTube — Not Interested
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.1
// @description  Send YouTube's "Not interested" and "I don't like the video" feedback in one click, without opening the menu.
// @author       gokhancvs
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// @sandbox      raw
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-not-interested.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-not-interested.user.js
// ==/UserScript==

(() => {
  'use strict';

  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: {
      label: 'Not interested — I don\'t like the video',
      noCommand: 'No valid feedback command was found for this video.',
      viewFailed: 'Feedback was sent, but the result card could not be shown. Clicking again only retries the view.',
      unknown: 'The outcome is unknown; YouTube may have saved it. Your next click sends it again and may duplicate it.',
      reasonUnavailable: 'Not interested was saved, but the reason form could not be verified. Use the YouTube menu.',
      reasonFailed: 'Not interested was saved, but the reason could not be sent. Clicking again only retries the reason.',
      failed: 'The request could not be sent. YouTube\'s page or the connection is unavailable; reload the page and try again.',
    },
    tr: {
      label: 'İlgilenmiyorum — Videoyu beğenmedim',
      noCommand: 'Bu video için geçerli geri bildirim komutu bulunamadı.',
      viewFailed: 'Geri bildirim gönderildi; sonuç kartı gösterilemedi. Tekrar tıklamak yalnızca görünümü yeniden dener.',
      unknown: 'İsteğin sonucu belirsiz; YouTube kaydetmiş olabilir. Sonraki tıklamanız yeniden gönderir ve mükerrer işlem oluşturabilir.',
      reasonUnavailable: 'İlgilenmiyorum kaydedildi; neden formu doğrulanamadı. YouTube menüsünü kullanın.',
      reasonFailed: 'İlgilenmiyorum kaydedildi; neden gönderilemedi. Tekrar tıklamak yalnızca neden gönderimini dener.',
      failed: 'İstek gönderilemedi. YouTube yapısı veya bağlantı kullanılamıyor; sayfayı yenileyip tekrar deneyin.',
    },
  };
  // Optional chaining keeps the module.exports branch loadable outside a browser.
  const pageLanguage = (globalThis.document?.documentElement.lang || globalThis.navigator?.language || '').toLowerCase();
  const t = STRINGS[pageLanguage.startsWith('tr') ? 'tr' : 'en'];
  const CARD = 'yt-lockup-view-model, ytd-rich-grid-media, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer';
  const BUTTON = 'ytni-button';
  const text = value => typeof value === 'string' ? value :
    value?.simpleText || value?.content || value?.runs?.map(run => run.text || '').join('') || '';

  // Visit JSON model objects only, never DOM nodes or the global application store.
  function find(root, predicate) {
    const stack = [root];
    const seen = new Set();
    while (stack.length && seen.size < 12000) {
      const value = stack.pop();
      if (!value || typeof value !== 'object' || seen.has(value)) continue;
      seen.add(value);
      if (predicate(value)) return value;
      stack.push(...Object.values(value).filter(child => child && typeof child === 'object'));
    }
    return null;
  }

  function getPlan(data) {
    const item = find(data, value => {
      const icon = value.icon?.iconType || value.leadingImage?.sources?.[0]?.clientResource?.imageName;
      return icon === 'HIDE' &&
        !!find(value, child => !!child.feedbackEndpoint?.feedbackToken);
    });
    const command = item && find(item, value => !!value.feedbackEndpoint?.feedbackToken);
    if (!command) return null;
    const feedback = command.feedbackEndpoint;
    const cardId = data?.contentId || data?.videoId;
    if (cardId && feedback.contentId && cardId !== feedback.contentId) return null;
    const undo = find(feedback.actions, value => !!value.undoFeedbackEndpoint?.undoToken);
    const videoId = feedback.contentId || data?.contentId || data?.videoId ||
      find(data, value => value.signalAction?.signal === 'TELL_US_WHY')?.signalAction.targetId;
    if (!videoId || !/^[\w-]{11}$/.test(videoId)) return null;
    return { videoId, command, undo };
  }

  function dislikeReason(dialog) {
    const reasons = Array.isArray(dialog?.reasons) ? dialog.reasons : [];
    // Match data, not UI text: the request is sent with hl=en, so the API
    // answers in English regardless of the user's UI language.
    // There is no semantic reason ID in this response; never guess by array index
    // or trackingParams (both reasons share the same visual-element type).
    const matches = reasons.map(reason => reason?.dismissalReasonTextRenderer).filter(reason => {
      const label = text(reason?.text).replace(/’/g, "'").trim();
      return label === "I don't like the video" || label === "I didn't like the video";
    });
    return matches.length === 1 ? matches[0] : undefined;
  }

  /** An error safe to classify without logging native payloads or credentials. */
  class FeedbackError extends Error {
    constructor(code, outcome = 'rejected') { super(code); this.code = code; this.outcome = outcome; }
  }
  const systemClock = {
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id), now: () => Date.now()
  };

  async function inspectFeedbackRequest(input, init, baseURL) {
    const url = new URL(input instanceof Request ? input.url : input, baseURL);
    if (url.origin !== 'https://www.youtube.com' || url.pathname !== '/youtubei/v1/feedback') return null;
    const request = input instanceof Request ? new Request(input.clone(), init) : new Request(url, init);
    if (request.method !== 'POST' || !request.body) return null;
    const encoding = request.headers.get('content-encoding') || '';
    if (encoding && encoding !== 'gzip') return null;
    let stream = request.clone().body;
    if (encoding) stream = stream.pipeThrough(new DecompressionStream('gzip'));
    const payload = await new Response(stream).json();
    if (!Array.isArray(payload.feedbackTokens) || payload.feedbackTokens.length !== 1 ||
        typeof payload.shouldMerge !== 'boolean') return null;
    return { request, payload, encoding };
  }

  async function changeRequestLocale(info, locale) {
    if (!info.payload.context?.client) throw new FeedbackError('LOCALE_FORMAT', 'not-sent');
    info.payload.context.client.hl = locale;
    let body = new Blob([JSON.stringify(info.payload)]).stream();
    if (info.encoding) body = body.pipeThrough(new CompressionStream('gzip'));
    return new Request(info.request, { body: await new Response(body).arrayBuffer() });
  }

  /** Owns only matching feedback requests. No retries; a timeout cannot undo server work. */
  function createRequestManager(environment, { clock = systemClock, timeoutMs = 20000, diagnose = () => {} } = {}) {
    const entries = new Map();
    let layer = null;
    let disposed = false;
    const keyOf = (token, merge) => `${merge ? 'reason' : 'initial'}:${token}`;

    function install() {
      if (layer) return;
      const current = { forward: environment.fetch, active: true, wrapper: null };
      current.wrapper = async function(input, init) {
        if (!current.active) return current.forward.call(this, input, init);
        // Snapshot ownership before asynchronous decompression: an old request
        // must never become the request of a later retry with the same token.
        const owners = new Map(entries);
        let info;
        try { info = await inspectFeedbackRequest(input, init, environment.location.href); }
        catch { return current.forward.call(this, input, init); }
        const entry = info && owners.get(keyOf(info.payload.feedbackTokens[0], info.payload.shouldMerge));
        if (!entry) return current.forward.call(this, input, init);
        if (entry.expire()) throw new DOMException('Feedback attempt ended', 'AbortError');
        let request = info.request;
        if (entry.locale) request = await changeRequestLocale(info, entry.locale);
        if (entry.expire()) throw new DOMException('Feedback attempt ended', 'AbortError');
        const abortFromOriginal = () => entry.controller.abort(originalSignal.reason);
        const originalSignal = request.signal;
        // Keep both the browser's cancellation signal and our attempt deadline.
        if (originalSignal.aborted) entry.controller.abort(originalSignal.reason);
        else {
          originalSignal.addEventListener('abort', abortFromOriginal, { once: true });
          entry.cleanups.push(() => originalSignal.removeEventListener('abort', abortFromOriginal));
        }
        entry.started = true;
        request = new Request(request, { signal: entry.controller.signal });
        return current.forward.call(this, request);
      };
      layer = current;
      environment.fetch = current.wrapper;
    }

    function uninstall() {
      if (entries.size || !layer) return;
      layer.active = false;
      if (environment.fetch === layer.wrapper) environment.fetch = layer.forward;
      layer = null;
    }

    function run(spec, work) {
      if (disposed) return Promise.reject(new FeedbackError('DISPOSED', 'not-sent'));
      const key = keyOf(spec.token, spec.merge);
      if (!spec.token || entries.has(key)) return Promise.reject(new FeedbackError('REQUEST_BUSY', 'not-sent'));
      install();
      return new Promise((resolve, reject) => {
        const entry = { closed: false, started: false, locale: spec.locale, controller: new AbortController(), cleanups: [] };
        const start = clock.now();
        const finish = (error, value, abort = false) => {
          if (entry.closed) return;
          entry.closed = true;
          clock.clearTimeout(entry.timer);
          if (abort) entry.controller.abort();
          entry.cleanups.forEach(cleanup => cleanup());
          entries.delete(key);
          uninstall();
          try { diagnose({ code: error?.code || 'OK', phase: spec.merge ? 'reason' : 'initial', durationMs: clock.now() - start }); } catch { /* Diagnostics must not affect settlement. */ }
          if (error) reject(error); else resolve(value);
        };
        entry.cancel = () => finish(new FeedbackError('DISPOSED', entry.started ? 'unknown' : 'not-sent'), undefined, true);
        entry.expire = () => {
          if (!entry.closed && clock.now() - start >= timeoutMs) {
            finish(new FeedbackError('TIMEOUT', entry.started ? 'unknown' : 'not-sent'), undefined, true);
          }
          return entry.closed;
        };
        entries.set(key, entry);
        entry.timer = clock.setTimeout(() => finish(new FeedbackError('TIMEOUT', entry.started ? 'unknown' : 'not-sent'), undefined, true), timeoutMs);
        try {
          const promise = work(() => { if (!entry.closed) entry.started = true; });
          Promise.resolve(promise).then(value => {
            if (!entry.expire()) finish(null, value);
          }, error => {
            if (!entry.expire()) finish(error instanceof FeedbackError ? error : new FeedbackError('NETWORK', entry.started ? 'unknown' : 'not-sent'));
          });
        } catch (error) {
          finish(error instanceof FeedbackError ? error : new FeedbackError('UNAVAILABLE', entry.started ? 'unknown' : 'not-sent'));
        }
      });
    }
    return {
      run,
      expirePending() { [...entries.values()].forEach(entry => entry.expire()); },
      dispose() { disposed = true; [...entries.values()].forEach(entry => entry.cancel()); uninstall(); }
    };
  }
  function serviceCommand(command) {
    // Keep server-issued tokens; omit local dismiss/open-popup actions.
    const result = structuredClone(command);
    if (result.feedbackEndpoint) {
      delete result.feedbackEndpoint.actions;
      delete result.feedbackEndpoint.uiActions;
    }
    if (result.undoFeedbackEndpoint) delete result.undoFeedbackEndpoint.actions;
    return result;
  }

  async function nativeService(origin, command, form = {}, onStarted = () => {}) {
    const endpoint = serviceCommand(command);
    const detail = {
      actionName: 'yt-service-request', optionalAction: false,
      args: [origin, endpoint, form], returnValue: []
    };
    origin.dispatchEvent(new CustomEvent('yt-action', { bubbles: true, composed: true, detail }));
    const request = detail.returnValue.find(value => value?.ajaxPromise);
    if (!request) throw new FeedbackError('UNAVAILABLE', 'not-sent');
    onStarted();
    // No automatic retries: an interrupted response might already have been accepted.
    const result = await request.ajaxPromise;
    const data = result && Object.prototype.hasOwnProperty.call(result, 'data') ? result.data : result;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new FeedbackError('RESPONSE_FORMAT', 'unknown');
    if (data.error) throw new FeedbackError('SERVER_REJECTED', 'rejected');
    return data;
  }

  function resultCommand(plan, dialog) {
    const action = find(plan.command.feedbackEndpoint.actions,
      value => !!value.replaceEnclosingAction?.item?.notificationMultiActionRenderer);
    if (!action) throw new Error('YouTube result card not found.');
    const command = structuredClone(action);
    // The direct service bridge does not populate YouTube's private feedbackDialogMap.
    // Give its existing Tell-us-why button the returned native dialog explicitly.
    // Button labels, styles, tracking and the native undo endpoint remain intact.
    const renderer = command.replaceEnclosingAction.item.notificationMultiActionRenderer;
    for (const item of renderer.buttons || []) {
      const button = item.buttonRenderer;
      const endpoint = button?.serviceEndpoint;
      if (find(endpoint, value => value.signalAction?.signal === 'TELL_US_WHY')) {
        button.serviceEndpoint = {
          clickTrackingParams: endpoint.clickTrackingParams,
          openPopupAction: { popupType: 'DIALOG', popup: { dismissalFollowUpRenderer: structuredClone(dialog) } }
        };
      }
    }
    return command;
  }

  function sameResult(actual, expected) {
    if (actual === expected) return true;
    if (!actual?.replaceEnclosingAction?.item?.notificationMultiActionRenderer) return false;
    const token = find(expected, value => !!value.undoFeedbackEndpoint?.undoToken)?.undoFeedbackEndpoint.undoToken;
    return !!token && find(actual, value => value.undoFeedbackEndpoint?.undoToken === token) !== null;
  }

  function model(card) {
    const props = card.componentProps || card.rawProps;
    const value = props?.data;
    return (typeof value === 'function' ? value() : value) || card.data || card.polymerController?.data ||
      card.closest('ytd-rich-item-renderer')?.data?.content;
  }

  /** YouTube internals are confined to this adapter; workflow never reads the store. */
  function createYouTubeAdapter(environment, options = {}) {
    const document = environment.document;
    const transport = createRequestManager(environment, options);
    const subscriptions = new Map();
    const legacyWatches = new Set();
    const legacyResults = new WeakMap();
    const reasons = new WeakMap();
    let epoch = 0;
    function readPlan(card) {
      try { return getPlan(model(card)); } catch { return null; }
    }
    function prepareResult(card, plan) {
      resultCommand(plan, {}); // Check the renderer before any server mutation.
      const preparedEpoch = epoch;
      const ref = new WeakRef(card);
      const isCurrent = () => {
        const node = ref.deref();
        return preparedEpoch === epoch && node?.isConnected && readPlan(node)?.videoId === plan.videoId;
      };
      if (card.tagName === 'YT-LOCKUP-VIEW-MODEL') {
        for (let host = card.parentElement; host; host = host.parentElement) {
          let store;
          try { store = host.polymerController?.store; } catch { continue; }
          if (typeof store?.getState !== 'function' || typeof store.dispatch !== 'function' || typeof store.subscribe !== 'function') continue;
          const snapshot = store.getState();
          if (!snapshot.sharedUi || !snapshot.entities) continue;
          const subtype = snapshot.sharedUi.currentPageSubType || '';
          const key = plan.videoId + subtype;
          const hostRef = new WeakRef(host);
          const ownsCard = () => {
            for (let parent = ref.deref()?.parentElement; parent; parent = parent.parentElement) {
              if (parent === hostRef.deref()) return parent.polymerController?.store === store;
            }
            return false;
          };
          return { kind: 'modern', store, key, videoId: plan.videoId,
            isCurrent: () => isCurrent() && ownsCard() && (store.getState().sharedUi?.currentPageSubType || '') === subtype };
        }
      } else {
        const controller = card.polymerController || card;
        const behavior = controller.ytdDismissibleItemBehavior || controller;
        if (typeof behavior.dismissibleItemProcessActions === 'function') {
          const behaviorRef = new WeakRef(behavior);
          return { kind: 'legacy', ref, behavior: behaviorRef, isCurrent: () => {
            const node = ref.deref();
            const current = node?.polymerController || node;
            return isCurrent() && (current?.ytdDismissibleItemBehavior || current) === behaviorRef.deref();
          } };
        }
      }
      throw new FeedbackError('RESULT_UNAVAILABLE', 'not-sent');
    }
    function applyResult(target, command) {
      if (!target.isCurrent()) throw new FeedbackError('RESULT_DETACHED', 'not-sent');
      if (target.kind === 'modern') target.store.dispatch({ type: 'REPLACE_ENTITY', payload: {
        entityType: 'commandEntity', key: target.key, entityPayload: { key: target.videoId, command }
      } });
      else {
        const behavior = target.behavior.deref();
        behavior.dismissibleItemProcessActions([command]);
        legacyResults.set(behavior, command);
      }
    }
    function hasResult(target, command) {
      if (target.kind === 'modern') return sameResult(target.store.getState().entities.commandEntity?.[target.key]?.command, command);
      const behavior = target.behavior.deref();
      return !!behavior?.isDismissed && sameResult(legacyResults.get(behavior), command);
    }
    function observeResult(target, command, changed) {
      if (target.kind === 'modern') {
        const { store, key } = target;
        let hub = subscriptions.get(store);
        if (!hub) {
          hub = { listeners: new Set(), unsubscribe: null };
          hub.unsubscribe = store.subscribe(() => [...hub.listeners].forEach(listener => listener()));
          subscriptions.set(store, hub);
        }
        let active = true;
        const listener = () => {
          const current = store.getState().entities.commandEntity?.[key]?.command;
          if (!sameResult(current, command) && active) { stop(); changed(); }
        };
        const stop = () => {
          if (!active) return;
          active = false;
          hub.listeners.delete(listener);
          if (!hub.listeners.size) { hub.unsubscribe(); subscriptions.delete(store); }
        };
        hub.listeners.add(listener);
        listener();
        return stop;
      }
      const node = target.ref.deref();
      const watch = { ref: target.ref, stop: null };
      const observer = new environment.MutationObserver(() => {
        if (!target.behavior.deref()?.isDismissed) { watch.stop(); changed(); }
      });
      watch.stop = () => { observer.disconnect(); legacyWatches.delete(watch); };
      observer.observe(node, { attributes: true, childList: true, subtree: true });
      legacyWatches.add(watch);
      return watch.stop;
    }
    function clearWatches() {
      subscriptions.forEach(hub => hub.unsubscribe()); subscriptions.clear();
      [...legacyWatches].forEach(watch => watch.stop());
    }
    async function sendFeedback(command, form = {}, { phase } = {}) {
      const origin = document.createElement('span');
      origin.hidden = true;
      origin.dataset.ytniOwned = 'origin';
      (document.querySelector('ytd-app') || document.body).append(origin);
      const merge = phase === 'reason';
      const token = merge ? form.feedback_tokens?.[0] : command.feedbackEndpoint?.feedbackToken;
      try { return await transport.run({ token, merge, locale: merge ? undefined : 'en' },
        started => nativeService(origin, command, form, started)); }
      finally { origin.remove(); }
    }
    return {
      readPlan, prepareResult, applyResult, hasResult, observeResult,
      sendInitial(plan) { return sendFeedback(plan.command, {}, { phase: 'initial' }); },
      prepareReason(plan, response) {
        const dialog = response?.feedbackResponses?.[0]?.followUpDialog?.dismissalFollowUpRenderer;
        const reason = dislikeReason(dialog);
        const endpoint = dialog?.submitFeedbackEndpoint;
        if (!reason?.feedbackToken || endpoint?.signalServiceEndpoint?.signal !== 'SUBMIT_FEEDBACK') throw new FeedbackError('REASON_UNAVAILABLE');
        // The workflow holds only a video-bound handle; native payloads stay here.
        const handle = Object.freeze({});
        reasons.set(handle, { videoId: plan.videoId, dialog, endpoint, token: reason.feedbackToken });
        return handle;
      },
      async submitReason(plan, handle) {
        const reason = reasons.get(handle);
        if (!reason || reason.videoId !== plan.videoId) throw new FeedbackError('REASON_UNAVAILABLE');
        // Validate the native result before the last server mutation. A failed
        // request retains the handle for a manual retry of this phase only.
        const result = resultCommand(plan, reason.dialog);
        await sendFeedback(reason.endpoint, { feedback_tokens: [reason.token] }, { phase: 'reason' });
        reasons.delete(handle);
        return result;
      },
      releaseDetached() { [...legacyWatches].forEach(watch => { if (!watch.ref.deref()?.isConnected) watch.stop(); }); },
      resume() { transport.expirePending(); },
      navigate() { epoch++; clearWatches(); },
      dispose() { epoch++; clearWatches(); transport.dispose(); }
    };
  }

  /**
   * @typedef {Object} VideoState
   * @property {'none'|'dismissed'|'submitted'} confirmedStage
   * @property {{id:number, phase:string, status:string}|null} attempt
   * @property {'unapplied'|'native'|'detached'|'unavailable'} viewStatus
   * @property {Object|null} reason Opaque adapter handle for the same video's reason submission.
   */
  function createWorkflow({ youtube, changed = () => {}, notify = () => {} }) {
    const states = new Map();
    let nextId = 0;
    let failedViews = new WeakMap();
    const views = new WeakMap();
    let disposed = false;
    const pending = state => state?.attempt?.status === 'pending';
    function message(error, state) {
      if (state.confirmedStage === 'submitted') return t.viewFailed;
      if (error.outcome === 'unknown') return t.unknown;
      if (error.code === 'REASON_UNAVAILABLE') return t.reasonUnavailable;
      if (state.confirmedStage === 'dismissed') return t.reasonFailed;
      return t.failed;
    }
    function releaseView(view) {
      if (!view?.active) return;
      view.active = false;
      view.stop?.();
      view.state.views.delete(view);
      const card = view.ref.deref();
      if (card && views.get(card) === view) views.delete(card);
      if (!view.state.views.size) view.state.viewStatus = 'detached';
    }
    function render(card, plan, state, target) {
      const previous = views.get(card);
      if (previous?.state === state && previous.target.isCurrent()) return;
      releaseView(previous);
      target ||= youtube.prepareResult(card, plan);
      if (!target.isCurrent()) { state.viewStatus = 'detached'; return; }
      if (!youtube.hasResult?.(target, state.result)) youtube.applyResult(target, state.result);
      state.viewStatus = 'native';
      const view = { state, target, ref: new WeakRef(card), active: true, stop: null };
      views.set(card, view);
      state.views.add(view);
      const videoId = plan.videoId;
      try {
        view.stop = youtube.observeResult(target, state.result, () => {
          if (!view.active) return;
          if (!target.isCurrent()) { releaseView(view); return; }
          // Native restoration releases the shared lock, but is not a server acknowledgement.
          if (states.get(videoId) === state) {
            [...state.views].forEach(releaseView);
            states.delete(videoId); changed(videoId);
          }
        });
        if (!view.active) view.stop?.(); // The observer may have called back synchronously.
      } catch (error) { releaseView(view); throw error; }
    }
    async function activate(card) {
      if (disposed) return;
      const plan = youtube.readPlan(card);
      if (!plan) { notify(t.noCommand); return; }
      let state = states.get(plan.videoId);
      if (pending(state)) return;
      if (!state) {
        state = { videoId: plan.videoId, confirmedStage: 'none', attempt: null, reason: null, result: null, viewStatus: 'unapplied', views: new Set() };
        states.set(plan.videoId, state);
      }
      let target;
      try { target = youtube.prepareResult(card, plan); }
      catch (error) { state.viewStatus = 'unavailable'; notify(message(error, state)); return; }
      if (state.confirmedStage === 'submitted') {
        try { render(card, plan, state, target); }
        catch (error) { state.viewStatus = 'unavailable'; failedViews.set(card, state); notify(message(error, state)); }
        changed(plan.videoId); return;
      }
      const attempt = { id: ++nextId, phase: 'initial', status: 'pending' };
      state.attempt = attempt;
      const current = () => !disposed && states.get(plan.videoId) === state && state.attempt === attempt;
      changed(plan.videoId);
      try {
        if (state.confirmedStage === 'none') {
          const response = await youtube.sendInitial(plan);
          if (!current()) return;
          state.confirmedStage = 'dismissed';
          state.reason = youtube.prepareReason(plan, response);
        }
        attempt.phase = 'reason';
        const result = await youtube.submitReason(plan, state.reason);
        if (!current()) return;
        state.confirmedStage = 'submitted';
        attempt.status = 'completed';
        state.result = result;
        state.reason = null;
        render(card, plan, state, target);
      } catch (error) {
        if (!current()) return;
        if (state.confirmedStage === 'submitted') { state.viewStatus = 'unavailable'; failedViews.set(card, state); }
        else attempt.status = error.outcome === 'unknown' ? 'unknown' : 'failed';
        notify(message(error, state));
      } finally {
        if (current()) { if (attempt.status === 'pending') attempt.status = 'failed'; changed(plan.videoId); }
      }
    }
    return {
      activate, get: id => states.get(id),
      attach(card, plan) {
        const state = states.get(plan.videoId);
        if (disposed || !state || state.confirmedStage !== 'submitted' || failedViews.get(card) === state) return;
        try { render(card, plan, state); }
        catch { state.viewStatus = 'unavailable'; failedViews.set(card, state); }
      },
      detachCard(card) { releaseView(views.get(card)); failedViews.delete(card); },
      navigate() {
        failedViews = new WeakMap();
        states.forEach(state => { [...state.views].forEach(releaseView); if (state.confirmedStage === 'submitted') state.viewStatus = 'detached'; });
        youtube.navigate();
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        states.forEach(state => [...state.views].forEach(releaseView)); states.clear(); youtube.dispose();
      }
    };
  }
  const STYLE = `
    .ytLockupMetadataViewModelMenuButton:has(> .ytni-button),
    ytd-menu-renderer:has(> .ytni-button) {
      display:flex !important; flex-direction:row !important; align-items:center; flex-wrap:nowrap;
    }
    yt-lockup-metadata-view-model:has(> .ytLockupMetadataViewModelMenuButton > .ytni-button)
      .ytLockupMetadataViewModelTitle { padding-inline-end:64px !important; }
    .${BUTTON} { flex-shrink:0; color:var(--yt-spec-text-primary); cursor:pointer; }
    .${BUTTON}:focus-visible { outline:2px solid var(--yt-spec-call-to-action); outline-offset:-2px; }
    .${BUTTON}[aria-busy="true"] { opacity:.5; cursor:progress; }
    #ytni-notice { position:fixed; inset:auto auto 24px 24px; z-index:2205;
      max-width:min(480px,calc(100vw - 80px)); padding:14px 20px; border-radius:8px;
      background:var(--yt-spec-inverted-background,#323232); color:var(--yt-spec-text-primary-inverse,#fff);
      box-shadow:0 4px 16px #0003; font:14px/20px Roboto,Arial,sans-serif; }
  `;
  function menuOf(card) {
    const modern = card.querySelector('.ytLockupMetadataViewModelMenuButton');
    if (modern) return { container: modern, template: modern.querySelector('button:not(.ytni-button)') };
    const legacy = card.querySelector('ytd-menu-renderer');
    return legacy && { container: legacy, template: legacy.querySelector('button, yt-icon-button') };
  }

  function makeButton(document, template) {
    // Reuse the live YouTube button classes and touch feedback, but no event handlers.
    const button = template.tagName === 'BUTTON' ? template.cloneNode(true) : document.createElement('button');
    button.removeAttribute('id');
    button.removeAttribute('disabled');
    button.removeAttribute('aria-haspopup');
    button.removeAttribute('aria-expanded');
    button.type = 'button';
    button.classList.add(BUTTON);
    if (template.tagName !== 'BUTTON') {
      button.style.cssText = 'border:0;background:transparent;width:40px;height:40px;border-radius:50%;padding:8px;';
    }
    button.title = t.label;
    button.setAttribute('aria-label', t.label);
    button.setAttribute('aria-disabled', 'false');
    button.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
    let icon = button.querySelector('.ytSpecButtonShapeNextIcon');
    if (!icon) { icon = document.createElement('span'); button.replaceChildren(icon); }
    // Ask YouTube's icon component for its HIDE icon (the actual menu icon).
    const nativeIcon = document.createElement('yt-icon');
    nativeIcon.setAttribute('icon', 'HIDE');
    nativeIcon.setAttribute('aria-hidden', 'true');
    nativeIcon.style.cssText = 'width:24px;height:24px;display:inline-flex;';
    icon.replaceChildren(nativeIcon);
    return button;
  }

  /** Batches affected cards only; full discovery is explicit, never a polling loop. */
  function createApp(environment, { youtube, clock = systemClock, debug = false, onProcess = () => {} } = {}) {
    youtube ||= createYouTubeAdapter(environment, { clock, diagnose: debug
      ? ({ code, phase, durationMs }) => environment.console.debug('[YTNI]', { code, phase, durationMs }) : () => {} });
    const document = environment.document;
    let started = false;
    let disposed = false;
    let timer = null;
    let noticeTimer = null;
    let bindings = new WeakMap();
    const index = new Map();
    const queue = new Set();
    const own = node => !!node?.closest?.('[data-ytni-owned]');
    const workflow = createWorkflow({ youtube, notify, changed: enqueueVideo });
    const style = document.createElement('style');
    style.dataset.ytniOwned = 'style';
    style.id = 'ytni-style';
    style.textContent = STYLE;

    function notify(message) {
      if (disposed) return;
      let notice = document.getElementById('ytni-notice');
      if (!notice) {
        notice = document.createElement('div'); notice.id = 'ytni-notice'; notice.dataset.ytniOwned = 'notice';
        notice.setAttribute('role', 'status'); notice.setAttribute('aria-live', 'polite');
      }
      // A fixed element under <body> is invisible while another element is fullscreen.
      const host = document.fullscreenElement || document.body;
      if (notice.parentNode !== host) host.append(notice);
      notice.textContent = message;
      if (noticeTimer !== null) clock.clearTimeout(noticeTimer);
      noticeTimer = clock.setTimeout(() => { notice.remove(); noticeTimer = null; }, 6500);
    }
    function enqueue(card) {
      if (disposed || !card?.isConnected || !card.matches?.(CARD)) return;
      queue.add(card);
      if (timer === null) timer = clock.setTimeout(flush, 100);
    }
    function enqueueVideo(id) {
      const refs = index.get(id);
      if (!refs) return;
      for (const ref of refs) {
        const card = ref.deref();
        if (!card?.isConnected || bindings.get(card)?.videoId !== id) refs.delete(ref);
        else enqueue(card);
      }
      if (!refs.size) index.delete(id);
    }
    function discover(root) {
      if (!root || own(root)) return;
      if (root.matches?.(CARD)) enqueue(root);
      root.querySelectorAll?.(CARD).forEach(enqueue);
    }
    function unbind(card) {
      workflow.detachCard(card);
      const binding = bindings.get(card);
      if (!binding) return;
      const refs = index.get(binding.videoId);
      refs?.delete(binding.ref);
      if (!refs?.size) index.delete(binding.videoId);
      bindings.delete(card);
    }
    function process(card) {
      if (!card.isConnected) { unbind(card); return; }
      onProcess(card);
      const plan = youtube.readPlan(card);
      const menu = menuOf(card);
      const existing = menu?.container.querySelector(`.${BUTTON}`);
      if (!plan) { existing?.remove(); unbind(card); return; }
      // Omit shortcuts on unsupported renderers instead of presenting a dead button.
      youtube.prepareResult(card, plan);
      let binding = bindings.get(card);
      if (binding?.videoId !== plan.videoId) {
        unbind(card);
        binding = { videoId: plan.videoId, ref: new WeakRef(card) }; bindings.set(card, binding);
        if (!index.has(plan.videoId)) index.set(plan.videoId, new Set());
        index.get(plan.videoId).add(binding.ref);
      }
      // Native dismissal removes the menu, not the card. Keep the result watch
      // alive so Undo can release the shared submission before the menu returns.
      if (!menu?.template) { existing?.remove(); workflow.attach(card, plan); return; }
      let button = existing;
      if (!button) { button = makeButton(document, menu.template); button.dataset.ytniOwned = 'button'; menu.container.prepend(button); }
      workflow.attach(card, plan);
      const state = workflow.get(plan.videoId);
      const busy = state?.attempt?.status === 'pending';
      button.disabled = !!busy;
      for (const attribute of ['aria-disabled', 'aria-busy']) {
        if (button.getAttribute(attribute) !== String(!!busy)) button.setAttribute(attribute, String(!!busy));
      }
    }
    function flush() {
      timer = null;
      if (disposed) return;
      let count = 0;
      for (const card of queue) {
        queue.delete(card);
        try { process(card); }
        catch { card.querySelector(`.${BUTTON}`)?.remove(); unbind(card); }
        if (++count === 50) break;
      }
      if (queue.size) timer = clock.setTimeout(flush, 0);
    }
    const observer = new environment.MutationObserver(mutations => {
      for (const mutation of mutations) {
        if (own(mutation.target)) continue;
        if (mutation.type === 'childList') {
          const touched = [...mutation.addedNodes, ...mutation.removedNodes];
          if (touched.length && touched.every(own)) continue;
          mutation.addedNodes.forEach(node => { if (node.nodeType === 1) discover(node); });
          mutation.removedNodes.forEach(node => {
            if (node.nodeType !== 1 || own(node)) return;
            if (node.matches(CARD)) { queue.delete(node); unbind(node); }
            node.querySelectorAll(CARD).forEach(card => { queue.delete(card); unbind(card); });
          });
          youtube.releaseDetached?.();
        }
        enqueue(mutation.target.closest?.(CARD));
      }
    });
    function navigate() {
      workflow.navigate();
      index.clear(); bindings = new WeakMap(); queue.clear();
      if (timer !== null) { clock.clearTimeout(timer); timer = null; }
      discover(document);
    }
    function click(event) {
      const button = event.target.closest?.(`.${BUTTON}[data-ytni-owned]`);
      if (!button) return;
      event.preventDefault(); event.stopPropagation();
      const card = button.closest(CARD);
      if (card) void workflow.activate(card);
    }
    function pagehide(event) {
      if (!event.persisted) app.dispose();
    }
    function pageshow(event) {
      if (!event.persisted || disposed) return;
      youtube.resume?.();
      navigate();
    }
    const app = {
      start() {
        if (disposed || started) return app;
        started = true;
        document.head.append(style);
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
        document.addEventListener('click', click, true);
        document.addEventListener('yt-navigate-finish', navigate);
        document.addEventListener('yt-page-data-updated', navigate);
        environment.addEventListener('pagehide', pagehide);
        environment.addEventListener('pageshow', pageshow);
        discover(document);
        return app;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        observer.disconnect(); workflow.dispose();
        if (timer !== null) clock.clearTimeout(timer);
        if (noticeTimer !== null) clock.clearTimeout(noticeTimer);
        timer = noticeTimer = null; queue.clear(); index.clear(); bindings = new WeakMap();
        document.removeEventListener('click', click, true);
        document.removeEventListener('yt-navigate-finish', navigate);
        document.removeEventListener('yt-page-data-updated', navigate);
        environment.removeEventListener('pagehide', pagehide);
        environment.removeEventListener('pageshow', pageshow);
        document.querySelectorAll('[data-ytni-owned]').forEach(node => node.remove());
        if (environment.__ytniApp === app) { delete environment.__ytniApp; delete environment.__ytniInstalled; }
      }
    };
    return app;
  }

  const exported = { getPlan, dislikeReason, serviceCommand, nativeService, resultCommand, FeedbackError,
    inspectFeedbackRequest, changeRequestLocale, createRequestManager, createYouTubeAdapter, createWorkflow, createApp };
  if (typeof module !== 'undefined' && module.exports) { module.exports = exported; return; }
  if (window.__ytniApp || window.__ytniInstalled) return;
  window.__ytniInstalled = true;
  window.__ytniApp = createApp(window, { debug: window.__ytniDebug === true }).start();
})();
