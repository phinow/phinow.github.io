import assert from 'node:assert/strict';
import { openMedia } from '../src/media.js';

function wav({ rate = 48000, channels = 2, seconds = 0.25, bits = 16 } = {}) {
  const frames = Math.round(rate * seconds);
  const bytes = bits / 8;
  const dataSize = frames * channels * bytes;
  const buffer = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buffer);
  const str = (at, text) => { for (let i = 0; i < text.length; i++) v.setUint8(at + i, text.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataSize, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels * bytes, true);
  v.setUint16(32, channels * bytes, true); v.setUint16(34, bits, true);
  str(36, 'data'); v.setUint32(40, dataSize, true);
  for (let i = 0; i < frames; i++) {
    const amp = Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 24000);
    for (let c = 0; c < channels; c++) v.setInt16(44 + (i * channels + c) * bytes, amp, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

let fullRead = false;
const input = wav();
input.arrayBuffer = async () => { fullRead = true; throw new Error('whole-file read forbidden'); };
const seen = [];
const result = await openMedia(input, { sampleRate: 48000 }, p => seen.push(p));
assert.equal(fullRead, false, 'WAV should never read the whole Blob at once');
assert.equal(result.sampleRate, 48000);
assert.equal(result.mono.length, 12000);
assert.ok(Math.max(...result.mono.subarray(0, 200)) > 0.5);
assert.equal(seen.at(-1), 1);

globalThis.matchMedia = () => ({ matches: true });
const mobile = await openMedia(wav(), { sampleRate: 48000 });
assert.equal(mobile.sampleRate, 24000, 'mobile uses bounded-memory playback audio');
assert.equal(mobile.mono.length, 6000);
assert.ok(Math.max(...mobile.mono.subarray(0, 200)) > 0.5);
console.log('WAV streaming and mobile downsampling tests passed');
