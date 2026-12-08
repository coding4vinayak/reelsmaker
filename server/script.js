import { fitWords, hashString, shortLine } from './util.js';
import { distill } from './topic.js';

// ~2.6 words per second with the bundled voice, leaving room for pauses.
const WORDS_PER_SECOND = 2.6;
const SCENE_PAD = 0.45; // must match render.js so the total lands on the requested length

const HOOK_LEADS = [
  'Here is the fast version of',
  'Everything you need to know about',
  'In one minute:',
  'This is the shortest useful explanation of',
  'Let us break down',
];

// Frames are complete sentences so the fact that follows keeps its capital and
// reads naturally out loud, without grammar surgery on the source text.
const POINT_FRAMES = [
  'First.',
  'Next.',
  "Here's the key part.",
  'One more thing.',
  'The part most people miss.',
  'Here is a detail that matters.',
  'And this is important.',
  'One last detail.',
];

const CTAS = [
  'That is the whole idea. Save this one for later, and follow for more one minute breakdowns.',
  'If this was useful, save it and follow so the next one finds you.',
  'That is it in a minute. Save this clip, and follow for more.',
];

const STOP = new Set(
  `the a an and or but if then than that this these those of to in on for with from by as at is are was were be been being it its into over under about after before more most other some such no nor not only own same so too very can will just should now also which who whom while during between within without using used use one two three new many much may might must shall do does did done has have had having we you they he she i our your their there here what when where why how all any both each few often usually because however although through against among around since until upon per via latter former respective`
    .split(/\s+/)
    .filter(Boolean),
);

const ABSTRACT = new Set(
  `profoundly barely simply nearly highly widely largely mainly mostly certain various different possible important significant particular general common similar effective actual normal typical average overall specific`.split(
    ' ',
  ),
);

function keywords(text, topic, max = 2) {
  const topicWords = new Set(String(topic).toLowerCase().split(/\s+/));
  const tokens = String(text).toLowerCase().match(/[a-z][a-z'-]{3,}/g) || [];
  const counts = new Map();
  for (const token of tokens) {
    if (STOP.has(token) || topicWords.has(token)) continue;
    if (ABSTRACT.has(token) || /ly$/.test(token)) continue;
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([word]) => word);
}

/**
 * Free image search matches keywords literally, so one strong word per scene
 * beats a long phrase. Falls back to the topic when nothing stands out.
 */
function imageQueryFor(fact, topic) {
  const key = keywords(fact, topic, 1)[0];
  if (!key || key.length < 4) {
    return String(topic).toLowerCase().split(/\s+/).slice(-1)[0] || topic;
  }
  return key;
}

/** Every scene searches the article topic: coherent visuals beat random nouns. */
function topicQuery(topic) {
  return String(topic).trim().toLowerCase();
}

function sceneCount(seconds) {
  if (seconds <= 35) return 4;
  if (seconds <= 70) return 6;
  if (seconds <= 105) return 8;
  return 10;
}

function spreadIndices(poolSize, wanted, skip) {
  const available = [];
  for (let i = 0; i < poolSize; i += 1) if (!skip.has(i)) available.push(i);
  if (available.length <= wanted) return available.slice(0, wanted);
  const step = available.length / wanted;
  return Array.from({ length: wanted }, (_, i) => available[Math.floor(i * step)]);
}

function joinFrame(frame, sentence) {
  return `${frame} ${sentence}`;
}

function tidyCaption(fact, topic) {
  let caption = shortLine(fact, 44);
  caption = caption.replace(/^(and|but|so|then|also)\s+/i, '');
  if (caption.split(/\s+/).length < 3) {
    const keys = keywords(fact, topic, 3);
    if (keys.length) caption = keys.join(' ');
  }
  return caption.charAt(0).toUpperCase() + caption.slice(1);
}

/**
 * Turns researched sentences into a timed script.
 * Each scene has narration (spoken), caption (burned on screen) and an image query.
 */
export function buildScript({ topic, research, seconds }) {
  const total = Math.max(20, Math.min(120, Number(seconds) || 60));
  const count = sceneCount(total);
  const pointCount = count - 2;
  // Reserve the pause padding each scene adds so the finished video lands on time.
  const budget = Math.round(Math.max(20, total - count * SCENE_PAD) * WORDS_PER_SECOND);
  const perPoint = Math.max(14, Math.min(32, Math.round((budget - 32) / pointCount)));
  const seed = hashString(topic);
  const spokenTopic = /\.\d/.test(topic) ? topic : topic.charAt(0).toLowerCase() + topic.slice(1);

  const facts = (research.sentences || []).map(distill).filter(Boolean);
  const hookFact = fitWords(facts[0] || research.summary || `${topic} explained simply`, 22);
  const picked = spreadIndices(facts.length, pointCount, facts.length ? new Set([0]) : new Set());

  const scenes = [
    {
      kind: 'hook',
      narration: `${HOOK_LEADS[seed % HOOK_LEADS.length]} ${spokenTopic}. ${hookFact}`,
      caption: topic.toUpperCase().slice(0, 46),
      imageQuery: topic,
    },
  ];

  picked.forEach((factIndex, i) => {
    const fact = facts[factIndex];
    if (!fact) return;
    const frame = POINT_FRAMES[(seed + i) % POINT_FRAMES.length];
    const sentence = fitWords(fact, perPoint);
    scenes.push({
      kind: 'point',
      narration: joinFrame(frame, sentence),
      caption: tidyCaption(fact, topic),
      imageQuery: topicQuery(topic),
    });
  });

  // Keep the scene count honest when the article is thin.
  while (scenes.length < count - 1) {
    scenes.push({
      kind: 'point',
      narration: `Practically speaking, ${topic} makes more sense once you see how the pieces fit together.`,
      caption: 'The practical side',
      imageQuery: topic,
    });
  }

  scenes.push({
    kind: 'cta',
    narration: CTAS[seed % CTAS.length],
    caption: 'SAVE THIS',
    imageQuery: topic,
  });

  return {
    title: `${topic} in ${total} seconds`,
    seconds: total,
    budget,
    wordCount: scenes.reduce((sum, s) => sum + s.narration.split(/\s+/).length, 0),
    scenes: scenes.map((scene, index) => ({ ...scene, index })),
  };
}
