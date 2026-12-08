import { writeFile } from 'node:fs/promises';
import { wrapText } from './util.js';

const FAMILIES = [
  [/roboto/i, 'Roboto'],
  [/inter/i, 'Inter'],
  [/dejavu/i, 'DejaVu Sans'],
  [/liberation/i, 'Liberation Sans'],
  [/plex/i, 'IBM Plex Sans'],
];

export function familyFor(fontPath) {
  for (const [pattern, name] of FAMILIES) if (pattern.test(fontPath)) return name;
  return 'Roboto';
}

function assTime(seconds) {
  const total = Math.max(0, seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = (total % 60).toFixed(2).padStart(5, '0');
  return `${h}:${String(m).padStart(2, '0')}:${s}`;
}

function escapeText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

// Colours are ASS &HAABBGGRR. BorderStyle 3 draws an opaque box instead of an outline.
const STYLES = {
  bold: {
    fontScale: 1,
    bold: -1,
    primary: '&H00FFFFFF',
    outlineColour: '&H00101014',
    backColour: '&HA0000000',
    borderStyle: 1,
    outlineScale: 0.0045,
    shadowScale: 0.0028,
  },
  box: {
    fontScale: 0.96,
    bold: -1,
    primary: '&H00FFFFFF',
    outlineColour: '&H00101014',
    backColour: '&HCC101014',
    borderStyle: 3,
    outlineScale: 0.011,
    shadowScale: 0,
  },
  minimal: {
    fontScale: 0.88,
    bold: 0,
    primary: '&H00FFFFFF',
    outlineColour: '&H00101014',
    backColour: '&H00000000',
    borderStyle: 1,
    outlineScale: 0.0022,
    shadowScale: 0.0012,
  },
  accent: {
    fontScale: 1,
    bold: -1,
    primary: '&H003CFFB7',
    outlineColour: '&H00101014',
    backColour: '&HA0000000',
    borderStyle: 1,
    outlineScale: 0.005,
    shadowScale: 0.003,
  },
};

const ALIGN = { bottom: 2, center: 5, top: 8 };

/** Vertical frames get a taller bottom margin so captions clear platform UI. */
function safeMargin(h, w, position) {
  if (position === 'center') return 0;
  const vertical = h > w;
  if (position === 'top') return Math.round(h * (vertical ? 0.12 : 0.08));
  return Math.round(h * (vertical ? 0.18 : h === w ? 0.12 : 0.085));
}

/**
 * Writes one .ass file covering the whole clip, in the chosen caption style
 * and position.
 */
export async function writeCaptionFile({
  file,
  caption,
  duration,
  size,
  fontPath,
  style = 'bold',
  position = 'bottom',
}) {
  const { w, h } = size;
  const look = STYLES[style] || STYLES.bold;
  const fontSize = Math.round(Math.min(w, h) * 0.062 * look.fontScale);
  const maxChars = Math.max(
    14,
    Math.min(h >= 1080 ? 27 : 30, Math.round((w * 0.84) / (fontSize * 0.5))),
  );
  const lines = wrapText(caption, maxChars, 3).map(escapeText);
  const text = lines.join('\\N');
  const family = familyFor(fontPath);
  const outline = Math.max(2, Math.round(h * look.outlineScale));
  const shadow = Math.round(h * look.shadowScale);
  const marginV = safeMargin(h, w, position);
  const align = ALIGN[position] || ALIGN.bottom;

  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: ${w}
PlayResY: ${h}
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${family},${fontSize},${look.primary},&H00F2F2F2,${look.outlineColour},${look.backColour},${look.bold},0,0,0,100,100,0,0,${look.borderStyle},${outline},${shadow},${align},${Math.round(w * 0.08)},${Math.round(w * 0.08)},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,${assTime(0)},${assTime(Math.max(0.5, duration - 0.05))},Cap,,0,0,0,,{\\fad(280,280)}${text}
`;

  await writeFile(file, ass);
  return file;
}
