/* Stones — sound effects and music.
 *
 * Everything is synthesised with the Web Audio API; there are no audio files
 * and no network calls. Audio is opt-in: the context starts suspended and is
 * only created/resumed from a user gesture. Music is a soft procedural pad,
 * deliberately quiet, and stops instantly when muted.
 */
(function (root) {
  'use strict';

  class Sound {
    constructor() {
      this.ctx = null;
      this.enabled = false;
      this.musicEnabled = false;
      this.master = null;
      this.sfxGain = null;
      this.musicGain = null;
      this.musicTimer = null;
      this.musicNodes = new Set();
      this.musicStep = 0;
      this.noiseBuffer = null;
    }

    ensure() {
      if (this.ctx) return this.ctx;
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      try {
        this.ctx = new AC();
      } catch (e) {
        this.ctx = null;
        return null;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.5;
      this.sfxGain.connect(this.master);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.16;
      this.musicGain.connect(this.master);

      // A small noise buffer for stone and UI textures.
      const len = Math.floor(this.ctx.sampleRate * 0.4);
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return this.ctx;
    }

    async setEnabled(on) {
      const ctx = this.ensure();
      if (!ctx) return false;
      if (on) {
        this.enabled = true;
        // Do not block the UI on the promise: some browsers keep a
        // user-gesture resume pending, and the toggle must respond immediately.
        const resume = ctx.state === 'suspended' ? ctx.resume() : null;
        if (resume && resume.catch) resume.catch(() => {});
        if (this.musicEnabled) this.startMusic();
      } else {
        this.enabled = false;
        this.stopMusic();
      }
      return this.enabled;
    }

    setMusicEnabled(on) {
      this.musicEnabled = !!on;
      if (on && this.enabled) this.startMusic();
      else if (!on) this.stopMusic();
    }

    isEnabled() { return this.enabled; }
    isMusicEnabled() { return this.musicEnabled; }

    _tone(opts) {
      if (!this.ctx || !this.enabled) return;
      const ctx = this.ctx;
      const {
        type = 'sine', freq = 440, to = null, start = 0, dur = 0.15,
        gain = 0.1, attack = 0.008, release = null, delay = 0
      } = opts || {};
      const t0 = ctx.currentTime + start + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (to && to !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
      const peak = Math.max(0.0001, gain);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(peak, t0 + Math.min(attack, dur * 0.5));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    }

    _noise(opts) {
      if (!this.ctx || !this.enabled || !this.noiseBuffer) return;
      const ctx = this.ctx;
      const {
        start = 0, dur = 0.12, gain = 0.1, filterType = 'lowpass',
        freq = 1200, to = null, delay = 0
      } = opts || {};
      const t0 = ctx.currentTime + start + delay;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(Math.max(40, freq), t0);
      if (to) filter.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(this.sfxGain);
      src.start(t0);
      src.stop(t0 + dur + 0.02);
    }

    play(name) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime;
      switch (name) {
        case 'click':
          this._tone({ type: 'sine', freq: 760, to: 620, dur: 0.06, gain: 0.05 });
          break;
        case 'place':
          this._noise({ dur: 0.14, gain: 0.16, filterType: 'lowpass', freq: 1800, to: 300 });
          this._tone({ type: 'triangle', freq: 220, to: 90, dur: 0.16, gain: 0.12 });
          break;
        case 'remove':
          this._noise({ dur: 0.18, gain: 0.12, filterType: 'bandpass', freq: 900, to: 240 });
          break;
        case 'error':
          this._tone({ type: 'sawtooth', freq: 180, to: 120, dur: 0.16, gain: 0.05 });
          break;
        case 'win':
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
            this._tone({ type: 'triangle', freq: f, dur: 0.28, gain: 0.1, delay: i * 0.1 });
          });
          this._tone({ type: 'sine', freq: 1046.5, dur: 0.5, gain: 0.06, delay: 0.42 });
          break;
        case 'lose':
          [392, 349.23, 293.66, 220].forEach((f, i) => {
            this._tone({ type: 'sawtooth', freq: f, dur: 0.3, gain: 0.055, delay: i * 0.12 });
          });
          break;
        case 'unlock':
          [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
            this._tone({ type: 'triangle', freq: f, dur: 0.35, gain: 0.085, delay: i * 0.09 });
          });
          break;
        case 'achievement':
          [659.25, 830.61, 987.77].forEach((f, i) => {
            this._tone({ type: 'sine', freq: f, dur: 0.22, gain: 0.07, delay: i * 0.08 });
          });
          break;
        case 'hover':
          this._tone({ type: 'sine', freq: 1200, dur: 0.025, gain: 0.015 });
          break;
        default:
          break;
      }
    }

    /* -------------------------------------------------------------- music */

    startMusic() {
      if (!this.ctx || !this.enabled || this.musicTimer) return;
      const chords = [
        [110, 130.81, 164.81],   // Am
        [87.31, 110, 130.81],    // F
        [130.81, 164.81, 196],   // C
        [98, 123.47, 146.83],    // G
      ];
      const melody = [440, 523.25, 659.25, 587.33, 783.99, 659.25, 523.25, 440];
      let noteIndex = 0;
      let chordIndex = 0;
      const schedule = () => {
        if (!this.musicEnabled || !this.enabled || !this.ctx) return;
        const ctx = this.ctx;
        const t = ctx.currentTime + 0.05;
        const chord = chords[chordIndex % chords.length];
        chord.forEach((f, i) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = i === 0 ? 'sine' : 'triangle';
          osc.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.022, t + 0.8);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
          osc.connect(g);
          g.connect(this.musicGain);
          osc.start(t);
          osc.stop(t + 3.6);
          this.musicNodes.add(osc);
          osc.onended = () => this.musicNodes.delete(osc);
        });
        const mel = ctx.createOscillator();
        const mg = ctx.createGain();
        mel.type = 'sine';
        mel.frequency.value = melody[noteIndex % melody.length];
        mg.gain.setValueAtTime(0.0001, t);
        mg.gain.exponentialRampToValueAtTime(0.035, t + 0.08);
        mg.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
        mel.connect(mg);
        mg.connect(this.musicGain);
        mel.start(t);
        mel.stop(t + 1.2);
        this.musicNodes.add(mel);
        mel.onended = () => this.musicNodes.delete(mel);
        noteIndex++;
        if (noteIndex % 4 === 0) chordIndex++;
      };
      schedule();
      this.musicTimer = root.setInterval(schedule, 2200);
    }

    stopMusic() {
      if (this.musicTimer) {
        root.clearInterval(this.musicTimer);
        this.musicTimer = null;
      }
      this.musicNodes.forEach(osc => {
        try { osc.stop(); } catch (e) { /* ignore */ }
      });
      this.musicNodes.clear();
    }

    suspend() {
      if (this.ctx && this.ctx.state === 'running') {
        this.ctx.suspend().catch(() => {});
      }
    }

    resume() {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }
  }

  root.StonesSound = Sound;
}(typeof self !== 'undefined' ? self : globalThis));