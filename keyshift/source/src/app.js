import { mergeChunk } from './notes.js';
import { loadModel, transcribe, backendName, MODEL_RATE } from './engine.js';
import { HFT, blockInput, extractNotes, frameCount, HFT_SENSITIVITY } from './hft.js';
import { loadHftEngine, runBlock, engineInfo } from './hftEngine.js';
import { openCleaner, VOCAL_RATE } from './vocals.js';
import { openMedia, resampleMono } from './media.js';
import { Player } from './player.js';
import { melodyNotes } from './melody.js';
import {
  KEY_CHOICES, detectKey, detectChords, chordName, noteNamer, midiName, defaultKeyId, keyLabel,
  shiftBetween,
} from './theory.js';
import { buildMidi, saveFile, insideClaude } from './files.js';

/* global MODEL_JSON, MODEL_B64, DEMO_NOTES */

const $ = id => document.getElementById(id);
const ASSET_BASE = new URL('./', location.href).href;
const player = new Player(ASSET_BASE);

const S = {
  sourceName: 'Example: Eb gospel progression',
  fileBase: 'example',
  isDemo: true,
  missingDemo: false,
  mono: null,         // whole file, mono, at sr
  sr: 44100,
  fromManual: false,  // the viewer picked "Played in" themselves
  running: false,
  stopAsked: false,
  longest: 0,
  notes: [],          // transcribed notes, original pitch, section-relative times
  part: 'full',
  pass: 0,            // 0 for manual practice, 1 then 2 for guided playback
  chords: [],         // chord segments, original pitch
  key: null,
  fromId: 'Eb',
  fromMode: 'major',
  toId: 'Db',
  dir: 'nearest',
  semis: -2,
  hear: 'audio',
  busy: false,
};

const store = {
  get(k, d) { try { const v = localStorage.getItem('keyshift.' + k); return v === null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('keyshift.' + k, v); } catch (e) { /* storage unavailable */ } },
};

function fmt(t) {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function sectionEnd(seconds) {
  const tenths = Math.ceil(seconds * 10);
  return fmt(tenths / 10) + (tenths % 10 ? '.' + tenths % 10 : '');
}

function parseTime(str) {
  str = String(str).trim();
  if (!str) return NaN;
  const parts = str.split(':').map(Number);
  if (parts.some(isNaN)) return NaN;
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

function pcOf(id) {
  return KEY_CHOICES.find(k => k.id === id).pc;
}

const fromNamer = () => noteNamer(S.fromId, S.fromMode);
const toNamer = () => noteNamer(S.toId, S.fromMode);

/* ---------- Key panel ---------- */

function fillKeySelects() {
  for (const sel of [$('fromKey'), $('toKey')]) {
    sel.innerHTML = '';
    for (const k of KEY_CHOICES) {
      const o = document.createElement('option');
      o.value = k.id;
      o.textContent = k.id;
      sel.appendChild(o);
    }
  }
}

function setSeg(segId, value) {
  for (const b of $(segId).querySelectorAll('button')) {
    const on = b.dataset.v === value;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function updateKeyUI() {
  $('fromKey').value = S.fromId;
  $('fromMode').value = S.fromMode;
  $('toKey').value = S.toId;
  setSeg('dirSeg', S.dir);
  const det = S.key ? keyLabel(defaultKeyId(S.key.pc, S.key.mode), S.key.mode) : '';
  $('keyDetected').textContent = S.key ? 'Detected: ' + det : 'No key yet';
  $('keyDetected').classList.toggle('warn', !!(S.key && !S.key.confident));
  $('keyHint').hidden = !(S.key && !S.key.confident);
  const n = Math.abs(S.semis);
  const word = n === 1 ? 'semitone' : 'semitones';
  $('shiftText').textContent = S.semis === 0
    ? 'Same key, no shift'
    : (S.semis < 0 ? 'Down ' : 'Up ') + n + ' ' + word;
  $('fromTo').textContent = keyLabel(S.fromId, S.fromMode) + ' to ' + keyLabel(S.toId, S.fromMode);
  $('chartKey').textContent = keyLabel(S.toId, S.fromMode);
}

function recompute() {
  S.semis = shiftBetween(pcOf(S.fromId), pcOf(S.toId), S.dir);
  player.setSemitones(S.semis);
  updateKeyUI();
  layoutKeyboard();
  renderChart();
  draw(true);
}

/* ---------- Analysis ---------- */

function analyze(notes, duration) {
  S.notes = notes;
  refreshPart();
  S.key = detectKey(notes);
  if (!S.fromManual) {
    S.fromId = defaultKeyId(S.key.pc, S.key.mode);
    S.fromMode = S.key.mode;
  }
  S.chords = detectChords(notes, duration);
  S.playChords = S.chords.filter(c => c.root !== null);
  recompute();
}

// Only the player and keyboard see the practice selection. Keep the complete
// transcription for key detection, chord navigation and exports.
function refreshPart() {
  const notes = S.part === 'melody' ? melodyNotes(S.notes) : S.notes;
  S.longest = notes.reduce((max, n) => Math.max(max, n.d), 0);
  player.setNotes(notes);
  $('guided').disabled = S.busy || !notes.length || !player.audio;
  for (const b of $('practiceSeg').querySelectorAll('button')) b.disabled = !notes.length;
}

function selectPart(part, pass = 0) {
  if (!pass && player.leadIn > 0) player.seek(0);
  S.pass = pass;
  S.part = part;
  setSeg('practiceSeg', part);
  $('instrument').classList.toggle('solo', part === 'melody');
  $('melodyLine').hidden = part !== 'melody';
  refreshPart();
  layoutKeyboard();
  draw(true);
}

// A mixed recording cannot isolate one line. Part buttons switch to the
// piano, and choosing the original recording restores the full display.
function practicePart(part, pass = 0) {
  selectPart(part, pass);
  setHear('notes');
}

async function startPass(pass) {
  player.stop();
  clearLoop();
  practicePart(pass === 1 ? 'melody' : 'full', pass);
  await togglePlay();
  if (!player.playing) S.pass = 0;
}

function updatePractice() {
  const seconds = Math.min(4, Math.ceil(player.leadIn));
  const message = S.pass
    ? (S.pass === 1 ? '1 of 2 · Melody' : '2 of 2 · Both hands') +
      (seconds ? ' · Get ready ' + seconds : player.playing ? '' : ' · Paused')
    : S.part === 'melody' ? 'One note at a time · Estimated melody'
      : 'Learn the melody first, then add both hands.';
  const hint = $('practiceHint');
  if (hint.textContent !== message) hint.textContent = message;
  const action = $('guided').querySelector('span');
  const label = S.pass ? 'Stop practice' : 'Play two passes';
  if (action.textContent !== label) {
    action.textContent = label;
    $('passIcon').setAttribute('d', S.pass ? 'M5 5h14v14H5z' : 'M4 4l10 8-10 8zM20 4v16');
  }
}

/* ---------- Chord chart ---------- */

function renderChart() {
  const ol = $('chart');
  ol.innerHTML = '';
  const nmTo = toNamer(), nmFrom = fromNamer();
  (S.playChords || []).forEach((c, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.i = i;
    b.innerHTML = '<span class="ct">' + fmt(c.start) + '</span><span class="cn"></span><span class="co"></span>';
    b.querySelector('.cn').textContent = chordName(c, S.semis, nmTo);
    b.querySelector('.co').textContent = chordName(c, 0, nmFrom);
    b.addEventListener('click', () => { if (player.loop) setLoopTo(c); player.seek(c.start); draw(true); });
    li.appendChild(b);
    ol.appendChild(li);
  });
  $('chartEmpty').hidden = (S.playChords || []).length > 0;
  lastChartIdx = -1;
}

let lastChartIdx = -1;
function chordIndexAt(pos) {
  const list = S.playChords || [];
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].start <= pos + 1e-6) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function updateNow(pos) {
  const list = S.playChords || [];
  const i = chordIndexAt(pos);
  const cur = i >= 0 && pos < list[i].end + 0.05 ? list[i] : null;
  const next = list[i + 1] || null;
  $('chordNow').textContent = cur ? chordName(cur, S.semis, toNamer()) : '·';
  $('chordWas').textContent = cur ? chordName(cur, 0, fromNamer()) + ' in the original' : '';
  $('chordNext').textContent = next ? chordName(next, S.semis, toNamer()) : '·';
  if (i !== lastChartIdx) {
    const items = $('chart').querySelectorAll('button');
    if (items[lastChartIdx]) items[lastChartIdx].classList.remove('now');
    if (items[i]) items[i].classList.add('now');
    lastChartIdx = i;
  }
  $('seek').value = player.duration ? pos / player.duration * 10000 : 0;
  $('seek').setAttribute('aria-valuetext', fmt(pos));
  $('time').textContent = fmt(pos) + ' / ' + fmt(player.duration);
}

/* ---------- Keyboard + falling notes ---------- */

const BLACK = new Set([1, 3, 6, 8, 10]);
const BLACK_NUDGE = { 1: -0.1, 3: 0.1, 6: -0.12, 8: 0, 10: 0.12 };
const KB = { lo: 36, hi: 84, keys: new Map(), whiteW: 20, width: 0 };
const PX_PER_SEC = 72;
const isLeft = pitch => S.part === 'full' && pitch < 60;

let colors = {};
function readColors() {
  const cs = getComputedStyle(document.documentElement);
  const g = n => cs.getPropertyValue(n).trim();
  colors = {
    paper: g('--stage'), line: '#3f475d', ink: '#f4f6ff', muted: '#8993ab',
    rh: g('--rh'), lh: g('--lh'), white: g('--piano-white'), black: g('--piano-black'), keyLine: g('--piano-outline'),
    rhText: '#191425', lhText: '#101b32',
  };
}

function layoutKeyboard() {
  // Include every transposed note, even isolated pitches and notes shifted past A0/C8.
  const pitches = player.notes.map(n => n.p + S.semis).sort((a, b) => a - b);
  let lo = pitches.length ? pitches[0] - 1 : 48;
  let hi = pitches.length ? pitches[pitches.length - 1] + 1 : 72;
  if (lo === 20) lo++;
  if (hi === 109) hi--;
  while (hi - lo < 24 && (lo > 21 || hi < 108)) {
    if (lo > 21) lo--;
    if (hi < 108) hi++;
  }
  if (BLACK.has(lo % 12)) lo--;
  if (BLACK.has(hi % 12)) hi++;
  KB.lo = lo;
  KB.hi = hi;
  const stage = $('stage');
  const avail = stage.clientWidth;
  if (!avail) return;
  let whites = 0;
  for (let m = lo; m <= hi; m++) if (!BLACK.has(m % 12)) whites++;
  const canZoom = avail / whites < 24;
  $('zoom').hidden = !canZoom;
  const zoom = canZoom && $('zoom').getAttribute('aria-pressed') === 'true';
  KB.whiteW = zoom ? 28 : avail / whites;
  KB.width = Math.round(KB.whiteW * whites);
  KB.keys.clear();
  let wi = 0;
  for (let m = lo; m <= hi; m++) {
    const pc = m % 12;
    if (!BLACK.has(pc)) {
      KB.keys.set(m, { x: wi * KB.whiteW, w: KB.whiteW, black: false });
      wi++;
    }
  }
  for (let m = lo; m <= hi; m++) {
    const pc = m % 12;
    if (BLACK.has(pc)) {
      const bw = KB.whiteW * 0.62;
      const boundary = (KB.keys.get(m + 1) || { x: KB.width }).x;
      const cx = boundary + BLACK_NUDGE[pc] * KB.whiteW;
      KB.keys.set(m, { x: cx - bw / 2, w: bw, black: true });
    }
  }
  sizeCanvases();
  // On a narrow screen the keyboard may be wider than the stage: centre it on the notes in use.
  if (KB.width > avail && pitches.length) {
    const mid = KB.keys.get(pitches[Math.floor(pitches.length / 2)]) || KB.keys.get(lo);
    stage.scrollLeft = Math.max(0, mid.x - avail / 2);
  }
}

function sizeCanvases() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rollH = Math.round(Math.min(320, Math.max(135, window.innerHeight * 0.255)));
  const kbH = Math.round(Math.min(142, Math.max(90, KB.whiteW * 4.4)));
  for (const [id, h] of [['roll', rollH], ['kbd', kbH]]) {
    const c = $(id);
    c.style.width = KB.width + 'px';
    c.style.height = h + 'px';
    c.width = Math.round(KB.width * dpr);
    c.height = Math.round(h * dpr);
    c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function firstNoteIndex(t) {
  const ns = player.notes;
  let lo = 0, hi = ns.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ns[mid].t < t) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawRoll(pos) {
  const c = $('roll');
  const ctx = c.getContext('2d');
  const W = KB.width, H = parseFloat(c.style.height);
  const visible = H / PX_PER_SEC;
  const yOf = t => H - (t - pos) * PX_PER_SEC;
  const backdrop = ctx.createLinearGradient(0, 0, 0, H);
  backdrop.addColorStop(0, colors.paper);
  backdrop.addColorStop(1, '#262d42');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, W, H);

  // Octave guides at every C, and lanes behind black keys.
  for (const [m, k] of KB.keys) {
    if (k.black) {
      ctx.fillStyle = colors.line;
      ctx.globalAlpha = 0.26;
      ctx.fillRect(k.x, 0, k.w, H);
      ctx.globalAlpha = 1;
    } else if (m % 12 === 0) {
      ctx.fillStyle = colors.line;
      ctx.fillRect(Math.round(k.x), 0, 1, H);
    }
  }

  // Chord change lines (labels go on top of the notes, below).
  const chords = S.part === 'melody' ? [] : S.playChords || [];
  for (const ch of chords) {
    if (ch.start > pos + visible || ch.start < pos - 0.6) continue;
    ctx.fillStyle = colors.muted;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(0, Math.round(yOf(ch.start)), W, 1);
    ctx.globalAlpha = 1;
  }

  // Notes.
  const nm = toNamer();
  ctx.textBaseline = 'alphabetic';
  ctx.font = '600 10px ' + getComputedStyle(document.body).getPropertyValue('--mono');
  const start = firstNoteIndex(pos - S.longest);
  for (let i = start; i < player.notes.length; i++) {
    const n = player.notes[i];
    if (n.t > pos + visible) break;
    if (n.t + n.d <= pos) continue;
    const p = n.p + S.semis;
    const k = KB.keys.get(p);
    if (!k) continue;
    const yTop = Math.max(-4, yOf(n.t + n.d));
    const yBot = Math.min(H + 4, yOf(n.t));
    const active = n.t <= pos && pos < n.t + n.d;
    const pad = Math.min(k.w * 0.12, k.black ? 1 : 2);
    ctx.fillStyle = isLeft(p) ? colors.lh : colors.rh;
    ctx.globalAlpha = active ? 1 : 0.88;
    roundRect(ctx, k.x + pad, yTop, k.w - pad * 2, Math.max(3, yBot - yTop - (active ? 0 : 1)), 3);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (yBot - yTop > 15 && yBot > 16 && KB.whiteW >= 13) {
      const label = nm(p % 12);
      const tw = ctx.measureText(label).width;
      const bw = Math.max(k.w - pad * 2, tw + 6);
      const bx = k.x + k.w / 2 - bw / 2;
      const by = Math.min(H - 4, yBot) - 14;
      if (bw > k.w - pad * 2) {
        ctx.fillStyle = isLeft(p) ? colors.lh : colors.rh;
        roundRect(ctx, bx, by, bw, 13, 3);
        ctx.fill();
      }
      ctx.fillStyle = isLeft(p) ? colors.lhText : colors.rhText;
      ctx.fillText(label, k.x + (k.w - tw) / 2, by + 10);
    }
  }
  // Chord labels are for the full arrangement only.
  const nmTo = toNamer();
  ctx.font = '600 12px ' + getComputedStyle(document.body).getPropertyValue('--mono');
  ctx.textBaseline = 'bottom';
  for (const ch of chords) {
    if (ch.start > pos + visible || ch.start < pos - 0.6) continue;
    const y = Math.round(yOf(ch.start));
    if (y < 18 || y > H) continue;
    const label = chordName(ch, S.semis, nmTo);
    const tw = ctx.measureText(label).width;
    const lx = KB.width > $('stage').clientWidth ? $('stage').scrollLeft + 4 : 4;
    ctx.fillStyle = colors.paper;
    ctx.globalAlpha = 0.92;
    ctx.fillRect(lx, y - 18, tw + 10, 17);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.ink;
    ctx.fillText(label, lx + 5, y - 4);
  }
  ctx.textBaseline = 'alphabetic';
  // Hit line.
  ctx.fillStyle = '#ffedb7';
  ctx.fillRect(0, H - 3, W, 3);
}

const pressed = new Map();
const BLACK_HEIGHT = 0.62;

function drawKeyboard(pos) {
  const c = $('kbd'), ctx = c.getContext('2d');
  const H = parseFloat(c.style.height);
  const active = new Set();
  for (let i = firstNoteIndex(pos - S.longest); i < player.notes.length; i++) {
    const n = player.notes[i];
    if (n.t > pos) break;
    if (pos < n.t + n.d) active.add(n.p + S.semis);
  }
  const nm = toNamer();
  if (S.part === 'melody') {
    // Show upcoming attacks separately, including repeats, even when a
    // phone's narrow keys leave no room for labels on the falling blocks.
    const i = firstNoteIndex(pos + 1e-6);
    const upcoming = player.notes.slice(i, i + 4).map(n => midiName(n.p + S.semis, nm));
    $('melodyNow').textContent = active.size ? midiName(active.values().next().value, nm) : '·';
    $('melodyNext').textContent = upcoming.join('  ') || '·';
  }
  for (const press of pressed.values()) active.add(press.midi);
  const mono = getComputedStyle(document.body).getPropertyValue('--mono');
  ctx.textAlign = 'center';
  ctx.fillStyle = colors.keyLine;
  ctx.fillRect(0, 0, KB.width, H);
  // White keys were inserted first. Paint the raised keys last, with a dark
  // separator even when two adjacent key faces have the same hand colour.
  for (const [m, k] of KB.keys) {
    const down = active.has(m);
    const h = k.black ? H * BLACK_HEIGHT : H;
    const x = Math.round(k.x), w = Math.max(2, Math.round(k.x + k.w) - x);
    const hand = isLeft(m) ? colors.lh : colors.rh;
    if (k.black) {
      ctx.fillStyle = '#070a13';
      roundRect(ctx, x - 1, -4, w + 2, h + 5, 4);
      ctx.fill();
    }
    ctx.fillStyle = down ? hand : k.black ? colors.black : colors.white;
    roundRect(ctx, x, -4, w - (k.black ? 0 : 1), h + 3, 3);
    ctx.fill();
    if ((k.black && !down) || (w < 8 && k.black)) continue;
    const label = m % 12 === 0 ? midiName(m, nm) : nm(m % 12);
    if (!down && w < 20 && m % 12 !== 0) continue;
    ctx.font = (down ? 'bold ' : '600 ') + (w < 20 ? 10 : 12) + 'px ' + mono;
    ctx.fillStyle = down ? '#0b1020' : m % 12 === 0 ? '#161b2a' : '#52596d';
    ctx.fillText(label, x + w / 2, h - 9, Math.max(7, w - 2));
  }
  const left = [], right = [];
  for (const m of [...active].sort((a, b) => a - b)) {
    (isLeft(m) ? left : right).push(midiName(m, nm));
  }
  $('leftNotes').textContent = left.length ? 'L  ' + left.join('  ') : '';
  $('rightNotes').textContent = right.length ? 'R  ' + right.join('  ') : '';
  $('keyPrompt').textContent = active.size ? '' : player.playing ? 'Watch the line' : 'Tap a key to hear it';
}

function bindKeyboard() {
  const c = $('kbd');
  function release(id) {
    const press = pressed.get(id);
    if (!press) return;
    pressed.delete(id);
    const v = press.voice;
    if (v) {
      const t = v.g.context.currentTime;
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setTargetAtTime(0, t, 0.025);
      for (const node of v.src ? [v.src] : [v.o1, v.o2]) node.stop(t + 0.15);
    }
    draw(true);
  }
  async function hit(e) {
    const r = c.getBoundingClientRect();
    const x = e.clientX - r.left, y = (e.clientY - r.top) / r.height;
    let midi;
    if (y >= 0 && y < 1) {
      // Last matching key is on top, just as in drawKeyboard.
      for (const [m, k] of KB.keys) {
        if (x >= Math.round(k.x) && x < Math.round(k.x + k.w) && (!k.black || y < BLACK_HEIGHT)) midi = m;
      }
    }
    const id = e.pointerId;
    if (pressed.get(id)?.midi === midi) return;
    release(id);
    if (midi === undefined) return;
    const press = { midi };
    pressed.set(id, press);
    draw(true);
    try {
      await player.ensureContext();
      if (player.ctx.state !== 'running') await player.ctx.resume();
      if (pressed.get(id) === press) press.voice = player.voice(midi, player.ctx.currentTime, 6, 0.58, true);
    } catch (err) { showError('Could not preview the key. Try Restart sound.'); }
  }
  c.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    c.setPointerCapture(e.pointerId);
    hit(e);
  });
  c.addEventListener('pointermove', e => { if (c.hasPointerCapture(e.pointerId)) hit(e); });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) c.addEventListener(event, e => release(e.pointerId));
  window.addEventListener('blur', () => { for (const id of pressed.keys()) release(id); });
}

let dirty = true;
function draw(force) {
  if (force) dirty = true;
}

function frame() {
  if (KB.width && (dirty || player.playing)) {
    const pos = player.position;
    const rollPos = pos - player.leadIn * player.rate;
    drawRoll(rollPos);
    drawKeyboard(rollPos);
    updateNow(pos);
    updatePractice();
    $('playBtn').classList.toggle('on', player.playing);
    $('playBtn').setAttribute('aria-label', player.playing ? 'Pause' : 'Play');
    $('playIcon').toggleAttribute('hidden', player.playing);
    $('pauseIcon').toggleAttribute('hidden', !player.playing);
    dirty = false;
  }
  requestAnimationFrame(frame);
}

/* ---------- Transport ---------- */

async function togglePlay() {
  if (!player.audio) {
    showError('Audio is not ready. Open a tutorial and wait for it to finish loading.');
    return;
  }
  try {
    if (player.playing) player.pause();
    else {
      // Always request audio from the user's direct tap for iOS Safari autoplay rules.
      await player.play(undefined, S.pass !== 0 && player.position === 0);
    }
    showError('');
  } catch (e) {
    console.error('Playback could not start', e);
    showError('Audio could not start: ' + (e?.message || 'unknown problem') + '. Tap Play again, or check your device audio settings.');
  }
  draw(true);
}

function currentChord() {
  const list = S.playChords || [];
  const i = chordIndexAt(player.position);
  return { i, list };
}

function setLoopTo(ch) {
  S.pass = 0;
  player.setLoop({ a: ch.start, b: ch.end });
  $('loopBtn').classList.add('on');
  $('loopBtn').setAttribute('aria-pressed', 'true');
}

function clearLoop() {
  player.setLoop(null);
  $('loopBtn').classList.remove('on');
  $('loopBtn').setAttribute('aria-pressed', 'false');
}

function prevChord() {
  const { i, list } = currentChord();
  if (!list.length) return;
  let target = i < 0 ? 0 : i;
  if (i >= 0 && player.position - list[i].start < 0.6) target = Math.max(0, i - 1);
  if (player.loop) setLoopTo(list[target]);
  player.seek(list[target].start);
  draw(true);
}

function nextChord() {
  const { i, list } = currentChord();
  if (!list.length) return;
  const target = Math.min(list.length - 1, i + 1);
  if (player.loop) setLoopTo(list[target]);
  player.seek(list[target].start);
  draw(true);
}

function toggleLoop() {
  if (player.loop) { clearLoop(); return; }
  const { i, list } = currentChord();
  if (!list.length) return;
  const ch = list[Math.max(0, i)];
  setLoopTo(ch);
  if (player.position < ch.start || player.position >= ch.end) player.seek(ch.start);
  draw(true);
}

function setHear(v) {
  if (S.missingDemo && v !== 'notes') {
    showError('Open a tutorial to hear its recording. Only the example notes are available.');
    return;
  }
  if (v !== 'notes' && (S.part !== 'full' || S.pass)) selectPart('full');
  S.hear = v;
  setSeg('hearSeg', v);
  player.setMix(v !== 'notes', v !== 'audio');
}

/* ---------- Scrubbing the falling notes ---------- */

function bindScrub() {
  const roll = $('roll');
  let drag = null;
  roll.addEventListener('pointerdown', e => {
    if (!player.audio) return;
    drag = { y: e.clientY, pos: player.position, wasPlaying: player.playing };
    if (player.playing) player.pause();
    roll.setPointerCapture(e.pointerId);
  });
  roll.addEventListener('pointermove', e => {
    if (!drag) return;
    const pos = drag.pos + (e.clientY - drag.y) / PX_PER_SEC;
    player.seek(pos);
    draw(true);
  });
  const end = () => {
    if (!drag) return;
    const resume = drag.wasPlaying;
    drag = null;
    if (resume) togglePlay();
    draw(true);
  };
  roll.addEventListener('pointerup', end);
  roll.addEventListener('pointercancel', end);
}

/* ---------- Loading audio ---------- */

function setProgress(p, text) {
  $('progress').hidden = false;
  $('progressBar').style.width = Math.round(p * 100) + '%';
  $('progressText').textContent = text;
}

function hideProgress() {
  $('progress').hidden = true;
}

function setBusy(b) {
  S.busy = b;
  $('guided').disabled = b || !S.notes.length || !player.audio;
  for (const id of ['fileLabel', 'secStart', 'secEnd', 'sens', 'voices', 'recordBtn']) $(id).disabled = b;
  $('fileInput').disabled = b;

  $('transcribeBtn').disabled = b && !S.running;
  $('transcribeBtn').textContent = S.running ? 'Stop' : 'Transcribe';
  $('transcribeBtn').classList.toggle('stop', S.running);
}

function showError(msg) {
  $('sourceError').textContent = msg;
  $('sourceError').hidden = !msg;
}

const MAX_SECTION = 20 * 60;
const isMemoryConstrained = () =>
  (window.matchMedia('(pointer: coarse) and (max-width: 900px)').matches) ||
  (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4);
const MOBILE_INITIAL_SECTION = 60;
const MOBILE_MAX_SECTION = 2 * 60;

let uploadingUserFile = false;

async function loadMedia(file, name) {
  if (S.busy) return;
  // Prevent the asynchronously fetched example from overwriting a real upload.
  uploadingUserFile = true;
  showError('');
  setBusy(true);
  setProgress(0.02, 'Opening ' + name + '…');
  try {
    await player.ensureContext();
    player.pause();
    // Release old source buffers before allocating another large decoded recording.
    S.pass = 0;
    S.mono = null;
    cleaned = null;
    player.audio = null;
    player.tapeBuffer = null;
    const { mono, sampleRate } = await openMedia(file, player.ctx, p => setProgress(p, 'Reading the sound from ' + name + '… ' + Math.round(p * 100) + '%'));
    S.mono = mono;
    S.sr = sampleRate;
    if (S.missingDemo) {
      S.missingDemo = false;
      setHear('audio');
    }
    S.isDemo = false;
    S.fromManual = false;
    S.sourceName = name;
    S.fileBase = name.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'tutorial';
    const dur = mono.length / sampleRate;
    $('sourceName').textContent = name;
    $('secStart').value = '0:00';
    const mobile = isMemoryConstrained();
    $('secEnd').value = sectionEnd(Math.min(dur, mobile ? MOBILE_INITIAL_SECTION : MAX_SECTION));
    $('sourceNote').textContent = 'Length ' + fmt(dur) + '. ' + (mobile
      ? 'For stability on phones, KeyShift starts with the first minute using Quick transcription. You can change Start and End to analyze other parts (up to 2 minutes at a time).'
      : (dur > MAX_SECTION ? 'Up to 20 minutes can be done at once.' : 'Ready to transcribe.'));
    hideProgress();
    setBusy(false);
    const wasOpen = $('analysis').open;
    $('analysis').open = true;
    await runTranscribe();
    if (!wasOpen && !$('sourceError').textContent && !S.stopAsked) $('analysis').open = false;
  } catch (e) {
    console.error(e);
    hideProgress();
    setBusy(false);
    showError(e && e.message && !/decode|Unable|EncodingError/i.test(e.message) ? e.message : 'This file could not be read. Try an MP4, M4A, MP3 or WAV file.');
  }
}

const CHUNK = 30;   // seconds of audio per pass of the quick model
const CONTEXT = 1;  // extra second either side so notes at the edges are not cut
const CLEAN_SHARE = 0.75; // how much of the waiting time taking the voice out usually needs
const HFT_CHUNK_BLOCKS = 8; // piano model: refresh notes and chords every 8 blocks (about 16 s)

async function runTranscribe() {
  if (S.running) { S.stopAsked = true; $('transcribeBtn').textContent = 'Stopping…'; return; }
  if (S.busy || !S.mono) return;
  showError('');
  const total = S.mono.length / S.sr;
  const a = parseTime($('secStart').value);
  let b = parseTime($('secEnd').value);
  if (isNaN(a) || isNaN(b)) { showError('Write start and end like 1:05.'); return; }
  b = Math.min(b, total);
  if (b - a < 2) { showError('The end needs to be at least 2 seconds after the start.'); return; }
  if (b - a > (isMemoryConstrained() ? MOBILE_MAX_SECTION : MAX_SECTION) + 0.5) {
    showError(isMemoryConstrained() ? 'On phones, choose 2 minutes or less at a time to avoid browser crashes.' : 'Pick a part of 20 minutes or less.');
    return;
  }

  S.running = true;
  S.stopAsked = false;
  setBusy(true);
  player.pause();
  clearLoop();
  const sr = S.sr;
  const section = S.mono.subarray(Math.floor(a * sr), Math.floor(b * sr));
  const dur = section.length / sr;
  const notes = [];
  const ctx = { a, b, dur, t0: 0, done: 0, cleaned: 0, removeVoices: $('voices').value === 'remove' };
  let voiceNote = '';
  try {
    await player.setAudio(section, sr, notes);
    S.notes = notes;
    selectPart(S.part);
    S.chords = [];
    S.playChords = [];
    renderChart();
    draw(true);
    let sound = { audio: section, sr, upTo: async () => {} };
    if (ctx.removeVoices) {
      try {
        sound = await pianoOnly(section, sr, ctx, a, b);
      } catch (e) {
        console.warn('Vocal remover unavailable', e);
        ctx.removeVoices = false;
        voiceNote = 'Singing and talking could not be removed in this browser (' + (e.message || 'unknown error') + '), so the notes come from the full recording.';
      }
    }
    let engine = $('engine').value;
    if (engine === 'piano') {
      try {
        await transcribePiano(sound, notes, ctx);
      } catch (e) {
        if (notes.length || S.stopAsked) throw e;
        console.warn('Piano model unavailable', e);
        showError('The piano model could not run in this browser (' + (e.message || 'unknown error') + '). Using the quick model instead.');
        engine = 'quick';
      }
    }
    if (engine === 'quick') await transcribeQuick(sound, notes, ctx);
    hideProgress();
    if (!notes.length) {
      showError('No piano notes were found in this part. Try High sensitivity, or pick a part where the piano plays.');
    } else {
      analyze(notes, dur);
      const stopped = S.stopAsked;
      const end = stopped ? a + Math.min(dur, ctx.done) : b;
      $('sourceNote').textContent = (stopped ? 'Stopped. ' : '') + 'Transcribed ' + fmt(a) + ' to ' + sectionEnd(end) + ': ' + notes.length + (notes.length === 1 ? ' note, ' : ' notes, ') + S.playChords.length + (S.playChords.length === 1 ? ' chord.' : ' chords.');
      $('engineInfo').textContent = engineLine(engine) + (ctx.removeVoices ? ' Singing and talking were removed first.' : '');
    }
    if (voiceNote) showError(($('sourceError').textContent + ' ' + voiceNote).trim());
  } catch (e) {
    console.error(e);
    hideProgress();
    showError('Transcription stopped: ' + (e && e.message ? e.message : 'unknown error') + '. What was done so far is kept.');
  }
  S.running = false;
  S.stopAsked = false;
  setBusy(false);
  draw(true);
}

function engineLine(engine) {
  if (engine === 'piano') {
    const info = engineInfo();
    if (!info) return '';
    return 'Notes by the piano model (hFT-Transformer), running on ' + (info.gpu ? 'the graphics chip.' : 'the processor' + (info.threads > 1 ? ' with ' + info.threads + ' threads.' : '.'));
  }
  return 'Notes by the quick model (Basic Pitch), running on ' + (backendName() === 'webgl' ? 'the graphics chip.' : 'the processor.');
}

function reportProgress(ctx, doneSec, label) {
  const written = Math.min(1, doneSec / ctx.dur);
  const done = ctx.removeVoices ? CLEAN_SHARE * ctx.cleaned / ctx.dur + (1 - CLEAN_SHARE) * written : written;
  const el = (performance.now() - ctx.t0) / 1000;
  const base = ctx.base || 0; // voice removal kept from an earlier run costs no time now
  const eta = done - base > 0.02 && el > 3 ? Math.max(0, el * (1 - done) / (done - base)) : null;
  setProgress(0.02 + done * 0.98, label + ': ' + fmt(ctx.a + doneSec) + ' of ' + fmt(ctx.b) + (eta !== null ? ' · about ' + fmtEta(eta) + ' left' : ''));
  return { el, eta };
}

function publish(notes, uptoSec, ctx) {
  if (!notes.length) {
    S.notes = notes;
    refreshPart();
    draw(true);
    return;
  }
  analyze(notes, uptoSec);
  $('sourceNote').textContent = 'Done up to ' + fmt(ctx.a + uptoSec) + ' of ' + fmt(ctx.b) + '. You can play what is ready while the rest is written out.';
}

// The section with singing and talking taken out. It is cleaned only as far as each step asks, and
// kept, so changing Sensitivity or Accuracy does not repeat the work.
let cleaned = null;

async function pianoOnly(section, sr, ctx, a, b) {
  if (!cleaned || cleaned.mono !== S.mono || cleaned.a !== a || cleaned.b !== b) {
    cleaned = null;
    setProgress(0.01, 'Loading the vocal remover…');
    const audio = await resampleMono(section, sr, VOCAL_RATE);
    const sound = await openCleaner(audio, ASSET_BASE, msg => setProgress(0.01, msg));
    cleaned = { mono: S.mono, a, b, sound, reached: 0 };
  }
  const job = cleaned;
  ctx.cleaned = job.reached;
  ctx.base = CLEAN_SHARE * job.reached / ctx.dur;
  ctx.t0 = performance.now();
  const sound = {
    audio: job.sound.audio,
    sr: job.sound.sr,
    upTo: sec => job.sound.upTo(sec, reached => {
      ctx.cleaned = job.reached = reached;
      reportProgress(ctx, ctx.done, 'Removing singing and talking');
    }, () => S.stopAsked),
  };
  await sound.upTo(0.1); // a network that loads but cannot run is found out here
  return sound;
}

// Piano model: 128-frame blocks (2.05 s) with real neighbouring audio as context, exactly as the
// model's own inference code walks a file, so splitting the work changes nothing in the result.
async function transcribePiano(sound, notes, ctx) {
  setProgress(0.01, 'Loading the piano model…');
  await loadHftEngine(ASSET_BASE, msg => setProgress(0.01, msg));
  setProgress(0.015, 'Preparing audio…');
  // Resampled in whole-second pieces, a little ahead of the notes, as the sound becomes ready.
  const seconds = sound.audio.length / sound.sr;
  const audio16 = new Float32Array(Math.floor(seconds * HFT.SR));
  let ready = 0;
  const prepare = async sec => {
    const to = Math.min(Math.ceil(seconds), Math.ceil(sec));
    if (to <= ready) return;
    await sound.upTo(to + 1);
    if (S.stopAsked) return;
    const from = Math.max(0, ready - 1);
    const piece = await resampleMono(sound.audio.subarray(from * sound.sr, (to + 1) * sound.sr), sound.sr, HFT.SR);
    const skip = (ready - from) * HFT.SR;
    audio16.set(piece.subarray(skip, Math.min(piece.length, skip + (to - ready) * HFT.SR, skip + audio16.length - ready * HFT.SR)), ready * HFT.SR);
    ready = to;
  };
  const nF = frameCount(audio16.length);
  const nB = Math.ceil(nF / HFT.BLOCK);
  const size = nB * HFT.BLOCK * 88;
  const on = new Float32Array(size), off = new Float32Array(size), mpe = new Float32Array(size);
  const vel = new Uint8Array(size);
  const thr = HFT_SENSITIVITY[$('sens').value] || HFT_SENSITIVITY.normal;
  const fps = HFT.SR / HFT.HOP;
  ctx.t0 = ctx.t0 || performance.now();
  let slowHint = false;
  for (let blk = 0; blk < nB; blk++) {
    if (blk % HFT_CHUNK_BLOCKS === 0) await prepare(((blk + HFT_CHUNK_BLOCKS) * HFT.BLOCK + HFT.MARGIN) / fps + 1);
    if (S.stopAsked) break;
    const { spec, T } = blockInput(audio16, nF, blk);
    const out = await runBlock(spec, T);
    const at = blk * HFT.BLOCK * 88;
    on.set(out.onset, at);
    off.set(out.offset, at);
    mpe.set(out.mpe, at);
    vel.set(out.velocity, at);
    const framesDone = Math.min(nF, (blk + 1) * HFT.BLOCK);
    ctx.done = framesDone / fps;
    const { el, eta } = reportProgress(ctx, ctx.done, 'Writing out the notes');
    if (!slowHint && eta !== null && el > 20 && eta > 10 * 60) {
      slowHint = true;
      $('sourceNote').textContent = 'This computer is slow with the piano model. For a faster rough result, set Accuracy to Quick and press Transcribe again.';
    }
    if ((blk + 1) % HFT_CHUNK_BLOCKS === 0 || blk === nB - 1) {
      const fresh = extractNotes(on, off, mpe, vel, framesDone, thr);
      notes.length = 0;
      for (const n of fresh) if (n.t < ctx.dur) notes.push(n);
      publish(notes, ctx.done, ctx);
      await new Promise(r => setTimeout(r, 0));
    }
  }
  if (S.stopAsked) {
    const fresh = extractNotes(on, off, mpe, vel, Math.min(nF, Math.round(ctx.done * fps)), thr);
    notes.length = 0;
    for (const n of fresh) notes.push(n);
  }
}

async function transcribeQuick(sound, notes, ctx) {
  setProgress(0.01, 'Loading the quick model…');
  const model = await loadModel(MODEL_JSON, MODEL_B64);
  const dur = ctx.dur;
  ctx.t0 = ctx.t0 || performance.now();
  const chunk = isMemoryConstrained() ? 12 : CHUNK; // smaller batches give quicker feedback and lower peak memory
  for (let c0 = 0; c0 < dur - 0.05; c0 += chunk) {
    if (S.stopAsked) break;
    const c1 = Math.min(dur, c0 + chunk);
    const s0 = Math.max(0, c0 - CONTEXT);
    const s1 = Math.min(dur, c1 + CONTEXT);
    await sound.upTo(s1);
    if (S.stopAsked) break;
    const piece = await resampleMono(sound.audio.subarray(Math.floor(s0 * sound.sr), Math.floor(s1 * sound.sr)), sound.sr, MODEL_RATE);
    const raw = await transcribe(model, piece, $('sens').value, p => {
      reportProgress(ctx, c0 + p * (c1 - c0), 'Writing out the notes (quick)');
    }, () => S.stopAsked, isMemoryConstrained() ? 1 : 2);
    if (raw === null) break;
    mergeChunk(notes, raw, s0, c0, c1, dur);
    ctx.done = c1;
    publish(notes, c1, ctx);
    await new Promise(r => setTimeout(r, 0));
  }
}

function fmtEta(sec) {
  if (sec < 60) return Math.ceil(sec / 5) * 5 + ' s';
  return Math.ceil(sec / 60) + ' min';
}

/* ---------- Tab recording (works on a normal website in desktop Chrome or Edge) ---------- */

let rec = null;
function setupRecording() {
  const btn = $('recordBtn');
  const compact = matchMedia('(max-width:580px)');
  const placeRecord = () => {
    if (compact.matches) $('analysis').append(btn);
    else $('fileLabel').before(btn);
  };
  placeRecord();
  compact.addEventListener?.('change', placeRecord);
  const canRecord = !insideClaude() && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function' && typeof MediaRecorder !== 'undefined';
  if (!canRecord) { btn.hidden = true; return; }
  btn.hidden = false;
  btn.addEventListener('click', async () => {
    if (rec) { rec.recorder.stop(); return; }
    showError('');
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        selfBrowserSurface: 'exclude',
      });
    } catch (e) {
      return; // the viewer cancelled the share dialog
    }
    const tracks = stream.getAudioTracks();
    if (!tracks.length) {
      stream.getTracks().forEach(t => t.stop());
      showError('No sound was shared. Pick the YouTube tab and turn on "Also share tab audio".');
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const recorder = new MediaRecorder(new MediaStream(tracks), type ? { mimeType: type } : undefined);
    const chunks = [];
    const startedAt = Date.now();
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      clearInterval(rec.timer);
      stream.getTracks().forEach(t => t.stop());
      rec = null;
      btn.classList.remove('rec');
      btn.textContent = 'Record a tab';
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (blob.size < 2000) { showError('The recording was empty.'); return; }
      await loadMedia(blob, 'Tab recording ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    };
    tracks[0].addEventListener('ended', () => { if (recorder.state !== 'inactive') recorder.stop(); });
    stream.getVideoTracks().forEach(t => t.addEventListener('ended', () => { if (recorder.state !== 'inactive') recorder.stop(); }));
    recorder.start(1000);
    rec = { recorder, timer: setInterval(() => { btn.textContent = 'Stop recording ' + fmt((Date.now() - startedAt) / 1000); }, 500) };
    btn.classList.add('rec');
    btn.textContent = 'Stop recording 0:00';
    $('sourceNote').textContent = 'Recording. Play the part of the video you want, then press Stop recording.';
  });
}

/* ---------- Saving ---------- */

async function save(kind) {
  const el = $('saveNote');
  el.textContent = '';
  if (!S.notes.length) return;
  const keyTag = S.toId.replace('#', 'sharp');
  try {
    let name;
    if (kind === 'midi') {
      const data = buildMidi(S.notes, S.semis, S.fileBase + ' in ' + S.toId);
      name = await saveFile(S.fileBase + ' in ' + keyTag + '.mid', data, 'audio/midi');
    } else {
      const nmTo = toNamer(), nmFrom = fromNamer();
      const lines = [
        S.sourceName,
        'Key: ' + keyLabel(S.toId, S.fromMode) + ' (original ' + keyLabel(S.fromId, S.fromMode) + ', ' + $('shiftText').textContent.toLowerCase() + ')',
        '',
        'Time   ' + S.toId.padEnd(14) + 'Original',
      ];
      for (const c of S.playChords) lines.push(fmt(c.start).padEnd(7) + chordName(c, S.semis, nmTo).padEnd(14) + chordName(c, 0, nmFrom));
      lines.push('', 'Made with KeyShift. Chords are detected automatically; check them against the video.');
      name = await saveFile(S.fileBase + ' chords in ' + keyTag + '.txt', lines.join('\n'), 'text/plain');
    }
    if (name) el.textContent = 'Saved ' + name + '.';
  } catch (e) {
    el.textContent = e.message;
  }
}

/* ---------- Start ---------- */

async function loadDemo() {
  // The example is a real grand-piano recording (Salamander samples); its notes were written out
  // by the same piano model the app uses.
  const notes = DEMO_NOTES.map(([t, d, p, a]) => ({ t, d, p, a }));
  const sr = 44100;
  let data, missing = false;
  try {
    const r = await fetch(new URL('demo.mp3', ASSET_BASE).href);
    const decoded = await new OfflineAudioContext(1, 1, sr).decodeAudioData(await r.arrayBuffer());
    data = decoded.getChannelData(0).slice();
  } catch (e) {
    missing = true;
    console.warn('Example recording unavailable', e);
    data = new Float32Array(Math.ceil((notes[notes.length - 1].t + 3) * sr));
  }
  // The demo MP3 may finish downloading after the user's WAV has already loaded.
  if (uploadingUserFile || !S.isDemo) return;
  S.missingDemo = missing;
  if (missing) {
    setHear('notes');
    $('sourceNote').textContent = 'The example recording is unavailable. You can still play its notes.';
  }
  S.mono = data;
  S.sr = sr;
  player.audio = data;
  player.sampleRate = sr;
  const buf = { duration: data.length / sr };
  $('secStart').value = '0:00';
  $('secEnd').value = sectionEnd(buf.duration);
  analyze(notes, buf.duration);
  // Prefer the viewer's last target key once the example is analysed.
  const savedTo = store.get('toKey', 'Db');
  if (KEY_CHOICES.some(k => k.id === savedTo)) S.toId = savedTo;
  S.dir = store.get('dir', 'nearest');
  recompute();
  // Rest just inside the first chord so the keyboard shows its full shape.
  if (S.notes.length) player.pausedPos = S.notes[0].t + 0.5;
  draw(true);
}

// Read-only hook for automated tests.
window.__keyshift = { notes: () => S.notes.map(n => ({ ...n })), chords: () => (S.playChords || []).length, player };

function init() {
  fillKeySelects();
  readColors();
  $('sens').value = store.get('sens', 'normal');

  $('fileLabel').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    await loadMedia(f, f.name);
  });
  const drop = $('source');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drop'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drop'));
  drop.addEventListener('drop', async e => {
    e.preventDefault();
    drop.classList.remove('drop');
    const f = e.dataTransfer.files[0];
    if (f && !S.busy) await loadMedia(f, f.name);
  });
  $('transcribeBtn').addEventListener('click', async () => {
    if (S.missingDemo) { showError('Open a recording to transcribe. The example audio is unavailable.'); return; }
    await player.ensureContext();
    runTranscribe();
  });
  $('sens').addEventListener('change', () => store.set('sens', $('sens').value));
  // The full piano transformer is memory intensive; start with Basic Pitch on phones.
  // Desktop retains the higher-accuracy piano model as the initial choice.
  $('engine').value = isMemoryConstrained() ? 'quick' : store.get('engine', 'piano');
  if (insideClaude()) {
    // Claude's page host cannot serve the piano model's files, so only the quick model runs here.
    const opt = $('engine').querySelector('option[value="piano"]');
    opt.disabled = true;
    opt.textContent = 'Best: piano model (on phinow.github.io/keyshift)';
    $('engine').value = 'quick';
  }
  // Taking the voice out needs a second network, so phones start without it.
  $('voices').value = isMemoryConstrained() ? 'keep' : store.get('voices', 'remove');
  if (insideClaude()) {
    $('voices').value = 'keep';
    $('voices').querySelector('option[value="remove"]').disabled = true;
  }
  $('voices').addEventListener('change', () => store.set('voices', $('voices').value));
  $('engine').addEventListener('change', () => store.set('engine', $('engine').value));
  if (isMemoryConstrained()) {
    const piano = $('engine').querySelector('option[value="piano"]');
    if (piano) piano.textContent = 'Best · Piano (high memory)';
  }

  $('fromKey').addEventListener('change', () => { S.fromId = $('fromKey').value; S.fromManual = true; recompute(); });
  $('fromMode').addEventListener('change', () => { S.fromMode = $('fromMode').value; S.fromManual = true; recompute(); });
  $('toKey').addEventListener('change', () => { S.toId = $('toKey').value; store.set('toKey', S.toId); recompute(); });
  for (const b of $('dirSeg').querySelectorAll('button')) {
    b.addEventListener('click', () => { S.dir = b.dataset.v; store.set('dir', S.dir); recompute(); });
  }
  for (const b of $('hearSeg').querySelectorAll('button')) b.addEventListener('click', () => setHear(b.dataset.v));

  for (const b of $('practiceSeg').querySelectorAll('button')) {
    b.addEventListener('click', () => practicePart(b.dataset.v));
  }
  $('guided').addEventListener('click', () => {
    if (!S.pass) return startPass(1);
    player.stop();
    S.pass = 0;
    draw(true);
  });
  $('playBtn').addEventListener('click', togglePlay);
  $('audioRetryBtn').addEventListener('click', async () => {
    try {
      showError('');
      await player.resetAudioOutput();
      if (player.audio) await player.play();
      draw(true);
    } catch (e) {
      showError('Sound restart failed: ' + (e?.message || 'unknown error') + '. Check Chrome site sound permissions and device volume.');
    }
  });
  $('prevBtn').addEventListener('click', prevChord);
  $('nextBtn').addEventListener('click', nextChord);
  $('loopBtn').addEventListener('click', toggleLoop);
  $('seek').addEventListener('input', () => {
    const pos = player.duration * Number($('seek').value) / 10000;
    if (player.loop && (pos < player.loop.a || pos >= player.loop.b)) clearLoop();
    player.seek(pos);
    draw(true);
  });
  $('speed').addEventListener('input', () => {
    const v = Number($('speed').value);
    $('speedOut').textContent = v + '%';
    player.setSpeed(v / 100);
    setSeg('presets', String(v));
    draw(true);
  });
  for (const b of $('presets').querySelectorAll('button')) {
    b.addEventListener('click', () => {
      $('speed').value = b.dataset.v;
      $('speed').dispatchEvent(new Event('input'));
    });
  }
  setSeg('presets', '100');
  $('theme').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    store.set('theme', theme);
  });
  $('midiBtn').addEventListener('click', () => save('midi'));
  $('sheetBtn').addEventListener('click', () => save('sheet'));
  player.onEnded = () => {
    if (S.pass === 1) return startPass(2);
    S.pass = 0;
    draw(true);
  };

  document.addEventListener('keydown', e => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.code === 'Space' && e.target.closest('summary,button:focus-visible')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prevChord(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); nextChord(); }
    else if (e.key === 'l' || e.key === 'L') toggleLoop();
  });

  const retheme = () => { readColors(); draw(true); };
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // Defer canvas resizing until after layout. A change to the canvas height
  // must not trigger another synchronous ResizeObserver notification.
  let resizeFrame;
  const resize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { layoutKeyboard(); draw(true); });
  };
  new ResizeObserver(resize).observe($('stage'));
  window.addEventListener('resize', resize);
  document.fonts && document.fonts.ready.then(() => draw(true));

  if (insideClaude()) $('saveNote').textContent = 'Both are saved in the new key. Here the MIDI file comes inside a .zip.';
  bindScrub();
  $('zoom').addEventListener('click', () => {
    const enlarge = $('zoom').getAttribute('aria-pressed') !== 'true';
    $('zoom').setAttribute('aria-pressed', String(enlarge));
    $('zoom').textContent = enlarge ? 'Fit keys' : 'Zoom in';
    layoutKeyboard();
    draw(true);
  });
  bindKeyboard();
  layoutKeyboard();
  setupRecording();
  refreshPart();
  setHear('audio');
  requestAnimationFrame(frame);
  loadDemo();
}

init();
