import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const HOME = process.env.HOME || '/tmp';
export const FFMPEG = process.env.FFMPEG_BIN || path.join(HOME, '.local/bin/ffmpeg');
export const FFPROBE = process.env.FFPROBE_BIN || path.join(HOME, '.local/bin/ffprobe');
export const PIPER = process.env.PIPER_BIN || path.join(HOME, '.local/bin/piper');
export const PIPER_DIR =
  process.env.PIPER_DIR || path.join(HOME, '.local/share/piper');
export const PIPER_MODEL =
  process.env.PIPER_MODEL || path.join(PIPER_DIR, 'en_US-amy-medium.onnx');

const FONT_CANDIDATES = [
  process.env.CAPTION_FONT || '',
  path.join(HOME, '.local/share/fonts/Inter-Bold.ttf'),
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
];

export async function findFont() {
  const { access } = await import('node:fs/promises');
  for (const candidate of FONT_CANDIDATES) {
    if (!candidate) continue;
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  return null;
}

export const UA =
  'TopicToVideo/1.0 (free images + script -> video; contact: local demo)';

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
  return dir;
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** Runs a binary and resolves with its output, rejecting with the stderr tail. */
export function run(bin, args, { cwd, input, timeout = 240000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(bin)} timed out after ${timeout}ms`));
    }, timeout);

    child.stdout.on('data', (d) => {
      stdout += d;
      if (stdout.length > 200000) stdout = stdout.slice(-100000);
    });
    child.stderr.on('data', (d) => {
      stderr += d;
      if (stderr.length > 200000) stderr = stderr.slice(-100000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const tail = stderr.trim().split('\n').slice(-6).join('\n');
        reject(new Error(`${path.basename(bin)} exited ${code}: ${tail}`));
      }
    });
    child.stdin.on('error', () => {});
    if (input != null) child.stdin.end(input);
    else child.stdin.end();
  });
}

export async function fetchJson(url, { timeout = 20000, headers = {}, attempts = 2 } = {}) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${String(url).slice(0, 90)}`);
      return await res.json();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

export async function fetchBuffer(
  url,
  {
    timeout = 45000,
    maxBytes = 16 * 1024 * 1024,
    accept = 'image/*,*/*',
    typePattern = /image|octet-stream/,
  } = {},
) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${String(url).slice(0, 90)}`);
    err.status = res.status;
    err.retryAfter = Number(res.headers.get('retry-after') || 0);
    throw err;
  }
  const type = res.headers.get('content-type') || '';
  if (type && !typePattern.test(type)) {
    const err = new Error(`unexpected content type (${type})`);
    err.status = 415;
    throw err;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error(`file too large (${buf.length} bytes)`);
  return buf;
}

export async function writeText(file, text) {
  await writeFile(file, text);
  return file;
}

export function slug(input) {
  return String(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'video';
}

export function hashString(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function splitSentences(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z"“])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Cuts a sentence down to at most `max` words, preferring a clause boundary. */
export function fitWords(text, max) {
  const words = text.split(/\s+/);
  if (words.length <= max) return text.trim();
  let cut = words.slice(0, max).join(' ');
  const boundary = Math.max(cut.lastIndexOf(','), cut.lastIndexOf(';'), cut.lastIndexOf(' —'));
  if (boundary > cut.length * 0.55) cut = cut.slice(0, boundary);
  cut = cut
    .replace(/\s*\([^)]*$/g, '')
    .replace(/\s+(?:and|but|or|which|that|because|with|from|for|to|of|the|a|an|in|on|by|as|while)$/i, '')
    .replace(/[,;:\s]+$/, '');
  return cut + '.';
}

/** Builds a short on-screen line: first clause, trimmed to a char budget. */
export function shortLine(text, maxChars = 42) {
  let line = String(text).replace(/\s+/g, ' ').trim();
  line = line.replace(/^["'(]+|["')]+$/g, '');
  const clauseEnd = line.search(/[,;:—(]|\s(?:which|that|because|while|but|and)\s/i);
  if (clauseEnd > 12) line = line.slice(0, clauseEnd);
  if (line.length > maxChars) {
    const words = line.split(' ');
    while (words.join(' ').length > maxChars && words.length > 2) words.pop();
    line = words.join(' ');
  }
  // Never end a caption on a dangling article or preposition.
  const tail = /\s(?:to|of|and|or|the|a|an|in|on|for|with|that|when|by|is|are|as|at|from|its|their)$/i;
  while (tail.test(line)) line = line.replace(tail, '');
  return line.replace(/[,;:\s.]+$/, '');
}

export function wrapText(text, maxChars, maxLines = 3) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) current = word;
    else if ((current + ' ' + word).length <= maxChars) current += ' ' + word;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/[,;.\s]+$/, '') + '…';
    return kept;
  }
  return lines;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
