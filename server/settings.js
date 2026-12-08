import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { clamp } from './util.js';
import { VOICES } from './voice.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const SETTINGS_FILE = path.join(ROOT, 'data', 'settings.json');
export const LOGO_DIR = path.join(ROOT, 'data', 'branding');

export const PROVIDERS = [
  { id: 'auto', label: 'Auto — best available source' },
  { id: 'pexels', label: 'Pexels' },
  { id: 'unsplash', label: 'Unsplash' },
  { id: 'openverse', label: 'Openverse / Flickr' },
  { id: 'commons', label: 'Wikimedia Commons' },
  { id: 'picsum', label: 'Lorem Picsum' },
];

export const MEDIA = [
  { id: 'photos', label: 'Photos only' },
  { id: 'photos+video', label: 'Photos + video clips' },
  { id: 'video', label: 'Video clips only (Pexels)' },
];

export const ASPECTS = [
  { id: '16:9', label: '16:9 — widescreen (YouTube)' },
  { id: '9:16', label: '9:16 — vertical (Shorts, Reels, TikTok)' },
  { id: '1:1', label: '1:1 — square' },
];

export const VISUAL_STYLES = [
  { id: 'natural', label: 'Natural — true to the photo' },
  { id: 'cinematic', label: 'Cinematic — contrast, teal shadows' },
  { id: 'vibrant', label: 'Vibrant — punchy colour' },
  { id: 'dark', label: 'Dark & moody — dim, desaturated' },
  { id: 'warm', label: 'Warm — golden light' },
];

export const MOTIONS = [
  { id: 'alternate', label: 'Ken Burns — alternate in / out' },
  { id: 'in', label: 'Slow zoom in' },
  { id: 'out', label: 'Slow zoom out' },
  { id: 'none', label: 'Still — no movement' },
];

export const CAPTION_STYLES = [
  { id: 'bold', label: 'Bold outline' },
  { id: 'box', label: 'Solid box' },
  { id: 'minimal', label: 'Minimal — thin, unbolded' },
  { id: 'accent', label: 'Accent colour' },
];

export const CAPTION_POSITIONS = [
  { id: 'bottom', label: 'Bottom (safe zone)' },
  { id: 'center', label: 'Center' },
  { id: 'top', label: 'Top (safe zone)' },
];

export const FRAME_RATES = [24, 30];

const DEFAULTS = {
  image: {
    provider: 'auto',
    media: 'photos',
    pexelsKey: '',
    unsplashKey: '',
  },
  voice: {
    enabled: true,
    name: 'en_US-amy-medium',
    speed: 1,
  },
  output: {
    seconds: 60,
    quality: '1080p',
    aspect: '16:9',
    captions: true,
  },
  logo: {
    enabled: false,
    file: '',
    name: '',
    size: 10,
  },
  style: {
    visual: 'natural',
    motion: 'alternate',
    caption: 'bold',
    position: 'bottom',
    fps: 30,
  },
};

const providerIds = new Set(PROVIDERS.map((p) => p.id));
const mediaIds = new Set(MEDIA.map((m) => m.id));
const aspectIds = new Set(ASPECTS.map((a) => a.id));
const voiceIds = new Set(VOICES.map((v) => v.name));
const visualIds = new Set(VISUAL_STYLES.map((v) => v.id));
const motionIds = new Set(MOTIONS.map((m) => m.id));
const captionIds = new Set(CAPTION_STYLES.map((c) => c.id));
const positionIds = new Set(CAPTION_POSITIONS.map((c) => c.id));

function text(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function normalize(raw = {}) {
  const image = { ...DEFAULTS.image, ...(raw.image || {}) };
  const voice = { ...DEFAULTS.voice, ...(raw.voice || {}) };
  const output = { ...DEFAULTS.output, ...(raw.output || {}) };
  const logo = { ...DEFAULTS.logo, ...(raw.logo || {}) };
  const style = { ...DEFAULTS.style, ...(raw.style || {}) };

  return {
    image: {
      provider: providerIds.has(image.provider) ? image.provider : DEFAULTS.image.provider,
      media: mediaIds.has(image.media) ? image.media : DEFAULTS.image.media,
      pexelsKey: text(image.pexelsKey),
      unsplashKey: text(image.unsplashKey),
    },
    voice: {
      enabled: voice.enabled !== false,
      name: voiceIds.has(voice.name) ? voice.name : DEFAULTS.voice.name,
      speed: Math.round(clamp(Number(voice.speed) || 1, 0.7, 1.4) * 100) / 100,
    },
    output: {
      seconds: Math.round(clamp(Number(output.seconds) || 60, 15, 180)),
      quality: output.quality === '720p' ? '720p' : '1080p',
      aspect: aspectIds.has(output.aspect) ? output.aspect : DEFAULTS.output.aspect,
      captions: output.captions !== false,
    },
    logo: {
      enabled: logo.enabled === true && Boolean(logo.file),
      file: path.basename(text(logo.file, 64)),
      name: text(logo.name, 80),
      size: Math.round(clamp(Number(logo.size) || DEFAULTS.logo.size, 6, 18)),
    },
    style: {
      visual: visualIds.has(style.visual) ? style.visual : DEFAULTS.style.visual,
      motion: motionIds.has(style.motion) ? style.motion : DEFAULTS.style.motion,
      caption: captionIds.has(style.caption) ? style.caption : DEFAULTS.style.caption,
      position: positionIds.has(style.position) ? style.position : DEFAULTS.style.position,
      fps: Number(style.fps) === 24 ? 24 : 30,
    },
  };
}

export async function loadSettings() {
  try {
    return normalize(JSON.parse(await readFile(SETTINGS_FILE, 'utf8')));
  } catch {
    return normalize({});
  }
}

/** Shallow-merges per section; keys left out of the patch keep their value. */
export async function saveSettings(patch = {}) {
  const current = await loadSettings();
  const next = normalize({
    image: { ...current.image, ...(patch.image || {}) },
    voice: { ...current.voice, ...(patch.voice || {}) },
    output: { ...current.output, ...(patch.output || {}) },
    logo: { ...current.logo, ...(patch.logo || {}) },
    style: { ...current.style, ...(patch.style || {}) },
  });
  await mkdir(path.dirname(SETTINGS_FILE), { recursive: true });
  await writeFile(SETTINGS_FILE, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** Keys stored in Settings, or the matching env var as a fallback. */
export function effectiveKeys(settings) {
  return {
    pexels: settings.image.pexelsKey || process.env.PEXELS_API_KEY || '',
    unsplash: settings.image.unsplashKey || process.env.UNSPLASH_ACCESS_KEY || '',
  };
}

/** What the browser may see: never the keys themselves. */
export function publicSettings(settings) {
  const keys = effectiveKeys(settings);
  return {
    image: {
      provider: settings.image.provider,
      media: settings.image.media,
      hasPexelsKey: Boolean(keys.pexels),
      hasUnsplashKey: Boolean(keys.unsplash),
      pexelsKeySaved: Boolean(settings.image.pexelsKey),
      unsplashKeySaved: Boolean(settings.image.unsplashKey),
    },
    voice: { ...settings.voice },
    output: { ...settings.output },
    logo: {
      enabled: settings.logo.enabled,
      hasFile: Boolean(settings.logo.file),
      name: settings.logo.name,
      size: settings.logo.size,
    },
    style: { ...settings.style },
    providers: PROVIDERS,
    mediaOptions: MEDIA,
    aspectOptions: ASPECTS,
    styleOptions: {
      visual: VISUAL_STYLES,
      motion: MOTIONS,
      caption: CAPTION_STYLES,
      position: CAPTION_POSITIONS,
      fps: FRAME_RATES,
    },
  };
}
