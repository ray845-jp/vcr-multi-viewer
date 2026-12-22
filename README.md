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