# userscripts

Small userscripts that add missing one-click actions to sites I use every day. Each script is a single file with no dependencies. Its UI text follows the page language (English or Turkish).

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Click a script's **Install** link below. Tampermonkey opens its install screen.
3. Updates arrive automatically through Tampermonkey's update check.

## YouTube

| Script | What it does | Install |
| --- | --- | --- |
| YouTube — Not Interested | Send YouTube's "Not interested" and "I don't like the video" feedback in one click, without opening the menu. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-not-interested.user.js) |
| YouTube — Playlist Remove | Show YouTube's native remove-from-playlist action as a one-click button next to each video in your playlists. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-playlist-remove.user.js) |
| YouTube — Screenshot | One-click capture of the current video frame at its decoded resolution, to the clipboard or as a PNG download. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-screenshot.user.js) |
| YouTube — Subtitle Download | Choose any available subtitle track of a YouTube video and download it as SRT. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-subtitle-download.user.js) |

## ChatGPT

| Script | What it does | Install |
| --- | --- | --- |
| ChatGPT — Message Queue | Lines up messages while a reply is being written and sends them one by one. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/chatgpt/chatgpt-message-queue.user.js) |

## Gemini

| Script | What it does | Install |
| --- | --- | --- |
| Gemini — Best Model Default | Start every new Gemini chat with the best model you have access to, at its highest thinking level. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-best-model-default.user.js) |
| Gemini — Chat Delete | Delete a Gemini chat from the sidebar or the top bar in one click, without the menu or the confirmation dialog. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-chat-delete.user.js) |
| Gemini — Message Queue | Line up messages in Gemini with Enter while an answer is being written and send them one by one. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-message-queue.user.js) |
| Gemini — Response Model | Show under every Gemini answer which model actually wrote it and how many sources it used. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-response-model.user.js) |
| Gemini — Usage Limits | Show how much of your Gemini usage limits is used next to your plan name, without opening the usage page. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/gemini/gemini-usage-limits.user.js) |

## Moving from earlier copies

These scripts used other names and namespaces before this repository existed. Tampermonkey treats the new versions as separate scripts, so after installing them, delete the old ones from the Tampermonkey dashboard:

- YouTube — Tek Tıkla İlgilenmiyorum
- YouTube Playlist Remove Button
- YouTube — Screenshot (namespace `local.youtube.screenshot`)
- YouTube — Download Subtitles
- ChatGPT Message Queue

## Contributing

Agents and humans follow [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
