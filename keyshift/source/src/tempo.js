// Waveform similarity overlap-add. Advance through the recording at the selected
// tempo, crossfading short, phase-aligned sections at their original sample rate.
// Native AudioBufferSourceNode then handles just the requested pitch ratio.
// Keep only one overlap and a short queue, including for 20-minute tutorials.
export class TempoStream {
  constructor(data, sr, start, speed, pitch) {
    this.data = data;
    this.start = Math.round(start * sr);
    this.step = speed / pitch;
    this.hop = Math.round(sr * 0.032);
    this.overlap = Math.round(sr * 0.014);
    this.radius = Math.round(sr * 0.012);
    this.stride = Math.max(1, Math.round(sr / 8000));
    this.offset = 0;
    this.total = Math.max(0, Math.round((data.length - this.start) / this.step));
    this.prev = null;
  }

  match(center, size) {
    const { data, prev, stride, radius, overlap } = this;
    // Keep enough samples for the next crossfade at the very end of a
    // slowed recording. Otherwise short grains can alternate with silence.
    const maxStart = data.length - size - overlap;
    if (maxStart < this.start) return this.start;
    center = Math.min(center, maxStart);
    const left = Math.max(this.start, center - radius);
    const right = Math.min(maxStart, center + radius);
    if (prev === null || right < left || prev + overlap > data.length) return center;
    let best = center, score = -Infinity;
    const compare = (i, skip) => {
      let dot = 0, power = 1e-12;
      for (let j = 0; j < overlap; j += skip) {
        const a = data[prev + j], b = data[i + j];
        dot += a * b;
        power += a * a + b * b;
      }
      // A small distance penalty keeps quiet and percussive passages on time.
      const similarity = 2 * dot / power - 0.025 * Math.abs(i - center) / radius;
      if (similarity > score) { best = i; score = similarity; }
    };
    for (let i = left; i <= right; i += stride) compare(i, stride);
    const coarse = best;
    score = -Infinity;
    for (let i = Math.max(left, coarse - stride); i <= Math.min(right, coarse + stride); i++) compare(i, 1);
    return best;
  }

  read(hops) {
    const { data, hop, overlap } = this;
    const output = new Float32Array(Math.min(hop * hops, this.total - this.offset));
    for (let k = 0; k < output.length; k += hop) {
      const size = Math.min(hop, output.length - k);
      const at = this.match(this.start + Math.round(this.offset * this.step), size);
      output.set(data.subarray(at, at + size), k);
      if (this.prev !== null) {
        for (let j = 0; j < Math.min(overlap, size); j++) {
          const w = j / overlap;
          output[k + j] = (data[this.prev + j] || 0) * (1 - w) + output[k + j] * w;
        }
      }
      this.prev = at + hop;
      this.offset += size;
    }
    return output;
  }
}
