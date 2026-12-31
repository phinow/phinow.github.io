// Use native Web Audio for both normal and slowed playback.
import { TempoStream } from './tempo.js';
import { PianoSampler } from './sampler.js';

export class Player {
  constructor(assetBase) {
    this.assetBase = assetBase;
    this.ctx = null;
    this.audio = null;      // mono Float32Array of the part being studied
    this.sampleRate = 48000;
    this.tapeBuffer = null; // AudioBuffer, only built for tape playback
    this.notes = [];
    this.semis = 0;
    this.speed = 1;
    this.hearAudio = true;
    this.hearNotes = false;
    this.playing = false;
    this.anchorCtx = 0;
    this.anchorPos = 0;
    this.pausedPos = 0;
    this.loop = null; // {a, b}
    this.mode = 'tape';
    this.sources = new Set();
    this.stream = null;
    this.voices = new Set();
    this.nextNote = 0;
    this.timer = null;
    this.onEnded = null;
    this.counting = false;
  }

  async ensureContext() {
    if (this.ctx) {
      // Chrome may report "interrupted" rather than "suspended" after a phone
      // switches apps or releases the audio device during transcription.
      // Do not await resume while loading files. Chrome may keep this promise pending
      // until a subsequent explicit Play tap, which previously stalled uploads.
      if (this.ctx.state !== 'closed') return;
      this.pause();
      this.ctx = null;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.audioGain = this.ctx.createGain();
    this.audioGain.connect(this.master);
    this.notesGain = this.ctx.createGain();
    this.notesGain.gain.value = 0.9;
    this.notesGain.connect(this.master);
    this.sampler = new PianoSampler(this.ctx, this.notesGain, this.assetBase);
    this.sampler.load().catch(e => console.warn('Piano samples could not load; using a simple tone', e));
    this.applyMix();
  }

  // Explicit user action to recover when Chrome loses its audio output after inference.
  // Create the replacement AudioContext immediately from the click handler.
  async resetAudioOutput() {
    const previous = this.ctx;
    const pos = this.position;
    if (this.playing) this.pause();
    if (previous) {
      try { this.stopSources(); } catch (e) { /* context may already be closed */ }
      previous.close().catch(() => {});
    }
    this.ctx = null;
    this.tapeBuffer = null;
    this.sampler = null;
    this.pausedPos = pos;
    await this.ensureContext();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.ctx.state !== 'running') throw new Error('Chrome has not enabled audio output');
  }

  // audio: mono Float32Array at sampleRate (the AudioContext's rate).
  async setAudio(audio, sampleRate, notes) {
    this.stop();
    this.audio = audio;
    this.sampleRate = sampleRate;
    this.tapeBuffer = null;
    this.notes = notes || [];
    this.pausedPos = 0;
    this.loop = null;
  }

  getTapeBuffer() {
    if (!this.tapeBuffer && this.audio) {
      this.tapeBuffer = new AudioBuffer({ length: this.audio.length, numberOfChannels: 1, sampleRate: this.sampleRate });
      this.tapeBuffer.copyToChannel(this.audio, 0);
    }
    return this.tapeBuffer;
  }

  setNotes(notes) {
    this.notes = notes;
    if (this.playing) this.resetSynth();
  }

  get duration() {
    return this.audio ? this.audio.length / this.sampleRate : 0;
  }

  // How fast the input moves per second of real time.
  get rate() {
    return this.speed;
  }

  get position() {
    if (!this.playing || !this.ctx) return this.pausedPos;
    const p = this.anchorPos + Math.max(0, this.ctx.currentTime - this.anchorCtx) * this.rate;
    return Math.min(p, this.duration);
  }

  applyMix() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.audioGain.gain.setTargetAtTime(this.hearAudio ? 1 : 0, t, 0.02);
    this.notesGain.gain.setTargetAtTime(this.hearNotes ? 0.9 : 0, t, 0.02);
  }

  setMix(audio, notes) {
    const changed = notes !== this.hearNotes;
    this.hearAudio = audio;
    this.hearNotes = notes;
    this.applyMix();
    if (changed && this.playing) this.resetSynth();
  }

  async play(from, countIn = false) {
    if (!this.audio) throw new Error('Open a tutorial before pressing Play.');
    await this.ensureContext();
    if (this.ctx.state !== 'running') {
      await this.ctx.resume();
      if (this.ctx.state !== 'running') {
        throw new Error('Audio is blocked by the browser. Tap Play again or check silent mode and volume.');
      }
    }
    const start = from ?? this.pausedPos;
    try {
      this.startAt(start >= this.duration - 0.05 ? 0 : start, countIn);
    } catch (error) {
      this.pause();
      throw error;
    }
  }

  queueSource(buffer, when, pos, pitch) {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = pitch;
    src.connect(this.audioGain);
    this.sources.add(src);
    src.onended = () => { this.sources.delete(src); src.disconnect(); };
    src.start(when, pos);
  }

  fillQueue() {
    if (!this.stream) return;
    const sr = this.sampleRate;
    const pitch = Math.pow(2, this.semis / 12);
    const clock = sr * pitch;
    // Re-align after browser throttling rather than replaying a backlog.
    if (this.anchorCtx + this.stream.offset / clock < this.ctx.currentTime - 0.02) {
      this.stream.offset = Math.min(this.stream.total, Math.round((this.ctx.currentTime - this.anchorCtx + 0.015) * clock));
      this.stream.prev = null;
    }
    while (this.stream.offset < this.stream.total) {
      const when = this.anchorCtx + this.stream.offset / clock;
      if (when > this.ctx.currentTime + 0.6) break;
      const part = this.stream.read(Math.ceil(8 * pitch));
      const buffer = new AudioBuffer({ length: part.length, numberOfChannels: 1, sampleRate: sr });
      buffer.copyToChannel(part, 0);
      this.queueSource(buffer, when, 0, pitch);
    }
  }

  // Four evenly spaced cues, independent of the tutorial's unknown tempo.
  // Use the audio clock for the cues, the moving roll and the first attack.
  get leadIn() {
    return this.playing && this.counting ? Math.max(0, this.anchorCtx - this.ctx.currentTime) : 0;
  }

  countClicks(start) {
    for (let beat = 0; beat < 4; beat++) {
      const at = start + beat;
      const click = this.ctx.createOscillator();
      const level = this.ctx.createGain();
      click.frequency.value = beat ? 880 : 1175;
      level.gain.setValueAtTime(0.08, at);
      level.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
      click.connect(level).connect(this.master);
      this.sources.add(click);
      click.onended = () => { this.sources.delete(click); level.disconnect(); };
      click.start(at);
      click.stop(at + 0.1);
    }
  }

  startAt(pos, countIn = false) {
    this.stopSources();
    const start = this.ctx.currentTime + 0.06;
    this.counting = countIn;
    if (countIn) this.countClicks(start);
    const now = start + (countIn ? 4 : 0);
    this.anchorCtx = now;
    this.anchorPos = pos;
    this.playing = true;
    const pitch = Math.pow(2, this.semis / 12);
    if (pitch === this.speed) {
      this.queueSource(this.getTapeBuffer(), now, pos, pitch);
    } else {
      this.stream = new TempoStream(this.audio, this.sampleRate, pos, this.speed, pitch);
      this.fillQueue();
    }
    this.resetSynth();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 40);
  }

  pause() {
    if (!this.playing) return;
    this.pausedPos = this.position;
    this.playing = false;
    this.stopSources();
    clearInterval(this.timer);
  }

  stop() {
    this.pause();
    this.pausedPos = 0;
  }

  stopSources() {
    this.stream = null;
    for (const src of this.sources) {
      try { src.stop(); } catch (e) { /* already stopped */ }
      src.disconnect();
    }
    this.sources.clear();
    this.killVoices();
  }

  seek(pos) {
    pos = Math.max(0, Math.min(pos, this.duration));
    if (this.playing) this.startAt(pos);
    else this.pausedPos = pos;
  }

  setSemitones(n) {
    if (n === this.semis) return;
    const pos = this.position;
    this.semis = n;
    if (this.playing) this.startAt(pos, this.leadIn > 0);
  }

  setSpeed(s) {
    if (!Number.isFinite(s) || s === this.speed) return;
    const pos = this.position;
    this.speed = Math.max(0.25, Math.min(1, s));
    if (this.playing) this.startAt(pos, this.leadIn > 0);
  }

  setLoop(loop) {
    this.loop = loop;
  }

  tick() {
    const pos = this.position;
    if (this.loop && pos >= this.loop.b) {
      this.startAt(this.loop.a);
      return;
    }
    if (pos >= this.duration - 0.01) {
      this.pause();
      this.pausedPos = this.duration;
      if (this.onEnded) this.onEnded();
      return;
    }
    this.fillQueue();
    this.scheduleNotes(pos);
  }

  resetSynth() {
    this.killVoices();
    const pos = this.position;
    let i = 0;
    const when = Math.max(this.anchorCtx, this.ctx.currentTime);
    // A seek or tempo change can land inside a held note.
    while (i < this.notes.length && this.notes[i].t < pos) {
      const n = this.notes[i++];
      const remaining = n.t + n.d - pos;
      if (this.hearNotes && remaining > 0) this.voice(n.p + this.semis, when, remaining / this.rate, n.a);
    }
    this.nextNote = i;
    this.scheduleNotes(pos);
  }

  killVoices() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      try {
        v.g.gain.cancelScheduledValues(t);
        v.g.gain.setTargetAtTime(0, t, 0.01);
        if (v.src) v.src.stop(t + 0.08);
        else { v.o1.stop(t + 0.08); v.o2.stop(t + 0.08); }
      } catch (e) { /* voice already ended */ }
    }
    this.voices.clear();
  }

  scheduleNotes(pos) {
    if (!this.hearNotes) {
      // Keep the pointer moving so turning notes on later does not burst old notes.
      while (this.nextNote < this.notes.length && this.notes[this.nextNote].t < pos + 0.3 * this.rate) this.nextNote++;
      return;
    }
    const horizon = pos + 0.3 * this.rate;
    const ctxNow = this.ctx.currentTime;
    while (this.nextNote < this.notes.length && this.notes[this.nextNote].t < horizon) {
      const n = this.notes[this.nextNote++];
      if (this.loop && (n.t < this.loop.a || n.t >= this.loop.b)) continue;
      const when = this.anchorCtx + (n.t - this.anchorPos) / this.rate;
      if (when < ctxNow - 0.02) continue;
      this.voice(n.p + this.semis, Math.max(when, ctxNow), n.d / this.rate, n.a);
    }
  }

  voice(midi, when, dur, amp, preview = false) {
    const destination = preview ? this.master : this.notesGain;
    if (this.sampler && this.sampler.ready) {
      const v = this.sampler.play(midi, when, dur, amp, destination);
      if (preview) return v;
      if (v) { this.voices.add(v); v.onEnd = () => this.voices.delete(v); }
      return;
    }
    const ctx = this.ctx;
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'triangle';
    o2.type = 'sine';
    o1.frequency.value = f;
    o2.frequency.value = f * 2;
    const g = ctx.createGain();
    const g2 = ctx.createGain();
    g2.gain.value = 0.25;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800 + amp * 3000;
    o1.connect(g);
    o2.connect(g2).connect(g);
    g.connect(lp).connect(destination);
    const peak = 0.12 + amp * 0.25;
    const end = when + Math.max(0.12, dur);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.006);
    g.gain.setTargetAtTime(peak * 0.25, when + 0.006, 0.9);
    g.gain.setTargetAtTime(0, end, 0.08);
    o1.start(when);
    o2.start(when);
    o1.stop(end + 0.5);
    o2.stop(end + 0.5);
    const v = { o1, o2, g };
    if (!preview) this.voices.add(v);
    o1.onended = () => { this.voices.delete(v); g.disconnect(); };
    return v;
  }
}
