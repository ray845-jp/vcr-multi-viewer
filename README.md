# VCR Multi Viewer

YouTube / Twitch VOD multi-viewer with manually calibrated timeline offsets.

## Development
```bash
npm install
npm run dev
```

## GitHub Pages
The included GitHub Actions workflow builds and deploys the app on pushes to `main`.
In repository Settings → Pages, set Build and deployment → Source to **GitHub Actions**.

## Notes
- YouTube and Twitch embeds are subject to each platform's playback and embedding restrictions.
- Twitch embeds require the published site hostname as the `parent` parameter.
- Sync is based on manually calibrated offsets; it does not infer real-world broadcast timestamps.
## YouTube archive chat replay
YouTube only officially supports iframe chat embeds during live streams. For
archived streams, download the chat data for the matching video (not the video
itself) with yt-dlp:

```sh
yt-dlp --skip-download --write-subs --sub-langs live_chat "https://www.youtube.com/watch?v=VIDEO_ID"
```

Select that video's Comments button and import the resulting `.live_chat.json`.
Messages follow that video's playback position, including after seek/pause.
The imported data is stored locally in IndexedDB, by video ID. No chat data is
uploaded to this website. Chat download requires a video with accessible replay;
availability depends on YouTube and yt-dlp. Twitch replay remains available via
the official video link rather than an embedded replay.

The viewer also preserves registered URLs, offsets, mute/volume, last playback
positions and chat panel selection in localStorage. Browser storage is specific
to the site origin and browser profile.

## Named archive collections
Open 保存一覧 in the top bar, enter a name and save the current view. Collections
store URLs, order, titles, offsets, playback positions, volume/mute and chat panel
selection. Recall replaces the current view with a fresh set of player instances.
Saved collections are explicit snapshots; use 上書き to save later changes.
Collections are kept separately in localStorage in the same browser/profile.
Chat caches remain keyed by the platform/video ID, not collection or player ID,
so recalling or deleting a collection does not trigger a new download of cached chat.
If the browser cache is missing, the existing local helper can reuse its disk cache.

## Archive controls and membership
Creator names are filled from available YouTube player metadata or the local
helper's metadata endpoint (yt-dlp, no video download). Existing manual names
are preserved. Update and restart the helper to enable metadata lookup. Names
can always be edited in the video header. Use ← to move a video one position
earlier without changing its sync offset or cache key. The 動画管理 menu
requires confirmation before removing a video. Saved collections are unchanged.
Members-only videos remain subject to YouTube/Twitch login and embed permissions.
Sign in on the official site and allow third-party cookies for the viewer if
needed; use the official-site link when embedding is unavailable. No credentials
or cookies are collected by the viewer or helper.

## Chat emoji
Standard :shortcode: emojis are converted to Unicode. YouTube custom emote
images and Twitch native emote fragments are retained and displayed when available.
YouTube author handles omit the leading @ in the display only. Existing browser
caches are reused; the updated helper can reparse original disk-cached YouTube
JSON without downloading again. Old flattened Twitch caches cannot recover
emote IDs; import the original TwitchDownloader JSON if needed. Unavailable
images and unknown codes fall back to text.

## Experimental per-video audio panning
See [audio-extension/README.md](audio-extension/README.md) for Chrome/Edge setup and limitations.

## Local video archives (Chrome / Edge)
Use **＋ ローカル動画**, choose a folder containing a supported video (MP4 or
WebM recommended) and its matching yt-dlp chat replay file:
```
archive.mp4
archive.live_chat.json
archive.info.json  (optional creator metadata)
```
Only download content you are authorized to save. Local files are read using
browser file handles, not uploaded or copied into browser storage. Local
archives can be combined with online archives and use existing manual sync,
play/pause, seek, volume, chat replay, audio pan and named collections.
The browser stores read-only directory handles in IndexedDB. On recall, it may
ask you to allow access again. Keep the file names and folder location unchanged.
The helper is not required for local playback or local chat. The feature does
not download videos, bypass platform access restrictions or manage credentials.
