# Settings reference

Settings are saved to `data/settings.json` (git-ignored) when you press **Save**
in the Settings panel. They become the defaults on the main screen; the aspect
ratio can still be overridden per video with the chips next to the topic box.

Style and logo are read at render time, not baked into a project when it is
created — so changing them and pressing **Render** restyles an existing project.

## Images & video

| Setting | Values | Notes |
| --- | --- | --- |
| Source | Auto, Pexels, Unsplash, Openverse / Flickr, Wikimedia Commons, Lorem Picsum | Auto uses the best source that has a key, then the keyless ones. |
| Media | Photos only, Photos + video clips, Video clips only | Clips come from Pexels only, so they need a Pexels key. |
| Pexels key | free text | Free at <https://www.pexels.com/api/>. Stored server-side. |
| Unsplash key | free text | Free at <https://unsplash.com/developers>. Stored server-side. |

If nothing matches, the app falls back to a generated gradient card so the video
still renders. The browser only ever learns whether a key is set, never its
value.

## Voice

| Setting | Values | Notes |
| --- | --- | --- |
| Narration | on / off | Off renders a silent video; scene timing is then spread evenly. |
| Voice | Amy (en_US), Ryan (en_US), Alba (en_GB) | All free and offline. Uninstalled voices are marked unavailable until `npm run setup` fetches them. |
| Speed | 0.7× – 1.4× | Applied by Piper. |

## Output

| Setting | Values | Notes |
| --- | --- | --- |
| Length | 15 – 180 s | Default 60 s. |
| Quality | 720p, 1080p | 1080p is the default. |
| Aspect | 16:9, 9:16, 1:1 | Applied per project. |
| Captions | on / off | Burned in when on; the `.srt` is produced either way. |

Frame sizes follow the aspect ratio:

| Aspect | 720p | 1080p |
| --- | --- | --- |
| 16:9 | 1280×720 | 1920×1080 |
| 9:16 | 720×1280 | 1080×1920 |
| 1:1 | 720×720 | 1080×1080 |

## Style

| Setting | Values | What changes |
| --- | --- | --- |
| Visual | Natural, Cinematic, Vibrant, Dark & moody, Warm | An ffmpeg colour grade, plus a matching hint added to image search (`cinematic lighting`, `vibrant colors`, `dark moody`, `golden hour`). Natural adds nothing. |
| Motion | Ken Burns alternating, Slow zoom in, Slow zoom out, Still | How each scene image moves across its clip. |
| Caption style | Bold outline, Solid box, Minimal, Accent colour | Font weight, outline and background of the burned-in captions. |
| Caption position | Bottom, Center, Top | Bottom and top leave a taller safe-zone margin on vertical frames so platform UI does not cover the text. |
| Frame rate | 24, 30 | The output video's fps. |

Caption size is derived from the frame's short side and the line width from the
frame width, so the same settings look right in all three aspect ratios.

## Logo

| Setting | Values | Notes |
| --- | --- | --- |
| Logo | on / off | Drawn on every scene. |
| File | PNG, JPEG or WebP | A transparent PNG looks best. Downscaled to at most 512 px on upload. |
| Height | 6 – 18 % of the frame | Default 10 %. |

The logo sits in the top-right corner with margins of about 4.5 % of the frame.
The file lives in `data/branding/`; removing it in Settings switches the overlay
off. Re-render an existing project to apply a new logo.

## Per-video overrides

The aspect chips beside the topic box override the saved aspect for that one
video only. Everything else comes from Settings.
