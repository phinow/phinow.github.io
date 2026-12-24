// The Quick model sees an extra second either side of a chunk. Reconcile
// onsets even when two passes disagree by a few frames.
export function mergeChunk(notes, raw, offset, start, end, duration) {
  const jitter = 0.045;
  const latest = new Map();
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    if (n.t + n.d < offset || latest.has(n.p)) continue;
    latest.set(n.p, n);
  }
  for (const event of raw) {
    const t = event.t + offset;
    if (t >= duration || (end < duration && t >= end)) continue;
    const until = Math.min(duration, t + event.d);
    const prev = latest.get(event.p);
    if (prev && prev.t < start) {
      const sameAttack = Math.abs(prev.t - t) <= jitter;
      // A sustained note can appear to start at the left edge of the
      // overlap because the real attack occurred in the preceding chunk.
      const held = event.t < 0.08 && prev.t < offset &&
        prev.t + prev.d >= start && until > start;
      if (sameAttack || held) {
        prev.d = Math.max(prev.d, until - prev.t);
        continue;
      }
    }
    if (t < start - jitter) continue;
    if (prev && prev.t < t && prev.t + prev.d > t) prev.d = t - prev.t;
    const n = { ...event, t, d: until - t };
    notes.push(n);
    latest.set(n.p, n);
  }
  notes.sort((a, b) => a.t - b.t || a.p - b.p);
}
