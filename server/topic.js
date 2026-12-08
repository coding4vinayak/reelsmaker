import { fetchJson, splitSentences } from './util.js';

const WIKI = 'https://en.wikipedia.org/w/api.php';

const QUESTION_PREFIX =
  /^(how to|how does|how do|how is|how are|how|what is|what are|what's|what|why is|why do|why are|why|when did|when was|when|where is|where|who is|who was|who|is|are|can|should|does|do|did)\s+/i;

const FILLER =
  /\b(matters|works|work|working|explained|explain|important|importance|basics|guide|tips|tricks|secrets|simply|really|actually|overview|introduction|intro|for beginners|in \d+\s*seconds?|in a minute|in 60 seconds)\b/gi;

const OFF_TOPIC = /\b(band|album|song|single|film|novel|video game|genus|species|company|brand)\b/i;

const STOPWORD = new Set(
  'the a an of to in on for with from by as at is are was were and or but how why what when where who'.split(
    ' ',
  ),
);

/** "why sleep matters?" -> "sleep" */
export function normalizeTopic(raw) {
  const original = String(raw || '').trim().replace(/[?!.]+$/g, '');
  let topic = original.replace(QUESTION_PREFIX, '').replace(FILLER, ' ');
  topic = topic.replace(/\s{2,}/g, ' ').replace(/^[-–—\s]+|[-–—\s]+$/g, '').trim();
  return topic.length >= 3 ? topic : original;
}

function cleanExtract(text) {
  return String(text)
    .replace(/\[\d+\]/g, '')
    .replace(/\s*={2,}[^=\n]{0,60}={2,}\s*/g, ' ')
    .replace(/\(\s*(?:listen|help·info)\s*\)/gi, '')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Removes parentheticals and leading filler so a sentence can be read aloud. */
export function distill(sentence) {
  return String(sentence)
    .replace(/\s*\([^()]*\)/g, '')
    .replace(/\s*\([^)]*$/g, '')
    .replace(
      /^(?:In [a-z ]{2,20},|For example,|For instance,|Typically,|Generally,|Historically,|In practice,|Similarly,|Likewise,|Also,|However,|Therefore,|Thus,|In other words,|More specifically,)\s*/i,
      '',
    )
    .replace(/^And\s+/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const ANAPHORA =
  /^(that is|that|this|these|those|it|its|it's|they|their|them|he|she|his|her|the latter|the former|such|here|there|as a result|instead|conversely|for these|in this case)/i;
const REFERENCE_JUNK =
  /\b(latter|former|aforementioned|respectively|aforesaid|\be\.g\.|\bi\.e\.|cf\.|sic|et al)\b/i;

function usableSentences(text) {
  return splitSentences(cleanExtract(text))
    .map(distill)
    .filter((s) => {
      const words = s.split(/\s+/).length;
      if (words < 10 || words > 42) return false;
      if (ANAPHORA.test(s)) return false;
      if (REFERENCE_JUNK.test(s)) return false;
      if (/may refer to|see also|further reading|^==+/i.test(s)) return false;
      if (/[=<>∑∫√^]|\d\s*[×÷]\s*\d|\b[a-z]\s*=\s*[a-z0-9]/i.test(s)) return false;
      if (/[a-z]:[a-z]{1,3}\b/.test(s)) return false;
      if (!/[a-z]/.test(s)) return false;
      return /\b(is|are|was|were|has|have|had|can|could|will|would|means|makes|takes|gives|turns|works|comes|becomes|uses|allows|shows|lets|keeps|grows|earns|pays|divides|happens|affects|reduces|increases|helps|needs|requires|contains|includes|depends|occurs|refers|describes)\b/i.test(
        s,
      );
    });
}

/** How well a search hit matches the topic. Real title overlap scores highest. */
function scoreHit(hit, topic) {
  const title = String(hit.title || '').toLowerCase();
  const target = topic.toLowerCase();
  const topicWords = target.split(/\s+/).filter((w) => w.length > 2 && !STOPWORD.has(w));
  let score = 0;
  if (title === target) score += 300;
  if (title.length >= 4 && target.startsWith(title)) score += 150;
  if (target.length >= 4 && title.startsWith(target)) score += 120;
  for (const word of topicWords) if (title.includes(word)) score += 40;
  if (/\(/.test(title)) score -= 80;
  if (OFF_TOPIC.test(title) && !OFF_TOPIC.test(target)) score -= 150;
  score -= Math.abs(title.length - target.length) * 1.5;
  return score;
}

async function searchArticles(query) {
  const json = await fetchJson(
    `${WIKI}?action=query&format=json&list=search&srlimit=6&srprop=snippet&srsearch=${encodeURIComponent(query)}`,
  );
  return json?.query?.search || [];
}

/** Tries the topic, then its head noun ("save money" -> "money"). */
async function pickArticle(topic) {
  const head = topic.split(/\s+/).filter((w) => !STOPWORD.has(w.toLowerCase())).slice(-1)[0];
  const queries = head && head.length > 3 && head.toLowerCase() !== topic.toLowerCase() ? [topic, head] : [topic];

  let best = null;
  for (const query of queries) {
    let hits = [];
    try {
      hits = await searchArticles(query);
    } catch {
      continue;
    }
    hits.forEach((hit, index) => {
      const score = scoreHit(hit, topic) + (30 - index * 5);
      if (!best || score > best.score) best = { hit, score };
    });
    // A real title overlap means we do not need the broader fallback search.
    if (best && best.score >= 60) break;
  }
  return best?.hit || null;
}

/** Searches English Wikipedia and returns a readable set of standalone facts. */
export async function researchTopic(rawTopic) {
  const topic = normalizeTopic(rawTopic);
  const empty = {
    found: false,
    topic,
    title: topic,
    summary: '',
    sentences: [],
    source: '',
    articleUrl: '',
  };

  try {
    const best = await pickArticle(topic);
    if (!best) return empty;

    const extract = await fetchJson(
      `${WIKI}?action=query&format=json&prop=extracts&explaintext=1&redirects=1&titles=${encodeURIComponent(best.title)}`,
    );
    const page = Object.values(extract?.query?.pages || {})[0];
    const plain = page?.extract || '';

    let summary = '';
    try {
      const sum = await fetchJson(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(best.title)}`,
      );
      summary = cleanExtract(sum?.extract || '');
    } catch {}

    // Lead-section sentences make the best facts, so they come first.
    const introFacts = usableSentences(plain.slice(0, 2200));
    const restFacts = usableSentences(plain);
    const seen = new Set();
    const sentences = [...introFacts, ...restFacts].filter((s) => {
      const key = s.toLowerCase().slice(0, 60);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    if (!sentences.length && summary) sentences.push(...usableSentences(summary));
    if (!sentences.length) return empty;

    return {
      found: true,
      topic,
      title: best.title,
      summary: summary || sentences[0],
      sentences,
      source: 'Wikipedia',
      articleUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(best.title.replace(/ /g, '_'))}`,
    };
  } catch {
    return empty;
  }
}
