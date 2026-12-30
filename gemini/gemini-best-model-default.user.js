// ==UserScript==
// @name         Gemini — Best Model Default
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.1
// @description  Start every new Gemini chat with the best model you have access to, at its highest thinking level.
// @author       gokhancvs
// @license      MIT
// @match        https://gemini.google.com/*
// @run-at       document-start
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-best-model-default.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-best-model-default.user.js
// ==/UserScript==

(() => {
  'use strict';

  const INSTANCE_KEY = '__geminiBestModelDefault';
  if (window[INSTANCE_KEY]) return;

  const MODE_BUTTON = '[data-test-id="bard-mode-menu-button"]';
  // Gemini's own "remember the thinking level" feature. Google ships it switched off.
  const STICKY_THINKING_FLAG = '45805877';
  // Gemini can still be settling when the default is set, so it is checked again after this delay.
  const VERIFY_DELAY_MS = 500;
  const MAX_ATTEMPTS = 5;

  let path = location.pathname;
  let attempts = 0;
  let timer = 0;

  // --- Remembering the level: turn the feature on before Gemini reads its flags. ---

  function enableStickyThinking(data) {
    for (const key of ['TSDtV', 'clientExperimentPayload_']) {
      if (typeof data?.[key] !== 'string') continue;
      data[key] = data[key].replace(`"${STICKY_THINKING_FLAG}":false`, `"${STICKY_THINKING_FLAG}":true`);
    }
    return data;
  }

  let globalData = enableStickyThinking(window.WIZ_global_data);
  Object.defineProperty(window, 'WIZ_global_data', {
    configurable: true,
    enumerable: true,
    get: () => globalData,
    set: (data) => { globalData = enableStickyThinking(data); },
  });

  // --- The default for new chats. ---

  // Gemini's React tree holds a `selection` object with the available models and the function the
  // model menu itself calls, so the default can be set without opening the menu.
  function readSelection(element) {
    const fiberKey = Object.keys(element).find((key) => key.startsWith('__reactFiber$'));
    if (!fiberKey) return null;

    const ancestry = [];
    for (let fiber = element[fiberKey]; fiber; fiber = fiber.return) ancestry.push(fiber);

    // React keeps two copies of each fiber, and the element may point at the outdated one. Walking
    // down from the root's current tree always gives the props that are on screen.
    let current = ancestry.pop()?.stateNode?.current;
    let selection = null;
    while (current && ancestry.length) {
      const wanted = ancestry.pop();
      let child = current.child;
      while (child && child !== wanted && child !== wanted.alternate) child = child.sibling;
      current = child;
      const candidate = current?.memoizedProps?.selection;
      if (typeof candidate?.selectModel === 'function') selection = candidate;
    }
    return current ? selection : null;
  }

  // Models and levels are both listed from weakest to strongest. Models that need another plan are
  // not in `models`, and ones that are out of quota are marked as disabled.
  const lastEnabled = (items) => items?.filter((item) => !item.disabled).at(-1);

  function applyDefault() {
    timer = 0;
    const button = document.querySelector(MODE_BUTTON);
    const selection = button && readSelection(button);
    const model = lastEnabled(selection?.models);
    if (!model) return; // Not ready yet; the observer calls again.

    const level = lastEnabled(model.thinkingOptions)?.id;
    const isSet = selection.activeModel?.id === model.id
      && (!level || selection.effectiveActiveThinkingLevel === level);
    if ((isSet && attempts > 0) || attempts >= MAX_ATTEMPTS) {
      stop();
      return;
    }

    attempts += 1;
    if (!isSet) selection.selectModel(model.id, level ? { thinkingLevel: level } : {});
    timer = setTimeout(applyDefault, VERIFY_DELAY_MS);
  }

  function queueApply() {
    if (!timer) timer = setTimeout(applyDefault, 0);
  }

  // Runs only from arriving on the new chat page until the default is in place.
  const readyObserver = new MutationObserver(queueApply);

  function stop() {
    readyObserver.disconnect();
    clearTimeout(timer);
    timer = 0;
  }

  // An existing chat keeps the model it was started with, so only the new chat page gets the default.
  function start() {
    stop();
    if (!/\/app\/?$/.test(location.pathname)) return;
    attempts = 0;
    readyObserver.observe(document, { childList: true, subtree: true });
    queueApply();
  }

  // Leaving a temporary chat for a new one pushes /app again, so the path alone does not reveal it.
  // Replaced entries on the same path are the same chat, and its model is left alone.
  function onNavigate(event) {
    const isSameChat = location.pathname === path && event.navigationType !== 'push';
    if (isSameChat) return;
    path = location.pathname;
    start();
  }

  function destroy() {
    stop();
    window.navigation?.removeEventListener('currententrychange', onNavigate);
    Object.defineProperty(window, 'WIZ_global_data', {
      configurable: true, enumerable: true, writable: true, value: globalData,
    });
    delete window[INSTANCE_KEY];
  }

  window[INSTANCE_KEY] = { destroy };
  window.navigation?.addEventListener('currententrychange', onNavigate);
  start();
})();
