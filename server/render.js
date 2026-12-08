import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FFPROBE, FFMPEG, ensureDir, findFont, formatDuration, run } from './util.js';
import { writeCaptionFile } from './captions.js';

const DEFAULT_FPS = 30;
const PAD = 0.45; // keep in sync with SCENE_PAD in script.js

// Colour grades applied to every clip. Each look is a small filter chain so it
// stays cheap next to the per-frame encode.
const GRADES = {
  natural: [],
  cinematic: [
    'eq=contrast=1.08:saturation=0.94:brightness=-0.02',
    'colorbalance=rs=-0.05:bs=0.06:rm=0.02:bm=0.03',
  ],
  vibrant: ['eq=contrast=1.06:saturation=1.3:brightness=0.01'],
  dark: ['eq=brightness=-0.09:saturation=0.82:contrast=1.06'],
  warm: ['eq=saturation=1.06', 'colorbalance=rm=0.08:gm=0.03:bm=-0.06'],
};

export function sizeFor(quality, aspect = '16:9') {
  const base = quality === '720p' ? 720 : 1080;
  if (aspect === '9:16') return { w: base, h: base === 720 ? 1280 : 1920 };
  if (aspect === '1:1') return { w: base, h: base };
  return { w: base === 720 ? 1280 : 1920, h: base };
}

/**
 * Second ffmpeg input plus the overlay tail of the filter graph: the logo is
 * scaled to fit the corner box and drawn top-right.
 */
function logoOverlay({ logo, w, h }) {
  const boxW = Math.round(w * 0.3);
  const boxH = Math.round((h * logo.size) / 100);
  const marginX = Math.round(w * 0.045);
  const marginY = Math.round(h * 0.045);
  const input = ['-i', logo.path];
  const graph =
    `[base];[1:v]scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease,setsar=1[wm];` +
    `[base][wm]overlay=${w}-w-${marginX}:${marginY}:format=auto[outv]`;
  return { input, graph };
}

/** How long each scene stays on screen, in seconds. */
export function sceneDurations(project) {
  const count = Math.max(1, project.scenes.length);
  return project.scenes.map((scene) => {
    if (!scene.audio?.file) return Math.max(6, Math.round(project.seconds / count));
    return Math.max(3.2, scene.audio.duration + (scene.pad ?? PAD));
  });
}

async function makeClip({
  source,
  isVideo,
  duration,
  caption,
  index,
  out,
  size,
  fontPath,
  captions = true,
  logo = null,
  style = {},
}) {
  const { w, h } = size;
  const fps = style.fps === 24 ? 24 : DEFAULT_FPS;
  const motion = style.motion || 'alternate';
  const moving = motion !== 'none';
  const frames = Math.max(2, Math.round(duration * fps));
  const zoomRange = 0.16;
  const step = zoomRange / frames;
  const zoomIn = motion === 'in' ? true : motion === 'out' ? false : index % 2 === 0;
  const zoomExpr = zoomIn
    ? `min(1.0+${step.toFixed(7)}*on,${(1 + zoomRange).toFixed(3)})`
    : `max(${(1 + zoomRange).toFixed(3)}-${step.toFixed(7)}*on,1.0)`;
  const grade = GRADES[style.visual] || [];

  const scaledW = Math.round((w * 1.4) / 2) * 2;
  const scaledH = Math.round((h * 1.4) / 2) * 2;

  const captionFile = captions
    ? await writeCaptionFile({
        file: out.replace(/\.mp4$/, '.ass'),
        caption,
        duration,
        size,
        fontPath,
        style: style.caption,
        position: style.position,
      })
    : null;
  const captionFilter = captionFile
    ? `ass=filename=${captionFile}:fontsdir=${path.dirname(fontPath)}`
    : null;
  const overlay = logo ? logoOverlay({ logo, w, h }) : null;
  const filterArgs = (filters) =>
    overlay
      ? [
          '-filter_complex',
          `[0:v]${filters.join(',')}${overlay.graph}`,
          '-map',
          '[outv]',
        ]
      : ['-vf', filters.join(',')];

  if (isVideo) {
    // Footage is already moving: scale and crop it instead of adding a Ken Burns pan.
    const filters = [
      `scale=${w}:${h}:force_original_aspect_ratio=increase`,
      `crop=${w}:${h}`,
      'setsar=1',
      `fps=${fps}`,
      ...grade,
      'vignette=angle=PI/4.8',
      ...(captionFilter ? [captionFilter] : []),
      'fade=t=in:st=0:d=0.35',
      `fade=t=out:st=${Math.max(0, duration - 0.35).toFixed(2)}:d=0.35`,
      'format=yuv420p',
    ];
    await run(
      FFMPEG,
      [
        '-y',
        '-stream_loop',
        '-1',
        '-i',
        source,
        ...(overlay ? overlay.input : []),
        '-t',
        duration.toFixed(3),
        ...filterArgs(filters),
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-r',
        String(fps),
        '-t',
        duration.toFixed(3),
        out,
      ],
      { timeout: 300000 },
    );
    return;
  }

  const filters = [
    ...(moving
      ? [
          `scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase`,
          `crop=${scaledW}:${scaledH}`,
          `zoompan=z='${zoomExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${w}x${h}:fps=${fps}`,
        ]
      : [
          `scale=${w}:${h}:force_original_aspect_ratio=increase`,
          `crop=${w}:${h}`,
          'setsar=1',
        ]),
    ...grade,
    // Soften the bottom of the frame so captions read on bright photos.
    'vignette=angle=PI/4.8',
    ...(captionFilter ? [captionFilter] : []),
    'fade=t=in:st=0:d=0.35',
    `fade=t=out:st=${Math.max(0, duration - 0.35).toFixed(2)}:d=0.35`,
    'format=yuv420p',
  ];

  await run(
    FFMPEG,
    [
      '-y',
      '-loop',
      '1',
      '-framerate',
      String(fps),
      '-t',
      duration.toFixed(3),
      '-i',
      source,
      ...(overlay ? overlay.input : []),
      ...filterArgs(filters),
      '-an',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '21',
      '-r',
      String(fps),
      '-t',
      duration.toFixed(3),
      out,
    ],
    { timeout: 240000 },
  );
}

async function makeAudioPiece({ narration, duration, out, silent }) {
  if (silent) {
    await run(FFMPEG, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo',
      '-t',
      duration.toFixed(3),
      '-c:a',
      'pcm_s16le',
      out,
    ]);
    return;
  }
  await run(FFMPEG, [
    '-y',
    '-i',
    narration,
    '-af',
    `apad=whole_dur=${duration.toFixed(3)},aresample=44100`,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    '-t',
    duration.toFixed(3),
    out,
  ]);
}

/**
 * Builds the final MP4: one clip per scene, narration per scene, hard cuts with
 * fade in/out, then the streams are concatenated without re-encoding.
 */
export async function renderVideo({ project, workDir, onProgress, logo = null, style = {} }) {
  const size = sizeFor(project.quality, project.aspect);
  const fontPath = (await findFont()) || path.join(process.env.HOME || '/tmp', '.local/share/fonts/Roboto-Bold.ttf');
  const sceneCount = project.scenes.length;
  const clipDir = await ensureDir(path.join(workDir, 'clips'));

  const clips = [];
  const audioPieces = [];
  const durations = sceneDurations(project);
  let elapsed = 0;

  for (let i = 0; i < sceneCount; i += 1) {
    const scene = project.scenes[i];
    const silent = !scene.audio?.file;
    const duration = durations[i];

    onProgress?.({
      progress: 0.1 + (i / sceneCount) * 0.8,
      message: `Rendering scene ${i + 1} of ${sceneCount} · ${formatDuration(elapsed)} so far`,
    });

    const clip = path.join(clipDir, `clip-${String(i).padStart(2, '0')}.mp4`);
    await makeClip({
      source: path.join(workDir, scene.image.file),
      isVideo: scene.image.kind === 'video',
      duration,
      caption: scene.caption,
      index: i,
      out: clip,
      size,
      fontPath,
      captions: project.captions !== false,
      logo,
      style,
    });
    clips.push(clip);

    const piece = path.join(clipDir, `audio-${String(i).padStart(2, '0')}.wav`);
    await makeAudioPiece({
      narration: scene.audio?.file ? path.join(workDir, scene.audio.file) : null,
      duration,
      out: piece,
      silent,
    });
    audioPieces.push(piece);
    elapsed += duration;
  }

  onProgress?.({ progress: 0.93, message: 'Stitching scenes together' });

  const videoList = path.join(clipDir, 'video.txt');
  const audioList = path.join(clipDir, 'audio.txt');
  await writeFile(videoList, clips.map((f) => `file '${f}'`).join('\n') + '\n');
  await writeFile(audioList, audioPieces.map((f) => `file '${f}'`).join('\n') + '\n');

  const finalFile = path.join(workDir, 'video.mp4');
  await run(
    FFMPEG,
    [
      '-y',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      videoList,
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      audioList,
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-movflags',
      '+faststart',
      '-shortest',
      finalFile,
    ],
    { timeout: 180000 },
  );

  const { stdout } = await run(FFPROBE, [
    '-v',
    'error',
    '-show_entries',
    'format=duration,size',
    '-of',
    'default=noprint_wrappers=1',
    finalFile,
  ]);
  const duration = Number.parseFloat(stdout.match(/duration=([\d.]+)/)?.[1] || '0');
  const sizeBytes = Number.parseInt(stdout.match(/size=(\d+)/)?.[1] || '0', 10);

  onProgress?.({ progress: 1, message: 'Video ready' });
  return { file: 'video.mp4', duration, sizeBytes };
}
