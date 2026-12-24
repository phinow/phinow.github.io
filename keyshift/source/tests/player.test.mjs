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
  async resume() { unlockCalls++; this.state = 'running'; }
  async close() { this.state = 'closed'; }
}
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
