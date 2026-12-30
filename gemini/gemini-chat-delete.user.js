// ==UserScript==
// @name         Gemini — Chat Delete
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  Delete a Gemini chat from the sidebar in one click, without the menu or the confirmation dialog.
// @author       gokhancvs
// @license      MIT
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-chat-delete.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-chat-delete.user.js
// ==/UserScript==

(() => {
  'use strict';

  const INSTANCE_KEY = '__geminiChatDelete';
  if (window[INSTANCE_KEY]) return;

  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: { deleteChat: 'Delete chat' },
    tr: { deleteChat: 'Sohbeti sil' },
  };
  const pageLanguage = (document.documentElement.lang || navigator.language || '').toLowerCase();
  const t = STRINGS[pageLanguage.startsWith('tr') ? 'tr' : 'en'];

  const ROW = '[data-test-id="conversation"]';
  const ROW_LINK = 'a[data-conversation-id]';
  const MENU_BUTTON = '[data-test-id="actions-menu-button"]';
  const MENU_DELETE = '[role="menu"] [data-test-id="delete-button"]';
  const CONFIRM_DELETE = '[role="dialog"] [data-test-id="confirm-button"]';
  const BUTTON_CLASS = 'gcd-delete';
  const BUSY_ATTRIBUTE = 'data-gcd-busy';
  const STEP_TIMEOUT_MS = 3000;

  let busy = false;
  let destroyed = false;

  const style = document.createElement('style');
  style.textContent = `
    .${BUTTON_CLASS} {
      display: none; align-items: center; justify-content: center;
      position: absolute; inset-inline-end: 32px; top: calc(50% - 12px);
      width: 24px; height: 24px; margin: 0; padding: 0;
      border: 0; border-radius: 50%; background: transparent; color: inherit; cursor: pointer;
    }
    ${ROW}:hover .${BUTTON_CLASS}, ${ROW}:focus-within .${BUTTON_CLASS} { display: flex; }
    .${BUTTON_CLASS}:hover, .${BUTTON_CLASS}:focus-visible {
      background: color-mix(in srgb, #d93025 22%, transparent); color: #f2695c;
    }
    /* Room for two buttons, so a long title does not run under them. */
    ${ROW}:hover:has(.${BUTTON_CLASS}) > a, ${ROW}:focus-within:has(.${BUTTON_CLASS}) > a {
      padding-inline-end: 60px !important;
    }
    /* Gemini's own menu and dialog do the deleting; they stay out of sight meanwhile. */
    html[${BUSY_ATTRIBUTE}] [data-base-ui-portal] { opacity: 0 !important; }
  `;

  function createIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 -960 960 960');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M280-120q-33 0-56.5-23.500T200-200v-520h-40v-80h200v-40h240v40h200v80h-40v520q0 33-23.500 56.500T680-120H280Zm400-600H280v520h400v-520ZM360-280h80v-360h-80v360Zm160 0h80v-360h-80v360ZM280-720v520-520Z');
    svg.append(path);
    return svg;
  }

  const conversationId = (row) => row.querySelector(ROW_LINK)?.dataset.conversationId;

  // Resolves with the first truthy result, or null once the time is up.
  function waitFor(check) {
    return new Promise((resolve) => {
      let observer = null;
      let timer = 0;
      const finish = (result) => {
        observer?.disconnect();
        clearTimeout(timer);
        resolve(result);
      };
      const first = check();
      if (first) {
        resolve(first);
        return;
      }
      observer = new MutationObserver(() => {
        const result = check();
        if (result) finish(result);
      });
      observer.observe(document.body, { childList: true, subtree: true });
      timer = setTimeout(() => finish(null), STEP_TIMEOUT_MS);
    });
  }

  // Runs Gemini's own menu > Delete > confirm steps, so Gemini does everything it normally does
  // afterwards, such as leaving a deleted chat that is open. If a step does not appear, whatever is
  // open becomes visible again and can be finished by hand.
  async function deleteChat(row) {
    const id = conversationId(row);
    const menuButton = row.querySelector(MENU_BUTTON);
    // A dialog that is already open is not ours to confirm.
    if (busy || !id || !menuButton || document.querySelector(CONFIRM_DELETE)) return;

    busy = true;
    document.documentElement.setAttribute(BUSY_ATTRIBUTE, '');
    try {
      if (menuButton.getAttribute('aria-expanded') !== 'true') menuButton.click();
      const deleteItem = await waitFor(() => document.querySelector(MENU_DELETE));
      // The list can re-render while the menu opens; go on only if it is still this chat's menu.
      const isThisChat = row.isConnected && conversationId(row) === id
        && menuButton.getAttribute('aria-expanded') === 'true';
      if (!deleteItem || !isThisChat || destroyed) return;

      deleteItem.click();
      const confirmButton = await waitFor(() => document.querySelector(CONFIRM_DELETE));
      if (!confirmButton || destroyed) return;

      confirmButton.click();
      await waitFor(() => !document.querySelector(CONFIRM_DELETE));
    } finally {
      document.documentElement.removeAttribute(BUSY_ATTRIBUTE);
      busy = false;
    }
  }

  function onClick(event) {
    event.preventDefault();
    event.stopPropagation();
    // After a delete the next chat slides under the pointer. The second half of a double click must
    // not delete that one too.
    if (event.detail > 1) return;
    const row = event.currentTarget.closest(ROW);
    if (row) deleteChat(row);
  }

  function createButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = BUTTON_CLASS;
    button.title = t.deleteChat;
    button.setAttribute('aria-label', t.deleteChat);
    button.append(createIcon());
    button.addEventListener('click', onClick);
    return button;
  }

  // The button is only visible on the row in use, so it is added when a row is first pointed at or
  // focused. That needs no observer on the chat list.
  function onRowEnter(event) {
    const row = event.target instanceof Element && event.target.closest(ROW);
    if (!row || row.querySelector(`.${BUTTON_CLASS}`)) return;
    // Gemini's own actions box fits one button and clips the rest, so this one sits on the row itself.
    const actions = [...row.children].find((child) => child.querySelector(MENU_BUTTON));
    actions?.before(createButton());
  }

  function destroy() {
    destroyed = true;
    document.removeEventListener('pointerover', onRowEnter);
    document.removeEventListener('focusin', onRowEnter);
    document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((button) => button.remove());
    document.documentElement.removeAttribute(BUSY_ATTRIBUTE);
    style.remove();
    delete window[INSTANCE_KEY];
  }

  window[INSTANCE_KEY] = { destroy };
  document.head.append(style);
  document.addEventListener('pointerover', onRowEnter, { passive: true });
  document.addEventListener('focusin', onRowEnter);
})();
