// Procedural Web Audio API sound engine for CPBL RISING
// Zero external audio assets required; works completely offline.
(function (global) {
  // 8 Team-Distinct Taiwanese CPBL Stadium Cheer Motifs (16 eighth-note steps per bar!)
  // Frequencies in Hz (0 = rest). Designed for bright brass trumpet + taiko bass drum + rhythmic crowd claps.
  const TEAM_CHEER_THEMES = {
    brothers: {
      name: "黃潮象魂應援曲",
      bpm: 124,
      notes:       [392.0, 0, 440.0, 523.25, 587.33, 0, 523.25, 0, 659.25, 0, 587.33, 523.25, 440.0, 523.25, 587.33, 0],
      chanceNotes: [523.25, 523.25, 587.33, 659.25, 783.99, 0, 659.25, 587.33, 659.25, 783.99, 880.0, 783.99, 659.25, 587.33, 783.99, 0],
      drums:       [1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 0],
      claps:       [0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1]
    },
    lions: {
      name: "猛獅疾風戰歌",
      bpm: 130,
      notes:       [523.25, 0, 659.25, 0, 783.99, 659.25, 587.33, 523.25, 659.25, 0, 783.99, 880.0, 783.99, 659.25, 523.25, 0],
      chanceNotes: [659.25, 783.99, 880.0, 0, 1046.5, 880.0, 783.99, 659.25, 783.99, 880.0, 783.99, 659.25, 783.99, 1046.5, 1046.5, 0],
      drums:       [1, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0],
      claps:       [0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0]
    },
    monkeys: {
      name: "全猿猛攻電音應援",
      bpm: 134,
      notes:       [587.33, 0, 587.33, 698.46, 783.99, 0, 698.46, 587.33, 880.0, 0, 783.99, 698.46, 587.33, 698.46, 880.0, 0],
      chanceNotes: [587.33, 698.46, 880.0, 880.0, 1046.5, 0, 880.0, 783.99, 880.0, 1046.5, 1174.66, 1046.5, 880.0, 783.99, 880.0, 0],
      drums:       [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1],
      claps:       [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 1]
    },
    guardians: {
      name: "悍將氣勢號角",
      bpm: 126,
      notes:       [349.23, 0, 440.0, 523.25, 587.33, 0, 523.25, 440.0, 523.25, 587.33, 698.46, 0, 587.33, 523.25, 440.0, 0],
      chanceNotes: [523.25, 587.33, 698.46, 0, 880.0, 783.99, 698.46, 587.33, 698.46, 880.0, 932.33, 880.0, 698.46, 783.99, 880.0, 0],
      drums:       [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1],
      claps:       [0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0]
    },
    dragons: {
      name: "狂龍戰鼓衝鋒曲",
      bpm: 132,
      notes:       [659.25, 0, 783.99, 880.0, 987.77, 0, 880.0, 783.99, 659.25, 783.99, 880.0, 0, 783.99, 659.25, 587.33, 0],
      chanceNotes: [659.25, 659.25, 783.99, 880.0, 987.77, 880.0, 987.77, 1174.66, 987.77, 880.0, 783.99, 880.0, 987.77, 0, 1318.5, 0],
      drums:       [1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1, 1, 0],
      claps:       [0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1]
    },
    hawks: {
      name: "鷹翔港都進行曲",
      bpm: 128,
      notes:       [392.0, 0, 493.88, 587.33, 659.25, 0, 587.33, 493.88, 783.99, 0, 659.25, 587.33, 493.88, 587.33, 783.99, 0],
      chanceNotes: [587.33, 659.25, 783.99, 0, 987.77, 880.0, 783.99, 659.25, 783.99, 987.77, 1174.66, 987.77, 783.99, 880.0, 987.77, 0],
      drums:       [1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0],
      claps:       [0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1]
    },
    legends: {
      name: "傳奇殿堂榮耀號角",
      bpm: 126,
      notes:       [523.25, 0, 587.33, 659.25, 783.99, 0, 659.25, 587.33, 880.0, 0, 783.99, 659.25, 587.33, 659.25, 783.99, 0],
      chanceNotes: [523.25, 659.25, 783.99, 1046.5, 987.77, 880.0, 783.99, 659.25, 783.99, 880.0, 1046.5, 880.0, 783.99, 987.77, 1046.5, 0],
      drums:       [1, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0],
      claps:       [0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 1, 1]
    },
    my_team: {
      name: "台灣尚勇夢幻應援曲",
      bpm: 130,
      notes:       [523.25, 0, 587.33, 659.25, 783.99, 0, 880.0, 783.99, 659.25, 0, 587.33, 659.25, 783.99, 659.25, 523.25, 0],
      chanceNotes: [659.25, 783.99, 880.0, 880.0, 1046.5, 880.0, 783.99, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1046.5, 880.0, 1046.5, 0],
      drums:       [1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 0],
      claps:       [0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1, 1]
    }
  };

  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.cheerEnabled = true;
      this.noiseBuffer = null;

      // Taiwanese Stadium Cheer Sequencer & Ambient Crowd Bed
      this._cheerState = { active: false, teamId: "my_team", isChance: false, isWalkOffChance: false, ducked: false };
      this._cheerTimer = null;
      this._cheerStep = 0;
      this._cheerTickMs = 230;
      this._ambientSrc = null;
      this._ambientGain = null;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.noiseBuffer = this._createNoiseBuffer(this.ctx);
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _createNoiseBuffer(ctx) {
      const len = ctx.sampleRate * 1.5;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      return buf;
    }

    setEnabled(flag) {
      this.enabled = !!flag;
      this._syncCheerPlayback();
    }

    setCheerEnabled(flag) {
      this.cheerEnabled = !!flag;
      this._syncCheerPlayback();
    }

    getCheerThemeInfo(teamId) {
      return TEAM_CHEER_THEMES[teamId] || TEAM_CHEER_THEMES.my_team;
    }

    setCheerState({ active = false, teamId = "my_team", isChance = false, isWalkOffChance = false, ducked = false } = {}) {
      const prev = this._cheerState;
      const wasChance = prev.isChance || prev.isWalkOffChance;
      const nowChance = !!isChance || !!isWalkOffChance;
      const teamChanged = prev.teamId !== teamId;
      this._cheerState = {
        active: !!active,
        teamId: TEAM_CHEER_THEMES[teamId] ? teamId : "my_team",
        isChance: !!isChance,
        isWalkOffChance: !!isWalkOffChance,
        ducked: !!ducked
      };
      if (teamChanged) this._cheerStep = 0;
      this._syncCheerPlayback();
      if (this._cheerState.active && !this._cheerState.ducked && nowChance && !wasChance && this.enabled && this.cheerEnabled) {
        this.playChanceStinger(!!isWalkOffChance);
      }
    }

    stopCheer() {
      this._cheerState.active = false;
      this._syncCheerPlayback();
    }

    _syncCheerPlayback() {
      const shouldPlay = this.enabled && this.cheerEnabled && this._cheerState.active;
      if (!shouldPlay) {
        if (this._cheerTimer) {
          clearInterval(this._cheerTimer);
          this._cheerTimer = null;
        }
        if (this._ambientGain && this.ctx) {
          try {
            this._ambientGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.12);
          } catch (_) {}
        }
        return;
      }

      const theme = this.getCheerThemeInfo(this._cheerState.teamId);
      const isHyped = this._cheerState.isChance || this._cheerState.isWalkOffChance;
      const bpm = theme.bpm + (this._cheerState.isWalkOffChance ? 18 : isHyped ? 12 : 0);
      const stepMs = Math.max(155, Math.round((60000 / bpm) / 2)); // Eighth-note step

      // Start or adjust subtle ambient ballpark murmur
      if (this.ctx && this.ctx.state === "running") {
        this._ensureAmbientBed();
        const ambTarget = this._cheerState.ducked ? 0.006 : isHyped ? 0.024 : 0.015;
        try {
          this._ambientGain.gain.setTargetAtTime(ambTarget, this.ctx.currentTime, 0.18);
        } catch (_) {}
      }

      if (!this._cheerTimer || Math.abs(this._cheerTickMs - stepMs) > 6) {
        if (this._cheerTimer) clearInterval(this._cheerTimer);
        this._cheerTickMs = stepMs;
        this._cheerTimer = setInterval(() => this._playCheerStep(), stepMs);
      }
    }

    _ensureAmbientBed() {
      if (!this.ctx || !this.noiseBuffer || this._ambientSrc) return;
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.loop = true;
        const lpf = this.ctx.createBiquadFilter();
        lpf.type = "bandpass";
        lpf.frequency.value = 540;
        lpf.Q.value = 0.65;
        const gain = this.ctx.createGain();
        gain.gain.value = 0.0001;
        src.connect(lpf);
        lpf.connect(gain);
        gain.connect(this.ctx.destination);
        src.start();
        this._ambientSrc = src;
        this._ambientGain = gain;
      } catch (_) {}
    }

    _playCheerStep() {
      if (!this.enabled || !this.cheerEnabled || !this._cheerState.active) return;
      if (!this.ctx || this.ctx.state !== "running") return;
      this._ensureAmbientBed();

      const theme = this.getCheerThemeInfo(this._cheerState.teamId);
      const isHyped = this._cheerState.isChance || this._cheerState.isWalkOffChance;
      const duck = this._cheerState.ducked ? 0.34 : 1.0;
      const step = this._cheerStep % 16;
      this._cheerStep = (this._cheerStep + 1) % 32; // 16-step melody bar + 16-step drum/chant bar!

      const now = this.ctx.currentTime;
      const stepSec = this._cheerTickMs / 1000;
      const playMelody = this._cheerStep <= 16 || isHyped; // Normal mode alternates brass bar & drum-clap chant bar; Chance mode blasts full energy!

      // 1. Taiko Stadium Bass Drum
      if (theme.drums[step]) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(isHyped ? 128 : 112, now);
        osc.frequency.exponentialRampToValueAtTime(44, now + 0.11);
        g.gain.setValueAtTime(0.055 * duck * (isHyped ? 1.25 : 1.0), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.125);
        osc.connect(g);
        g.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.13);
      }

      // 2. Rhythmic Taiwanese Ballpark Thunderstick / Crowd Claps
      if (theme.claps[step] && this.noiseBuffer) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.setValueAtTime(isHyped ? 1750 : 1480, now);
        bp.Q.value = 2.0;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.032 * duck * (isHyped ? 1.35 : 1.0), now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.ctx.destination);
        src.start(now);
        src.stop(now + 0.07);
      }

      // 3. Bright CPBL Brass Trumpet Melody
      const seq = isHyped ? theme.chanceNotes : theme.notes;
      const freq = playMelody ? seq[step] : 0;
      if (freq > 0) {
        const osc = this.ctx.createOscillator();
        const lpf = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, now);
        lpf.type = "lowpass";
        lpf.frequency.setValueAtTime(isHyped ? 2100 : 1650, now);
        const vol = (isHyped ? 0.036 : 0.026) * duck;
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(vol, now + 0.018);
        g.gain.exponentialRampToValueAtTime(0.001, now + stepSec * 0.92);
        osc.connect(lpf);
        lpf.connect(g);
        g.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + stepSec * 0.95);
      }
    }

    playChanceStinger(isWalkOffChance = false) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = isWalkOffChance
        ? [523.25, 659.25, 783.99, 1046.5]
        : [440.0, 587.33, 659.25];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        const lpf = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = "sawtooth";
        lpf.type = "lowpass";
        lpf.frequency.value = 2200;
        const t0 = now + i * 0.07;
        osc.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.065, t0 + 0.018);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
        osc.connect(lpf);
        lpf.connect(g);
        g.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.24);
      });
    }

    playUiClick(pitch = 620) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(pitch, now);
      osc.frequency.exponentialRampToValueAtTime(pitch * 1.35, now + 0.045);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    }

    playPitchWhoosh(velocityKmh = 148) {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      const baseFreq = 500 + (velocityKmh - 120) * 14;
      filter.frequency.setValueAtTime(baseFreq, now);
      filter.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.22);
      filter.Q.value = 2.4;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.25);
    }

    playGlovePop(isStrike = true) {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;

      // Punchy leather pop
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(isStrike ? 170 : 135, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
      oscGain.gain.setValueAtTime(0.28, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(950, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.18, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.08);
    }

    playSwingWhoosh() {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(340, now);
      filter.frequency.exponentialRampToValueAtTime(1100, now + 0.09);
      filter.frequency.exponentialRampToValueAtTime(280, now + 0.19);
      filter.Q.value = 1.8;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.21);
    }

    // quality: 0.2 (foul/weak) to 1.0 (PERFECT barrel home run)
    playBatCrack(quality = 0.75, isHomeRun = false) {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;
      const q = Math.max(0.15, Math.min(1.0, quality));

      // Wood crack transient
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1250 + q * 950, now);
      bp.Q.value = 2.2 + q * 2.5;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.24 + q * 0.34, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08 + q * 0.07);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.18);

      // Resonant wooden barrel ping
      const osc = ctx.createOscillator();
      const oGain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(340 + q * 260, now);
      osc.frequency.exponentialRampToValueAtTime(115, now + 0.14);
      oGain.gain.setValueAtTime(0.2 + q * 0.25, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);

      if (isHomeRun) {
        // Deep dramatic sub-impact + stadium cheer + brass fanfare
        const sub = ctx.createOscillator();
        const sGain = ctx.createGain();
        sub.type = "sine";
        sub.frequency.setValueAtTime(120, now);
        sub.frequency.exponentialRampToValueAtTime(38, now + 0.35);
        sGain.gain.setValueAtTime(0.32, now);
        sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
        sub.connect(sGain);
        sGain.connect(ctx.destination);
        sub.start(now);
        sub.stop(now + 0.4);

        setTimeout(() => this.playCrowdRoar(1.0), 120);
        setTimeout(() => this.playHomeRunFanfare(), 320);
      } else if (q > 0.65) {
        setTimeout(() => this.playCrowdRoar(0.55), 140);
      }
    }

    playCrowdRoar(intensity = 0.7) {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(650, now);
      filter.frequency.linearRampToValueAtTime(1100, now + 0.4);
      filter.frequency.linearRampToValueAtTime(700, now + 1.6);
      filter.Q.value = 0.9;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.22);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.65);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 1.7);
    }

    playHomeRunFanfare() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      // Energetic Taiwanese stadium brass motif (C5 - E5 - G5 - C6!)
      const notes = [
        { f: 523.25, t: 0.0, d: 0.13 },
        { f: 659.25, t: 0.13, d: 0.13 },
        { f: 783.99, t: 0.26, d: 0.14 },
        { f: 1046.5, t: 0.41, d: 0.48 }
      ];
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        const lpf = ctx.createBiquadFilter();
        lpf.type = "lowpass";
        lpf.frequency.value = 2200;

        osc.frequency.setValueAtTime(n.f, now + n.t);
        gain.gain.setValueAtTime(0.001, now + n.t);
        gain.gain.linearRampToValueAtTime(0.09, now + n.t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);

        osc.connect(lpf);
        lpf.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + n.t);
        osc.stop(now + n.t + n.d + 0.02);
      });
    }

    playStrikeoutSound() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [440, 330, 220];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, now + idx * 0.07);
        gain.gain.setValueAtTime(0.07, now + idx * 0.07);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.07);
        osc.stop(now + idx * 0.07 + 0.18);
      });
    }

    playGachaReveal(topRarity = "LIVE") {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const chords =
        topRarity === "LEGEND"
          ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]
          : topRarity === "SIGNATURE"
            ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
            : topRarity === "IMPACT"
              ? [440, 554.37, 659.25, 880]
              : [392, 493.88, 587.33];

      chords.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = topRarity === "LEGEND" ? "sawtooth" : topRarity === "SIGNATURE" ? "triangle" : "sine";
        const t0 = now + i * 0.065;
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(topRarity === "LEGEND" ? 0.12 : topRarity === "SIGNATURE" ? 0.14 : 0.1, t0 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + (topRarity === "LEGEND" ? 0.72 : 0.55));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.76);
      });
    }

    playLevelUpSound() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [587.33, 739.99, 880, 1174.66].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        const t0 = now + i * 0.05;
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.1, t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.22);
      });
    }

    playAbsChallengeStart() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      // Sleek high-tech broadcast Hawkeye scan chime
      [520, 780, 1040].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        const t0 = now + i * 0.08;
        osc.frequency.setValueAtTime(f, t0);
        gain.gain.setValueAtTime(0.11, t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.26);
      });
    }

    playAbsVerdict(overturned) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = overturned ? [659.25, 880, 1318.5] : [310, 233];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = overturned ? "triangle" : "sawtooth";
        const t0 = now + i * 0.09;
        osc.frequency.setValueAtTime(f, t0);
        gain.gain.setValueAtTime(0.13, t0);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.36);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.38);
      });
    }

    // Heavy padded outfield wall thud when a deep drive bangs off the fence!
    playWallThud() {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const oGain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
      oGain.gain.setValueAtTime(0.36, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(oGain);
      oGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lpf = ctx.createBiquadFilter();
      lpf.type = "lowpass";
      lpf.frequency.setValueAtTime(420, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.24, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      src.connect(lpf);
      lpf.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.15);
    }

    // Turf/dirt swoosh when an outfielder lays out for a diving catch!
    playDiveSlide() {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(1350, now);
      bp.frequency.exponentialRampToValueAtTime(380, now + 0.28);
      bp.Q.value = 1.2;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.32);
    }

    // Dramatic ballpark gasp + rising brass chord on an outfield Web Gem / HR Robbery!
    playWebGemCheer(isHrRob = false) {
      this.playCrowdRoar(isHrRob ? 1.0 : 0.82);
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = isHrRob ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        const t0 = now + i * 0.055;
        osc.frequency.setValueAtTime(f, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(isHrRob ? 0.12 : 0.09, t0 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.35);
      });
    }

    // Sparkling water-cooler splash burst for Walk-Off Home Plate celebration!
    playWaterSplash() {
      const ctx = this.ensureContext();
      if (!ctx || !this.noiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(750, now + 0.55);
      bp.Q.value = 0.85;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      src.connect(bp);
      bp.connect(g);
      g.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.62);
    }

    // Grand Taiwanese Stadium Walk-Off Victory Brass Anthem + Roaring Crowd!
    playWalkOffAnthem() {
      this.playCrowdRoar(1.0);
      setTimeout(() => this.playCrowdRoar(0.95), 900);
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const phrase = [
        { f: 523.25, t: 0.0,  d: 0.14 },
        { f: 659.25, t: 0.14, d: 0.14 },
        { f: 783.99, t: 0.28, d: 0.16 },
        { f: 1046.5, t: 0.46, d: 0.36 },
        { f: 880.0,  t: 0.86, d: 0.15 },
        { f: 987.77, t: 1.02, d: 0.16 },
        { f: 1046.5, t: 1.20, d: 0.72 }
      ];
      phrase.forEach((n) => {
        [1, 0.5].forEach((mult, idx) => {
          const osc = ctx.createOscillator();
          const lpf = ctx.createBiquadFilter();
          const g = ctx.createGain();
          osc.type = idx === 0 ? "sawtooth" : "triangle";
          lpf.type = "lowpass";
          lpf.frequency.value = 2400;
          osc.frequency.setValueAtTime(n.f * mult, now + n.t);
          g.gain.setValueAtTime(0.001, now + n.t);
          g.gain.linearRampToValueAtTime(idx === 0 ? 0.085 : 0.055, now + n.t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
          osc.connect(lpf);
          lpf.connect(g);
          g.connect(ctx.destination);
          osc.start(now + n.t);
          osc.stop(now + n.t + n.d + 0.03);
        });
      });
    }
  }

  global.CPBLAudio = new SoundEngine();
})(window);
