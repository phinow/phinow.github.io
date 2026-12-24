// Basic Pitch sees an extra second on either side of a chunk. Reconcile
// near-boundary onsets even when separate passes disagree by a few frames.
export function mergeChunk(notes, raw, offset, start, end, duration) {
  const jitter = 0.045;
  const latest = new Map();
  for (let i = notes.length - 1; i >= 0; i--) {
    const n = notes[i];
    if (n.t < offset) break;
    if (!latest.has(n.p)) latest.set(n.p, n);
  }
  for (const event of raw) {
    const t = event.t + offset;
    if (t >= duration || (end < duration && t >= end)) continue;
    const until = Math.min(duration, t + event.d);
    const prev = latest.get(event.p);
    if (prev && prev.t < start && Math.abs(prev.t - t) <= jitter) {
      prev.d = Math.max(prev.d, until - prev.t);
      continue;
    }
    if (t < start - jitter) continue;
    if (prev && prev.t < t && prev.t + prev.d > t) prev.d = t - prev.t;
    const n = { ...event, t, d: until - t };
    notes.push(n);
    latest.set(n.p, n);
  }
  notes.sort((a, b) => a.t - b.t || a.p - b.p);
}
