/* ===== Chords: shows what you play on a MIDI keyboard while the loops and pads run =====
   Display only. It makes no sound and never touches the loop or pad engines, so it cannot affect their timing.
   Chord naming comes from Chordie Pro, with a few changes for band playing: F over G reads F/G (not Fadd9/G),
   and voicings with the 5th left out or a chord over another bass note get a name instead of "?". */

/* ----- Naming ----- */
const CHORD_TYPES = [   // semitones above the root, name, priority (lower wins a tie)
  ["0,4,7", "", 1], ["0,3,7", "m", 1], ["0,3,6", "dim", 3], ["0,4,8", "aug", 3], ["0,2,7", "sus2", 3], ["0,5,7", "sus4", 3], ["0,7", "5", 4],
  ["0,4,7,9", "6", 2], ["0,3,7,9", "m6", 2], ["0,4,7,10", "7", 2], ["0,4,7,11", "maj7", 2], ["0,3,7,10", "m7", 2], ["0,3,7,11", "mMaj7", 3],
  ["0,3,6,9", "dim7", 3], ["0,3,6,10", "m7b5", 3], ["0,5,7,10", "7sus4", 3], ["0,4,8,10", "7#5", 4], ["0,4,6,10", "7b5", 4],
  ["0,2,4,7", "add9", 3], ["0,2,3,7", "m(add9)", 3], ["0,2,4,7,10", "9", 2], ["0,2,4,7,11", "maj9", 2], ["0,2,3,7,10", "m9", 2],
  ["0,1,4,7,10", "7b9", 4], ["0,3,4,7,10", "7#9", 4], ["0,2,4,5,7,10", "11", 4], ["0,2,3,5,7,10", "m11", 4],
  ["0,2,4,7,9,10", "13", 4], ["0,2,4,7,9,11", "maj13", 4], ["0,2,3,7,9,10", "m13", 4]
];
const CHORD_MAP = new Map(CHORD_TYPES.map(([key, name, pri]) => [key, { name, pri, size: key.split(",").length }]));
const mod12 = (n) => ((n % 12) + 12) % 12;
function matchChord(pcs, bass) {
  const found = [];
  for (const root of pcs) {
    const t = CHORD_MAP.get(pcs.map((p) => mod12(p - root)).sort((a, b) => a - b).join(","));
    if (t) found.push({ root, ...t });
  }
  found.sort((a, b) => (a.root !== bass) - (b.root !== bass) || a.pri - b.pri || b.size - a.size || mod12(a.root - bass) - mod12(b.root - bass));
  return found[0] || null;
}
/** MIDI notes in, { root, name, bass } out. name is null when the notes have no chord name. */
function nameChord(notes) {
  if (!notes.length) return null;
  const bass = Math.min(...notes) % 12, pcs = [...new Set(notes.map((n) => n % 12))];
  if (pcs.length === 1) return { root: bass, name: "", bass, single: true };
  let c = matchChord(pcs, bass);
  // The 9th only in the bass is really a chord over that bass note: F A C over G is F/G, not Fadd9/G
  if (c && c.root !== bass && mod12(bass - c.root) === 2) {
    const top = matchChord(pcs.filter((p) => p !== bass), -1);
    if (top && top.root === c.root && top.size >= 3) c = top;
  }
  if (!c && pcs.length >= 3) {
    // Left the 5th out, like C E Bb for C7
    const five = mod12(bass + 7);
    if (!pcs.includes(five)) { const m = matchChord([...pcs, five], bass); if (m && m.root === bass) c = m; }
    // A full chord over a different bass note, like F over G
    if (!c) c = matchChord(pcs.filter((p) => p !== bass), -1);
    if (c && c.size < 3) c = null;
  }
  return c ? { root: c.root, name: c.name, bass } : { root: bass, name: null, bass };
}

/* ----- Note names for a key ----- */
const NOTE_SETS = {
  plain: ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"],
  sharp: ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"],
  flat: ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
};
// Plain names only (F and C, not E# and B#), so they read at a glance while playing
const KEY_NAMES = { C: "plain", "C#": "sharp", Db: "flat", D: "sharp", Eb: "flat", E: "sharp", F: "flat", "F#": "sharp", Gb: "flat", G: "sharp", Ab: "flat", A: "sharp", Bb: "flat", B: "sharp" };
const noteNames = (key) => NOTE_SETS[KEY_NAMES[key] || "plain"];

(function () {
  const sect = $("#chords"), sw = $("#chords-switch");
  if (!navigator.requestMIDIAccess) return;   // iPhone, iPad and Safari have no MIDI in the browser: the switch stays hidden
  S.chords = { show: false, names: "pad", ...(S.chords || {}) };

  const nameEl = $("#ch-name"), notesEl = $("#ch-notes"), recentEl = $("#ch-recent"), statusEl = $("#ch-status"), connectBtn = $("#ch-connect"), namesSel = $("#ch-names");
  let midi = null, asking = false, pedal = false, drawing = 0, recentTimer = 0;
  const down = new Map(), ringing = new Set();   // keys held, and keys let go while the pedal is down
  let recent = [], shown = [];

  /* Piano: 88 keys, A0 to C8 */
  const keyRects = new Map();
  (function drawPiano() {
    const svg = $("#ch-piano"), NS = "http://www.w3.org/2000/svg", black = (n) => [1, 3, 6, 8, 10].includes(n % 12);
    const add = (n, x, w, h, cls) => {
      const r = document.createElementNS(NS, "rect");
      r.setAttribute("x", x); r.setAttribute("y", 0.5); r.setAttribute("width", w); r.setAttribute("height", h); r.setAttribute("rx", 1.5); r.setAttribute("class", cls);
      svg.append(r); keyRects.set(n, r);
    };
    let x = 0; const blacks = [];
    for (let n = 21; n <= 108; n++) { if (black(n)) blacks.push([n, x - 3]); else { add(n, x + 0.5, 9, 55, "pw"); x += 10; } }
    blacks.forEach(([n, bx]) => add(n, bx, 6, 34, "pb"));
    svg.setAttribute("viewBox", `0 0 ${x} 56`);
  })();

  const names = () => {
    const k = S.chords.names !== "pad" ? S.chords.names : pads && pads.current ? KEYS[pads.current.key] : "C";
    return noteNames(k);
  };
  const label = (c, nn) => (c.name === null ? "?" : nn[c.root] + c.name + (c.bass !== c.root ? "/" + nn[c.bass] : ""));

  /* With the pedal down, notes from the last chord can still be ringing. If the keys under your fingers
     make a chord by themselves, that is the one to show. */
  function current() {
    const held = [...down.keys()].sort((a, b) => a - b);
    if (!ringing.size) return held;
    if (new Set(held.map((n) => n % 12)).size >= 3 && nameChord(held).name !== null) return held;
    return [...new Set([...held, ...ringing])].sort((a, b) => a - b);
  }
  function schedule() { if (!drawing) drawing = requestAnimationFrame(() => { drawing = 0; draw(); }); }
  function draw() {
    if (sect.hidden) return;
    const live = current(), nn = names();
    for (const [n, r] of keyRects) r.classList.toggle("lit", live.includes(n));
    if (live.length) shown = live;             // after you let go, the last chord stays up, dimmed
    sect.classList.toggle("resting", !live.length);
    const c = nameChord(shown);
    nameEl.textContent = "";
    if (c) {
      const big = document.createElement("span"), small = document.createElement("small");
      big.textContent = c.name === null ? "?" : nn[c.root];
      small.textContent = c.name === null ? "" : c.name + (c.bass !== c.root ? "/" + nn[c.bass] : "");
      nameEl.append(big, small);
    } else nameEl.textContent = "–";
    notesEl.textContent = shown.length ? shown.map((n) => nn[n % 12]).filter((v, i, a) => a.indexOf(v) === i).join("  ") : midi && inputs().length ? "Play something" : "";
    clearTimeout(recentTimer);
    if (live.length && c && c.name !== null && !c.single) recentTimer = setTimeout(() => remember(c), 180);   // skips chords you only pass through
  }
  function remember(c) {
    const last = recent[recent.length - 1];
    if (last && last.root === c.root && last.name === c.name && last.bass === c.bass) return;
    recent = [...recent, c].slice(-8);
    drawRecent();
  }
  function drawRecent() {
    const nn = names();
    recentEl.textContent = "";
    recent.forEach((c) => { const s = document.createElement("span"); s.textContent = label(c, nn); recentEl.append(s); });
    recentEl.scrollLeft = recentEl.scrollWidth;
  }

  /* MIDI in */
  const inputs = () => (midi ? [...midi.inputs.values()].filter((i) => i.state !== "disconnected") : []);
  function onMessage(e) {
    const [st, a, b] = e.data;
    if (st >= 0xf0) return;
    const cmd = st & 0xf0;
    if (cmd === 0x90 && b > 0) { down.set(a, true); ringing.delete(a); }
    else if (cmd === 0x80 || cmd === 0x90) { if (down.delete(a) && pedal) ringing.add(a); }
    else if (cmd === 0xb0 && a === 64) { const on = b >= 64; if (on === pedal) return; pedal = on; if (!on) ringing.clear(); }
    else if (cmd === 0xb0 && (a === 120 || a === 123)) { down.clear(); ringing.clear(); }
    else return;
    schedule();
  }
  function attach() {
    const on = !sect.hidden, list = inputs();
    if (midi) for (const i of midi.inputs.values()) i.onmidimessage = on ? onMessage : null;
    if (!on || !list.length) { down.clear(); ringing.clear(); pedal = false; }   // unplugged: let go of everything
    status();
    schedule();
  }
  function status(problem) {
    const list = inputs();
    connectBtn.hidden = !!midi;
    connectBtn.disabled = asking;
    statusEl.classList.toggle("on", !!list.length);
    statusEl.textContent = problem || (asking ? "Press Allow when the browser asks" : !midi ? "" : list.length ? [...new Set(list.map((i) => i.name || "MIDI keyboard"))].join(", ") : "Plug in your keyboard by USB");
    statusEl.title = statusEl.textContent;
    queueFit();
  }
  async function connect() {
    if (asking || midi) return;
    asking = true; status();
    let problem = "";
    try {
      midi = await navigator.requestMIDIAccess();
      midi.onstatechange = attach;
    } catch (e) { problem = "MIDI is blocked. Allow it in the browser's settings for this site, then press Connect keyboard."; }
    asking = false;
    if (problem) status(problem); else attach();
  }
  // Already allowed on this computer: connect without asking again
  async function connectIfAllowed() {
    try { if ((await navigator.permissions.query({ name: "midi" })).state === "granted") connect(); } catch (e) { /* press Connect keyboard */ }
  }

  function show(on) {
    S.chords.show = on;
    sect.hidden = !on;
    sw.setAttribute("aria-checked", String(on));
    document.documentElement.classList.toggle("chords-on", on);
    queueFit();
    attach();
    if (on && !midi) connectIfAllowed();
  }
  sw.hidden = false;
  document.documentElement.classList.add("has-midi");
  sw.addEventListener("click", () => { show(sect.hidden); saveSettings(); });
  connectBtn.addEventListener("click", connect);
  namesSel.append(new Option("Follow the pad", "pad"), ...Object.keys(KEY_NAMES).map((k) => new Option("Key of " + k, k)));
  namesSel.value = S.chords.names; if (namesSel.selectedIndex < 0) { namesSel.value = "pad"; S.chords.names = "pad"; }
  namesSel.addEventListener("change", () => { S.chords.names = namesSel.value; saveSettings(); namesSel.blur(); draw(); drawRecent(); });
  $("#ch-clear").addEventListener("click", () => { recent = []; shown = []; drawRecent(); draw(); });
  document.addEventListener("padchange", () => { if (S.chords.names === "pad" && !sect.hidden) { draw(); drawRecent(); } });
  show(S.chords.show);
})();
