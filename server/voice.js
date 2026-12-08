import { access } from 'node:fs/promises';
import path from 'node:path';

import { FFPROBE, PIPER, PIPER_DIR, run } from './util.js';

/** Free, offline voices. scripts/setup.sh downloads each one listed here. */
export const VOICES = [
  {
    name: 'en_US-amy-medium',
    label: 'Amy · US English, female',
    note: 'Warm and clear — the default',
  },
  {
    name: 'en_US-ryan-medium',
    label: 'Ryan · US English, male',
    note: 'Upbeat and energetic',
  },
  {
    name: 'en_GB-alba-medium',
    label: 'Alba · British English, female',
    note: 'Soft Scottish accent',
  },
];

const DEFAULT_VOICE = VOICES[0].name;

export function voiceModelPath(name = DEFAULT_VOICE) {
  return path.join(PIPER_DIR, `${name}.onnx`);
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export async function voiceAvailable(name = DEFAULT_VOICE) {
  if (!(await exists(PIPER))) return false;
  return exists(voiceModelPath(name));
}

/** Every voice with whether its model is installed on this machine. */
export async function voiceList() {
  const piperReady = await exists(PIPER);
  const list = [];
  for (const voice of VOICES) {
    list.push({
      ...voice,
      available: piperReady && (await exists(voiceModelPath(voice.name))),
    });
  }
  return list;
}

export async function probeDuration(file) {
  try {
    const { stdout } = await run(FFPROBE, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      file,
    ]);
    const value = Number.parseFloat(stdout.trim());
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Speaks one scene. `speed` is a multiplier: 1.1 is 10% faster than the voice's
 * natural pace. Resolves to { file, duration } or null when TTS is unavailable.
 */
export async function narrate(text, outFile, { voice = DEFAULT_VOICE, speed = 1 } = {}) {
  const model = voiceModelPath(voice);
  const pace = Math.min(1.4, Math.max(0.7, Number(speed) || 1));
  // Piper's length_scale runs the other way: higher is slower.
  const lengthScale = (1.04 / pace).toFixed(3);
  try {
    await run(
      PIPER,
      ['--model', model, '--length_scale', lengthScale, '--output_file', outFile],
      { input: text.trim() + '\n', timeout: 120000 },
    );
    const duration = await probeDuration(outFile);
    if (!duration || duration < 0.4) return null;
    return { file: outFile, duration };
  } catch {
    return null;
  }
}
