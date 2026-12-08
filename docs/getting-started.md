# Getting started

Reelforge (the project folder is `topic-to-video`) turns a topic into a finished,
YouTube-ready video: it researches the topic, writes a ~60-second script, finds
free images or clips, records narration and renders an MP4 with burned-in
captions.

Everything runs on your machine. There is no npm dependency and no account is
required to make a video.

## Requirements

- Node.js 20 or newer
- `bash`, `curl`, `tar`, `python3` + `pip` (for the offline voice)
- About 200 MB of free disk for the tools and voices

## 1. Install the render tools

```bash
npm run setup
```

This installs, into `$HOME` and without root, skipping anything already there:

| Tool | What it is for |
| --- | --- |
| `ffmpeg` / `ffprobe` | cutting clips, applying the look, muxing the video |
| `piper-tts` | offline neural text-to-speech |
| Amy, Ryan and Alba voices | the three narration voices offered in Settings |
| Roboto Bold | the font used for burned-in captions |

On a fresh machine make sure `$HOME/.local/bin` is on your `PATH` so the app can
find `ffmpeg` and `piper`.

## 2. Start the app

```bash
npm start
```

`npm start` loads `.env` if one exists, but a key is not needed to start. Open
<http://localhost:3000>.

## 3. Make a video

1. Type a topic in the box, for example `how the water cycle works`.
2. Optionally pick an aspect ratio with the **16:9 / 9:16 / 1:1** chips.
3. Press **Create video**.

Progress streams into the page: research → script → media → narration → render.
A 60-second 1080p video usually finishes in one to two minutes.

When it is done you get:

- the MP4, with captions burned in (if enabled)
- a `.srt` subtitle file that matches the current scene timings
- a suggested YouTube description

## 4. Tweak and re-render

Every scene card can be edited after the first render:

- rewrite the caption or narration — narration is re-recorded for that scene only
- re-roll the scene image or clip, optionally with a new search phrase

Edits mark the video as stale; press **Render** to apply them. Settings changes
(style, logo, captions, frame rate) are applied to existing projects at render
time too, so you can restyle an old project without regenerating it.

## Optional: better image results

Image search works with keyless Creative Commons sources, but free stock keys
give far more relevant photos:

```bash
cp .env.example .env
```

- `PEXELS_API_KEY` — <https://www.pexels.com/api/> (free, 200 requests/hour)
- `UNSPLASH_ACCESS_KEY` — <https://unsplash.com/developers> (50 requests/hour)

You can also paste the keys into **Settings** in the app. Saved keys win over
`.env`, are stored server-side only, and are never sent back to the browser.

## Where files go

```
data/settings.json           saved preferences (kept out of git)
data/branding/               uploaded logo
data/cache/images/           image search cache
data/projects/<id>/          project.json, video.mp4, subtitles, scene media
```

Deleting a project folder is safe — everything in it is regenerated. See
[settings.md](settings.md) for every option and [how-it-works.md](how-it-works.md)
for the internals.
