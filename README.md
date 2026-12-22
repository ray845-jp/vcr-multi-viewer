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
