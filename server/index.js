import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, readdir, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

import { ensureDir, formatDuration, slug } from './util.js';
import { researchTopic } from './topic.js';
import { buildScript } from './script.js';
import { collectImages, providerSummary } from './images.js';
import { narrate, voiceAvailable, probeDuration, voiceList } from './voice.js';
import { renderVideo, sceneDurations } from './render.js';
import {
  loadSettings,
  saveSettings,
  publicSettings,
  effectiveKeys,
  LOGO_DIR,
} from './settings.js';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data', 'projects');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const projects = new Map();
const streams = new Map();
let renderQueue = Promise.resolve();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

function projectDir(id) {
  return path.join(DATA_DIR, id);
}

function publish(project) {
  const listeners = streams.get(project.id);
  if (listeners) {
    const payload = `data: ${JSON.stringify(project)}\n\n`;
    for (const res of listeners) res.write(payload);
  }
  return persist(project);
}

let persistTimer = new Map();
async function persist(project) {
  // Coalesce rapid progress writes.
  if (persistTimer.has(project.id)) return;
  persistTimer.set(project.id, true);
  setTimeout(async () => {
    persistTimer.delete(project.id);
    try {
      await writeFile(
        path.join(projectDir(project.id), 'project.json'),
        JSON.stringify(project, null, 2),
      );
    } catch {}
  }, 250);
}

function update(project, patch) {
  Object.assign(project, patch);
  project.updatedAt = new Date().toISOString();
  return publish(project);
}

const SCENE_PAD = 0.45;

/** Re-spreads pause padding so edits keep the video at the requested length. */
function redistributePads(project) {
  const spoken = project.scenes.reduce((sum, s) => sum + (s.audio?.duration || 0), 0);
  const shortfall = Math.max(0, project.seconds - (spoken + project.scenes.length * SCENE_PAD));
  const extra = Math.min(1.4, shortfall / Math.max(1, project.scenes.length));
  project.scenes.forEach((scene) => {
    scene.pad = SCENE_PAD + (scene.audio ? extra : 0);
  });
}

function srtTimestamp(seconds) {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

/** One cue per scene, timed to the rendered clip lengths. */
function buildSrt(project) {
  const durations = sceneDurations(project);
  let cursor = 0;
  const cues = project.scenes.map((scene, i) => {
    const start = cursor + 0.2;
    const end = cursor + Math.max(0.6, durations[i] - 0.2);
    cursor += durations[i];
    const text = scene.narration.replace(/\s+/g, ' ').trim();
    return `${i + 1}\n${srtTimestamp(start)} --> ${srtTimestamp(end)}\n${text}\n`;
  });
  return cues.join('\n');
}

function youtubeDescription(project) {
  const lines = ['Sources and image credits', ''];
  if (project.research?.articleUrl) {
    lines.push(`Research: ${project.research.source} — ${project.research.articleUrl}`, '');
  }
  project.scenes.forEach((scene, i) => {
    const c = scene.image?.credit;
    if (!c) return;
    const attribution = [c.title, c.creator, c.license].filter(Boolean).join(' · ');
    lines.push(`${i + 1}. ${attribution}${c.source ? ` — ${c.source}` : ''}`);
  });
  lines.push('', `#shorts #${slug(project.topic).replace(/-/g, '')}`);
  return lines.join('\n');
}

/** Explains why the saved settings cannot run, or null when they are fine. */
function settingsProblem(settings, keys) {
  const { provider, media } = settings.image;
  if (provider === 'pexels' && !keys.pexels) {
    return 'Pexels is selected as the image source, but no Pexels API key is saved. Add one in Settings.';
  }
  if (provider === 'unsplash' && !keys.unsplash) {
    return 'Unsplash is selected as the image source, but no Unsplash access key is saved. Add one in Settings.';
  }
  if (media !== 'photos' && !keys.pexels) {
    return 'Video clips come from Pexels. Add a free Pexels API key in Settings, or switch media back to photos.';
  }
  if (media === 'video' && provider !== 'auto' && provider !== 'pexels') {
    return 'Video clips only come from Pexels. Choose Pexels or Auto as the image source.';
  }
  return null;
}

const ASPECT_IDS = new Set(['16:9', '9:16', '1:1']);

async function generateProject({ topic, seconds, voice, quality, aspect, captions, settings }) {
  const id = randomBytes(5).toString('hex');
  const dir = await ensureDir(projectDir(id));
  const project = {
    id,
    topic: String(topic).trim().slice(0, 120),
    seconds: Number(seconds) || settings.output.seconds,
    voice: Boolean(voice),
    voiceName: settings.voice.name,
    voiceSpeed: settings.voice.speed,
    captions: captions !== false,
    quality: quality === '720p' ? '720p' : '1080p',
    aspect: ASPECT_IDS.has(aspect) ? aspect : settings.output.aspect,
    status: 'researching',
    progress: 0.02,
    message: 'Searching for information',
    createdAt: new Date().toISOString(),
    scenes: [],
    script: null,
    research: null,
    video: null,
    error: null,
    workDir: dir,
  };
  projects.set(id, project);
  publish(project);

  try {
    const research = await researchTopic(project.topic);
    const script = buildScript({ topic: research.title || project.topic, research, seconds: project.seconds });
    await update(project, {
      research,
      script,
      status: 'images',
      progress: 0.18,
      message: research.found
        ? `Found ${research.sentences.length} facts on Wikipedia`
        : 'No article found, writing from the topic alone',
    });

    const images = await collectImages({
      queries: script.scenes.map((s) => s.imageQuery),
      dir,
      cacheDir: path.join(ROOT, 'data', 'cache', 'images'),
      topic: research.topic || research.title || project.topic,
      settings,
      onProgress: (done, total, provider) => {
        update(project, {
          progress: 0.18 + (done / total) * 0.3,
          message: `Free media ${done}/${total} · ${provider}`,
        });
      },
    });

    const scenes = script.scenes.map((scene, i) => ({
      ...scene,
      image: { file: images[i].file, kind: images[i].kind || 'image', credit: images[i].credit },
      audio: null,
    }));

    const tts = project.voice && (await voiceAvailable(project.voiceName));
    await update(project, {
      scenes,
      status: tts ? 'voice' : 'ready',
      progress: tts ? 0.5 : 0.9,
      message: tts ? 'Recording narration' : 'Script and images ready',
    });

    if (tts) {
      for (let i = 0; i < scenes.length; i += 1) {
        update(project, {
          progress: 0.5 + (i / scenes.length) * 0.45,
          message: `Recording scene ${i + 1} of ${scenes.length}`,
        });
        const audio = await narrate(scenes[i].narration, path.join(dir, `scene-${i + 1}.wav`), {
          voice: project.voiceName,
          speed: project.voiceSpeed,
        });
        if (audio) {
          scenes[i].audio = { file: path.basename(audio.file), duration: audio.duration };
        }
        await update(project, { scenes });
      }
    }

    // Spread any shortfall against the requested length across the scenes so a
    // "60 second" video really is about 60 seconds.
    redistributePads(project);
    const estimated = sceneDurations(project).reduce((sum, d) => sum + d, 0);

    await update(project, {
      status: 'ready',
      progress: 1,
      message: `Ready — about ${formatDuration(estimated)} of video`,
      description: youtubeDescription(project),
    });
  } catch (err) {
    await update(project, {
      status: 'error',
      error: err.message || 'Generation failed',
      message: err.message || 'Generation failed',
    });
  }

  return project;
}

async function renderProject(id) {
  const project = projects.get(id);
  if (!project) throw new Error('Project not found');
  if (project.status === 'rendering') return project;
  if (!project.scenes?.length) throw new Error('Generate the script first');

  update(project, { status: 'rendering', progress: 0.02, message: 'Preparing render', error: null });
  try {
    const settings = await loadSettings();
    const logo =
      settings.logo.enabled && settings.logo.file
        ? { path: path.join(LOGO_DIR, settings.logo.file), size: settings.logo.size }
        : null;
    const video = await renderVideo({
      project,
      workDir: project.workDir,
      logo,
      style: settings.style,
      onProgress: ({ progress, message }) => update(project, { progress, message }),
    });
    await update(project, {
      status: 'done',
      progress: 1,
      video,
      message: 'Video ready',
      description: youtubeDescription(project),
    });
  } catch (err) {
    await update(project, {
      status: 'error',
      error: err.message || 'Render failed',
      message: 'Render failed',
    });
  }
  return project;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

async function readBody(req, limit = 1e6) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function serveFile(res, file, { download } = {}) {
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': info.size,
      'cache-control': ext === '.mp4' ? 'public, max-age=3600' : 'no-store',
      ...(download ? { 'content-disposition': `attachment; filename="${download}"` } : {}),
    });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  try {
    // --- API -------------------------------------------------------------
    if (pathname === '/api/health') {
      const settings = await loadSettings();
      return sendJson(res, 200, {
        ok: true,
        voice: await voiceAvailable(settings.voice.name),
        providers: providerSummary(settings),
        media: settings.image.media,
      });
    }

    if (pathname === '/api/settings') {
      if (req.method === 'GET') {
        const settings = await loadSettings();
        return sendJson(res, 200, {
          settings: publicSettings(settings),
          voices: await voiceList(),
        });
      }
      if (req.method === 'POST') {
        const body = await readBody(req);
        const settings = await saveSettings(body);
        return sendJson(res, 200, {
          settings: publicSettings(settings),
          voices: await voiceList(),
        });
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    if (pathname === '/api/logo' && (req.method === 'POST' || req.method === 'DELETE')) {
      const body = req.method === 'POST' ? await readBody(req, 4e6) : {};
      const existing = await readdir(LOGO_DIR).catch(() => []);

      if (body.remove || req.method === 'DELETE') {
        for (const file of existing) await rm(path.join(LOGO_DIR, file), { force: true });
        const settings = await saveSettings({
          logo: { enabled: false, file: '', name: '' },
        });
        return sendJson(res, 200, { settings: publicSettings(settings) });
      }

      const match = String(body.dataUrl || '').match(
        /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/,
      );
      if (!match) {
        return sendJson(res, 400, { error: 'Choose a PNG, JPEG or WebP image' });
      }
      const bytes = Buffer.from(match[2], 'base64');
      if (!bytes.length) return sendJson(res, 400, { error: 'That image is empty' });
      if (bytes.length > 2 * 1024 * 1024) {
        return sendJson(res, 400, { error: 'Logo must be under 2 MB' });
      }

      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      await ensureDir(LOGO_DIR);
      for (const file of existing) await rm(path.join(LOGO_DIR, file), { force: true });
      await writeFile(path.join(LOGO_DIR, `logo.${ext}`), bytes);

      const settings = await saveSettings({
        logo: {
          enabled: true,
          file: `logo.${ext}`,
          name: String(body.name || `logo.${ext}`).slice(0, 80),
        },
      });
      return sendJson(res, 200, { settings: publicSettings(settings) });
    }

    if (pathname === '/logo') {
      const settings = await loadSettings();
      if (!settings.logo.file) return sendJson(res, 404, { error: 'No logo uploaded' });
      return serveFile(res, path.join(LOGO_DIR, settings.logo.file));
    }

    if (pathname === '/api/generate' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.topic || !String(body.topic).trim()) {
        return sendJson(res, 400, { error: 'A topic is required' });
      }
      const settings = await loadSettings();
      const blocked = settingsProblem(settings, effectiveKeys(settings));
      if (blocked) return sendJson(res, 400, { error: blocked });
      const project = await generateProject({
        topic: body.topic,
        seconds: body.seconds,
        voice: body.voice,
        quality: body.quality,
        aspect: body.aspect,
        captions: body.captions,
        settings,
      });
      return sendJson(res, 200, { id: project.id });
    }

    if (pathname === '/api/render' && req.method === 'POST') {
      const body = await readBody(req);
      const project = projects.get(body.id);
      if (!project) return sendJson(res, 404, { error: 'Project not found' });
      renderQueue = renderQueue.then(() => renderProject(body.id)).catch(() => {});
      return sendJson(res, 200, { ok: true, queued: true });
    }

    if (pathname === '/api/projects' && req.method === 'GET') {
      const dirs = await readdir(DATA_DIR).catch(() => []);
      const list = [];
      for (const dir of dirs.slice(-40)) {
        try {
          const raw = await readFile(path.join(DATA_DIR, dir, 'project.json'), 'utf8');
          const p = JSON.parse(raw);
          list.push({
            id: p.id,
            topic: p.topic,
            status: p.status,
            seconds: p.seconds,
            video: p.video,
            thumb: p.scenes?.[0]?.image?.file,
            createdAt: p.createdAt,
          });
        } catch {}
      }
      list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return sendJson(res, 200, { projects: list });
    }

    const eventsMatch = pathname.match(/^\/api\/projects\/([a-f0-9]+)\/events$/);
    if (eventsMatch) {
      const id = eventsMatch[1];
      const project = projects.get(id);
      if (!project) return sendJson(res, 404, { error: 'Project not found' });
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify(project)}\n\n`);
      if (!streams.has(id)) streams.set(id, new Set());
      streams.get(id).add(res);
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => {
        clearInterval(keepAlive);
        streams.get(id)?.delete(res);
      });
      return;
    }

    const projectMatch = pathname.match(/^\/api\/projects\/([a-f0-9]+)$/);
    if (projectMatch) {
      const project = projects.get(projectMatch[1]);
      if (!project) {
        try {
          const raw = await readFile(
            path.join(DATA_DIR, projectMatch[1], 'project.json'),
            'utf8',
          );
          const loaded = JSON.parse(raw);
          loaded.workDir = projectDir(loaded.id);
          projects.set(loaded.id, loaded);
          return sendJson(res, 200, loaded);
        } catch {
          return sendJson(res, 404, { error: 'Project not found' });
        }
      }
      return sendJson(res, 200, project);
    }

    // --- project media ----------------------------------------------------
    // --- editing ----------------------------------------------------------
    const sceneMatch = pathname.match(/^\/api\/projects\/([a-f0-9]+)\/scenes\/(\d+)$/);
    if (sceneMatch && req.method === 'PATCH') {
      const project = projects.get(sceneMatch[1]);
      if (!project) return sendJson(res, 404, { error: 'Project not found' });
      const index = Number(sceneMatch[2]);
      const scene = project.scenes[index];
      if (!scene) return sendJson(res, 404, { error: 'Scene not found' });

      const body = await readBody(req);
      if (typeof body.narration === 'string' && body.narration.trim()) {
        scene.narration = body.narration.trim().slice(0, 600);
      }
      if (typeof body.caption === 'string' && body.caption.trim()) {
        scene.caption = body.caption.trim().slice(0, 90);
      }

      if (project.voice && (await voiceAvailable(project.voiceName))) {
        const audio = await narrate(
          scene.narration,
          path.join(project.workDir, `scene-${index + 1}.wav`),
          { voice: project.voiceName, speed: project.voiceSpeed },
        );
        scene.audio = audio
          ? { file: `scene-${index + 1}.wav`, duration: audio.duration }
          : null;
      }

      redistributePads(project);
      project.video = null;
      project.description = youtubeDescription(project);
      await update(project, {
        status: 'ready',
        progress: 1,
        message: 'Scene updated — render again to apply',
      });
      return sendJson(res, 200, project);
    }

    const imageMatch = pathname.match(/^\/api\/projects\/([a-f0-9]+)\/scenes\/(\d+)\/image$/);
    if (imageMatch && req.method === 'POST') {
      const project = projects.get(imageMatch[1]);
      if (!project) return sendJson(res, 404, { error: 'Project not found' });
      const index = Number(imageMatch[2]);
      const scene = project.scenes[index];
      if (!scene) return sendJson(res, 404, { error: 'Scene not found' });

      const body = await readBody(req);
      const query =
        String(body.query || '').trim() ||
        project.research?.topic ||
        project.topic;

      update(project, { message: `Searching media for “${query}”` });
      const [found] = await collectImages({
        queries: [query],
        dir: project.workDir,
        cacheDir: path.join(ROOT, 'data', 'cache', 'images'),
        topic: project.research?.topic || project.topic,
        settings: await loadSettings(),
        startAt: index,
      });
      scene.image = { file: found.file, kind: found.kind || 'image', credit: found.credit };
      scene.imageQuery = query;
      project.video = null;
      project.description = youtubeDescription(project);
      await update(project, {
        status: 'ready',
        progress: 1,
        message: `New image for scene ${index + 1}`,
      });
      return sendJson(res, 200, project);
    }

    const srtMatch = pathname.match(/^\/api\/projects\/([a-f0-9]+)\/subtitles\.srt$/);
    if (srtMatch) {
      const project = projects.get(srtMatch[1]);
      if (!project?.scenes?.length) return sendJson(res, 404, { error: 'Project not found' });
      res.writeHead(200, {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="${slug(project.topic)}.srt"`,
        'cache-control': 'no-store',
      });
      return res.end(buildSrt(project));
    }

    const fileMatch = pathname.match(/^\/files\/([a-f0-9]+)\/(.+)$/);
    if (fileMatch) {
      const [, id, rest] = fileMatch;
      const safe = rest.split('/').filter((p) => p && p !== '..').join('/');
      const file = path.join(projectDir(id), safe);
      const isVideo = safe.endsWith('.mp4');
      return serveFile(res, file, {
        download: isVideo ? `${slug(safe.replace('.mp4', ''))}.mp4` : undefined,
      });
    }

    // --- static -----------------------------------------------------------
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    return serveFile(res, file);
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Server error' });
  }
});

await ensureDir(DATA_DIR);
await voiceAvailable();

server.listen(PORT, HOST, () => {
  console.log(`topic-to-video listening on http://${HOST}:${PORT}`);
});

export { server };
