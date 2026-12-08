# Troubleshooting

## `ffmpeg: command not found` or the render fails immediately

`npm run setup` installs the binaries into `$HOME/.local/bin`, which may not be
on your `PATH`. Check both:

```bash
"$HOME/.local/bin/ffmpeg" -version
which ffmpeg piper
```

Add the folder to your shell profile if it is missing:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

## Narration is silent or the voice is marked unavailable

The voice model was not downloaded. Run `npm run setup` again — it fetches
`en_US-amy-medium`, `en_US-ryan-medium` and `en_GB-alba-medium` into
`$HOME/.local/share/piper`, and skips any that already exist. Models are about
60 MB each.

You can also switch narration off in Settings; the video still renders with
evenly spaced scenes.

## Captions are missing from the video

- Check that **Captions** is on in Settings → Output (the `.srt` is produced
  either way, so a missing `.srt` is a different problem).
- The caption font must be installed: `$HOME/.local/share/fonts/Roboto-Bold.ttf`.
  `npm run setup` downloads it. Without the font, libass falls back or drops the
  text.

## Image search returns irrelevant photos

Keyless sources match keywords literally. A free Pexels or Unsplash key (see
[getting-started.md](getting-started.md)) improves results a lot. You can also
re-roll an individual scene with a more specific phrase from the scene card.

## Video clips never appear

Video clips come from Pexels only. Set **Media** to *Photos + video clips* or
*Video clips only* **and** add a Pexels API key; without a key the app stays on
photos.

## The video is longer than the length I chose

Silent videos (narration off) have no audio to size scenes from, so each scene
gets at least 6 seconds. A short "15 s" silent project therefore renders longer
than 15 seconds. With narration on, scene lengths follow the spoken audio.

## A saved key is ignored

Keys saved in Settings win over `.env`. If the app still reports no key, the
saved value may be empty — re-save it, or check the environment variable name
(`PEXELS_API_KEY`, `UNSPLASH_ACCESS_KEY`) in `.env`.

## The server will not start

Check Node's version (`node -v`, needs 20+) and whether port 3000 is already in
use:

```bash
ss -ltnp | grep ":3000 "
```

Stop the old process by PID, not by name.

## A project is broken and I want to start over

Delete its folder:

```bash
rm -rf data/projects/<id>
```

Everything inside is regenerated. `data/settings.json` and `data/branding/` are
separate and are not affected.
