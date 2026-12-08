import { createHash } from 'node:crypto';
import { access, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchJson, fetchBuffer, ensureDir, FFMPEG, findFont, run, HOME } from './util.js';
import { writeCaptionFile } from './captions.js';

// Skip diagrams, documents and artworks: a photo reads better behind a caption.
const BAD_TITLE =
  /(logo|diagram|chart|graph|map|seal|coat of arms|flag|icon|screenshot|poster|scan|book cover|stamp|plaque|table of|formula|equation|signature|banknote|coin|painting|engraving|etching|drawing|woodcut|lithograph|illustration|manuscript|cartoon|sketch|nude|coat of|\bsvg\b|\bgif\b)/i;

// Art collections and museum scans are usually paintings or sculpture.
const ART_CATEGORY =
  /(paintings?|sculptures?|artworks?|engravings?|etchings?|lithographs?|drawings?|fresco|statues?|nudes?|museum|gallery|pinacoteca|rijksmuseum|hermitage|louvre|uffizi|ponce|PD-art)/i;

// Visual styles nudge the search so the photos already lean toward the grade.
const VISUAL_QUERY = {
  cinematic: 'cinematic lighting',
  vibrant: 'vibrant colors',
  dark: 'dark moody',
  warm: 'golden hour',
};

const MUSEUM_SOURCE =
  /^(met|clevelandmuseum|smithsonian|brooklynmuseum|nypl|europeana|rijksmuseum|harvard|getty|statensmuseum|sciart|waltersartmuseum|dpla|inaturalist)$/i;

/** Higher is better: prefer real photographs that mention the query. */
function rank(candidate, query) {
  const title = `${candidate.title || ''} ${candidate.source || ''}`.toLowerCase();
  const words = String(query).toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  let score = 0;
  for (const word of words) if (title.includes(word)) score += 3;
  if (/\.jpe?g(\?|$)/i.test(candidate.url || '')) score += 2;
  if (/photo|photograph/i.test(title)) score += 1;
  return score;
}

function landscape(width, height) {
  if (!width || !height) return false;
  const ratio = width / height;
  return width >= 900 && ratio >= 1.15 && ratio <= 2.4;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ----------------------------- providers ------------------------------ */

async function pexels(query, key) {
  const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=landscape&per_page=15&size=large`;
  const json = await fetchJson(url, { headers: { authorization: key } });
  return (json.photos || []).map((p) => ({
    url: p.src?.large2x || p.src?.large,
    title: stripHtml(p.alt) || query,
    creator: p.photographer || 'Pexels photographer',
    license: 'Pexels License',
    licenseUrl: 'https://www.pexels.com/license/',
    source: p.url,
    provider: 'Pexels',
  }));
}

async function pexelsVideos(query, key) {
  const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=landscape&per_page=12&size=medium`;
  const json = await fetchJson(url, { headers: { authorization: key } });
  return (json.videos || [])
    .filter((v) => (v.duration || 0) >= 4)
    .map((v) => {
      const files = (v.video_files || []).filter(
        (f) => /mp4/i.test(f.file_type || '') && (f.width || 0) >= 1280,
      );
      const file = files.sort((a, b) => (a.width || 0) - (b.width || 0))[0] || v.video_files?.[0];
      if (!file?.link) return null;
      return {
        kind: 'video',
        url: file.link,
        title: stripHtml(v.alt || '') || query,
        creator: v.user?.name || 'Pexels creator',
        license: 'Pexels License',
        licenseUrl: 'https://www.pexels.com/license/',
        source: v.url,
        provider: 'Pexels video',
      };
    })
    .filter(Boolean);
}

async function unsplash(query, key) {
  const url = `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&orientation=landscape&per_page=15`;
  const json = await fetchJson(url, { headers: { authorization: `Client-ID ${key}` } });
  return (json.results || []).map((p) => ({
    url: p.urls?.regular,
    title: stripHtml(p.alt_description) || query,
    creator: p.user?.name || 'Unsplash photographer',
    license: 'Unsplash License',
    licenseUrl: 'https://unsplash.com/license',
    source: p.links?.html,
    provider: 'Unsplash',
  }));
}

async function openverse(query, { flickrOnly = false } = {}) {
  // Flickr items carry no size/aspect metadata, so those filters must be left
  // off that request and applied locally instead.
  const url =
    `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}` +
    `&page_size=15&license_type=all-cc${flickrOnly ? '&source=flickr' : '&size=large&aspect_ratio=wide'}`;
  const json = await fetchJson(url, { attempts: 2, timeout: 20000 });
  return (json.results || [])
    .filter(
      (r) =>
        r.url &&
        landscape(r.width, r.height) &&
        r.width >= 900 &&
        !BAD_TITLE.test(r.title || '') &&
        !MUSEUM_SOURCE.test(r.source || '') &&
        !/\.(svg|gif|tiff?)(\?|$)/i.test(r.url),
    )
    .map((r) => ({
      url: r.width > 3400 && r.thumbnail ? r.thumbnail : r.url,
      // Flickr serves the same photo at several sizes; ask for a big one and
      // keep the original as a fallback.
      fallbackUrl: /live\.staticflickr\.com/.test(r.url) ? r.url : undefined,
      ...(/live\.staticflickr\.com/.test(r.url) ? { url: flickrLarge(r.url) } : {}),
      title: stripHtml(r.title) || query,
      creator: stripHtml(r.creator) || 'Unknown',
      license: r.license
        ? `CC ${String(r.license).toUpperCase()}${r.license_version ? ' ' + r.license_version : ''}`
        : 'Creative Commons',
      licenseUrl: r.license_url || 'https://creativecommons.org/licenses/',
      source: r.foreign_landing_url || r.url,
      provider: 'Openverse',
    }));
}

async function commons(query) {
  const url =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search' +
    `&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}` +
    '&gsrlimit=14&gsrnamespace=6&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=2000';
  const json = await fetchJson(url, { attempts: 2 });
  return Object.values(json?.query?.pages || {})
    .filter((p) => {
      const info = p.imageinfo?.[0];
      return (
        info &&
        /jpeg|webp/.test(info.mime || '') &&
        landscape(info.width, info.height) &&
        info.width >= 1200 &&
        !BAD_TITLE.test(p.title || '') &&
        !ART_CATEGORY.test(p.imageinfo[0].extmetadata?.Categories?.value || '')
      );
    })
    .map((p) => {
      const info = p.imageinfo[0];
      const meta = info.extmetadata || {};
      return {
        url: info.thumburl || info.url,
        title: stripHtml(p.title.replace(/^File:/, '')),
        categories: stripHtml(meta.Categories?.value || ''),
        creator: stripHtml(meta.Artist?.value) || 'Wikimedia Commons contributor',
        license:
          stripHtml(meta.LicenseShortName?.value) || 'Wikimedia Commons',
        licenseUrl:
          stripHtml(meta.LicenseUrl?.value) ||
          'https://commons.wikimedia.org/wiki/Commons:Licensing',
        source: info.descriptionurl,
        provider: 'Wikimedia Commons',
      };
    });
}

/** Real photographs, guaranteed to load. Seeded so a topic is reproducible. */
function flickrLarge(url) {
  // _b is 1024px; _k is 2048px on Flickr.
  return String(url).replace(/_b\.(jpe?g)$/i, '_k.$1');
}

function picsum(query, index = 0) {
  const seed = createHash('sha1').update(`${query}-${index}`).digest('hex').slice(0, 12);
  return [
    {
      url: `https://picsum.photos/seed/${seed}/1600/900`,
      title: `Stock photograph for "${query}"`,
      creator: 'Unsplash contributor',
      license: 'Unsplash License',
      licenseUrl: 'https://unsplash.com/license',
      source: 'https://picsum.photos/',
      provider: 'Lorem Picsum',
    },
  ];
}

function providerChain(settings) {
  const image = settings?.image || {};
  const pexelsKey = image.pexelsKey || process.env.PEXELS_API_KEY || '';
  const unsplashKey = image.unsplashKey || process.env.UNSPLASH_ACCESS_KEY || '';
  const wanted = image.provider || 'auto';
  const media = image.media || 'photos';
  const chain = [];

  if (pexelsKey && (wanted === 'auto' || wanted === 'pexels')) {
    if (media !== 'photos') {
      chain.push({ name: 'Pexels video', search: (q) => pexelsVideos(q, pexelsKey) });
    }
    if (media !== 'video') {
      chain.push({ name: 'Pexels', search: (q) => pexels(q, pexelsKey) });
    }
  }
  if (unsplashKey && (wanted === 'auto' || wanted === 'unsplash') && media !== 'video') {
    chain.push({ name: 'Unsplash', search: (q) => unsplash(q, unsplashKey) });
  }
  // Flickr photos are real photographs, unlike the art and documents that
  // dominate the rest of the Creative Commons corpus.
  if (wanted === 'auto' || wanted === 'openverse') {
    chain.push({ name: 'Openverse Flickr', search: (q) => openverse(q, { flickrOnly: true }) });
  }
  if ((wanted === 'auto' || wanted === 'commons') && media !== 'video') {
    chain.push({ name: 'Wikimedia Commons', search: commons });
  }
  if (media !== 'video') {
    chain.push({ name: 'Lorem Picsum', search: async (q) => picsum(q, chain.index || 0) });
  }
  return chain;
}

/** Names of the sources that will actually be tried, in order. */
export function providerSummary(settings) {
  return providerChain(settings).map((provider) => provider.name);
}

/* ------------------------------- helpers ------------------------------- */

function extensionFor(url, kind = 'image') {
  if (kind === 'video') return '.mp4';
  const match = String(url).match(/\.(jpe?g|png|webp)(?:\?|$)/i);
  return match ? `.${match[1].toLowerCase()}` : '.jpg';
}

function cacheKey(url) {
  return createHash('sha1').update(url).digest('hex');
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/** A designed gradient card with the topic on it, used only as a last resort. */
async function placeholder(file, topic, cacheDir) {
  try {
    const base = path.join(cacheDir, `${cacheKey('gradient' + topic)}.png`);
    if (!(await exists(base))) {
      await run(FFMPEG, [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'gradients=s=1920x1080:c0=0x14251c:c1=0x0d1424:c2=0x1b2b3a:n=3:d=1',
        '-frames:v',
        '1',
        base,
      ]);
    }
    const fontPath =
      (await findFont()) || path.join(HOME, '.local/share/fonts/Roboto-Bold.ttf');
    const ass = await writeCaptionFile({
      file: path.join(cacheDir, `card-${cacheKey(topic)}.ass`),
      caption: topic,
      duration: 2,
      size: { w: 1920, h: 1080 },
      fontPath,
    });
    await run(FFMPEG, [
      '-y',
      '-loop',
      '1',
      '-i',
      base,
      '-vf',
      `ass=filename=${ass}:fontsdir=${path.dirname(fontPath)}`,
      '-frames:v',
      '1',
      file,
    ]);
  } catch {
    await run(FFMPEG, ['-y', '-f', 'lavfi', '-i', 'color=c=0x121a26:s=1920x1080', '-frames:v', '1', file]);
  }
  return {
    file: path.basename(file),
    kind: 'image',
    credit: {
      title: `Generated backdrop — ${topic}`,
      creator: 'Generated locally',
      license: 'No attribution required',
      licenseUrl: '',
      source: '',
      provider: 'Generated',
    },
  };
}

/**
 * Finds and downloads one free-licensed image per query.
 * Successful downloads are cached on disk; providers that rate-limit us are
 * skipped for the rest of the run instead of retried scene after scene.
 */
export async function collectImages({
  queries,
  dir,
  cacheDir,
  topic,
  settings,
  onProgress,
  startAt = 0,
}) {
  const used = new Set();
  const results = [];
  const chain = providerChain(settings);
  const styleSuffix = VISUAL_QUERY[settings?.style?.visual] || '';
  const cooling = new Set();
  await ensureDir(cacheDir);

  for (let i = 0; i < queries.length; i += 1) {
    const query = (queries[i] || topic).trim();
    const plain = query.toLowerCase() === topic.toLowerCase() ? [query] : [query, topic];
    const queryList = styleSuffix ? [`${query} ${styleSuffix}`, ...plain] : plain;
    let chosen = null;

    const sceneNumber = startAt + i + 1;
    chain.index = sceneNumber;
    for (const candidateQuery of queryList) {
      if (chosen || candidateQuery.length < 3) continue;
      for (const provider of chain) {
        if (chosen) break;
        if (cooling.has(provider.name)) continue;
        let candidates = [];
        try {
          candidates = (await provider.search(candidateQuery)).sort(
            (a, b) => rank(b, candidateQuery) - rank(a, candidateQuery),
          );
          // Keyword providers return loose matches: prefer titles that actually
          // mention the topic, but keep the rest as a fallback.
          if (provider.name === 'Openverse' || provider.name === 'Wikimedia Commons') {
            const words = topic.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
            const mentions = (c) => {
              const title = String(c.title || '').toLowerCase();
              return words.length === 0 || words.some((w) => title.includes(w));
            };
            candidates = [...candidates.filter(mentions), ...candidates.filter((c) => !mentions(c))];
          }
        } catch (err) {
          // 429/quota problems: stop using this provider for this run.
          if (err.status === 429 || err.status === 403 || /quota|rate/i.test(err.message)) {
            cooling.add(provider.name);
          }
          continue;
        }

        for (const candidate of candidates) {
          if (!candidate.url || used.has(candidate.url)) continue;
          const kind = candidate.kind === 'video' ? 'video' : 'image';
          try {
            const ext = extensionFor(candidate.url, kind);
            const cached = path.join(cacheDir, `${cacheKey(candidate.url)}${ext}`);
            const target = path.join(dir, `scene-${sceneNumber}${ext}`);
            if (await exists(cached)) {
              await copyFile(cached, target);
            } else {
              const options =
                kind === 'video'
                  ? {
                      timeout: 90000,
                      maxBytes: 80 * 1024 * 1024,
                      accept: 'video/*,*/*',
                      typePattern: /video|octet-stream/,
                    }
                  : { timeout: 25000 };
              let buffer;
              try {
                buffer = await fetchBuffer(candidate.url, options);
              } catch (err) {
                if (!candidate.fallbackUrl) throw err;
                buffer = await fetchBuffer(candidate.fallbackUrl, options);
              }
              if (buffer.length < (kind === 'video' ? 100000 : 15000)) continue;
              await writeFile(cached, buffer);
              await copyFile(cached, target);
            }
            used.add(candidate.url);
            chosen = {
              file: path.basename(target),
              kind,
              credit: { ...candidate, query: candidateQuery },
            };
            break;
          } catch (err) {
            if (err.status === 429 || err.status === 403) {
              cooling.add(provider.name);
              break;
            }
          }
        }
      }
    }

    if (!chosen) chosen = await placeholder(path.join(dir, `scene-${sceneNumber}.jpg`), topic, cacheDir);

    results.push(chosen);
    onProgress?.(i + 1, queries.length, chosen.credit.provider);
  }

  return results;
}
