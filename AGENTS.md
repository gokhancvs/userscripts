# userscripts

Personal userscripts for Tampermonkey. AI agents write and maintain all code in this repository.

## Layout

- Each script is one self-contained file at `<site>/<site>-<feature>.user.js`: `youtube/youtube-screenshot.user.js`, `chatgpt/chatgpt-message-queue.user.js`.
- `<site>` is a lowercase slug of the site name, written out in full (`youtube`, not `yt`). `<feature>` is kebab-case and names what the script does, not its UI element (`screenshot`, not `screenshot-btn`). The file name is also the script's **slug**: it is the commit scope and appears in the README and the update URLs.
- A new site gets its own folder named after its slug.
- Scripts are plain browser JavaScript with no dependencies and no build step. The file in the repo is what users install.
- `README.md` is the single index: one table per site, one row per script.

## Language

- English for code, comments, metadata, docs, commit messages and branch names.
- UI text shown to the user lives in one `STRINGS` table per script with `en` and `tr` entries. The page language picks the table, and English is the fallback:

  ```js
  // UI text. The page language (<html lang>) picks the table; English is the fallback.
  const STRINGS = { en: { /* ... */ }, tr: { /* ... */ } };
  const pageLanguage = (document.documentElement.lang || navigator.language || '').toLowerCase();
  const t = STRINGS[pageLanguage.startsWith('tr') ? 'tr' : 'en'];
  ```

  A script running at `document-start` reads the language lazily, because `<html lang>` may not be set yet (see `youtube-subtitle-download`).
- A script that shows no text of its own (for example one that reuses the site's own labels) needs no `STRINGS` table.
- **Match data** is text the script compares against the site, such as a YouTube label or an API response. It stays exactly as the site writes it, in any language, with a `// Match data, not UI text: ...` comment.

## Look

A script's UI must match the site's own UI completely, so that it looks like a part of the site (see `youtube-subtitle-download`).

- Copy the classes of the closest native element instead of restyling one, so size, hover, focus and theme changes come from the site.
- Use the site's own icons and its CSS variables for colours. Do not draw icons or pick colours that the site already has.
- Write CSS only for what the site has no style for, such as placement.
- Compare the result with the native elements next to it in a screenshot, at rest and hovered.

## Header

Every script starts with this block, in this order:

```js
// ==UserScript==
// @name         <Site> — <Feature In Title Case>
// @namespace    https://github.com/gokhancvs/userscripts
// @version      1.0.0
// @description  <One English sentence: what the user gets.>
// @author       gokhancvs
// @license      MIT
// @match        <URL pattern>
// @run-at       <document-start | document-idle>
// @grant        none
// @noframes
// @updateURL    https://raw.githubusercontent.com/gokhancvs/userscripts/main/<site>/<slug>.user.js
// @downloadURL  https://raw.githubusercontent.com/gokhancvs/userscripts/main/<site>/<slug>.user.js
// ==/UserScript==
```

- Keys a script needs beyond this block, such as `@sandbox`, `@icon` or `@require`, go after `@grant`.
- Tampermonkey identifies an installed script by `@name` + `@namespace`. Renaming either one installs a second copy instead of updating the first, so keep both stable once published.
- `@version` follows SemVer per script: patch for fixes, minor for new behaviour, major for breaking changes. Tampermonkey only pulls an update when `@version` increases. Git tags are not used.

## Changing or adding a script

1. Edit the script. Build DOM with `createElement`, `textContent` and `setAttribute`, and keep observers, listeners and timers narrow and event-driven. New scripts guard against double installation with a `window` flag and expose a teardown that removes everything they added (see `youtube-screenshot`).
2. Bump `@version`.
3. Update the script's `README.md` row whenever its name, description or install URL changes, or when the script is new.
4. Run `node --check <file>` on every changed script.
5. Test it live in the browser (see [Live testing](#live-testing)) for any change in behaviour.
6. Commit with Conventional Commits, with the slug as scope: `fix(youtube-screenshot): keep the tooltip inside the player`. Name branches with Conventional Branch: `feat/youtube-screenshot-shortcut`.

The work is done when every changed script passes `node --check`, its version is bumped, the README matches the headers, and the live test passed or you have told the user which parts could not be tested.

## Site notes

### YouTube

- YouTube enforces Trusted Types, so `innerHTML` and `eval` throw.
- YouTube is a single-page app. Re-run placement on `yt-navigate-finish` and `yt-player-updated`, and observe the smallest container that is rebuilt (for example `.ytp-right-controls`), not `document`.
- Player control bar:
  - Native buttons get their tooltip from per-button listeners, so an added `ytp-button` gets none. Draw one with the player's own classes (`ytp-tooltip ytp-bottom` > `ytp-tooltip-text-wrapper` > `ytp-tooltip-bottom-text` > `ytp-tooltip-text`), and leave off `aria-hidden="true"`, which YouTube's CSS fades out.
  - Popups reuse `ytp-popup` > `ytp-popup-content` > `ytp-panel` > `ytp-panel-menu` > `ytp-menuitem`, appended to `#movie_player`. Give them `data-layer="6"` plus the z-index of `.ytp-settings-menu`, otherwise the video covers them. `.ytp-panel` is absolutely positioned, so set the popup's width and height from the menu's size. For `role="menuitemradio"` items with `aria-checked="true"`, YouTube draws the check mark itself.
  - In a narrow player YouTube folds the right controls behind an expand button, and an added button folds with them. The miniplayer shows no control bar at all.
- Toasts go to `document.fullscreenElement || document.body`. A fixed element under `body` is hidden while another element is fullscreen.

### Gemini

- Class names are generated, so never hard-code them. To match the look, copy `className` from a native element at run time. Icons are names in Gemini's icon font (`delete`, `more_vert`), written as the text of a copied icon `span`. Colours are `--lumi-sys-color--*` variables (`error` for destructive actions, `on-surface-variant` for secondary text).
- Select by `data-test-id` (`bard-mode-menu-button`, `bard-mode-option-<model id>`, `prompt-input`) and by role.
- Gemini saves the last thinking level to the account (`lastSelectedThinkingLevelOnWeb`) but restores it only when the experiment flag `45805877` (`enableStickyThinking`) is on. Flags arrive as a JSON string in `window.WIZ_global_data.TSDtV` and are read once at startup, so change them at `document-start`.
- The nearest `selection` prop above the model button in the React tree holds `models` (weakest first, without models that need another plan), `activeModel.thinkingOptions` (lowest first, none for Auto, one in Task mode), `effectiveActiveThinkingLevel` and `selectModel(id, { thinkingLevel })`.
- Each chat remembers its own model, and opening one also changes the model of the next new chat. Put the user's model back after testing.
- An answer's Relay record (turn record > `response`) holds its sources. Cited pages are the `searchResult` records at varying depths below `selectedParsedResponse`, repeated per citation. Pages read while thinking are `modelResponses` > `thoughts` > `thoughtSteps` > `webpageMetadata`.
- The top bar of an open chat holds `conversation-actions-menu-icon-button`. It appears only after the first answer. Gemini keeps the bar itself on the new chat page and removes only its own buttons, so remove yours when the three dots go. The first click replaces that button and puts it in a `display: contents` wrapper, so look it up again after opening its menu.
- Answers do not carry the usage limits, and the chat page has no query for the percentages. `/usage` has them in its HTML: join the `chunk`s of the `script[data-bg3-relay-preload]` events by `id`, then read `getUsageInfo.pools` (`GXU_FIVE_HOURLY`, `GXU_WEEKLY`; `percentageUsed` is 0 to 1). The page is about 1 MB, so fetch it after an answer, not on a timer.
- The prompt box is a Lexical editor (`__lexicalEditor` on `prompt-input`). Gemini notices `setEditorState` with a delay, and its send button sends what it noticed last. `send-button` exists only while Gemini sees text or an attachment, so empty the box, wait until the button is gone, write, and wait until it is back.
- `stop-button` exists while an answer is being written. A finished answer has a `[role="toolbar"]`; a stopped or failed one does not. In Task mode `send-button` stays next to `stop-button`, because Gemini queues messages there itself.
- A new chat gets its path within a second, and a chat stopped before its first answer gets another one with the next message. Both are `replace` navigations; opening another chat is a `push`.
- Gemini refuses to load in an iframe. To test a `document-start` build, open `/app` with `window.open` from a real click in another Gemini tab, and run the build against the new window while it is still loading.
- Switching chats sometimes rebuilds the composer and sometimes keeps it, so also listen to `navigation`'s `currententrychange`.

## Live testing

- Use a browser where Tampermonkey is installed. Tell the user which videos or pages you open, since they enter the account's watch history, and close the tabs you opened when you finish.
- Wait for `document.readyState === 'complete'` and for the element you need before injecting, because navigation tools return early.
- Inject a test build through a Trusted Types policy:

  ```js
  window.__ttp ||= trustedTypes.createPolicy('harness' + Date.now(), { createScript: s => s });
  (0, eval)(__ttp.createScript(code));
  ```

  To reuse a large build across reloads, store it once with `localStorage.setItem(key, String(function () { /* script */ }))`, and eval it from there after each reload. Delete those keys when you finish, because this is the user's real profile.
- Fetching code from `http://127.0.0.1` or `localhost` hangs the tab (Local Network Access), so pass code inline.
- An injected build and the installed copy both run. Ask the user to disable the installed copy while you test, call the script's teardown before re-injecting, and confirm that exactly one instance of each added element exists.
- Clipboard writes need a real user gesture, so click the button with the automation's click action. Verify the system clipboard on macOS:

  ```sh
  osascript -e 'clipboard info'
  ```

  To check the image size, write `«class PNGf»` to a file and read it with `sips -g pixelWidth -g pixelHeight`.
- Ask the user before any test download, then move the file to the Trash once it is verified.
- Automation cannot enter fullscreen. Ask the user to press `f`, then inspect.
- Simulate DRM or an unloaded video by overriding `mediaKeys` or `readyState` on the `<video>` instance with `Object.defineProperty`, and delete the overrides afterwards.
- To hand a script to the user for installing, copy it as UTF-8: `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pbcopy < file`. Without the locale, `pbcopy` garbles every non-ASCII character.
