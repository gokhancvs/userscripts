// ==UserScript==
// @name         Gemini — Chat Delete
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.1.0
// @description  Delete a Gemini chat from the sidebar or the top bar in one click, without the menu or the confirmation dialog.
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
  const TOP_MENU_BUTTON = '[data-test-id="conversation-actions-menu-icon-button"]';
  const MENU_DELETE = '[role="menu"] [data-test-id="delete-button"]';
  const CONFIRM_DELETE = '[role="dialog"] [data-test-id="confirm-button"]';
  const BUTTON_CLASS = 'gcd-delete';
  const BUSY_ATTRIBUTE = 'data-gcd-busy';
  const STEP_TIMEOUT_MS = 3000;

  let busy = false;
  let destroyed = false;
  let topButton = null;

  const style = document.createElement('style');
  style.textContent = `
    /* The look comes from Gemini's own classes; this only places the button and makes it red. The
       copied classes can include the one that keeps the three dots transparent at rest. */
    .${BUTTON_CLASS} { opacity: 1 !important; color: var(--lumi-sys-color--error) !important; }
    ${ROW} > .${BUTTON_CLASS} {
      display: none !important; position: absolute !important;
      inset-inline-end: 32px; top: calc(50% - 12px);
    }
    ${ROW}:hover > .${BUTTON_CLASS}, ${ROW}:focus-within > .${BUTTON_CLASS} { display: flex !important; }
    /* Room for two buttons, so a long title does not run under them. */
    ${ROW}:hover:has(.${BUTTON_CLASS}) > a, ${ROW}:focus-within:has(.${BUTTON_CLASS}) > a {
      padding-inline-end: 60px !important;
    }
    /* Gemini's own menu and dialog do the deleting; they stay out of sight meanwhile. */
    html[${BUSY_ATTRIBUTE}] [data-base-ui-portal] { opacity: 0 !important; }
  `;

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
  // Both arguments are read again after the menu opens: readId tells which chat the button belongs to
  // at that moment, and Gemini replaces the top bar's button the first time it is clicked.
  async function deleteChat(findMenuButton, readId) {
    const id = readId();
    const menuButton = findMenuButton();
    // A dialog that is already open is not ours to confirm.
    if (busy || !id || !menuButton || document.querySelector(CONFIRM_DELETE)) return;

    busy = true;
    document.documentElement.setAttribute(BUSY_ATTRIBUTE, '');
    try {
      if (menuButton.getAttribute('aria-expanded') !== 'true') menuButton.click();
      const deleteItem = await waitFor(() => document.querySelector(MENU_DELETE));
      // The page can re-render while the menu opens; go on only if it is still this chat's menu.
      const isThisChat = readId() === id && findMenuButton()?.getAttribute('aria-expanded') === 'true';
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
    if (row) deleteChat(() => (row.isConnected ? row.querySelector(MENU_BUTTON) : null), () => conversationId(row));
    else deleteChat(() => document.querySelector(TOP_MENU_BUTTON), () => location.pathname);
  }

  // Built from the three dots button, so size, icon font, hover and focus styles are Gemini's own.
  function createButton(menuButton) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${menuButton.className} ${BUTTON_CLASS}`;
    button.setAttribute('aria-label', t.deleteChat);
    const icon = menuButton.querySelector('[aria-hidden="true"]').cloneNode();
    icon.textContent = 'delete'; // Icon name in Gemini's icon font, not UI text.
    button.append(icon);
    button.addEventListener('click', onClick);
    return button;
  }

  // The button is only visible on the row in use, so it is added when a row is first pointed at or
  // focused. That needs no observer on the chat list.
  function onRowEnter(event) {
    const row = event.target instanceof Element && event.target.closest(ROW);
    if (!row || row.querySelector(`.${BUTTON_CLASS}`)) return;
    // Gemini's own actions box fits one button and clips the rest, so this one sits on the row itself.
    const menuButton = row.querySelector(MENU_BUTTON);
    const actions = [...row.children].find((child) => child.contains(menuButton));
    if (menuButton && actions) actions.before(createButton(menuButton));
  }

  // The top bar holds the open chat's three dots, sometimes after other buttons, so this button goes to
  // the start of it. Gemini keeps the same bar on the new chat page, where there is nothing to delete, so
  // the button stays only as long as the three dots do.
  function syncTopButton() {
    const menuButton = document.querySelector(TOP_MENU_BUTTON);
    if (!menuButton) {
      topButton?.remove();
      topButton = null;
      return;
    }
    let bar = menuButton.parentElement;
    // Once its menu has been opened, the three dots sit in a wrapper without a box of its own.
    while (getComputedStyle(bar).display === 'contents') bar = bar.parentElement;
    topButton ??= createButton(menuButton);
    if (topButton.parentElement !== bar) bar.prepend(topButton);
  }

  const hasTopMenu = (node) => node instanceof Element
    && (node.matches(TOP_MENU_BUTTON) || node.querySelector(TOP_MENU_BUTTON));

  const observer = new MutationObserver((mutations) => {
    const isRelevant = mutations.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some(hasTopMenu));
    if (isRelevant) syncTopButton();
  });

  function destroy() {
    destroyed = true;
    observer.disconnect();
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
  observer.observe(document.body, { childList: true, subtree: true });
  syncTopButton();
})();
