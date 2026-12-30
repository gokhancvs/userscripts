// ==UserScript==
// @name         Gemini — Usage Limits
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  Show how much of your Gemini usage limits is used next to your plan name, without opening the usage page.
// @author       gokhancvs
// @license      MIT
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-usage-limits.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-usage-limits.user.js
// ==/UserScript==

(() => {
  'use strict';

  const INSTANCE_KEY = '__geminiUsageLimits';
  if (window[INSTANCE_KEY]) return;

  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: { week: 'Week' },
    tr: { week: 'Hafta' },
  };
  const pageLanguage = (document.documentElement.lang || navigator.language || '').toLowerCase();
  const language = pageLanguage.startsWith('tr') ? 'tr' : 'en';
  const t = STRINGS[language];
  const percentFormat = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const timeFormat = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });

  const USAGE_PAGE = '/usage';
  const ACCOUNT_LINK = '[data-test-id="side-nav"] a[gem-open-account-menu]';
  const STATUS_ATTRIBUTE = 'data-turn-status';
  const LABEL_CLASS = 'gul-usage';
  // An answer is charged shortly after it is finished.
  const AFTER_ANSWER_MS = 3000;
  const MIN_INTERVAL_MS = 15000;
  const STALE_MS = 5 * 60 * 1000;

  let pools = null;
  let label = null;
  let lastFetch = 0;
  let isLoading = false;
  let refreshTimer = 0;
  let resetTimer = 0;
  let frame = 0;
  let destroyed = false;

  // --- Data: the usage page carries its numbers as JSON in its HTML. ---

  function findPools(value) {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value.getUsageInfo?.pools)) return value.getUsageInfo.pools;
    for (const child of Object.values(value)) {
      const found = findPools(child);
      if (found) return found;
    }
    return null;
  }

  // Each result is streamed: its JSON text is split over several script elements.
  function parsePools(html) {
    const results = new Map();
    for (const [, json] of html.matchAll(/<script[^>]*\bdata-bg3-relay-preload\b[^>]*>([\s\S]*?)<\/script>/g)) {
      for (const { id, chunk } of JSON.parse(json).events ?? []) {
        if (chunk) results.set(id, (results.get(id) ?? '') + chunk);
      }
    }
    for (const text of results.values()) {
      const found = text.includes('getUsageInfo') && findPools(JSON.parse(text));
      if (found) return found;
    }
    return null;
  }

  async function refresh() {
    refreshTimer = 0;
    if (isLoading || document.hidden) return; // Becoming visible refreshes again.
    isLoading = true;
    lastFetch = Date.now();
    try {
      const response = await fetch(USAGE_PAGE);
      const found = response.ok && parsePools(await response.text());
      if (!found || destroyed) return;
      pools = found;
      render();
      scheduleReset();
    } catch {
      // Keep the last numbers; the next answer tries again.
    } finally {
      isLoading = false;
    }
  }

  function queueRefresh(delay) {
    if (refreshTimer) return;
    refreshTimer = setTimeout(refresh, Math.max(delay, lastFetch + MIN_INTERVAL_MS - Date.now()));
  }

  const findPool = (type) => pools?.find((pool) => pool.poolType === type);
  const resetTime = (pool) => Date.parse(pool?.gxu?.windowRefreshesAt ?? '');

  function scheduleReset() {
    clearTimeout(resetTimer);
    const wait = resetTime(findPool('GXU_FIVE_HOURLY')) - Date.now();
    if (wait > 0) resetTimer = setTimeout(() => queueRefresh(0), wait + AFTER_ANSWER_MS);
  }

  // --- Label: a copy of the plan name element ("Pro"), so it looks the same. ---

  function getText() {
    const current = findPool('GXU_FIVE_HOURLY');
    const weekly = findPool('GXU_WEEKLY');
    const parts = [];
    if (current) {
      const reset = resetTime(current);
      const suffix = reset > Date.now() ? ` (${timeFormat.format(reset)})` : '';
      parts.push(percentFormat.format(current.percentageUsed) + suffix);
    }
    if (weekly) parts.push(`${t.week} ${percentFormat.format(weekly.percentageUsed)}`);
    return parts.map((part) => `· ${part}`).join(' '); // The row itself leaves a gap after the plan.
  }

  function render() {
    frame = 0;
    if (!pools) return;
    if (!label?.isConnected) {
      // The account row holds the picture and a column with the name and the plan.
      const column = document.querySelector(ACCOUNT_LINK)?.lastElementChild;
      const plan = column?.children.length > 1 && column.lastElementChild.firstElementChild;
      if (!plan) return;
      label = plan.cloneNode();
      label.classList.add(LABEL_CLASS);
      plan.after(label);
    }
    const text = getText();
    if (label.textContent !== text) label.textContent = text;
  }

  // --- Updates: after each answer, on return to a tab with old numbers, and at the reset time. ---

  const observer = new MutationObserver((mutations) => {
    const isAnswered = mutations.some(({ type, target }) => type === 'attributes'
      && target.getAttribute(STATUS_ATTRIBUTE) === 'settled');
    if (isAnswered) queueRefresh(AFTER_ANSWER_MS);
    if (pools && !label?.isConnected) frame ||= requestAnimationFrame(render);
  });

  function onVisibilityChange() {
    if (!document.hidden && Date.now() - lastFetch > STALE_MS) queueRefresh(0);
  }

  function destroy() {
    destroyed = true;
    observer.disconnect();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    clearTimeout(refreshTimer);
    clearTimeout(resetTimer);
    cancelAnimationFrame(frame);
    label?.remove();
    delete window[INSTANCE_KEY];
  }

  window[INSTANCE_KEY] = { destroy };
  document.addEventListener('visibilitychange', onVisibilityChange);
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: [STATUS_ATTRIBUTE],
  });
  queueRefresh(0);
})();
