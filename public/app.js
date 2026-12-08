const state = {
  seconds: 60,
  quality: '1080p',
  aspect: '16:9',
  captions: true,
  settings: null,
  project: null,
  stream: null,
};

const $ = (id) => document.getElementById(id);

const form = $('generate-form');
const topicInput = $('topic');
const generateBtn = $('generate-btn');
const hint = $('hint');
const statusPanel = $('status');
const statusTitle = $('status-title');
const statusPct = $('status-pct');
const barFill = $('bar-fill');
const statusMessage = $('status-message');
const resetBtn = $('reset-btn');
const result = $('result');
const scenesEl = $('scenes');

/* ------------------------------- helpers ------------------------------- */

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(text) {
  return escapeHtml(text).replace(/"/g, '&quot;');
}

function formatSeconds(value) {
  const total = Math.round(value || 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function fileUrl(project, file) {
  return `/files/${project.id}/${file}?v=${encodeURIComponent(project.updatedAt || '')}`;
}

function setChips(containerId, attr) {
  const container = $(containerId);
  container.addEventListener('click', (event) => {
    const btn = event.target.closest('button');
    if (!btn) return;
    [...container.querySelectorAll('button')].forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (attr === 'data-seconds') state.seconds = Number(btn.dataset.seconds);
    else if (attr === 'data-aspect') state.aspect = btn.dataset.aspect;
    else state.quality = btn.dataset.quality;
  });
}

setChips('seconds-chips', 'data-seconds');
setChips('quality-chips', 'data-quality');
setChips('aspect-chips', 'data-aspect');

/* ------------------------------- status -------------------------------- */

function showStatus(visible) {
  statusPanel.hidden = !visible;
}

function setProgress(progress, message, title) {
  const pct = Math.round(Math.min(1, Math.max(0, progress || 0)) * 100);
  barFill.style.width = `${pct}%`;
  statusPct.textContent = `${pct}%`;
  statusMessage.textContent = message || '';
  if (title) statusTitle.textContent = title;
}

/* ------------------------------- scenes -------------------------------- */

function renderScenes(project) {
  scenesEl.innerHTML = '';
  project.scenes.forEach((scene) => {
    const credit = scene.image?.credit || {};
    const creditText = [credit.title, credit.creator, credit.license].filter(Boolean).join(' · ');
    const creditHtml = credit.source
      ? `<a href="${escapeAttr(credit.source)}" target="_blank" rel="noreferrer">${escapeHtml(creditText)}</a>`
      : escapeHtml(creditText);

    const card = document.createElement('article');
    card.className = 'scene';
    card.dataset.index = String(scene.index);
    card.innerHTML = `
      <div class="scene-thumb">
        ${
          scene.image.kind === 'video'
            ? `<video src="${escapeAttr(fileUrl(project, scene.image.file))}" muted loop playsinline preload="metadata"></video>`
            : `<img src="${escapeAttr(fileUrl(project, scene.image.file))}" alt="" loading="lazy" />`
        }
        <span class="scene-index">Scene ${scene.index + 1}</span>
      </div>
      <div class="scene-body">
        <input class="scene-caption-input" maxlength="90" aria-label="On-screen caption"
          value="${escapeAttr(scene.caption)}" />
        <textarea class="scene-narration-input" rows="3" aria-label="Narration"
          >${escapeHtml(scene.narration)}</textarea>
        <div class="scene-tools">
          <button type="button" class="ghost small" data-action="save">Save</button>
          <button type="button" class="ghost small" data-action="image">New image</button>
          <span class="scene-credit">${creditHtml}</span>
        </div>
        <div class="reroll" hidden>
          <input class="reroll-input" placeholder="image keywords, e.g. sleeping baby"
            value="${escapeAttr(scene.imageQuery || '')}" />
          <button type="button" class="ghost small" data-action="reroll">Search</button>
        </div>
      </div>`;
    scenesEl.appendChild(card);
  });
}

async function saveScene(index, card, btn) {
  if (!state.project) return;
  const narration = card.querySelector('.scene-narration-input').value.trim();
  const caption = card.querySelector('.scene-caption-input').value.trim();
  if (!narration) return;

  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const res = await fetch(`/api/projects/${state.project.id}/scenes/${index}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ narration, caption }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save');
    renderProject(data);
  } catch (err) {
    btn.textContent = 'Failed';
    statusMessage.textContent = err.message;
    setTimeout(() => {
      btn.textContent = label;
      btn.disabled = false;
    }, 1600);
  }
}

async function rerollImage(index, card, btn) {
  if (!state.project) return;
  const input = card.querySelector('.reroll-input');
  const query = input.value.trim();
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Searching…';
  try {
    const res = await fetch(`/api/projects/${state.project.id}/scenes/${index}/image`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not swap image');
    renderProject(data);
  } catch (err) {
    btn.textContent = 'Failed';
    statusMessage.textContent = err.message;
    setTimeout(() => {
      btn.textContent = label;
      btn.disabled = false;
    }, 1600);
  }
}

scenesEl.addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-action]');
  if (!btn) return;
  const card = btn.closest('.scene');
  if (!card) return;
  const index = Number(card.dataset.index);

  if (btn.dataset.action === 'save') saveScene(index, card, btn);
  if (btn.dataset.action === 'image') card.querySelector('.reroll').hidden = false;
  if (btn.dataset.action === 'reroll') rerollImage(index, card, btn);
});

scenesEl.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
  const card = event.target.closest('.scene');
  if (!card) return;
  const btn = card.querySelector('[data-action="save"]');
  if (btn) saveScene(Number(card.dataset.index), card, btn);
});

/* ------------------------------- result -------------------------------- */

function renderProject(project) {
  state.project = project;
  result.hidden = false;
  $('result-title').textContent = project.script?.title || project.topic;

  const words = project.script?.wordCount || 0;
  const spoken = project.scenes.reduce((sum, s) => sum + (s.audio?.duration || 0), 0);
  $('result-meta').textContent = [
    project.scenes.length ? `${project.scenes.length} scenes` : null,
    words ? `${words} words` : null,
    spoken ? `${formatSeconds(spoken)} narration` : project.voice ? null : 'silent + captions',
    project.quality,
    project.aspect || '16:9',
  ]
    .filter(Boolean)
    .join(' · ');

  renderScenes(project);

  if (project.description) {
    $('description-wrap').hidden = false;
    $('description').value = `${project.script?.title || project.topic}\n\n${project.script?.scenes
      ?.map((s) => s.narration)
      .join(' ')}\n\n${project.description}`;
  }

  $('srt-btn').href = `/api/projects/${project.id}/subtitles.srt`;
  $('srt-btn').download = `${(project.script?.title || project.topic)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')}.srt`;

  $('video-wrap').hidden = !project.video;
  if (project.video) {
    const video = $('video');
    const src = `/files/${project.id}/${project.video.file}`;
    if (!video.src.endsWith(src)) video.src = src;
    $('download-btn').href = src;
    $('download-btn').download = `${(project.script?.title || project.topic)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')}.mp4`;
    const mb = (project.video.sizeBytes / (1024 * 1024)).toFixed(1);
    $('video-meta').textContent = `${formatSeconds(project.video.duration)} · ${mb} MB · ${project.quality}`;
  }
}

/* ------------------------------- stream -------------------------------- */

function subscribe(id) {
  if (state.stream) state.stream.close();
  const stream = new EventSource(`/api/projects/${id}/events`);
  state.stream = stream;

  stream.onmessage = (event) => {
    const project = JSON.parse(event.data);
    const busy = ['researching', 'images', 'voice', 'rendering'].includes(project.status);
    showStatus(busy || project.status === 'error');
    resetBtn.hidden = busy;

    if (project.status === 'error') {
      setProgress(0, project.error || 'Something went wrong', 'Failed');
      statusPct.textContent = '!';
      barFill.style.width = '100%';
      barFill.style.background = '#ff5f5f';
      generateBtn.disabled = false;
      return;
    }

    if (busy) {
      setProgress(
        project.progress,
        project.message,
        project.status === 'rendering' ? 'Rendering video' : 'Building your video',
      );
    }

    if (project.scenes?.length) renderProject(project);

    if (project.status === 'ready' || project.status === 'done') {
      barFill.style.background = '';
      if (project.status === 'done') {
        showStatus(false);
        setProgress(1, '');
      } else {
        showStatus(false);
      }
      generateBtn.disabled = false;
    }
  };

  stream.onerror = () => {
    if (state.project && ['ready', 'done'].includes(state.project.status)) stream.close();
  };
}

/* ------------------------------- actions ------------------------------- */

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const topic = topicInput.value.trim();
  if (!topic) return;
  generateBtn.disabled = true;
  hint.textContent = '';
  showStatus(true);
  barFill.style.background = '';
  setProgress(0.02, 'Searching for information', 'Building your video');
  $('video-wrap').hidden = true;
  $('video').removeAttribute('src');
  $('description-wrap').hidden = true;

  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        topic,
        seconds: state.seconds,
        voice: $('voice').checked,
        quality: state.quality,
        aspect: state.aspect,
        captions: state.captions,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not start');
    subscribe(data.id);
  } catch (err) {
    setProgress(0, err.message, 'Failed');
    generateBtn.disabled = false;
  }
});

$('render-btn').addEventListener('click', async () => {
  if (!state.project) return;
  showStatus(true);
  setProgress(0.02, 'Queued for rendering', 'Rendering video');
  await fetch('/api/render', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: state.project.id }),
  });
});

$('copy-script').addEventListener('click', async () => {
  if (!state.project?.script) return;
  const script = state.project.scenes
    .map((s) => `[Scene ${s.index + 1} — ${s.caption}]\n${s.narration}`)
    .join('\n\n');
  await navigator.clipboard.writeText(`${state.project.script.title}\n\n${script}`);
  $('copy-script').textContent = 'Copied';
  setTimeout(() => ($('copy-script').textContent = 'Copy script'), 1600);
});

$('copy-description').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('description').value);
  $('copy-description').textContent = 'Copied';
  setTimeout(() => ($('copy-description').textContent = 'Copy description'), 1600);
});

resetBtn.addEventListener('click', () => {
  if (state.stream) state.stream.close();
  state.project = null;
  showStatus(false);
  result.hidden = true;
  generateBtn.disabled = false;
  topicInput.focus();
});

/* ------------------------------ settings ------------------------------- */

function refreshHealth() {
  fetch('/api/health')
    .then((res) => res.json())
    .then((data) => {
      const sources = (data.providers || []).join(' · ');
      hint.textContent = data.voice
        ? `Script, voiceover and rendering run on this machine. Media: ${sources}.`
        : 'Voice model is missing — run `npm run setup` to enable narration. Videos will be silent with captions.';
    })
    .catch(() => {});
}

function fillVoices(voices, selected) {
  const select = $('set-voice');
  select.innerHTML = voices
    .map(
      (voice) =>
        `<option value="${escapeAttr(voice.name)}"${voice.available ? '' : ' disabled'}>${escapeHtml(
          voice.label,
        )}${voice.available ? '' : ' — not installed'}</option>`,
    )
    .join('');
  const chosen =
    voices.find((voice) => voice.name === selected && voice.available) ||
    voices.find((voice) => voice.available);
  select.value = chosen ? chosen.name : selected;
}

function fillOptions(id, items, value) {
  const select = $(id);
  select.innerHTML = items
    .map((item) => `<option value="${escapeAttr(item.id)}">${escapeHtml(item.label)}</option>`)
    .join('');
  select.value = value;
}

function fillSettingsForm(settings) {
  const provider = $('set-provider');
  if (!provider.options.length) {
    provider.innerHTML = settings.providers
      .map((item) => `<option value="${escapeAttr(item.id)}">${escapeHtml(item.label)}</option>`)
      .join('');
  }
  provider.value = settings.image.provider;

  const media = $('set-media');
  if (!media.options.length) {
    media.innerHTML = settings.mediaOptions
      .map((item) => `<option value="${escapeAttr(item.id)}">${escapeHtml(item.label)}</option>`)
      .join('');
  }
  media.value = settings.image.media;

  $('set-pexels').value = '';
  $('set-unsplash').value = '';
  $('pexels-status').textContent = settings.image.hasPexelsKey
    ? settings.image.pexelsKeySaved
      ? 'A Pexels key is saved — leave the field blank to keep it.'
      : 'Using PEXELS_API_KEY from .env.'
    : 'No Pexels key saved. Pexels photos and video clips stay unavailable until you add one.';
  $('unsplash-status').textContent = settings.image.hasUnsplashKey
    ? settings.image.unsplashKeySaved
      ? 'An Unsplash key is saved — leave the field blank to keep it.'
      : 'Using UNSPLASH_ACCESS_KEY from .env.'
    : 'No Unsplash key — optional, photos only.';

  $('set-speed').value = String(settings.voice.speed);
  $('speed-value').textContent = `${Number(settings.voice.speed).toFixed(2)}×`;
  $('set-voice-enabled').checked = settings.voice.enabled;
  $('set-seconds').value = String(settings.output.seconds);
  $('set-quality').value = settings.output.quality;
  $('set-aspect').value = settings.output.aspect;
  $('set-captions').checked = settings.output.captions;

  const style = settings.style;
  const options = settings.styleOptions;
  fillOptions('set-visual', options.visual, style.visual);
  fillOptions('set-motion', options.motion, style.motion);
  fillOptions('set-caption', options.caption, style.caption);
  fillOptions('set-caption-position', options.position, style.position);
  fillOptions(
    'set-fps',
    options.fps.map((fps) => ({ id: String(fps), label: `${fps} fps` })),
    String(style.fps),
  );

  const logo = settings.logo;
  $('set-logo-enabled').checked = logo.enabled;
  $('set-logo-enabled').disabled = !logo.hasFile;
  $('set-logo-size').value = String(logo.size);
  $('logo-size-value').textContent = `${logo.size}%`;
  $('logo-pick-label').textContent = logo.hasFile ? 'Replace image…' : 'Choose image…';
  $('logo-preview').innerHTML = logo.hasFile
    ? `<img src="/logo?v=${Date.now()}" alt="Logo preview" />`
    : '<span>No logo yet</span>';
  $('logo-status').textContent = logo.hasFile
    ? `${logo.name || 'Logo'} — drawn in the top-right corner.`
    : 'No logo uploaded.';
  $('logo-remove').disabled = !logo.hasFile;
}

function applySettings(settings, voices) {
  state.settings = settings;
  state.seconds = settings.output.seconds;
  state.quality = settings.output.quality;
  state.aspect = settings.output.aspect;
  state.captions = settings.output.captions;
  $('voice').checked = settings.voice.enabled;

  document
    .querySelectorAll('#seconds-chips button')
    .forEach((btn) =>
      btn.classList.toggle('active', Number(btn.dataset.seconds) === state.seconds),
    );
  document
    .querySelectorAll('#quality-chips button')
    .forEach((btn) => btn.classList.toggle('active', btn.dataset.quality === state.quality));
  document
    .querySelectorAll('#aspect-chips button')
    .forEach((btn) => btn.classList.toggle('active', btn.dataset.aspect === state.aspect));

  if (voices) fillVoices(voices, settings.voice.name);
  fillSettingsForm(settings);
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    const data = await res.json();
    if (res.ok) applySettings(data.settings, data.voices);
  } catch {}
}

async function saveSettingsForm() {
  const btn = $('settings-save');
  const payload = {
    image: { provider: $('set-provider').value, media: $('set-media').value },
    voice: {
      enabled: $('set-voice-enabled').checked,
      name: $('set-voice').value,
      speed: Number($('set-speed').value),
    },
    output: {
      seconds: Number($('set-seconds').value),
      quality: $('set-quality').value,
      aspect: $('set-aspect').value,
      captions: $('set-captions').checked,
    },
    logo: {
      enabled: $('set-logo-enabled').checked,
      size: Number($('set-logo-size').value),
    },
    style: {
      visual: $('set-visual').value,
      motion: $('set-motion').value,
      caption: $('set-caption').value,
      position: $('set-caption-position').value,
      fps: Number($('set-fps').value),
    },
  };
  const pexels = $('set-pexels').value.trim();
  if (pexels) payload.image.pexelsKey = pexels;
  const unsplash = $('set-unsplash').value.trim();
  if (unsplash) payload.image.unsplashKey = unsplash;

  btn.disabled = true;
  btn.textContent = 'Saving…';
  $('settings-status').textContent = '';
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save settings');
    applySettings(data.settings, data.voices);
    $('settings-status').textContent = 'Saved.';
    refreshHealth();
  } catch (err) {
    $('settings-status').textContent = err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save settings';
  }
}

$('settings-btn').addEventListener('click', async () => {
  $('settings-status').textContent = '';
  $('settings-dialog').showModal();
  await loadSettings();
});
$('settings-close').addEventListener('click', () => $('settings-dialog').close());
$('settings-save').addEventListener('click', saveSettingsForm);
$('settings-form').addEventListener('submit', (event) => {
  event.preventDefault();
  saveSettingsForm();
});
$('set-speed').addEventListener('input', (event) => {
  $('speed-value').textContent = `${Number(event.target.value).toFixed(2)}×`;
});

$('set-logo-size').addEventListener('input', (event) => {
  $('logo-size-value').textContent = `${Number(event.target.value)}%`;
});

async function shrinkLogo(file) {
  const bitmap = await createImageBitmap(file);
  const max = 512;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/png');
}

async function uploadLogo(file) {
  if (!file) return;
  const status = $('logo-status');
  const pick = $('logo-pick-label');
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    status.textContent = 'Choose a PNG, JPEG or WebP image.';
    return;
  }
  pick.textContent = 'Uploading…';
  status.textContent = 'Uploading…';
  try {
    const dataUrl = await shrinkLogo(file);
    const res = await fetch('/api/logo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataUrl, name: file.name }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save the logo');
    applySettings(data.settings, null);
    status.textContent = `Saved ${file.name}.`;
  } catch (err) {
    status.textContent = err.message;
  } finally {
    pick.textContent = state.settings?.logo?.hasFile ? 'Replace image…' : 'Choose image…';
    $('set-logo-file').value = '';
  }
}

async function removeLogo() {
  const status = $('logo-status');
  status.textContent = 'Removing…';
  try {
    const res = await fetch('/api/logo', { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not remove the logo');
    applySettings(data.settings, null);
    status.textContent = 'Logo removed.';
  } catch (err) {
    status.textContent = err.message;
  }
}

$('set-logo-file').addEventListener('change', (event) => {
  uploadLogo(event.target.files?.[0]);
});
$('logo-remove').addEventListener('click', removeLogo);
$('settings-dialog').addEventListener('click', (event) => {
  if (event.target === $('settings-dialog')) $('settings-dialog').close();
});

loadSettings();
refreshHealth();

topicInput.focus();
