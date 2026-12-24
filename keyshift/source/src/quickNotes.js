// Decode Basic Pitch's 88 independent key probabilities. Comparing the raw
// attack peaks avoids ties introduced by normalizing inferred attacks to
// the strongest onset. A note on one key must never consume another's frames.
const presets = {
  low:    { onset: 0.60, sustain: 0.40, minFrames: 11, strongFrames: 7 },
  normal: { onset: 0.47, sustain: 0.28, minFrames: 8, strongFrames: 5 },
  high:   { onset: 0.35, sustain: 0.22, minFrames: 6, strongFrames: 4 },
};

export function decodeQuick(frames, onsets, sensitivity, timeAt) {
  const cfg = presets[sensitivity] || presets.normal;
  const notes = [];
  const latest = new Map();
  for (let j = 0; j < 88; j++) {
    const attacks = [];
    for (let i = 0; i < onsets.length; i++) {
      const v = onsets[i][j];
      if (v < cfg.onset) continue;
      const start = i;
      while (i + 1 < onsets.length && onsets[i + 1][j] === v) i++;
      if ((start && onsets[start - 1][j] > v) ||
          (i + 1 < onsets.length && onsets[i + 1][j] > v)) continue;
      const at = Math.floor((start + i) / 2);
      // Keep a short attack only when the pitch is independently supported.
      let peak = 0, evidence = 0;
      for (let k = at; k < Math.min(at + 12, frames.length); k++) {
        peak = Math.max(peak, frames[k][j]);
        if (frames[k][j] >= cfg.sustain) evidence++;
      }
      const strong = v >= 0.68 && peak >= 0.48;
      const minimum = strong ? cfg.strongFrames : cfg.minFrames;
      if (evidence < minimum) continue;
      const previous = attacks[attacks.length - 1];
      if (previous && at - previous.at < 5) {
        if (previous.v >= v) continue;
        attacks.pop();
      }
      attacks.push({ at, v, peak, minimum });
    }

    for (let i = 0; i < attacks.length; i++) {
      const { at, peak, minimum } = attacks[i];
      const stop = attacks[i + 1]?.at ?? frames.length;
      let last = at, sum = 0, count = 0;
      for (let k = at; k < stop; k++) {
        const value = frames[k][j];
        if (value >= cfg.sustain) {
          last = k;
          sum += value;
          count++;
        } else if (k - last >= 7) break;
      }
      if (count < minimum) continue;
      const t = timeAt(at);
      notes.push({ t, d: timeAt(last + 1) - t, p: j + 21, a: sum / count, peak });
    }
  }

  // A weak harmonic coinciding with a much stronger lower note is common
  // on piano recordings. Preserve independently supported octave doublings.
  notes.sort((a, b) => a.t - b.t || a.p - b.p);
  const kept = [];
  let next = 0;
  for (const n of notes) {
    while (next < notes.length && notes[next].t <= n.t + 0.04) {
      const candidate = notes[next++];
      latest.set(candidate.p, candidate);
    }
    const harmonic = [12, 19, 24].some(interval => {
      const lower = latest.get(n.p - interval);
      if (!lower || lower.t < n.t - 0.04) return false;
      return n.peak < 0.45 && lower.peak > n.peak * 1.2;
    });
    if (!harmonic || sensitivity === 'high') {
      kept.push({ t: n.t, d: n.d, p: n.p, a: n.a });
    }
  }
  return kept;
}
