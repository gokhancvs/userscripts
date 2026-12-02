// ==UserScript==
// @name         ChatGPT — Message Queue
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  Line up messages in ChatGPT while a reply is being written and send them one by one.
// @author       gokhancvs
// @license      MIT
// @match        https://chatgpt.com/*
// @run-at       document-start
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/chatgpt/chatgpt-message-queue.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/chatgpt/chatgpt-message-queue.user.js
// ==/UserScript==

(() => {
  // --- ChatGPT page adapter ----------------------------------------------------
  var FORM = "form[data-chatgpt-composer]";
  var EDITOR = '[contenteditable="true"]';
  var SEND = 'button[type="submit"]';
  var ATTACHMENTS = "[data-composer-attachments]";
  var RUNNING = '[data-talvt-turn-state="in_progress"], [data-turn-key] [aria-busy="true"]';
  var TURN_STATE = "[data-talvt-turn-state]";
  var TURN = "[data-turn-key]";
  var REPLY = '[data-conversation-role="assistant"]';
  var USER_MESSAGE = "[data-user-message-bubble]";
  var MESSAGE_ID = "[data-chatgpt-search-message-ids]";
  var colors = {
    text: "var(--color-token-text-primary, #0d0d0d)",
    textSecondary: "var(--color-token-text-secondary, #0d0d0da6)",
    textTertiary: "var(--color-token-text-tertiary, #8f8f8f)",
    surface: "var(--color-surface-card, var(--color-token-main-surface-primary, #fff))",
    inputSurface: "var(--color-token-bg-primary, #fcfcfc)",
    border: "var(--color-token-border, #0000001a)",
    borderLight: "var(--color-token-border-light, #0000000d)",
    hover: "var(--color-token-interactive-bg-secondary-hover, #0000000d)",
    focus: "var(--color-token-focus-border, #3a83f7)",
    active: "var(--color-token-charts-blue, #3a83f7)",
    warning: "var(--color-token-editor-warning-foreground, #e25507)"
  };
  function createChatGPTAdapter(win = window) {
    const doc = win.document;
    const shown = (el) => el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0;
    const all = (selector) => [...doc.querySelectorAll(selector)].filter(shown);
    const form = () => all(FORM)[0] ?? null;
    const editor = () => form()?.querySelector(EDITOR) ?? null;
    const isComposerTarget = (target) => !!target?.closest?.(`${FORM} ${EDITOR}`) || (target === doc.body || target === doc.documentElement) && !!editor();
    return {
      pathname: () => win.location.pathname,
      composerText: () => editor()?.innerText ?? null,
      hasAttachments: () => !!form()?.querySelector(ATTACHMENTS)?.children.length,
      // 'running' | 'cancelled' (the user pressed Stop) | 'failed' (newest turn neither running nor
      // complete) | 'idle'. Only the newest turn counts: a stopped turn stays `cancelled` for good, so
      // an older one would read as a fresh Stop after every later reply.
      generation() {
        if (all(RUNNING).length) return "running";
        const newest = all(TURN_STATE).at(-1)?.getAttribute("data-talvt-turn-state");
        if (newest === "cancelled") return "cancelled";
        if (newest && newest !== "complete") return "failed";
        const turn = all(TURN).at(-1);
        return turn && !turn.querySelector(REPLY) ? "cancelled" : "idle";
      },
      // Old turns are unmounted in long Conversations, so the id tells a new message apart, not a count.
      newestUserMessage() {
        const bubble = all(USER_MESSAGE).at(-1);
        if (!bubble) return null;
        const id = bubble.closest(MESSAGE_ID)?.getAttribute("data-chatgpt-search-message-ids") ?? null;
        return { id, text: bubble.innerText };
      },
      // The Composer is a ProseMirror editor: insertText goes through its input handling, so ChatGPT
      // sees the text and shows its send button.
      writeComposer(text) {
        const ed = editor();
        if (!ed) return false;
        ed.focus();
        return doc.execCommand("insertText", false, text);
      },
      clearComposer() {
        const ed = editor();
        if (!ed) return;
        ed.focus();
        doc.execCommand("selectAll");
        doc.execCommand("delete");
      },
      // The send button exists only while the Composer has text.
      clickSend() {
        const button = form()?.querySelector(SEND);
        if (!button) return false;
        button.click();
        return true;
      },
      onChange(fn) {
        new win.MutationObserver(fn).observe(doc.documentElement, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["data-talvt-turn-state", "aria-busy"]
        });
        win.setInterval(fn, 1e3);
      },
      // Registered at document-start on window in the capture phase, so it runs before ChatGPT's own
      // listener. Shift+Enter (new line) and Cmd/Ctrl/Alt+Enter are never touched.
      onComposerEnter(fn) {
        win.addEventListener(
          "keydown",
          (event) => {
            if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
            if (event.isComposing || !isComposerTarget(event.target)) return;
            if (!fn()) return;
            event.preventDefault();
            event.stopImmediatePropagation();
          },
          true
        );
      },
      // A click on ChatGPT's send button is a send the script did not route itself.
      onSend(fn) {
        win.addEventListener(
          "submit",
          (event) => {
            if (event.target?.matches?.(FORM)) fn();
          },
          true
        );
      },
      // The panel sits directly above the Composer form. Returns false while there is no form.
      mountAboveComposer(element) {
        const f = form();
        if (!f) return false;
        if (element.nextElementSibling !== f) f.parentElement.insertBefore(element, f);
        return true;
      }
    };
  }

  // --- Queue panel -------------------------------------------------------------
  var css = (c) => `
.cmq-panel{margin:0 0 8px;border-radius:20px;overflow:hidden;font-size:14px;line-height:1.4;color:${c.text};
  background:${c.surface};box-shadow:0 0 0 1px ${c.borderLight},0 2px 8px 0 #0000000a}
.cmq-head{display:flex;align-items:center;gap:4px;padding:6px 6px 2px 16px;font-size:13px;color:${c.textSecondary}}
.cmq-title{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cmq-dot{display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:8px;vertical-align:middle;background:${c.active}}
.cmq-panel[data-status="paused"] .cmq-dot,.cmq-panel[data-status="waiting"] .cmq-dot{background:${c.warning}}
.cmq-notice{padding:8px 16px;font-size:13px;color:${c.textSecondary}}
.cmq-btn{all:unset;cursor:pointer;padding:4px 10px;border-radius:999px;font-size:13px;color:${c.text}}
.cmq-btn:hover,.cmq-icon:hover{background:${c.hover}}
.cmq-btn:focus-visible,.cmq-icon:focus-visible{outline:2px solid ${c.focus}}
.cmq-list{list-style:none;margin:0;padding:0 0 4px;max-height:40vh;overflow:auto}
.cmq-list:empty{display:none}
/* Every row is as tall as its hover buttons and centred on that height, so one-line rows are the
   same height whether or not the buttons are showing. */
.cmq-item{display:flex;align-items:center;gap:10px;min-height:36px;padding:2px 6px 2px 16px;box-sizing:border-box}
.cmq-item+.cmq-item{border-top:1px solid ${c.borderLight}}
.cmq-n{flex:none;width:14px;font-size:12px;line-height:20px;text-align:right;font-variant-numeric:tabular-nums;color:${c.textTertiary}}
.cmq-text{flex:1;min-width:0;line-height:20px;padding:4px 0;white-space:pre-wrap;overflow-wrap:anywhere;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.cmq-actions{flex:none;display:flex;gap:2px;opacity:0;transition:opacity .15s}
.cmq-item:hover .cmq-actions,.cmq-item:focus-within .cmq-actions{opacity:1}
.cmq-icon{all:unset;cursor:pointer;width:28px;height:28px;display:grid;place-items:center;border-radius:8px;color:${c.textSecondary}}
.cmq-icon svg{width:16px;height:16px}
.cmq-edit{flex:1;display:flex;flex-direction:column;gap:6px;padding:4px 0}
.cmq-edit textarea{all:unset;box-sizing:border-box;width:100%;min-height:44px;max-height:30vh;overflow:auto;
  white-space:pre-wrap;padding:8px 10px;border-radius:12px;font:inherit;field-sizing:content;
  background:${c.inputSurface};box-shadow:inset 0 0 0 1px ${c.border}}
.cmq-edit-row{display:flex;align-items:center;gap:4px;font-size:12px;color:${c.textTertiary}}
.cmq-edit-row span{flex:1}`;
  var ICONS = {
    edit: [["path", { d: "M12.5 4.5l3 3L7 16H4v-3z" }]],
    remove: [["path", { d: "M5 5l10 10M15 5L5 15" }]]
  };
  var SVG_NS = "http://www.w3.org/2000/svg";
  function icon(doc, name) {
    const svg = doc.createElementNS(SVG_NS, "svg");
    const attrs = { viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" };
    for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
    for (const [tag, shapeAttrs] of ICONS[name]) {
      const shape = doc.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(shapeAttrs)) shape.setAttribute(k, v);
      svg.append(shape);
    }
    return svg;
  }
  function createPanel({ app: app2, page: page2, strings: t, colors: colors2, doc = document }) {
    const panel2 = doc.createElement("div");
    panel2.className = "cmq-panel";
    let drawnKey = "";
    let styled = false;
    const el = (tag, className, text) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== void 0) node.textContent = text;
      return node;
    };
    const button = (className, label, content, onClick) => {
      const b = el("button", className);
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      if (typeof content === "string") b.textContent = content;
      else b.append(content);
      b.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      });
      return b;
    };
    const statusLine = (view) => {
      const reason = view.reason && t.reasons[view.reason];
      return `${t[view.status]}${reason ? ` (${reason})` : ""} \xB7 ${view.items.length}`;
    };
    const editRow = (text) => {
      const wrap = el("div", "cmq-edit");
      const area = el("textarea");
      area.value = text;
      const save = () => app2.saveEdit(area.value);
      area.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          save();
        } else if (event.key === "Escape") {
          event.preventDefault();
          app2.cancelEdit();
        }
      });
      const row = el("div", "cmq-edit-row");
      row.append(el("span", "", t.editHint), button("cmq-btn", t.cancel, t.cancel, app2.cancelEdit), button("cmq-btn", t.save, t.save, save));
      wrap.append(area, row);
      queueMicrotask(() => {
        area.focus();
        area.setSelectionRange(area.value.length, area.value.length);
      });
      return wrap;
    };
    const draw = (view) => {
      panel2.replaceChildren();
      panel2.dataset.status = view.status;
      if (view.items.length) {
        const head = el("div", "cmq-head");
        const title = el("div", "cmq-title");
        title.append(el("span", "cmq-dot"), statusLine(view));
        const paused = view.status === "paused";
        head.append(
          title,
          button("cmq-btn", paused ? t.resume : t.pause, paused ? t.resume : t.pause, paused ? app2.resume : app2.pause),
          button("cmq-btn", t.clear, t.clear, app2.clear)
        );
        panel2.append(head);
      }
      if (view.off) panel2.append(el("div", "cmq-notice", t.off));
      else if (view.notice) panel2.append(el("div", "cmq-notice", t.notices[view.notice]));
      const list = el("ol", "cmq-list");
      view.items.forEach((text, i) => {
        const li = el("li", "cmq-item");
        li.append(el("span", "cmq-n", String(i + 1)));
        if (view.editing === i) {
          li.append(editRow(text));
        } else {
          const body = el("div", "cmq-text", text);
          body.title = text;
          const actions = el("div", "cmq-actions");
          actions.append(
            button("cmq-icon", t.edit, icon(doc, "edit"), () => app2.startEdit(i)),
            button("cmq-icon", t.remove, icon(doc, "remove"), () => app2.remove(i))
          );
          li.append(body, actions);
        }
        list.append(li);
      });
      panel2.append(list);
    };
    const render = () => {
      const view = app2.view();
      const visible = view.items.length > 0 || !!view.notice || view.off;
      if (!visible) {
        panel2.remove();
        drawnKey = "";
        return;
      }
      if (!styled && doc.head) {
        const style = el("style");
        style.textContent = css(colors2);
        doc.head.append(style);
        styled = true;
      }
      if (!page2.mountAboveComposer(panel2)) return;
      const key = view.editing !== -1 ? `edit:${view.editing}:${view.items[view.editing]}` : JSON.stringify(view);
      if (key === drawnKey) return;
      drawnKey = key;
      draw(view);
    };
    return { render };
  }

  // --- Queue state -------------------------------------------------------------
  var QUEUE_PREFIX = "cmq:queue:";
  var SETTLE_MS = 200;
  var SEND_SIGNAL_MS = 5e3;
  var CONFIRM_MS = 8e3;
  var NOTICE_MS = 4e3;
  var NEW_CHAT = "new";
  var NEW_CHAT_ID_MS = 1e4;
  function conversationKey(pathname) {
    const match = /\/c\/([^/?#]+)/.exec(pathname);
    const id = match ? decodeURIComponent(match[1]) : "";
    return id && !id.startsWith("local-chatgpt") ? id : NEW_CHAT;
  }
  var sameText = (a, b) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
  function createQueueApp({ page: page2, storage, tabId: tabId2 }) {
    let nextItem = 0;
    let dispatch = null;
    let sentAt = null;
    let lastGeneration = page2.generation();
    let notice = null;
    let editingId = null;
    const activeKey = () => conversationKey(page2.pathname());
    let currentKey = activeKey();
    let newChatSentAt = null;
    let newChatMessageId = null;
    let closed = false;
    let focused = false;
    let off = false;
    let shownView = "";
    const listeners = [];
    const seen = new Set();
    const restore = (key) => {
      if (seen.has(key)) return;
      seen.add(key);
      const record = load(key);
      if (record.items.length && !record.dispatcher) pause(key, "reloaded");
    };
    const load = (key) => {
      try {
        const record = JSON.parse(storage.getItem(QUEUE_PREFIX + key));
        if (record && Array.isArray(record.items)) return record;
      } catch {
      }
      return { items: [], paused: false };
    };
    const save = (key, record) => {
      if (record.items.length) storage.setItem(QUEUE_PREFIX + key, JSON.stringify(record));
      else storage.removeItem(QUEUE_PREFIX + key);
    };
    const update = (key, change) => {
      const record = load(key);
      change(record);
      save(key, record);
    };
    const held = new Set();
    const takeDispatch = (key, record) => {
      record.dispatcher = tabId2;
      held.add(key);
    };
    const claim = (key) => {
      if (load(key).items.length) update(key, (record) => takeDispatch(key, record));
    };
    const isDispatcher = (record) => !record.dispatcher || record.dispatcher === tabId2;
    const markEdit = (key, id) => update(key, (record) => {
      if (id) record.editing = { id, tab: tabId2 };
      else if (record.editing?.tab === tabId2) delete record.editing;
    });
    const editOpen = (record) => record.items.some((item) => item.id === record.editing?.id);
    const pause = (key, reason) => update(key, (record) => {
      record.paused = true;
      record.reason = reason;
    });
    const generating = () => {
      if (page2.generation() === "running") {
        sentAt = null;
        return true;
      }
      return sentAt !== null && Date.now() - sentAt < SEND_SIGNAL_MS;
    };
    const sawSend = () => {
      sentAt = Date.now();
      if (activeKey() === NEW_CHAT) newChatSentAt = sentAt;
      setTimeout(refresh, SEND_SIGNAL_MS);
    };
    const showNotice = (name) => {
      notice = name;
      refresh();
      setTimeout(() => {
        if (notice === name) notice = null;
        refresh();
      }, NOTICE_MS);
    };
    const handleEnter = () => {
      if (closed || off) return false;
      if (dispatch?.phase === "writing") return true;
      const key = activeKey();
      const text = (page2.composerText() ?? "").trim();
      if (!generating() && !load(key).items.length) {
        if (text) sawSend();
        return false;
      }
      if (page2.hasAttachments()) {
        showNotice("textOnly");
        return true;
      }
      if (!text) return true;
      page2.clearComposer();
      update(key, (record) => {
        record.items.push({ id: `${tabId2}:${Date.now()}:${nextItem++}`, text });
        takeDispatch(key, record);
      });
      refresh();
      return true;
    };
    const composerBusy = () => !!page2.composerText()?.trim();
    const isWaiting = (record) => record.items.length > 0 && !record.paused && !dispatch && !generating() && composerBusy();
    const startDispatch = () => {
      const key = activeKey();
      const record = load(key);
      const item = record.items[0];
      if (off || !item || record.paused || dispatch || editOpen(record) || !isDispatcher(record)) return;
      if (generating() || isWaiting(record) || page2.composerText() === null) return;
      const current = { key, item, phase: "writing", beforeId: page2.newestUserMessage()?.id };
      dispatch = current;
      const turnOff = () => {
        off = true;
        dispatch = null;
        pause(key, "pageChanged");
        refresh();
      };
      if (!page2.writeComposer(item.text)) return turnOff();
      setTimeout(() => {
        const ours = sameText(page2.composerText() ?? "", item.text);
        const now = load(current.key);
        if (now.paused || now.items[0]?.id !== item.id) {
          dispatch = null;
          if (ours) page2.clearComposer();
          return;
        }
        if (!ours) {
          dispatch = null;
          pause(key, "composerChanged");
          return;
        }
        if (!page2.clickSend()) return turnOff();
        sawSend();
        current.phase = "confirming";
        setTimeout(() => {
          if (dispatch !== current) return;
          dispatch = null;
          pause(key, "notConfirmed");
        }, CONFIRM_MS);
        refresh();
      }, SETTLE_MS);
    };
    const checkConfirmed = () => {
      const message = page2.newestUserMessage();
      if (!message || message.id === dispatch.beforeId || !sameText(message.text, dispatch.item.text)) return;
      const { key, item } = dispatch;
      dispatch = null;
      update(key, (record) => {
        record.items = record.items.filter((i) => i.id !== item.id);
      });
    };
    const watchGenerationEnd = () => {
      const state = page2.generation();
      if (state === lastGeneration) return;
      const was = lastGeneration;
      lastGeneration = state;
      const key = activeKey();
      if (was !== "running" || !load(key).items.length) return;
      if (state === "cancelled") pause(key, "stopped");
      if (state === "failed") pause(key, "failed");
    };
    const adoptNewChatQueue = (key) => {
      const newChat = load(NEW_CHAT);
      if (newChat.items.length) {
        update(key, (record) => {
          record.items.push(...newChat.items);
          record.paused ||= newChat.paused;
          if (newChat.reason) record.reason ??= newChat.reason;
        });
        storage.removeItem(QUEUE_PREFIX + NEW_CHAT);
      }
      if (dispatch?.key === NEW_CHAT) dispatch.key = key;
    };
    const watchConversation = () => {
      const key = activeKey();
      if (key === currentKey) return;
      const left = currentKey;
      currentKey = key;
      if (editingId) markEdit(left, null);
      editingId = null;
      const sameChat = newChatMessageId !== null && page2.newestUserMessage()?.id === newChatMessageId;
      if (left === NEW_CHAT && newChatSentAt !== null && Date.now() - newChatSentAt < NEW_CHAT_ID_MS && sameChat) {
        newChatSentAt = null;
        seen.add(key);
        adoptNewChatQueue(key);
        return;
      }
      if (dispatch?.key === left) {
        dispatch = null;
        pause(left, "leftConversation");
      }
      restore(key);
      if (focused) claim(key);
    };
    function refresh() {
      if (closed) return;
      watchConversation();
      watchGenerationEnd();
      if (dispatch?.phase === "confirming") checkConfirmed();
      if (!dispatch) startDispatch();
      if (currentKey === NEW_CHAT) newChatMessageId = page2.newestUserMessage()?.id ?? null;
      const view = getView();
      const shown = JSON.stringify(view);
      if (shown === shownView) return;
      shownView = shown;
      listeners.forEach((fn) => fn(view));
    }
    function getView() {
      const record = load(activeKey());
      const waiting = !record.paused && isWaiting(record);
      return {
        items: record.items.map((item) => item.text),
        status: record.paused ? "paused" : waiting ? "waiting" : "queued",
        reason: record.paused ? record.reason : waiting ? "composerNotEmpty" : void 0,
        notice,
        editing: record.items.findIndex((item) => item.id === editingId),
        off
      };
    }
    restore(currentKey);
    page2.onComposerEnter(handleEnter);
    page2.onChange(refresh);
    page2.onSend(() => {
      if (dispatch?.phase !== "writing") sawSend();
    });
    storage.subscribe(refresh);
    return {
      view: getView,
      subscribe(fn) {
        listeners.push(fn);
      },
      startEdit(index) {
        editingId = load(activeKey()).items[index]?.id ?? null;
        markEdit(activeKey(), editingId);
        refresh();
      },
      saveEdit(text) {
        const id = editingId;
        editingId = null;
        update(activeKey(), (record) => {
          const item = record.items.find((i) => i.id === id);
          if (item && text.trim()) item.text = text.trim();
          else record.items = record.items.filter((i) => i.id !== id);
          if (record.editing?.tab === tabId2) delete record.editing;
        });
        refresh();
      },
      cancelEdit() {
        editingId = null;
        markEdit(activeKey(), null);
        refresh();
      },
      remove(index) {
        update(activeKey(), (record) => record.items.splice(index, 1));
        refresh();
      },
      clear() {
        editingId = null;
        update(activeKey(), (record) => {
          record.items = [];
        });
        refresh();
      },
      pause() {
        pause(activeKey(), "user");
        refresh();
      },
      resume() {
        const key = activeKey();
        update(key, (record) => {
          record.paused = false;
          delete record.reason;
          takeDispatch(key, record);
        });
        refresh();
      },
      focus() {
        focused = true;
        claim(activeKey());
        refresh();
      },
      blur() {
        focused = false;
      },
      // The tab is going away: hand every Queue it Dispatches over to whichever tab shows it next.
      close() {
        closed = true;
        if (editingId) markEdit(currentKey, null);
        for (const key of held) {
          if (load(key).dispatcher === tabId2) update(key, (record) => delete record.dispatcher);
        }
      }
    };
  }

  // --- UI text -----------------------------------------------------------------
  var en = {
    queued: "Queued",
    paused: "Paused",
    waiting: "Waiting",
    reasons: {
      composerNotEmpty: "continues when the message box is empty",
      user: "",
      stopped: "reply was stopped",
      failed: "reply ended with an error",
      composerChanged: "the message box changed while sending",
      notConfirmed: "could not confirm the last message was sent",
      leftConversation: "left the chat while sending",
      reloaded: "page was reloaded",
      pageChanged: "ChatGPT\u2019s page has changed"
    },
    pause: "Pause",
    resume: "Resume",
    clear: "Clear all",
    edit: "Edit",
    remove: "Delete",
    save: "Save",
    cancel: "Cancel",
    editHint: "Enter saves \xB7 Shift+Enter new line \xB7 Esc cancels",
    notices: {
      textOnly: "The queue holds text only. Remove the attachment or wait for the reply."
    },
    off: "Message queue turned itself off: ChatGPT\u2019s page has changed. Enter works as usual."
  };
  var tr = {
    queued: "S\u0131rada",
    paused: "Duraklat\u0131ld\u0131",
    waiting: "Bekliyor",
    reasons: {
      composerNotEmpty: "mesaj kutusu bo\u015Fal\u0131nca devam edecek",
      user: "",
      stopped: "yan\u0131t durduruldu",
      failed: "yan\u0131t hatayla bitti",
      composerChanged: "g\xF6nderirken mesaj kutusu de\u011Fi\u015Fti",
      notConfirmed: "son mesaj\u0131n gitti\u011Fi do\u011Frulanamad\u0131",
      leftConversation: "g\xF6nderirken sohbetten \xE7\u0131k\u0131ld\u0131",
      reloaded: "sayfa yeniden y\xFCklendi",
      pageChanged: "ChatGPT sayfas\u0131 de\u011Fi\u015Fmi\u015F"
    },
    pause: "Duraklat",
    resume: "Devam et",
    clear: "Hepsini temizle",
    edit: "D\xFCzenle",
    remove: "Sil",
    save: "Kaydet",
    cancel: "Vazge\xE7",
    editHint: "Enter kaydeder \xB7 Shift+Enter yeni sat\u0131r \xB7 Esc vazge\xE7er",
    notices: {
      textOnly: "S\u0131ra yaln\u0131zca metin tutar. Eki kald\u0131r\u0131n ya da yan\u0131t\u0131 bekleyin."
    },
    off: "Mesaj s\u0131ras\u0131 kendini kapatt\u0131: ChatGPT sayfas\u0131 de\u011Fi\u015Fmi\u015F. Enter her zamanki gibi \xE7al\u0131\u015F\u0131r."
  };
  // The page language (<html lang>) picks the table; English is the fallback.
  var STRINGS = { en, tr };
  var stringsFor = (language = "") => STRINGS[language.toLowerCase().startsWith("tr") ? "tr" : "en"];

  // --- Startup -----------------------------------------------------------------
  function browserStorage() {
    const memory = new Map();
    const attempt = (fn, fallback) => {
      try {
        return fn();
      } catch {
        return fallback();
      }
    };
    return {
      getItem: (key) => attempt(() => localStorage.getItem(key), () => memory.get(key) ?? null),
      setItem: (key, value) => attempt(() => localStorage.setItem(key, value), () => memory.set(key, value)),
      removeItem: (key) => attempt(() => localStorage.removeItem(key), () => memory.delete(key)),
      // Fires for writes from other tabs only.
      subscribe: (fn) => window.addEventListener("storage", (event) => {
        if (event.key === null || event.key.startsWith("cmq:")) fn();
      })
    };
  }
  var tabId = crypto.randomUUID();
  var page = createChatGPTAdapter(window);
  var app = createQueueApp({ page, storage: browserStorage(), tabId });
  var panel = createPanel({ app, page, strings: stringsFor(document.documentElement.lang || navigator.language), colors });
  app.subscribe(panel.render);
  page.onChange(panel.render);
  window.addEventListener("focus", app.focus);
  window.addEventListener("blur", app.blur);
  window.addEventListener("pagehide", app.close);
  if (document.hasFocus()) app.focus();
})();
