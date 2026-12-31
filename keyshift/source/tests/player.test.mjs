import assert from 'node:assert/strict';
import { Player } from '../src/player.js';

let workletCalls = 0;
let starts = 0;
class FakeGain {
  gain = { value: 1, setTargetAtTime() {}, cancelScheduledValues() {} };
  connect() { return this; }
}
class FakeBuffer {
  constructor({ length, numberOfChannels, sampleRate }) {
    this.length = length;
    this.numberOfChannels = numberOfChannels;
    this.sampleRate = sampleRate;
  }
  copyToChannel(audio) { assert.ok(audio.length > 0); }
}
let mustUnlock = true;
let unlockCalls = 0;
class FakeContext {
  state = mustUnlock ? 'suspended' : 'running';
  currentTime = 1;
  destination = {};
  createGain() { return new FakeGain(); }
  createBufferSource() {
    return {
      buffer: null,
      playbackRate: { value: 1 },
      connect() {},
      start() { starts++; },
      stop() {},
      disconnect() {},
    };
  }
  async decodeAudioData() { return {}; }
  async resume() { unlockCalls++; this.state = 'running'; }
  async close() { this.state = 'closed'; }
}
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
globalThis.AudioBuffer = FakeBuffer;
globalThis.window = {
  AudioContext: FakeContext,
  SignalsmithStretch() { workletCalls++; throw new Error('Worklet unavailable'); },
};
globalThis.matchMedia = () => ({ matches: true });
const player = new Player('https://example.invalid/');
await player.ensureContext();
assert.equal(player.ctx.state, 'suspended', 'file preparation must not await browser audio unlock');
assert.equal(unlockCalls, 0, 'upload does not ask Chrome to resume sound before Play');
assert.equal(player.mode, 'tape');
assert.equal(workletCalls, 0, 'mobile must not create pitch-stretch worklet');
await player.setAudio(new Float32Array(24000), 24000, []);
await player.play();
assert.equal(unlockCalls, 1, 'Play requests audio permission during user interaction');
assert.equal(player.ctx.state, 'running');
assert.equal(player.playing, true);
assert.equal(starts, 1, 'native AudioBufferSourceNode should start');
assert.equal(player.getTapeBuffer().sampleRate, 24000);
player.pause();
assert.equal(player.playing, false);
// Chrome may interrupt output when the tab loses focus during transcription.
player.ctx.state = 'interrupted';
await player.ensureContext();
assert.equal(player.ctx.state, 'interrupted', 'audio remains locked until an explicit Play tap');
await player.play();
assert.equal(player.ctx.state, 'running', 'Play tap resumes interrupted Chrome audio');
player.pause();
// A visible user action should rebuild the audio context without requiring re-upload.
const before = player.ctx;
await player.resetAudioOutput();
assert.notEqual(player.ctx, before, 'sound recovery creates a fresh output context');
assert.equal(player.audio.length, 24000, 'uploaded audio remains available');
await player.play();
assert.equal(starts, 3, 'audio plays again after recovery');
player.pause();
console.log('Mobile native audio playback and sound recovery tests passed');

// Independent source time, pitch ratio and held notes across live changes.
const calls = [];
player.voice = (...args) => calls.push(args);
await player.setAudio(new Float32Array(24000 * 5), 24000, [{ t: 0.1, d: 2, p: 61, a: 0.6 }]);
player.setMix(true, true);
player.setSemitones(-2);
player.setSpeed(0.5);
await player.play(0.5);
assert.equal(calls.at(-1)[0], 59);
assert.ok(Math.abs(calls.at(-1)[2] - 3.2) < 1e-6);
player.ctx.currentTime = player.anchorCtx + 1;
assert.equal(player.position, 1);
player.setSpeed(0.25);
assert.equal(player.position, 1);
assert.equal(player.stream.step, 0.25 / 2 ** (-2 / 12));
player.ctx.currentTime = player.anchorCtx + 1;
assert.equal(player.position, 1.25);
player.setSemitones(2);
assert.equal(player.position, 1.25);
assert.equal(calls.at(-1)[0], 63);
player.setLoop({ a: 0.5, b: 1.5 });
player.ctx.currentTime = player.anchorCtx + 1.2;
player.tick();
assert.equal(player.position, 0.5);
player.pause();
assert.equal(player.sources.size, 0);
console.log('Speed, transposition, held notes and loop tests passed');

// The count-in and first note share an audio clock. Seeking or stopping
// during the count cancels all queued clicks.
const cues = [];
let cancelled = 0;
player.ctx.createOscillator = () => ({
  frequency: {}, connect(g) { return g; }, disconnect() {},
  start(t) { cues.push(t); }, stop(t) { if (t === undefined) cancelled++; }
});
player.ctx.createGain = () => ({
  connect() {}, disconnect() {},
  gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }
});
player.setSpeed(1);
player.setSemitones(0);
await player.setAudio(new Float32Array(24000 * 2), 24000, [{ t: 0, d: 1, p: 64, a: 0.7 }]);
player.setMix(false, true);
await player.play(0, true);
assert.deepEqual(cues.map(t => Math.round(player.anchorCtx - t)), [4, 3, 2, 1]);
assert.equal(calls.at(-1)[1], player.anchorCtx);
player.ctx.currentTime = player.anchorCtx - 1;
assert.equal(player.leadIn, 1);
assert.equal(player.position, 0);
player.seek(0.3);
assert.equal(cancelled, 4);
assert.equal(player.leadIn, 0);
assert.equal(player.position, 0.3);
player.stop();
assert.equal(player.sources.size, 0);
console.log('Count-in timing and cancellation tests passed');
