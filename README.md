# Topic to Video

Type a topic, and the app researches it, writes a ~60-second script, finds free
(Creative Commons / free-stock) images, records narration and renders a
1080p MP4 with burned-in captions, ready to upload to YouTube. A matching
`.srt` subtitle file and a suggested video description are produced alongside.

Everything runs locally. No API keys are required — there is no npm dependency
either.

## Documentation

- [Getting started](docs/getting-started.md) — install, run and make your first video
- [Settings reference](docs/settings.md) — every option and what it changes
- [How it works](docs/how-it-works.md) — pipeline, render details and HTTP API
- [Troubleshooting](docs/troubleshooting.md) — common problems and fixes

## Requirements

- Node.js 20 or newer
- `bash`, `curl`, `tar`, `python3` + `pip` (for the voice)
- ~200 MB of disk for the tools and voice model

## Setup

```bash
npm run setup
```

That installs, into `$HOME` (no root needed, and it skips anything already
present):

- static `ffmpeg` / `ffprobe` binaries
- `piper-tts` and three free offline voices (Amy, Ryan, Alba)
- the Roboto Bold font used for captions

On a fresh machine, make sure `$HOME/.local/bin` is on your `PATH` (or call the
binaries by full path) so the app can find `ffmpeg` and `piper`.

## Run

```bash
npm start
```

Then open <http://localhost:3000>, type a topic and press **Create video**.
Progress streams to the page (research → script → images → narration → render);
a 60-second 1080p video takes roughly 1–2 minutes to render on a laptop.

Generated projects land in `data/projects/<id>/` with `project.json`,
`video.mp4`, `subtitles.srt` and the scene assets. To start clean, delete that
folder — everything in it is regenerated.

## Settings

The **Settings** button in the top-right corner saves preferences to
`data/settings.json` (git-ignored):

- **Images & video** — choose the source (Auto, Pexels, Unsplash, Openverse/Flickr,
  Wikimedia Commons, Lorem Picsum) and whether scenes use photos, video clips, or
  both. Video clips come from Pexels, so they need a free Pexels API key pasted into
  Settings (or `PEXELS_API_KEY` in `.env`). Saved keys are never sent back to the
  browser; the page only reports whether one is set.
- **Voice** — pick a voice (Amy, Ryan, Alba — all free and offline), set speaking
  speed from 0.7× to 1.4×, and choose whether narration is recorded by default.
  Voices that are not installed show as unavailable until `npm run setup` fetches them.
- **Output** — default length, default quality, aspect ratio (16:9 widescreen,
  9:16 vertical for Shorts/Reels/TikTok, or 1:1 square), and whether captions are
  burned into the video (the `.srt` is still produced either way).
- **Style** — visual grade (Natural, Cinematic, Vibrant, Dark & moody, Warm — the
  choice also leans the photo search toward that look), camera motion (Ken Burns
  alternating, slow zoom in, slow zoom out, or still), caption style (bold outline,
  solid box, minimal, accent colour), caption position (bottom, center, top, with
  taller safe-zone margins on vertical frames), and frame rate (24 or 30 fps).
- **Logo** — upload a PNG, JPEG or WebP (a transparent PNG looks best) and it is
  drawn in the top-right corner of every scene at render time. The height slider
  sets it between 6% and 18% of the frame. The file is stored in
  `data/branding/`, so you can swap or remove it at any time and re-render an
  existing project to apply the change.

Saving updates the defaults on the main screen; every new video uses them. The
aspect ratio can also be picked per video with the **Aspect** chips next to the
topic box.

## Optional keys

Image search uses keyless Creative Commons sources (Openverse/Flickr, Wikimedia
Commons, Lorem Picsum) and falls back to generated gradient cards if nothing
matches. Free stock-photo keys give more relevant results:

```bash
cp .env.example .env   # then fill in the keys you have
```

- `PEXELS_API_KEY` — <https://www.pexels.com/api/> (free, 200 req/hour)
- `UNSPLASH_ACCESS_KEY` — <https://unsplash.com/developers> (50 req/hour)

`npm start` loads `.env` automatically.

## Project layout

```
server/index.js     HTTP server, API routes, SSE progress, project storage
server/topic.js     Wikipedia research and article selection
server/script.js    script/scene writing, captions, timing
server/images.js    image search providers, filtering and disk cache
server/voice.js     Piper narration and duration probing
server/render.js    per-scene ffmpeg clips, logo overlay and final mux
server/captions.js  .ass caption files (burned into the video)
public/             single-page UI
```

## Editing a video

After a render, each scene card in the UI lets you rewrite the caption and
narration (which re-records that scene's audio), or re-roll its image. The video
is marked stale and re-renders on demand. The `.srt` download always matches the
current scene timings.
