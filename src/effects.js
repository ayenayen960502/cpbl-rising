// UI Effect Architect layer: Centralized EFFECT_CONFIG, Spring1D, TraumaShake, and pooled Canvas UI VFX
(function (global) {
  const EFFECT_CONFIG = {
    springs: {
      snappyButton: { stiffness: 420, damping: 28, mass: 1.0 },
      bouncyModal: { stiffness: 300, damping: 20, mass: 1.0 },
      heavyCard: { stiffness: 180, damping: 24, mass: 1.2 },
      scorePop: { stiffness: 380, damping: 22, mass: 1.0 }
    },
    shake: {
      decayRate: 2.8,
      maxOffsetPx: 14,
      maxAngleDeg: 1.6,
      frequency: 30.0
    },
    vfx: {
      maxParticles: 180,
      perfectBurstCount: 44,
      homeRunBurstCount: 95,
      strikeoutBurstCount: 38
    },
    reducedMotion: window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  };

  class Spring1D {
    constructor(initial = 1, preset = EFFECT_CONFIG.springs.snappyButton) {
      this.position = initial;
      this.target = initial;
      this.velocity = 0;
      this.stiffness = preset.stiffness;
      this.damping = preset.damping;
      this.mass = preset.mass;
    }

    step(dt) {
      const clampedDt = Math.min(dt, 0.032);
      const force = -this.stiffness * (this.position - this.target);
      const damper = -this.damping * this.velocity;
      const accel = (force + damper) / this.mass;
      this.velocity += accel * clampedDt;
      this.position += this.velocity * clampedDt;
      return this.position;
    }

    isSettled(epsilon = 0.001) {
      return Math.abs(this.target - this.position) < epsilon && Math.abs(this.velocity) < epsilon;
    }
  }

  class TraumaShake {
    constructor(cfg = EFFECT_CONFIG.shake) {
      this.trauma = 0;
      this.decayRate = cfg.decayRate;
      this.maxOffsetPx = cfg.maxOffsetPx;
      this.maxAngleDeg = cfg.maxAngleDeg;
      this.frequency = cfg.frequency;
    }

    addTrauma(amount) {
      if (EFFECT_CONFIG.reducedMotion) return;
      this.trauma = Math.min(1.0, this.trauma + amount);
    }

    sample(timeSec, dt) {
      this.trauma = Math.max(0.0, this.trauma - this.decayRate * dt);
      const shake = this.trauma * this.trauma;
      if (shake <= 0.0002) return { x: 0, y: 0, deg: 0, active: false };
      const t = timeSec * this.frequency;
      return {
        x: this.maxOffsetPx * shake * (Math.sin(t * 1.1) * Math.cos(t * 0.7)),
        y: this.maxOffsetPx * shake * (Math.cos(t * 1.3) * Math.sin(t * 0.9)),
        deg: this.maxAngleDeg * shake * Math.sin(t * 1.7 + 1.2),
        active: true
      };
    }
  }

  class UIVFXLayer {
    constructor(canvas, stageEl) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.stageEl = stageEl;
      this.shake = new TraumaShake();
      this.particles = [];
      this.rings = [];
      this.flashAlpha = 0;
      this.flashColor = "#fbbf24";
      this.hitStopTimer = 0;
      this.width = 1;
      this.height = 1;
      this.resize();
    }

    resize() {
      const rect = this.stageEl.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(1, rect.width);
      this.height = Math.max(1, rect.height);
      this.canvas.width = Math.floor(this.width * dpr);
      this.canvas.height = Math.floor(this.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    addShake(amount) {
      this.shake.addTrauma(amount);
    }

    triggerHitStop(seconds = 0.055) {
      if (EFFECT_CONFIG.reducedMotion) return;
      this.hitStopTimer = Math.max(this.hitStopTimer, seconds);
    }

    triggerBurst(type, normX = 0.5, normY = 0.52) {
      if (EFFECT_CONFIG.reducedMotion) return;
      const cx = this.width * normX;
      const cy = this.height * normY;

      let count = EFFECT_CONFIG.vfx.perfectBurstCount;
      let palette = ["#fef08a", "#fbbf24", "#38bdf8", "#ffffff"];
      let speedMin = 150;
      let speedMax = 480;

      if (type === "homerun") {
        count = EFFECT_CONFIG.vfx.homeRunBurstCount;
        palette = ["#fef08a", "#fbbf24", "#f97316", "#f43f5e", "#ffffff"];
        speedMin = 210;
        speedMax = 680;
        this.flashColor = "#fbbf24";
        this.flashAlpha = 0.34;
        this.addShake(0.82);
        this.triggerHitStop(0.065);
        this.rings.push({ x: cx, y: cy, r: 16, maxR: Math.min(this.width, this.height) * 0.44, life: 0.55, maxLife: 0.55, color: "#fef08a", lineWidth: 6 });
        this.rings.push({ x: cx, y: cy, r: 8, maxR: Math.min(this.width, this.height) * 0.28, life: 0.38, maxLife: 0.38, color: "#f97316", lineWidth: 4 });
      } else if (type === "perfect") {
        count = EFFECT_CONFIG.vfx.perfectBurstCount;
        this.flashColor = "#fef08a";
        this.flashAlpha = 0.2;
        this.addShake(0.45);
        this.triggerHitStop(0.045);
        this.rings.push({ x: cx, y: cy, r: 12, maxR: 160, life: 0.35, maxLife: 0.35, color: "#fbbf24", lineWidth: 4 });
      } else if (type === "strikeout") {
        count = EFFECT_CONFIG.vfx.strikeoutBurstCount;
        palette = ["#38bdf8", "#7dd3fc", "#e0f2fe", "#0284c7"];
        speedMin = 120;
        speedMax = 380;
        this.flashColor = "#38bdf8";
        this.flashAlpha = 0.18;
        this.addShake(0.42);
        this.rings.push({ x: cx, y: cy, r: 18, maxR: 190, life: 0.42, maxLife: 0.42, color: "#38bdf8", lineWidth: 4 });
      } else {
        count = 20;
        palette = ["#e2e8f0", "#fbbf24", "#ffffff"];
        speedMin = 90;
        speedMax = 260;
        this.addShake(0.22);
      }

      for (let i = 0; i < count; i++) {
        if (this.particles.length >= EFFECT_CONFIG.vfx.maxParticles) {
          this.particles.shift();
        }
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.38;
        const speed = speedMin + Math.random() * (speedMax - speedMin);
        const life = 0.42 + Math.random() * 0.52;
        this.particles.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (type === "homerun" ? 80 : 20),
          size: 2.5 + Math.random() * (type === "homerun" ? 5.5 : 3.5),
          color: palette[i % palette.length],
          life,
          maxLife: life,
          gravity: type === "homerun" ? 360 : 210,
          streak: type === "homerun" || type === "perfect"
        });
      }
    }

    update(dt, timeSec) {
      // Apply trauma shake via GPU-composited transform on 3D container
      const s = this.shake.sample(timeSec, dt);
      const canvasContainer = document.getElementById("canvas-3d-container");
      if (canvasContainer) {
        if (s.active) {
          canvasContainer.style.transform = `translate3d(${s.x.toFixed(2)}px, ${s.y.toFixed(2)}px, 0) rotate(${s.deg.toFixed(2)}deg)`;
        } else if (canvasContainer.style.transform) {
          canvasContainer.style.transform = "";
        }
      }

      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);

      // Screen impact flash
      if (this.flashAlpha > 0.004) {
        ctx.save();
        ctx.globalAlpha = this.flashAlpha;
        ctx.fillStyle = this.flashColor;
        ctx.fillRect(0, 0, this.width, this.height);
        ctx.restore();
        this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.65);
      }

      // Shockwave rings
      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.life -= dt;
        if (r.life <= 0) {
          this.rings.splice(i, 1);
          continue;
        }
        const p = 1 - r.life / r.maxLife;
        const ease = 1 - Math.pow(1 - p, 3);
        const radius = r.r + (r.maxR - r.r) * ease;
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = (1 - p) * 0.85;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = Math.max(1, r.lineWidth * (1 - p));
        ctx.beginPath();
        ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Pooled particles
      if (this.particles.length > 0) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let i = this.particles.length - 1; i >= 0; i--) {
          const p = this.particles[i];
          p.life -= dt;
          if (p.life <= 0) {
            this.particles.splice(i, 1);
            continue;
          }
          p.vy += p.gravity * dt;
          p.vx *= 0.985;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          const alpha = Math.max(0, p.life / p.maxLife);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = p.color;

          if (p.streak) {
            ctx.strokeStyle = p.color;
            ctx.lineWidth = p.size * 0.7;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 0.032, p.y - p.vy * 0.032);
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
    }
  }

  global.CPBLEffects = {
    EFFECT_CONFIG,
    Spring1D,
    TraumaShake,
    UIVFXLayer
  };
})(window);
