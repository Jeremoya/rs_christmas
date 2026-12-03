'use strict';

const els = {
  stage: document.getElementById('stage'),
  queue: document.getElementById('queue'),
  queueCount: document.getElementById('queue-count'),
  queueHint: document.getElementById('queue-hint'),
  queueEmpty: document.getElementById('queue-empty'),
  history: document.getElementById('history'),
  historyCount: document.getElementById('history-count'),
  historyEmpty: document.getElementById('history-empty'),
  wheelInfo: document.getElementById('wheel-info'),
  infoChance: document.getElementById('info-chance'),
  infoPool: document.getElementById('info-pool'),
  snow: document.getElementById('snow'),
  undoBtn: document.getElementById('undo-btn'),
  resetBtn: document.getElementById('reset-btn'),
  form: document.getElementById('add-form'),
  name: document.getElementById('f-name'),
  song: document.getElementById('f-song'),
  artist: document.getElementById('f-artist'),
  notes: document.getElementById('f-notes'),
  formError: document.getElementById('form-error'),
  wheelOverlay: document.getElementById('wheel-overlay'),
  wheel: document.getElementById('wheel'),
  wheelSkip: document.getElementById('wheel-skip'),
  wheelResult: document.getElementById('wheel-result'),
  wheelTitle: document.getElementById('wheel-title'),
  wheelArtist: document.getElementById('wheel-artist'),
  wheelOriginal: document.getElementById('wheel-original'),
  wheelContinue: document.getElementById('wheel-continue'),
  wheelMercy: document.getElementById('wheel-mercy'),
  confetti: document.getElementById('confetti'),
  resetOverlay: document.getElementById('reset-overlay'),
  resetConfirm: document.getElementById('reset-confirm'),
  resetGo: document.getElementById('reset-go'),
  resetCancel: document.getElementById('reset-cancel'),
};

const SPIN_MS = 4400;
const MAX_LABEL = 27;

let state = null;
let wheelRotation = 0;
let spinning = false;
let dragging = false;
let spinTimer = null;
let wheelEntry = null;

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);

const timeOf = (iso) => {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
  return data;
}

async function refresh() {
  if (dragging || spinning) return;
  try {
    state = await api('/api/state');
    render();
  } catch (error) {
    console.error(error);
  }
}

function render() {
  if (!state) return;
  const { wheel } = state;
  els.wheelInfo.textContent =
    `🎡 ${wheel.remaining}/${wheel.total} classics left · ${Math.round(wheel.chance * 100)}% chance`;
  els.infoChance.textContent = `${Math.round(wheel.chance * 100)}%`;
  els.infoPool.textContent = `${wheel.remaining}/${wheel.total} classics left`;
  els.undoBtn.disabled = !state.can_undo;
  renderStage();
  renderQueue();
  renderHistory();
}

function renderStage() {
  const { current, next } = state;
  if (current) {
    const swapped = current.wheel_used;
    els.stage.innerHTML = `
      <div class="stage-card live-card">
        <span class="eyebrow live">● On stage</span>
        <h2 class="name">${esc(current.name)}</h2>
        <p class="song">${esc(current.display_song)}</p>
        ${current.display_artist ? `<p class="artist">${esc(current.display_artist)}</p>` : ''}
        ${swapped ? `<p class="small muted">🎄 wheel pick — originally “${esc(current.song)}”</p>` : ''}
        ${current.notes ? `<p class="notes">${esc(current.notes)}</p>` : ''}
        <div class="stage-actions">
          <button class="primary big" data-action="done">Done ✓</button>
          ${swapped ? '<button class="ghost" data-action="mercy">Mercy</button>' : ''}
        </div>
      </div>`;
    return;
  }
  if (next) {
    els.stage.innerHTML = `
      <div class="stage-card">
        <span class="eyebrow">Next up</span>
        <h2 class="name">${esc(next.name)}</h2>
        <p class="song">${esc(next.song)}</p>
        ${next.display_artist ? `<p class="artist">${esc(next.display_artist)}</p>` : ''}
        ${next.notes ? `<p class="notes">${esc(next.notes)}</p>` : ''}
        <div class="stage-actions">
          <button class="primary big" data-action="arrive">They're here 🎤</button>
        </div>
      </div>`;
    return;
  }
  els.stage.innerHTML = `
    <div class="stage-card empty-stage">
      <span class="eyebrow">Next up</span>
      <h2 class="name">Nobody…</h2>
      <p class="muted">Add a singer below to get the party started.</p>
    </div>`;
}

function renderQueue() {
  const queue = state.queue;
  els.queueCount.textContent = queue.length ? `(${queue.length})` : '';
  els.queueEmpty.hidden = queue.length > 0;
  els.queueHint.hidden = queue.length < 2;
  els.queue.innerHTML = queue
    .map(
      (entry, index) => `
      <li class="row ${index === 0 ? 'next-row' : ''}" draggable="true" data-id="${entry.id}">
        <span class="grip" aria-hidden="true">⠿</span>
        <span class="pos">${index + 1}</span>
        <div class="row-main">
          <span class="row-name">${esc(entry.name)}</span>
          <span class="row-song">${esc(entry.song)}${entry.display_artist ? ` · ${esc(entry.display_artist)}` : ''}</span>
          ${entry.notes ? `<span class="row-notes">${esc(entry.notes)}</span>` : ''}
        </div>
        <button class="icon danger" data-action="remove" data-id="${entry.id}" title="Remove from queue">✕</button>
      </li>`,
    )
    .join('');
}

function renderHistory() {
  const history = state.history;
  els.historyCount.textContent = history.length ? `(${history.length})` : '';
  els.historyEmpty.hidden = history.length > 0;
  els.history.innerHTML = history
    .map((entry) =>
      entry.wheel_used
        ? `<li class="row history-row">
             <span class="pos">${timeOf(entry.finished_at)}</span>
             <div class="row-main">
               <span class="row-name">${esc(entry.name)}</span>
               <span class="row-song">🎄 ${esc(entry.wheel_song)}${entry.display_artist ? ` · ${esc(entry.display_artist)}` : ''}</span>
               <span class="row-notes">wheel replaced “${esc(entry.song)}”</span>
             </div>
           </li>`
        : `<li class="row history-row">
             <span class="pos">${timeOf(entry.finished_at)}</span>
             <div class="row-main">
               <span class="row-name">${esc(entry.name)}</span>
               <span class="row-song">${esc(entry.song)}${entry.display_artist ? ` · ${esc(entry.display_artist)}` : ''}</span>
               ${entry.notes ? `<span class="row-notes">${esc(entry.notes)}</span>` : ''}
             </div>
           </li>`,
    )
    .join('');
}

async function arrive() {
  try {
    const result = await api('/api/current/arrive', { method: 'POST' });
    state = await api('/api/state');
    render();
    if (result.wheel) openWheel(result);
  } catch (error) {
    alert(error.message);
  }
}

async function markDone() {
  try {
    await api('/api/current/done', { method: 'POST' });
    await refresh();
  } catch (error) {
    alert(error.message);
  }
}

async function showMercy() {
  try {
    await api('/api/current/mercy', { method: 'POST' });
    await refresh();
  } catch (error) {
    alert(error.message);
  }
}

/* ---------- Wheel ---------- */

function buildWheel() {
  const classics = state.classics;
  const slice = 360 / classics.length;
  const colors = classics.map((_, index) => (index % 2 ? '#123f29' : '#7a1f1f'));
  els.wheel.style.background = `conic-gradient(from 0deg, ${colors
    .map((color, index) => `${color} ${index * slice}deg ${(index + 1) * slice}deg`)
    .join(', ')})`;
  const labels = classics.map((classic, index) => {
    const label = document.createElement('span');
    label.className = 'slice-label';
    const angle = index * slice + slice / 2;
    label.style.setProperty('--a', `${angle}deg`);
    // Rotating by angle + 90deg makes the text run radially from the rim
    // towards the hub. On the half where that would be upside down, flip it.
    if ((angle + 90) % 360 > 90 && (angle + 90) % 360 < 270) {
      label.classList.add('flip');
    }
    const title =
      classic.title.length > MAX_LABEL ? `${classic.title.slice(0, MAX_LABEL - 1)}…` : classic.title;
    label.textContent = title;
    return label;
  });
  els.wheel.replaceChildren(...labels);
}

function openWheel(result) {
  wheelEntry = result.entry;
  const classic = state.classics.find((item) => item.title === result.wheel_song) || {};
  spinning = true;
  els.wheelTitle.textContent = result.wheel_song;
  els.wheelArtist.textContent = classic.artist || '';
  els.wheelOriginal.textContent = result.entry.artist
    ? `instead of “${result.entry.song}” — ${result.entry.artist}`
    : `instead of “${result.entry.song}”`;
  els.wheelResult.hidden = true;
  els.wheelSkip.hidden = false;
  els.confetti.replaceChildren();
  els.wheelOverlay.hidden = false;

  els.wheel.style.transition = 'none';
  els.wheel.style.transform = `rotate(${wheelRotation}deg)`;
  void els.wheel.offsetWidth;

  const slice = 360 / state.classics.length;
  const center = result.wheel_index * slice + slice / 2;
  const delta = (((-center - wheelRotation) % 360) + 360) % 360;
  wheelRotation += 360 * 5 + delta + (Math.random() * 6 - 3);
  els.wheel.style.transition = `transform ${SPIN_MS}ms cubic-bezier(.15, .9, .25, 1)`;
  els.wheel.style.transform = `rotate(${wheelRotation}deg)`;

  clearTimeout(spinTimer);
  spinTimer = setTimeout(revealWheel, SPIN_MS + 120);
}

function revealWheel() {
  clearTimeout(spinTimer);
  if (!els.wheelResult.hidden) return;
  els.wheelSkip.hidden = true;
  els.wheelResult.hidden = false;
  launchConfetti();
}

function launchConfetti() {
  const colors = ['#f8e7c2', '#d64545', '#e8b04b', '#7fb069', '#f3f3f3'];
  const pieces = [];
  for (let index = 0; index < 80; index += 1) {
    const piece = document.createElement('i');
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[index % colors.length];
    piece.style.animationDelay = `${Math.random() * 0.8}s`;
    piece.style.animationDuration = `${1.8 + Math.random() * 1.6}s`;
    const size = `${5 + Math.random() * 7}px`;
    piece.style.width = size;
    piece.style.height = size;
    piece.style.setProperty('--drift', `${Math.random() * 160 - 80}px`);
    pieces.push(piece);
  }
  els.confetti.replaceChildren(...pieces);
}

function closeWheel() {
  clearTimeout(spinTimer);
  els.wheelOverlay.hidden = true;
  els.confetti.replaceChildren();
  spinning = false;
  refresh();
}

els.wheelOverlay.addEventListener('click', (event) => {
  if (event.target.closest('.wheel-result')) return;
  if (els.wheelResult.hidden) revealWheel();
});
els.wheelContinue.addEventListener('click', closeWheel);
els.wheelMercy.addEventListener('click', async () => {
  closeWheel();
  await showMercy();
});

/* ---------- Queue drag & drop ---------- */

els.queue.addEventListener('dragstart', (event) => {
  const row = event.target.closest('li.row');
  if (!row) return;
  dragging = true;
  row.classList.add('dragging');
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', row.dataset.id);
});

els.queue.addEventListener('dragover', (event) => {
  event.preventDefault();
  const dragged = els.queue.querySelector('li.row.dragging');
  const over = event.target.closest('li.row');
  if (!dragged || !over || over === dragged) return;
  const rect = over.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  els.queue.insertBefore(dragged, after ? over.nextSibling : over);
});

els.queue.addEventListener('drop', async (event) => {
  event.preventDefault();
  const ids = [...els.queue.querySelectorAll('li.row')].map((row) => Number(row.dataset.id));
  dragging = false;
  try {
    await api('/api/reorder', { method: 'POST', body: { ids } });
  } catch (error) {
    console.error(error);
  }
  await refresh();
});

els.queue.addEventListener('dragend', () => {
  dragging = false;
  els.queue.querySelectorAll('li.row.dragging').forEach((row) => row.classList.remove('dragging'));
});

/* ---------- Click delegation ---------- */

els.stage.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  if (button.dataset.action === 'arrive') arrive();
  if (button.dataset.action === 'done') markDone();
  if (button.dataset.action === 'mercy') showMercy();
});

els.queue.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action="remove"]');
  if (!button) return;
  try {
    await api(`/api/queue/${button.dataset.id}`, { method: 'DELETE' });
    await refresh();
  } catch (error) {
    alert(error.message);
  }
});

/* ---------- Add form ---------- */

els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  els.formError.hidden = true;
  try {
    await api('/api/queue', {
      method: 'POST',
      body: { name: els.name.value, song: els.song.value, artist: els.artist.value, notes: els.notes.value },
    });
    els.name.value = '';
    els.song.value = '';
    els.artist.value = '';
    els.notes.value = '';
    els.name.focus();
    await refresh();
  } catch (error) {
    els.formError.textContent = error.message;
    els.formError.hidden = false;
  }
});

/* ---------- Undo & reset ---------- */

els.undoBtn.addEventListener('click', async () => {
  try {
    await api('/api/undo', { method: 'POST' });
    await refresh();
  } catch (error) {
    alert(error.message);
  }
});

els.resetBtn.addEventListener('click', () => {
  els.resetConfirm.value = '';
  els.resetGo.disabled = true;
  els.resetOverlay.hidden = false;
  els.resetConfirm.focus();
});

els.resetConfirm.addEventListener('input', () => {
  els.resetGo.disabled = els.resetConfirm.value.trim().toUpperCase() !== 'RESET';
});

els.resetCancel.addEventListener('click', () => {
  els.resetOverlay.hidden = true;
});

els.resetGo.addEventListener('click', async () => {
  try {
    await api('/api/reset', { method: 'POST' });
    els.resetOverlay.hidden = true;
    await refresh();
  } catch (error) {
    alert(error.message);
  }
});

/* ---------- Decorations ---------- */

function buildSnow() {
  if (!els.snow) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const flakes = [];
  for (let index = 0; index < 28; index += 1) {
    const flake = document.createElement('i');
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.setProperty('--size', `${2 + Math.random() * 4}px`);
    flake.style.setProperty('--dur', `${9 + Math.random() * 11}s`);
    flake.style.setProperty('--delay', `${-Math.random() * 20}s`);
    flake.style.setProperty('--drift', `${Math.random() * 70 - 35}px`);
    flake.style.opacity = `${0.3 + Math.random() * 0.5}`;
    flakes.push(flake);
  }
  els.snow.replaceChildren(...flakes);
}

/* ---------- Boot ---------- */

(async function init() {
  buildSnow();
  await refresh();
  if (state) buildWheel();
  setInterval(refresh, 2000);
})();
