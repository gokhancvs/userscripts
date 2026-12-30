// ==UserScript==
// @name         Gemini — Message Queue
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  Line up messages in Gemini with Enter while an answer is being written and send them one by one.
// @author       gokhancvs
// @license      MIT
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-message-queue.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-message-queue.user.js
// ==/UserScript==

(() => {
  'use strict';

  const INSTANCE_KEY = '__geminiMessageQueue';
  if (window[INSTANCE_KEY]) return;

  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = {
    en: { queue: 'Queued messages', paused: 'Queue paused', resume: 'Resume', edit: 'Edit', remove: 'Delete' },
    tr: { queue: 'Sıradaki mesajlar', paused: 'Sıra duraklatıldı', resume: 'Devam et', edit: 'Düzenle', remove: 'Sil' },
  };
  const pageLanguage = (document.documentElement.lang || navigator.language || '').toLowerCase();
  const t = STRINGS[pageLanguage.startsWith('tr') ? 'tr' : 'en'];

  const PROMPT = '[data-test-id="prompt-input"]';
  const STOP_BUTTON = '[data-test-id="stop-button"]';
  const SEND_BUTTON = '[data-test-id="send-button"]:not(:disabled)';
  const ATTACHMENT = '[data-test-id="attachment-tile"]';
  const RESPONSE = '[data-test-id="model-response"]';
  const STATUS_ATTRIBUTE = 'data-turn-status';
  const TOOLBAR = '[role="toolbar"]';
  const SUGGESTIONS = '[role="listbox"]';
  const PANEL_CLASS = 'gmq-panel';
  const STORAGE_KEY = 'gmq:queues';
  const NEW_CHAT_PATH = '/app';

  const CHECK_DELAY_MS = 150;
  const TYPING_MS = 1000;
  // A finished answer gets its toolbar; a stopped or failed one never does.
  const TOOLBAR_WAIT_MS = 3000;
  const STEP_TIMEOUT_MS = 8000;
  const DRAFT_DELAY_MS = 500;

  // One queue per chat, by path: { items: [{ text, state }], paused }. They survive a reload, but wait
  // for the user then. A chat without a path of its own (new or temporary) does not survive one.
  const queues = loadQueues();
  let path = location.pathname;
  let visit = 0; // Counts the chats opened, because the path of one chat can change.
  let keptDraft = null;
  let sending = false;
  let destroyed = false;
  let lastKeyTime = 0;
  let idleSince = 0;
  let checkTimer = 0;

  function loadQueues() {
    let saved = {};
    try {
      saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY)) ?? {};
    } catch {
      // Unreadable data counts as no queue.
    }
    delete saved[NEW_CHAT_PATH];
    Object.values(saved).forEach((queue) => { queue.paused = true; });
    return saved;
  }

  function saveQueues() {
    for (const [key, queue] of Object.entries(queues)) if (!queue.items.length) delete queues[key];
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(queues));
  }

  // --- Prompt box: a Lexical editor. Its state is kept as it is, so line breaks and mentions survive. ---

  const getPrompt = () => document.querySelector(PROMPT);
  const getText = () => getPrompt()?.innerText.trim() ?? '';
  const isRunning = () => Boolean(document.querySelector(STOP_BUTTON));
  const hasAttachment = () => Boolean(getPrompt()?.closest('form')?.querySelector(ATTACHMENT));

  function writePrompt(state) {
    const editor = getPrompt()?.__lexicalEditor;
    editor?.setEditorState(editor.parseEditorState(JSON.stringify(state)));
  }

  function takePrompt() {
    const state = getPrompt().__lexicalEditor.getEditorState().toJSON();
    const item = { text: getText(), state };
    writePrompt({ root: { ...state.root, children: [{ ...state.root.children[0], children: [] }] } });
    return item;
  }

  // Resolves with the first truthy result, or null once the time is up.
  function waitFor(check) {
    return new Promise((resolve) => {
      const first = check();
      if (first) {
        resolve(first);
        return;
      }
      let timer = 0;
      const observer = new MutationObserver(() => {
        const result = check();
        if (result) finish(result);
      });
      const finish = (result) => {
        observer.disconnect();
        clearTimeout(timer);
        resolve(result);
      };
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
      timer = setTimeout(() => finish(null), STEP_TIMEOUT_MS);
    });
  }

  // --- Sending ---

  function pause(queue) {
    queue.paused = true;
    saveQueues();
    render();
  }

  // Puts the message in the prompt box, presses Gemini's send button and puts the user's draft back.
  async function sendNext(queue) {
    sending = true;
    const startVisit = visit;
    const [item] = queue.items;
    const draft = getText() ? takePrompt() : null;
    try {
      // Gemini notices a change of the box with a delay and would send the old text. The send button shows
      // what it has noticed: it is only there while the box has text. So empty first, then write.
      const isEmpty = await waitFor(() => !document.querySelector(SEND_BUTTON));
      if (isEmpty && visit === startVisit) writePrompt(item.state);
      const button = isEmpty && await waitFor(() => document.querySelector(SEND_BUTTON));
      if (destroyed || visit !== startVisit || queue.items[0] !== item || !button) {
        if (getText() === item.text) takePrompt();
        if (!button) pause(queue);
        return;
      }
      button.click();
      // Going on without seeing the answer start could send the next message too early.
      const isSent = await waitFor(() => isRunning() && getText() !== item.text);
      if (isSent || getText() !== item.text) queue.items = queue.items.filter((other) => other !== item);
      if (isSent) saveQueues();
      else pause(queue);
    } finally {
      if (visit === startVisit) {
        keptDraft = draft;
        restoreDraft();
      }
      sending = false;
      idleSince = 0;
      render();
      queueCheck();
    }
  }

  function restoreDraft() {
    if (keptDraft && !getText()) writePrompt(keptDraft.state);
  }

  function check() {
    checkTimer = 0;
    const queue = queues[path];
    if (!queue || destroyed) return;
    render();
    if (sending || queue.paused || !getPrompt() || hasAttachment()) return;
    if (isRunning()) {
      idleSince = 0;
      return;
    }
    const answer = [...document.querySelectorAll(RESPONSE)].at(-1);
    if (answer?.getAttribute(STATUS_ATTRIBUTE) !== 'settled') return;
    if (!answer.querySelector(TOOLBAR)) {
      idleSince ||= Date.now();
      if (Date.now() - idleSince > TOOLBAR_WAIT_MS) pause(queue);
      else queueCheck(TOOLBAR_WAIT_MS);
      return;
    }
    // Not between two keystrokes of a draft.
    const sinceKey = Date.now() - lastKeyTime;
    if (sinceKey < TYPING_MS) queueCheck(TYPING_MS - sinceKey);
    else sendNext(queue);
  }

  // A timer, not an animation frame, so the queue also moves on in a background tab.
  function queueCheck(delay = CHECK_DELAY_MS) {
    checkTimer ||= setTimeout(check, delay);
  }

  // --- Panel above the prompt box ---

  const style = document.createElement('style');
  style.textContent = `
    /* Placement only; colours, buttons and icons are Gemini's own. */
    .${PANEL_CLASS} {
      box-sizing: border-box; max-height: 30vh; overflow-y: auto; margin-bottom: 8px;
      padding: 8px 12px 8px 20px; border-radius: 24px; font-size: 15px; line-height: 24px;
    }
    .${PANEL_CLASS} > div { display: flex; align-items: center; min-height: 32px; }
    .${PANEL_CLASS} span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .${PANEL_CLASS} > [data-paused] { font-size: 13px; color: var(--lumi-sys-color--on-surface-variant); }
  `;
  const panel = document.createElement('div');
  panel.className = PANEL_CLASS;
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', t.queue);

  // Built from the plus button in the prompt box, so size, hover and focus styles are Gemini's own.
  function createButton(iconName, label, onClick) {
    const model = [...getPrompt().closest('form').querySelectorAll('button')].find((other) => !other.closest(ATTACHMENT));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = model.className;
    button.setAttribute('aria-label', label);
    const icon = model.querySelector('[aria-hidden="true"]').cloneNode();
    icon.textContent = iconName; // Icon name in Gemini's icon font, not UI text.
    button.append(icon);
    button.addEventListener('click', onClick);
    return button;
  }

  function createRow(text, ...buttons) {
    const row = document.createElement('div');
    const label = document.createElement('span');
    label.textContent = text;
    row.append(label, ...buttons);
    return row;
  }

  function removeItem(queue, item) {
    queue.items = queue.items.filter((other) => other !== item);
    saveQueues();
    render();
  }

  // Moves the message back to the prompt box. A draft in the box takes its place in the queue.
  function editItem(queue, item) {
    if (sending) return;
    const draft = getText() ? takePrompt() : null;
    writePrompt(item.state);
    lastKeyTime = Date.now();
    getPrompt().focus();
    if (draft) queue.items[queue.items.indexOf(item)] = draft;
    else queue.items = queue.items.filter((other) => other !== item);
    saveQueues();
    render();
  }

  function resume(queue) {
    queue.paused = false;
    idleSince = 0;
    saveQueues();
    render();
    // Resuming is also how the user skips a stopped answer, which never gets its toolbar.
    if (!sending && !isRunning() && !hasAttachment()) sendNext(queue);
  }

  let rendered = '';
  function render() {
    const queue = queues[path];
    const form = getPrompt()?.closest('form');
    if (!queue?.items.length || !form) {
      panel.remove();
      rendered = '';
      return;
    }
    // The column that holds the prompt box.
    let column = form.parentElement;
    while (column.parentElement && !getComputedStyle(column).display.includes('flex')) column = column.parentElement;
    if (panel.parentElement !== column) column.prepend(panel);

    const key = JSON.stringify([path, queue.paused, queue.items.map((item) => item.text)]);
    if (key === rendered) return;
    rendered = key;
    let box = getPrompt();
    while (box !== form && getComputedStyle(box).backgroundColor === 'rgba(0, 0, 0, 0)') box = box.parentElement;
    panel.style.backgroundColor = getComputedStyle(box).backgroundColor;

    const rows = queue.items.map((item) => createRow(
      item.text,
      createButton('edit', t.edit, () => editItem(queue, item)),
      createButton('delete', t.remove, () => removeItem(queue, item)),
    ));
    if (queue.paused) {
      const header = createRow(t.paused, createButton('play_arrow', t.resume, () => resume(queue)));
      header.dataset.paused = '';
      rows.unshift(header);
    }
    panel.replaceChildren(...rows);
  }

  // --- Events ---

  // On window in the capture phase, so it runs before Gemini's own handler. Enter with a modifier, in a
  // suggestion list, with an attachment or where Gemini can send by itself stays Gemini's.
  function onKeyDown(event) {
    if (!(event.target instanceof Element) || !event.target.closest(PROMPT)) return;
    lastKeyTime = Date.now();
    keptDraft = null; // From here on the box is the user's again.
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector(SUGGESTIONS) || hasAttachment()) return;
    const queue = queues[path];
    const isBusy = isRunning() ? !document.querySelector(SEND_BUTTON) : sending || Boolean(queue && !queue.paused);
    if (!isBusy || !getText()) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    if (sending) return; // The box holds a queued message for a moment.
    const target = queues[path] ??= { items: [], paused: false };
    target.items.push(takePrompt());
    saveQueues();
    render();
    queueCheck();
  }

  // Gemini gives a chat its path, sometimes a second one, by replacing the history entry. The queue moves
  // along. The prompt box is rebuilt then, so a draft that was just put back has to be put back again.
  function onNavigate(event) {
    const oldPath = path;
    path = location.pathname;
    const isSameChat = event.navigationType === 'replace' && (path !== NEW_CHAT_PATH || path === oldPath);
    if (isSameChat) {
      if (path !== oldPath && queues[oldPath]) {
        queues[path] = queues[oldPath];
        delete queues[oldPath];
      }
      setTimeout(restoreDraft, DRAFT_DELAY_MS);
    } else {
      visit += 1;
      keptDraft = null;
      idleSince = 0;
      // Without a path of its own there is no way back to the chat, so its queue goes too.
      if (oldPath === NEW_CHAT_PATH) delete queues[oldPath];
    }
    saveQueues();
    render();
    queueCheck();
  }

  const observer = new MutationObserver(() => {
    if (queues[path]) queueCheck();
  });

  function destroy() {
    destroyed = true;
    observer.disconnect();
    clearTimeout(checkTimer);
    window.removeEventListener('keydown', onKeyDown, true);
    navigation.removeEventListener('currententrychange', onNavigate);
    panel.remove();
    style.remove();
    delete window[INSTANCE_KEY];
  }

  window[INSTANCE_KEY] = { destroy };
  document.head.append(style);
  window.addEventListener('keydown', onKeyDown, true);
  navigation.addEventListener('currententrychange', onNavigate);
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: [STATUS_ATTRIBUTE],
  });
  queueCheck();
})();
