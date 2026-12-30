// ==UserScript==
// @name         Gemini — Response Model
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  Show under every Gemini answer which model actually wrote it.
// @author       gokhancvs
// @license      MIT
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-response-model.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-response-model.user.js
// ==/UserScript==

(() => {
  'use strict';

  const INSTANCE_KEY = '__geminiResponseModel';
  if (window[INSTANCE_KEY]) return;

  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: { answeredBy: 'Model that wrote this answer' },
    tr: { answeredBy: 'Bu cevabı yazan model' },
  };
  const pageLanguage = (document.documentElement.lang || navigator.language || '').toLowerCase();
  const t = STRINGS[pageLanguage.startsWith('tr') ? 'tr' : 'en'];

  const RESPONSE = '[data-test-id="model-response"]';
  const STATUS_ATTRIBUTE = 'data-turn-status';
  const TOOLBAR = '[role="toolbar"]';
  const LABEL_CLASS = 'grm-model';
  // The answer can be on screen shortly before its record is complete.
  const RETRY_DELAY_MS = 500;
  const MAX_RETRIES = 6;

  let environment = null;
  let frame = 0;
  let retryTimer = 0;
  let retries = 0;

  const style = document.createElement('style');
  style.textContent = `
    .${LABEL_CLASS} {
      align-self: center; margin-inline: 8px auto; white-space: nowrap;
      font-size: 12px; line-height: 16px; color: inherit; opacity: 0.65;
    }
  `;

  // Gemini keeps its data in a Relay store. The React tree above an answer holds both the answer's
  // turn id and, through the router, that store.
  function readModelName(response) {
    const fiberKey = Object.keys(response).find((key) => key.startsWith('__reactFiber$'));
    let turnId = null;
    for (let fiber = response[fiberKey]; fiber && !(turnId && environment); fiber = fiber.return) {
      const props = fiber.memoizedProps;
      turnId ||= props?.value?.turnId;
      environment ||= props?.router?.options?.context?.relayEnvironment;
    }
    if (!turnId || !environment) return null;

    const records = environment.getStore().getSource();
    const responseId = records.get(turnId)?.response?.__ref;
    return (responseId && records.get(responseId)?.modelAttributionName) || null;
  }

  // Returns false when a finished answer has no model name yet.
  function updateLabel(response) {
    const toolbar = response.querySelector(TOOLBAR);
    if (!toolbar?.firstElementChild || response.getAttribute(STATUS_ATTRIBUTE) !== 'settled') return true;

    const name = readModelName(response);
    let label = toolbar.querySelector(`.${LABEL_CLASS}`);
    if (!name) {
      label?.remove();
      return false;
    }
    if (!label) {
      label = document.createElement('span');
      label.className = LABEL_CLASS;
      label.title = t.answeredBy;
      // Next to the action buttons; the arrows between regenerated answers stay at the far end.
      toolbar.firstElementChild.after(label);
    }
    if (label.textContent !== name) label.textContent = name;
    return true;
  }

  function updateAll() {
    frame = 0;
    clearTimeout(retryTimer);
    const isComplete = [...document.querySelectorAll(RESPONSE)].map(updateLabel).every(Boolean);
    if (isComplete) retries = 0;
    else if (retries < MAX_RETRIES) {
      retries += 1;
      retryTimer = setTimeout(updateAll, RETRY_DELAY_MS);
    }
  }

  function queueUpdate() {
    frame ||= requestAnimationFrame(updateAll);
  }

  // Text streaming in is ignored: only a new toolbar or a changed answer status matters.
  const isRelevant = (mutation) => mutation.type === 'attributes'
    || [...mutation.addedNodes].some((node) => node instanceof Element
      && !node.classList.contains(LABEL_CLASS)
      && (node.matches(TOOLBAR) || node.querySelector(TOOLBAR)));

  const observer = new MutationObserver((mutations) => {
    if (!mutations.some(isRelevant)) return;
    retries = 0;
    queueUpdate();
  });

  function destroy() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(retryTimer);
    document.querySelectorAll(`.${LABEL_CLASS}`).forEach((label) => label.remove());
    style.remove();
    delete window[INSTANCE_KEY];
  }

  window[INSTANCE_KEY] = { destroy };
  document.head.append(style);
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: [STATUS_ATTRIBUTE],
  });
  queueUpdate();
})();
