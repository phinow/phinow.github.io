// The detectors return time-ordered attacks, not separate hands. Use the
// upper voice of each near-simultaneous group. Work on copies so shortening
// a held note here never changes chord analysis, MIDI or two-hand playback.
export function melodyNotes(notes) {
  const attacks = [];
  for (let i = 0; i < notes.length;) {
    const first = notes[i++];
    let top = first;
    while (i < notes.length && notes[i].t - first.t <= 0.045) {
      const next = notes[i];
      if (next.p === top.p) break; // another strike of the same key
      if (next.p > top.p) top = next;
      i++;
    }
    attacks.push(top);
  }

  const melody = [];
  for (let i = 0; i < attacks.length; i++) {
    const top = attacks[i], next = attacks[i + 1];
    const prev = melody[melody.length - 1];
    // A short gap in the upper part sometimes exposes one bass attack.
    // Only suppress it if the same high register returns immediately.
    if (prev && next && next.t - top.t <= 0.5 && top.t - (prev.t + prev.d) <= 0.1 &&
        Math.min(prev.p, next.p) - top.p >= 19 && Math.abs(prev.p - next.p) <= 7) continue;
    if (prev && prev.t + prev.d > top.t) {
      // Ignore bass attacks underneath a still sounding melody. Allow a
      // little overlap for legato, especially on a descending line.
      if (prev.p > top.p && prev.t + prev.d - top.t > 0.10) continue;
      if (top.t <= prev.t) continue;
      prev.d = top.t - prev.t;
    }
    melody.push({ ...top });
  }
  return melody;
}
