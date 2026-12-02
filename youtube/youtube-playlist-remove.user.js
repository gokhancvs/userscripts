// ==UserScript==
// @name         YouTube — Playlist Remove
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.1
// @description  Show YouTube's native remove-from-playlist action as a one-click button next to each video in your playlists.
// @author       gokhancvs
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-playlist-remove.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-playlist-remove.user.js
// ==/UserScript==

(() => {
  'use strict';

  function getRemoval(data, playlistId) {
    if (!playlistId || !data?.setVideoId) return null;
    const items = data.menu?.menuRenderer?.items;
    if (!Array.isArray(items)) return null;
    const matches = items.map(item => item?.menuServiceItemRenderer).filter(item => {
      const endpoint = item?.serviceEndpoint?.playlistEditEndpoint;
      if (endpoint?.playlistId !== playlistId || endpoint.actions?.length !== 1) return false;
      const action = endpoint.actions[0];
      if (action?.action !== 'ACTION_REMOVE_VIDEO' || action.setVideoId !== data.setVideoId) return false;
      if (!item.icon?.iconType || !item.text) return false;
      const clients = endpoint.clientActions;
      if (clients !== undefined && !Array.isArray(clients)) return false;
      return (clients || []).every(client => {
        if (!client || typeof client !== 'object') return false;
        if (!('playlistRemoveVideosAction' in client)) return true;
        const ids = client.playlistRemoveVideosAction?.setVideoIds;
        return Array.isArray(ids) && ids.length === 1 && ids[0] === data.setVideoId;
      });
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function claimRemoval(binding, data, playlistId, now) {
    if (!binding.action || binding.action !== getRemoval(data, playlistId) || now < binding.busyUntil) return false;
    // Native onTap exposes no completion promise; suppress double clicks for 1.5s.
    // Use a native completion signal if protection beyond that interval is needed.
    binding.busyUntil = now + 1500;
    return true;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { getRemoval, claimRemoval };
    return;
  }

  if (window.__ytPlaylistRemoveInstalled) return;
  window.__ytPlaylistRemoveInstalled = true;

  const marker = 'data-yt-playlist-remove';
  const style = document.createElement('style');
  style.id = 'yt-playlist-remove-style';
  style.textContent = `
    ytd-playlist-video-renderer #menu:has(> [${marker}]) {
      display: flex; flex-direction: column; align-items: center;
    }
    ytd-menu-service-item-renderer[${marker}] { width: 40px; height: 40px; }
    [${marker}] tp-yt-paper-item { min-height: 40px; height: 40px; padding: 8px; box-sizing: border-box; }
    [${marker}] yt-icon { margin: 0; width: 24px; height: 24px; flex: none; }
    [${marker}] .text-wrapper, [${marker}] ytd-badge-supported-renderer { display: none; }
  `;
  document.head.append(style);

  const bindings = new WeakMap();
  const dirtyRows = new Set();
  let frame = 0;
  let navigating = false;
  const rowSelector = 'ytd-playlist-video-renderer';

  function playlistId() {
    return !navigating && location.pathname === '/playlist'
      ? new URL(location.href).searchParams.get('list') : null;
  }

  function mountRemoveButton(row) {
    const action = row.isConnected ? getRemoval(row.data, playlistId()) : null;
    const menu = row.querySelector('#menu');
    let binding = bindings.get(row);
    if (!action || !menu) {
      binding?.element.remove();
      bindings.delete(row);
      return null;
    }
    if (binding && (binding.action !== action || binding.element.parentElement !== menu)) {
      binding.element.remove();
      bindings.delete(row);
      binding = null;
    }
    if (!binding) {
      const element = document.createElement('ytd-menu-service-item-renderer');
      element.setAttribute(marker, '');
      element.setAttribute('use-icons', '');
      element.className = 'style-scope ytd-menu-popup-renderer';
      binding = { action, element, busyUntil: 0 };
      bindings.set(row, binding);
      // The native renderer owns the tap handler and the complete service endpoint.
      element.addEventListener('tap', event => {
        if (!row.isConnected || !claimRemoval(binding, row.data, playlistId(), performance.now())) {
          event.preventDefault();
          event.stopImmediatePropagation();
          queueRow(row);
        }
      }, true);
      element.addEventListener('click', event => event.stopPropagation());
      element.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) element.querySelector('tp-yt-paper-item')?.click();
      }, true);
      menu.append(element);
      element.data = action;
    }
    const control = binding.element.querySelector('tp-yt-paper-item');
    const text = binding.element.querySelector('yt-formatted-string')?.textContent?.trim();
    if (control && text) {
      binding.element.setAttribute('role', 'presentation');
      control.setAttribute('role', 'button');
      control.setAttribute('tabindex', '0');
      control.setAttribute('aria-label', text);
      control.setAttribute('title', text);
    }
    return binding.element;
  }

  function queueRow(row) {
    dirtyRows.add(row);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      for (const candidate of dirtyRows) mountRemoveButton(candidate);
      dirtyRows.clear();
    });
  }

  function scan(node) {
    if (node.nodeType !== 1) return;
    const row = node.closest(rowSelector);
    if (row) queueRow(row);
    for (const child of node.querySelectorAll(rowSelector)) queueRow(child);
  }

  // --- Observation ------------------------------------------------------------

  // Watch only the playlist's video lists, and only on /playlist. YouTube recycles
  // rows, so a changed link or text inside a list also re-checks its row.
  const listSelector = 'ytd-playlist-video-list-renderer';
  const listOptions = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['href'] };
  const listObserver = new MutationObserver(records => {
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      const row = target?.closest(rowSelector);
      if (row) queueRow(row);
      for (const node of record.addedNodes) scan(node);
    }
  });
  const observedLists = new Set();
  let waiter = null;
  let waitFrame = 0;

  function stopWaiting() {
    waiter?.disconnect();
    waiter = null;
    cancelAnimationFrame(waitFrame);
    waitFrame = 0;
  }

  function attach() {
    const lists = location.pathname === '/playlist' ? [...document.querySelectorAll(listSelector)] : [];
    const changed = lists.length !== observedLists.size || lists.some(list => !observedLists.has(list));
    if (changed) {
      listObserver.disconnect();
      observedLists.clear();
      for (const list of lists) {
        listObserver.observe(list, listOptions);
        observedLists.add(list);
      }
    }
    if (lists.length || location.pathname !== '/playlist') {
      stopWaiting();
      return;
    }
    // Temporary wait for a /playlist page whose list does not exist yet. Checks
    // are coalesced to one per frame and stop once the list is found.
    if (waiter) return;
    waiter = new MutationObserver(() => {
      if (waitFrame) return;
      waitFrame = requestAnimationFrame(() => {
        waitFrame = 0;
        if (!document.querySelector(listSelector)) return;
        attach();
        scan(document.body);
      });
    });
    waiter.observe(document.body, { childList: true, subtree: true });
  }

  function onNavigateStart() {
    navigating = true;
    // Rows read no playlist id while navigating, so this removes every button.
    scan(document.body);
  }

  function onNavigateFinish() {
    navigating = false;
    attach();
    scan(document.body);
  }

  function onPageDataUpdated() {
    attach();
    scan(document.body);
  }

  document.addEventListener('yt-navigate-start', onNavigateStart);
  document.addEventListener('yt-navigate-finish', onNavigateFinish);
  document.addEventListener('yt-page-data-updated', onPageDataUpdated);

  // --- Cleanup ----------------------------------------------------------------

  function teardown() {
    document.removeEventListener('yt-navigate-start', onNavigateStart);
    document.removeEventListener('yt-navigate-finish', onNavigateFinish);
    document.removeEventListener('yt-page-data-updated', onPageDataUpdated);
    window.removeEventListener('pagehide', onPageHide);
    listObserver.disconnect();
    observedLists.clear();
    stopWaiting();
    cancelAnimationFrame(frame);
    frame = 0;
    dirtyRows.clear();
    for (const element of document.querySelectorAll(`[${marker}]`)) element.remove();
    style.remove();
    delete window.__ytPlaylistRemoveInstalled;
    delete window.__ytPlaylistRemoveTeardown;
  }

  // Keep everything alive when the page enters the back/forward cache.
  function onPageHide(event) {
    if (!event.persisted) teardown();
  }

  window.addEventListener('pagehide', onPageHide);
  window.__ytPlaylistRemoveTeardown = teardown;

  attach();
  scan(document.body);
})();
