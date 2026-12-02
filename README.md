# userscripts

Small userscripts that add missing one-click actions to sites I use every day. Each script is a single file with no dependencies. Its UI text follows the page language (English or Turkish).

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Click a script's **Install** link below. Tampermonkey opens its install screen.
3. Updates arrive automatically through Tampermonkey's update check.

## YouTube

| Script | What it does | Install |
| --- | --- | --- |
| YouTube — Not Interested | Sends "Not interested" and "I don't like the video" feedback in one click, without opening the menu. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-not-interested.user.js) |
| YouTube — Playlist Remove | Shows YouTube's native remove-from-playlist action as a one-click button next to each video in your playlists. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-playlist-remove.user.js) |
| YouTube — Screenshot | Captures the current video frame at its decoded resolution, to the clipboard or as a PNG download. Right-click the button to choose the mode. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-screenshot.user.js) |
| YouTube — Subtitle Download | Downloads any available subtitle track of a video as an SRT file. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/youtube/youtube-subtitle-download.user.js) |

## ChatGPT

| Script | What it does | Install |
| --- | --- | --- |
| ChatGPT — Message Queue | Lines up messages while a reply is being written and sends them one by one. | [Install](https://raw.githubusercontent.com/gokhancvs/userscripts/main/chatgpt/chatgpt-message-queue.user.js) |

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
