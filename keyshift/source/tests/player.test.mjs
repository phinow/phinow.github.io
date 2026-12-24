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
class FakeContext {
  state = 'running';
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
  async resume() { this.state = 'running'; }
}
globalThis.AudioBuffer = FakeBuffer;
globalThis.window = {
  AudioContext: FakeContext,
  SignalsmithStretch() { workletCalls++; throw new Error('Worklet unavailable'); },
};
globalThis.matchMedia = () => ({ matches: true });
const player = new Player('https://example.invalid/');
await player.ensureContext();
assert.equal(player.mode, 'tape');
assert.equal(workletCalls, 0, 'mobile must not create pitch-stretch worklet');
await player.setAudio(new Float32Array(24000), 24000, []);
await player.play();
assert.equal(player.playing, true);
assert.equal(starts, 1, 'native AudioBufferSourceNode should start');
assert.equal(player.getTapeBuffer().sampleRate, 24000);
player.pause();
assert.equal(player.playing, false);
console.log('Mobile native audio playback test passed');
