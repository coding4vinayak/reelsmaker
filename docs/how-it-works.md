# How it works

## Pipeline

A video is built in five stages, each reporting progress to the browser over
Server-Sent Events:

1. **Research** — `server/topic.js` queries Wikipedia, picks the most relevant
   article and extracts the facts the script is written from.
2. **Script** — `server/script.js` writes a ~60-second script, splits it into
   scenes, and derives a short caption and an image search phrase per scene.
   Scene durations follow the narration length.
3. **Media** — `server/images.js` searches the selected provider for each scene,
   downloads the winner into the project folder and caches it in
   `data/cache/images/`. Results are filtered by size and orientation for the
   chosen aspect. If nothing fits, a gradient card is generated instead.
4. **Narration** — `server/voice.js` runs Piper for each scene and probes the
   audio duration, which sets the scene length.
5. **Render** — `server/render.js` turns every scene into a clip and stitches
   them together.

## Render details

Each scene becomes an intermediate clip:

- the image is scaled and cropped to the frame size for the project's aspect
  ratio and quality
- the chosen visual grade is applied with ffmpeg's `eq` / `colorbalance` /
  `curves` filters
- camera motion is added with `zoompan` (Ken Burns in, out, or alternating), or
  skipped for **Still**
- the burned-in caption comes from a `.ass` file built by `server/captions.js`,
  so styling and positioning are done by libass rather than ffmpeg text filters
- the logo overlay is applied last, scaled to the chosen height in the top-right
  corner

Clips are then concatenated, audio is muxed, and the final `video.mp4` is written
with the project. `ffprobe` verifies the result.

The caption font is Roboto Bold from `$HOME/.local/share/fonts`. The static
ffmpeg build used by `npm run setup` has libass but no `drawtext`, which is why
captions go through `.ass` files.

## Data flow

```
data/settings.json         preferences (providers, keys, voice, output, logo, style)
data/branding/             uploaded logo file
data/cache/images/         downloaded media cache, keyed by search phrase
data/projects/<id>/        project.json + scene media + video.mp4 + subtitles
```

`project.json` is the source of truth for a project: topic, research, scenes,
voice, aspect, status and the last render. Projects are reloaded from disk when
the server restarts.

## HTTP API

All routes are local to the app; there is no authentication because it is meant
to be run on your own machine.

| Route | Purpose |
| --- | --- |
| `GET /api/health` | readiness probe |
| `GET` / `POST /api/settings` | read public settings, save a patch |
| `POST` / `DELETE /api/logo` | upload or remove the logo |
| `GET /logo` | serve the current logo |
| `POST /api/generate` | create a project and run the pipeline |
| `POST /api/render` | (re-)render an existing project |
| `GET /api/projects` | list recent projects |
| `GET /api/projects/:id` | one project |
| `GET /api/projects/:id/events` | SSE progress stream |
| `PATCH /api/projects/:id/scenes/:n` | edit caption/narration (re-records that scene) |
| `POST /api/projects/:id/scenes/:n/image` | re-roll a scene's media |
| `GET /api/projects/:id/subtitles.srt` | download the `.srt` |
| `GET /files/:id/*` | serve generated media and the MP4 |

## Source layout

```
server/index.js     HTTP server, routes, project storage, SSE
server/topic.js     Wikipedia research
server/script.js    script, scenes, captions, timing
server/images.js    providers, filtering, cache, gradient fallback
server/voice.js     Piper narration and duration probing
server/render.js    ffmpeg clips, grades, motion, logo, final mux
server/captions.js  .ass subtitle files
server/settings.js  defaults, validation, key masking
public/             single-page UI (vanilla HTML/CSS/JS, no build step)
scripts/setup.sh    installs ffmpeg, piper, voices and the caption font
```

There are no runtime dependencies: the server uses only the Node standard
library, and the UI is plain HTML, CSS and JavaScript.
