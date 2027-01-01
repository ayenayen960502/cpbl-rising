// Authentic Baseball Pitch Flight & Batted Ball Physics Engine (SI Units: meters, seconds)
// Home plate = (0, 0, 0); Pitcher's rubber = (0, 0.25, -18.44); Outfield toward -Z.
(function (global) {
  const STRIKE_ZONE = {
    halfWidth: 0.27,     // meters (±27cm)
    minY: 0.52,          // knees (m)
    maxY: 1.18,          // chest/letters (m)
    centerY: 0.85,
    halfHeight: 0.33
  };

  // Official baseball radius (3.7cm -> 7.4cm diameter) used identically by physics & ABS Hawkeye canvas
  const BALL_RADIUS_M = 0.037;

  const PITCH_COLORS = {
    "4SFB": 0xff4d4d,
    "SI": 0xf97316,
    "CT": 0xfbbf24,
    "SL": 0x38bdf8,
    "CB": 0x60a5fa,
    "FK": 0xc084fc,
    "CH": 0x34d399
  };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  // Convert normalized strike zone coordinates (-1..1 = zone edges) to 3D meters at z = 0
  function normToPlate(nx, ny) {
    return {
      x: nx * STRIKE_ZONE.halfWidth,
      y: STRIKE_ZONE.centerY + ny * STRIKE_ZONE.halfHeight
    };
  }

  function plateToNorm(x, y) {
    return {
      nx: x / STRIKE_ZONE.halfWidth,
      ny: (y - STRIKE_ZONE.centerY) / STRIKE_ZONE.halfHeight
    };
  }

  // Outfield fence radius in meters as a function of spray angle (radians; 0 = CF, ±PI/4 = LF/RF foul poles)
  function getFenceDistanceAtAngle(angleRad) {
    const absNorm = clamp(Math.abs(angleRad) / (Math.PI / 4), 0, 1);
    // Authentic CPBL stadium dimensions: 122m dead center, ~100m down LF/RF lines
    return 122 - 22 * Math.pow(absNorm, 1.55);
  }

  // Standard & Tactical Defensive Shift starting coordinates for all 7 fielders (0..6: 1B,2B,SS,3B,LF,CF,RF)
  const DEFENSE_SHIFT_PRESETS = {
    normal: [
      { idx: 0, pos: "1B", x: 18.2, z: -23.5 },
      { idx: 1, pos: "2B", x: 9.2, z: -34.2 },
      { idx: 2, pos: "SS", x: -9.5, z: -34.2 },
      { idx: 3, pos: "3B", x: -18.2, z: -23.5 },
      { idx: 4, pos: "LF", x: -34.0, z: -74.0 },
      { idx: 5, pos: "CF", x: 0.0, z: -88.0 },
      { idx: 6, pos: "RF", x: 34.0, z: -74.0 }
    ],
    in: [
      { idx: 0, pos: "1B", x: 16.0, z: -18.8 },
      { idx: 1, pos: "2B", x: 7.8, z: -28.5 },
      { idx: 2, pos: "SS", x: -8.2, z: -28.5 },
      { idx: 3, pos: "3B", x: -16.0, z: -18.8 },
      { idx: 4, pos: "LF", x: -30.5, z: -62.5 },
      { idx: 5, pos: "CF", x: 0.0, z: -75.5 },
      { idx: 6, pos: "RF", x: 30.5, z: -62.5 }
    ],
    deep: [
      { idx: 0, pos: "1B", x: 19.6, z: -25.0 },
      { idx: 1, pos: "2B", x: 9.8, z: -36.5 },
      { idx: 2, pos: "SS", x: -10.0, z: -36.5 },
      { idx: 3, pos: "3B", x: -19.6, z: -25.0 },
      { idx: 4, pos: "LF", x: -36.5, z: -85.5 },
      { idx: 5, pos: "CF", x: 0.0, z: -99.5 },
      { idx: 6, pos: "RF", x: 36.5, z: -85.5 }
    ]
  };

  // Standard 3D starting coordinates for the three outfielders (synchronized with Stadium3D)
  const OUTFIELD_HOMES = DEFENSE_SHIFT_PRESETS.normal.slice(4);

  // Derive realistic outfield sprint speed, reaction time, range, and throwing arm strength from roster ratings
  function computeOutfieldProfile(player) {
    const speed = clamp((player && typeof player.speed === "number") ? player.speed : 80, 55, 99);
    const ovr = clamp((player && typeof player.ovr === "number") ? player.ovr : 82, 65, 99);
    const power = clamp((player && typeof player.power === "number") ? player.power : 80, 55, 99);
    const posFit = player && player.posFit ? player.posFit : "primary";
    const fitPenalty = posFit === "out" ? -7 : posFit === "flex" ? -1.5 : 0;

    const rangeRating = clamp(speed * 0.65 + ovr * 0.35 + fitPenalty, 58, 99);
    const armRating = clamp(power * 0.52 + ovr * 0.48 + fitPenalty * 0.6, 60, 99);
    // Authentic pro Statcast outfield sprint speed (~7.4 m/s to ~9.5 m/s) & first-step reaction jump
    const sprintMps = 7.4 + ((speed - 65) / 34) * 2.1;
    const reactionSec = clamp(0.42 - ((rangeRating - 65) / 34) * 0.16, 0.24, 0.46);
    // Pro outfield throw velocity: 36.2 m/s (~130 km/h) up to 44.5 m/s (~160 km/h laser cannon!)
    const armSpeedMps = 36.2 + ((armRating - 65) / 34) * 8.3;
    return {
      speed,
      ovr,
      power,
      posFit,
      rangeRating: Math.round(rangeRating),
      armRating: Math.round(armRating),
      sprintMps,
      reactionSec,
      armSpeedMps
    };
  }

  // Clamp any outfielder destination safely inside the padded outfield wall so defenders NEVER clip through the fence
  function clampInsideOutfieldWall(x, z, margin = 1.45) {
    if (z >= -5) return { x, z };
    const dist = Math.hypot(x, z);
    const angle = Math.atan2(x, -z);
    const maxR = Math.max(10, getFenceDistanceAtAngle(angle) - margin);
    if (dist > maxR) {
      const scale = maxR / dist;
      return { x: x * scale, z: z * scale };
    }
    return { x, z };
  }

  // ==================== BATTER 3x3 HOT / COLD ZONES ====================
  // Deterministic 3x3 zone grid in WORLD / CATCHER POV:
  // row 0=High, 1=Mid, 2=Low | col 0=3B(-X), 1=Mid, 2=1B(+X)
  // Values: +1 = Hot Zone (紅區), 0 = Neutral, -1 = Cold Zone (藍區)
  function _hashBatterSeed(batter) {
    const key = String((batter && (batter.id || batter.name)) || "default");
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function getBatterHotColdZones(batter) {
    if (!batter) return [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const seed = _hashBatterSeed(batter);
    const pow = batter.power || 78;
    const con = batter.contact || 78;
    const eye = batter.eye || 78;
    const isLHB = batter.bats === "L";

    // Build in batter-relative [inside, middle, outside] columns first (row 0=high, 1=mid, 2=low)
    let rel;
    if (pow >= 86) {
      // Slugger: feasts on middle-in & belt-high; vulnerable high-tight or low-away
      const v = seed % 3;
      if (v === 0) {
        rel = [
          [-1,  0, -1],
          [ 1,  1,  0],
          [ 1,  0, -1]
        ];
      } else if (v === 1) {
        rel = [
          [ 0,  1, -1],
          [ 1,  1,  0],
          [-1,  0, -1]
        ];
      } else {
        rel = [
          [-1,  0,  0],
          [ 1,  1, -1],
          [ 1,  1, -1]
        ];
      }
    } else if (con >= 87) {
      // Contact king: wide hot middle belt, tough to find cold corners
      const v = seed % 2;
      rel = v === 0
        ? [
            [ 0,  0, -1],
            [ 1,  1,  1],
            [-1,  1,  0]
          ]
        : [
            [-1,  1,  0],
            [ 1,  1,  1],
            [ 0,  0, -1]
          ];
    } else {
      // Balanced / speedster: 2-3 hot spots & 2-3 clear cold corners to attack
      const v = seed % 4;
      if (v === 0) {
        rel = [
          [-1,  0, -1],
          [ 1,  1,  0],
          [ 0,  0, -1]
        ];
      } else if (v === 1) {
        rel = [
          [ 0, -1, -1],
          [ 0,  1,  1],
          [-1,  1,  0]
        ];
      } else if (v === 2) {
        rel = [
          [-1,  1, -1],
          [ 1,  1,  0],
          [-1,  0,  0]
        ];
      } else {
        rel = [
          [ 0,  0, -1],
          [ 1,  1, -1],
          [ 0,  1, -1]
        ];
      }
    }

    // Elite plate discipline softens one corner cold zone into neutral
    if (eye >= 90) {
      for (let r = 0; r < 3; r++) {
        if (rel[r][2] === -1 && ((seed >> r) & 1)) {
          rel[r][2] = 0;
          break;
        }
      }
    }

    // Map batter-relative [inside, middle, outside] to world [3B(-X), mid, 1B(+X)]
    // RHB stands at 3B (-X) => inside is col 0, outside is col 2.
    // LHB stands at 1B (+X) => inside is col 2, outside is col 0.
    const flat = new Array(9).fill(0);
    for (let r = 0; r < 3; r++) {
      for (let relCol = 0; relCol < 3; relCol++) {
        const worldCol = isLHB ? (2 - relCol) : relCol;
        flat[r * 3 + worldCol] = rel[r][relCol];
      }
    }
    return flat;
  }

  function sampleHotColdZone(batter, plateNormX, plateNormY) {
    if (!batter) return 0;
    if (Math.abs(plateNormX) > 1.15 || Math.abs(plateNormY) > 1.15) return 0;
    const zones = getBatterHotColdZones(batter);
    const row = plateNormY > 0.333 ? 0 : plateNormY < -0.333 ? 2 : 1;
    const col = plateNormX < -0.333 ? 0 : plateNormX > 0.333 ? 2 : 1;
    return zones[row * 3 + col] || 0;
  }

  // ==================== PLAYER SIGNATURE BATTING STANCES & PITCHING DELIVERIES ====================
  const BATTER_STANCE_STYLES = {
    classic:       { id: "classic",       label: "標準立姿" },
    open_slugger:  { id: "open_slugger",  label: "開放重砲" },
    crouch:        { id: "crouch",        label: "低重心蹲踞" },
    high_leg_kick: { id: "high_leg_kick", label: "高抬腿強打" },
    closed_whip:   { id: "closed_whip",   label: "神主牌封閉式" }
  };

  const PITCHER_DELIVERY_STYLES = {
    overhand:      { id: "overhand",      label: "高壓正投",     releaseX: 0.34, releaseY: 2.04 },
    three_quarter: { id: "three_quarter", label: "四分之三投法", releaseX: 0.46, releaseY: 1.86 },
    sidearm:       { id: "sidearm",       label: "低肩側投",     releaseX: 0.72, releaseY: 1.38 },
    power_drop:    { id: "power_drop",    label: "高抬腿強襲",   releaseX: 0.42, releaseY: 1.94 }
  };

  const STAR_BATTER_STANCES = {
    // Iconic CPBL & OB signature stances
    "彭政閔": "crouch",
    "陳傑憲": "crouch",
    "邱智呈": "crouch",
    "王威晨": "classic",
    "江坤宇": "classic",
    "岳政華": "classic",
    "曾子祐": "classic",
    "陳文杰": "crouch",
    "陳金鋒": "high_leg_kick",
    "張泰山": "high_leg_kick",
    "張育成": "high_leg_kick",
    "曾頌恩": "high_leg_kick",
    "朱育賢": "high_leg_kick",
    "許基宏": "open_slugger",
    "林智勝": "open_slugger",
    "魔鷹": "open_slugger",
    "陳俊秀": "open_slugger",
    "蘇智傑": "open_slugger",
    "吉力吉撈·鞏冠": "open_slugger",
    "林立": "closed_whip",
    "陳晨威": "closed_whip",
    "林佳緯": "closed_whip",
    "王柏融": "closed_whip",
    "林子偉": "closed_whip",
    "潘傑楷": "open_slugger"
  };

  const STAR_PITCHER_DELIVERIES = {
    // Authentic CPBL & OB pitching arm slots
    "黃子鵬": "sidearm",
    "莊昕諺": "sidearm",
    "伍鐸": "sidearm",
    "林凱威": "sidearm",
    "呂彥青": "sidearm",
    "後勁": "sidearm",
    "布雷克": "overhand",
    "鄭浩均": "overhand",
    "羅戈": "overhand",
    "勝騎士": "overhand",
    "陳韻文": "overhand",
    "陳冠偉": "overhand",
    "威能帝": "overhand",
    "鋼龍": "overhand",
    "江少慶": "overhand",
    "陳義信": "overhand",
    "林英傑": "overhand",
    "林詔恩": "overhand",
    "林詩翔": "overhand",
    "郭泓志": "power_drop",
    "吳俊偉": "power_drop",
    "張奕": "power_drop",
    "髙塩将樹": "power_drop",
    "陳冠宇": "power_drop",
    "朱承洋": "power_drop",
    "陽建福": "power_drop",
    "艾速特": "power_drop",
    "魔神龍": "power_drop",
    "潘威倫": "three_quarter",
    "德保拉": "three_quarter",
    "胡智爲": "three_quarter",
    "江國豪": "three_quarter",
    "陳仕朋": "three_quarter",
    "魔力藍": "three_quarter",
    "王維中": "three_quarter",
    "江承諺": "three_quarter"
  };

  function getBatterStyleInfo(batter) {
    if (!batter) {
      return { stance: "classic", stanceLabel: BATTER_STANCE_STYLES.classic.label, batFinish: "maple" };
    }
    const seed = _hashBatterSeed(batter);
    let stance = (batter.stance && BATTER_STANCE_STYLES[batter.stance]) ? batter.stance : STAR_BATTER_STANCES[batter.name];
    if (!stance) {
      const pow = batter.power || 78;
      const con = batter.contact || 78;
      const spd = batter.speed || 78;
      if (pow >= 87) stance = seed % 2 === 0 ? "open_slugger" : "high_leg_kick";
      else if (con >= 86) stance = seed % 2 === 0 ? "crouch" : "closed_whip";
      else if (spd >= 86) stance = seed % 2 === 0 ? "closed_whip" : "classic";
      else {
        const list = ["classic", "crouch", "open_slugger", "high_leg_kick", "closed_whip"];
        stance = list[seed % list.length];
      }
    }
    const finishes = ["maple", "pro_black", "flame", "two_tone"];
    const batFinish = (batter.rarity === "LEGEND" || batter.rarity === "SIGNATURE")
      ? finishes[(seed >> 2) % finishes.length]
      : finishes[seed % 3];
    return {
      stance,
      stanceLabel: (BATTER_STANCE_STYLES[stance] || BATTER_STANCE_STYLES.classic).label,
      batFinish
    };
  }

  function getPitcherStyleInfo(pitcher) {
    if (!pitcher) {
      const d = PITCHER_DELIVERY_STYLES.three_quarter;
      return { delivery: d.id, deliveryLabel: d.label, releaseX: d.releaseX, releaseY: d.releaseY };
    }
    const seed = _hashBatterSeed(pitcher);
    let delivery = (pitcher.delivery && PITCHER_DELIVERY_STYLES[pitcher.delivery]) ? pitcher.delivery : STAR_PITCHER_DELIVERIES[pitcher.name];
    if (!delivery) {
      const vel = pitcher.velocity || 146;
      if (pitcher.role === "CP" || vel >= 152) delivery = seed % 2 === 0 ? "power_drop" : "overhand";
      else if (vel <= 141 && (pitcher.movement || 80) >= 84) delivery = "sidearm";
      else {
        const list = ["overhand", "three_quarter", "power_drop", "three_quarter"];
        delivery = list[seed % list.length];
      }
    }
    const spec = PITCHER_DELIVERY_STYLES[delivery] || PITCHER_DELIVERY_STYLES.three_quarter;
    return {
      delivery: spec.id,
      deliveryLabel: spec.label,
      releaseX: spec.releaseX,
      releaseY: spec.releaseY
    };
  }

  // Create a realistic pitch flight object with late Magnus break & delivery-accurate release point!
  function createPitchFlight({ pitcher, pitchSpec, targetNormX, targetNormY, releaseQuality = 1.0, staminaRatio = 1.0, tuning = null }) {
    const isLefty = pitcher.throws === "L";
    const deliveryInfo = getPitcherStyleInfo(pitcher);
    // Facing +Z (toward home plate), pitcher's right arm is on 3B side (-X) and left arm is on 1B side (+X)
    const startX = isLefty ? deliveryInfo.releaseX : -deliveryInfo.releaseX;
    const startY = deliveryInfo.releaseY;
    const startZ = -17.2; // release point in front of rubber

    const staminaPenalty = 1 - (1 - staminaRatio) * 0.08;
    const qualityBonus = (releaseQuality - 0.5) * 4.5; // ±2.25 km/h
    const velocityKmh = Math.round(
      clamp((pitcher.velocity + pitchSpec.speedOffset) * staminaPenalty + qualityBonus + (Math.random() - 0.5) * 2.2, 114, 163)
    );

    // Control scatter if pitch release wasn't PERFECT; severe release mistakes can spike into the dirt!
    const severeMistake = releaseQuality <= 0.28;
    const scatterScale = (1 - releaseQuality) * (1.28 - (pitcher.control / 100) * 0.55) * (severeMistake ? 1.38 : 1.0);
    const mistakeDirtBias = severeMistake ? -(0.62 + Math.random() * 0.65) : 0;
    const actualNormX = clamp(targetNormX + (Math.random() - 0.5) * scatterScale * 1.05, -1.9, 1.9);
    const actualNormY = clamp(targetNormY + (Math.random() - 0.5) * scatterScale * 0.92 + mistakeDirtBias, -1.92, 1.65);

    const endPlate = normToPlate(actualNormX, actualNormY);
    const movementMult = (0.75 + (pitcher.movement / 100) * 0.45) * (0.82 + releaseQuality * 0.28);
    // Flip sign so roster breakX (<0 for RHP slider) moves toward 1B (+X, away from RHB) in world coords
    const breakX = -pitchSpec.breakX * movementMult;
    const breakY = pitchSpec.breakY * movementMult;

    // Visual-friendly flight time modulated by player's Pitch Speed Scale tuning (0.70x..1.45x)
    const speedScale = tuning && tuning.pitchSpeedScale ? clamp(tuning.pitchSpeedScale, 0.65, 1.55) : 1.0;
    const speedMps = (velocityKmh / 3.6);
    const rawDuration = Math.abs(startZ) / speedMps;
    const flightDuration = (rawDuration * 1.48) / speedScale;

    // True ABS electronic strike zone: official circle-intersects-rectangle geometry (exact on sides, top/bottom, AND 4 corners!)
    const dxOutM = Math.max(0, Math.abs(endPlate.x) - STRIKE_ZONE.halfWidth);
    const dyOutM = Math.max(0, Math.abs(endPlate.y - STRIKE_ZONE.centerY) - STRIKE_ZONE.halfHeight);
    const distCenterToRectM = Math.hypot(dxOutM, dyOutM);
    const trueIsStrike = distCenterToRectM <= BALL_RADIUS_M;

    // Wild Pitch dirt-bounce detection on badly mistimed releases or extreme dirt-spiking breaking balls!
    const isDirtSpike = !trueIsStrike && (
      endPlate.y < 0.38 ||
      Math.abs(endPlate.x) > 0.56 ||
      (severeMistake && (endPlate.y < 0.58 || Math.abs(endPlate.x) > 0.42))
    );
    const isWildPitch = isDirtSpike && (severeMistake ? Math.random() < 0.82 : Math.random() < 0.4);
    const wildKickX = (endPlate.x >= 0 ? 1 : -1) * (0.55 + Math.random() * 0.65);

    // Exact signed margin in centimeters (> 0 means ball overlaps into zone, < 0 means clean air gap outside zone)
    let absMarginCm;
    if (distCenterToRectM > 0) {
      absMarginCm = Number(((BALL_RADIUS_M - distCenterToRectM) * 100).toFixed(1));
    } else {
      const insideDepthM = Math.min(
        STRIKE_ZONE.halfWidth - Math.abs(endPlate.x),
        STRIKE_ZONE.halfHeight - Math.abs(endPlate.y - STRIKE_ZONE.centerY)
      );
      absMarginCm = Number(((BALL_RADIUS_M + insideDepthM) * 100).toFixed(1));
    }

    // Human home-plate umpire borderline call error (~29% miss rate strictly within ±7.5cm of the true ABS edge!)
    const isBorderline = Math.abs(absMarginCm) <= 7.5;
    const umpireMissed = isBorderline && Math.random() < 0.29;
    const umpireCalledStrike = umpireMissed ? !trueIsStrike : trueIsStrike;

    return {
      pitchSpec,
      velocityKmh,
      releaseQuality,
      color: PITCH_COLORS[pitchSpec.type] || 0xffffff,
      start: { x: startX, y: startY, z: startZ },
      plate: { x: endPlate.x, y: endPlate.y, z: 0 },
      plateNorm: { nx: actualNormX, ny: actualNormY },
      targetNorm: { nx: targetNormX, ny: targetNormY },
      breakX,
      breakY,
      flightDuration,
      isStrike: trueIsStrike,
      trueIsStrike,
      umpireCalledStrike,
      isBorderline,
      wasMissedCall: umpireMissed,
      absMarginCm,
      isWildPitch,
      wildKickX,
      elapsed: 0,
      // Evaluate 3D position at progress u in [0, 1.25]
      positionAt(u) {
        // Straight line from release to "pre-break" aim point, plus late quadratic/cubic break
        const preEndX = this.plate.x - this.breakX;
        const preEndY = this.plate.y - this.breakY;
        const lateBreak = Math.pow(Math.max(0, u), 2.25);
        // Subtle gravity arc for slower breaking balls
        const arcBoost = Math.sin(clamp(u, 0, 1) * Math.PI) * (this.pitchSpec.type === "CB" ? 0.32 : 0.08);
        let wx = this.start.x + (preEndX - this.start.x) * u + this.breakX * lateBreak;
        let wy = this.start.y + (preEndY - this.start.y) * u + this.breakY * lateBreak + arcBoost;
        const wz = this.start.z + (0 - this.start.z) * u;
        if (this.isWildPitch && u > 0.85) {
          const bounceU = (u - 0.85) / 0.35;
          wy = Math.max(0.05, 0.05 + Math.sin(Math.min(1, bounceU) * Math.PI) * 0.72);
          wx += this.wildKickX * bounceU;
        }
        return { x: wx, y: Math.max(0.04, wy), z: wz };
      }
    };
  }

  // Evaluate batting swing outcome from timing + PCI cursor alignment + batter/pitcher ratings + Hot/Cold Zones + live tuning
  function evaluateSwing({ pitch, timingDeltaSec, cursorNormX, cursorNormY, batter, pitcher, swingMode = "contact", tuning = null, isCpuBatter = false, defenseLineup = null, allowWallRob = true, hasRunners = false, defenseShift = "normal" }) {
    // timingDeltaSec: negative = early, 0 = dead-on, positive = late
    const absTiming = Math.abs(timingDeltaSec);
    const contactSkill = batter.contact / 100;
    const powerSkill = batter.power / 100;

    // Player batting uses tuning assists; CPU batting uses strict realistic baseball windows + strong pitcher suppression
    const timingScale = isCpuBatter
      ? 0.86
      : (tuning && tuning.timingWindowScale ? clamp(tuning.timingWindowScale, 0.75, 1.45) : 1.08);
    const powerBoostKmh = isCpuBatter
      ? -6
      : (tuning && typeof tuning.powerBoostKmh === "number" ? tuning.powerBoostKmh : 3);

    // Effective sweet-spot radius (Bunt is widest for reliable contact; Power is tightest & deadliest)
    const isPower = swingMode === "power";
    const isBunt = swingMode === "bunt";
    const hotCold = isBunt ? 0 : sampleHotColdZone(batter, pitch.plateNorm.nx, pitch.plateNorm.ny);
    const hzCursorMult = hotCold > 0 ? 1.07 : hotCold < 0 ? 0.91 : 1.0;
    const timingWindow = (isBunt ? 0.245 : isPower ? 0.148 : 0.182) * timingScale;
    const maxCursorDist = (isBunt
      ? ((isCpuBatter ? 1.08 : 1.32) + (contactSkill - 0.8) * 0.25)
      : isCpuBatter
        ? ((isPower ? 0.68 : 0.82) + (contactSkill - 0.82) * 0.24)
        : (((isPower ? 0.8 : 1.08) + (contactSkill - 0.8) * 0.35) * (0.9 + timingScale * 0.1))) * hzCursorMult;

    const dx = cursorNormX - pitch.plateNorm.nx;
    const dy = cursorNormY - pitch.plateNorm.ny;
    const cursorDist = Math.hypot(dx * 0.88, dy * 1.02);

    const timingDeltaMs = Math.round(timingDeltaSec * 1000);
    const sweetSpotPct = Math.round(clamp(1 - cursorDist / maxCursorDist, 0, 1) * 100);
    const timingNorm = clamp(timingDeltaSec / timingWindow, -1.25, 1.25);

    if (absTiming > timingWindow || cursorDist > maxCursorDist) {
      return {
        contact: false,
        isBunt,
        hotCold,
        verdict: isBunt ? "BUNT MISS" : absTiming > timingWindow ? (timingDeltaSec < 0 ? "EARLY WHIFF" : "LATE WHIFF") : "SWING & MISS",
        timingLabel: isBunt ? "點空" : timingDeltaSec < -0.045 ? "過早" : timingDeltaSec > 0.045 ? "過慢" : "未對準球心",
        timingDeltaMs,
        timingNorm,
        sweetSpotPct
      };
    }

    // Normalized quality scores [0, 1] + Hot/Cold Zone real gameplay impact!
    const timingScore = clamp(1 - absTiming / timingWindow, 0, 1);
    const cursorScore = clamp(1 - cursorDist / maxCursorDist, 0, 1);
    let contactQuality = clamp(timingScore * 0.56 + cursorScore * 0.44 + (hotCold > 0 ? 0.065 : hotCold < 0 ? -0.075 : 0), 0.06, 1.0);

    // Pitcher mastery suppression against CPU batters: corner location + PERFECT release + pitch grade jam hitters!
    const distFromHeart = Math.hypot(pitch.plateNorm.nx, pitch.plateNorm.ny);
    const edgeFactor = clamp((distFromHeart - 0.34) / 0.82, 0, 1);
    const relQ = typeof pitch.releaseQuality === "number" ? pitch.releaseQuality : 0.8;
    let extraCpuSuppressionKmh = 0;

    if (isCpuBatter) {
      const gradeBonus = pitch.pitchSpec.grade === "S" ? 0.11 : pitch.pitchSpec.grade === "A" ? 0.06 : 0;
      const qualityDamp = edgeFactor * 0.24 + relQ * 0.14 + gradeBonus;
      contactQuality = clamp(contactQuality * (1 - qualityDamp * 0.62), 0.06, 0.96);
      extraCpuSuppressionKmh = edgeFactor * 14 + relQ * 10 + (pitcher.movement - 80) * 0.32;
    }

    // Determine timing label & pull/opposite spray angle
    const isLeftBatter = batter.bats === "L";
    // Early swing pulls (RHB pulls to LF -angle; LHB pulls to RF +angle)
    const pullSign = isLeftBatter ? 1 : -1;
    const normTiming = clamp(-timingDeltaSec / timingWindow, -1.1, 1.1);
    const curvedTiming = Math.sign(normTiming) * Math.pow(Math.abs(normTiming), 1.18);
    let sprayAngleDeg = curvedTiming * 51 * pullSign + pitch.plateNorm.nx * 9.5 + (Math.random() - 0.5) * 7;

    let timingLabel = "JUST";
    if (absTiming < 0.036 * timingScale) timingLabel = "PERFECT";
    else if (timingDeltaSec < 0) timingLabel = "EARLY";
    else timingLabel = "LATE";

    let launchAngleDeg;
    let exitVeloKmh;
    let isBackstopFoul = false;

    if (isBunt) {
      // ==================== AUTHENTIC SACRIFICE / DRAG BUNT PHYSICS ====================
      // Batter aims down 3B (-angle) or 1B (+angle) baseline using PCI horizontal bias (default 3B line for RHB / 1B line for LHB)
      const aimSide = Math.abs(cursorNormX) > 0.18 ? Math.sign(cursorNormX) : (isLeftBatter ? 1 : -1);
      const poppedUp = (pitch.plateNorm.ny > 0.45 && contactQuality < 0.52 && Math.random() < 0.42) || (contactQuality < 0.24 && Math.random() < 0.38);
      const buntFoul = !poppedUp && contactQuality < 0.32 && Math.random() < 0.58;

      if (buntFoul) {
        if (Math.random() < 0.42) {
          isBackstopFoul = true;
          sprayAngleDeg = (Math.random() > 0.5 ? 1 : -1) * (150 + Math.random() * 26);
          launchAngleDeg = 18 + Math.random() * 28;
        } else {
          sprayAngleDeg = aimSide * (50 + Math.random() * 18);
          launchAngleDeg = -4 + Math.random() * 14;
        }
        exitVeloKmh = clamp(34 + Math.random() * 22, 30, 60);
      } else if (poppedUp) {
        // Bunt popped into the air -> catcher / 3B / 1B lunges for an easy pop-out!
        sprayAngleDeg = aimSide * (18 + Math.random() * 34);
        launchAngleDeg = 36 + Math.random() * 22;
        exitVeloKmh = clamp(38 + Math.random() * 18, 34, 58);
      } else {
        // Deadened ground bunt rolling along 1B/3B chalk line (or slightly toward mound if less precise)
        const baseSpread = contactQuality >= 0.58 ? (26 + Math.random() * 14) : (6 + Math.random() * 22);
        sprayAngleDeg = aimSide * baseSpread;
        launchAngleDeg = clamp(-11 + (-dy) * 10 + (Math.random() - 0.5) * 5, -14, 5);
        // Better bunt quality deadens the ball softly (34-48 km/h); poor bunt pops harder toward the infield (52-68 km/h)
        exitVeloKmh = clamp(36 + (1 - contactQuality) * 26 + (Math.random() - 0.5) * 6, 32, 68);
      }
    } else {
      // Weak grazing contact on tough pitches causes a REAL foul-off whose 3D trajectory visibly flies into foul territory!
      const foulCutoff = isCpuBatter ? 0.34 : 0.22;
      const grazingFoulOff =
        timingLabel !== "PERFECT" &&
        Math.abs(sprayAngleDeg) <= 45 &&
        contactQuality < foulCutoff &&
        Math.random() < (isCpuBatter ? 0.52 : 0.56);

      if (grazingFoulOff) {
        if (Math.random() < 0.55) {
          // Foul straight back into the backstop net behind Home Plate!
          isBackstopFoul = true;
          sprayAngleDeg = (Math.random() > 0.5 ? 1 : -1) * (145 + Math.random() * 32);
        } else {
          // Sliced/hooked sharply outside the 1B or 3B foul line!
          const foulSide = sprayAngleDeg !== 0 ? Math.sign(sprayAngleDeg) : (timingDeltaSec < 0 ? pullSign : -pullSign);
          sprayAngleDeg = foulSide * (54 + Math.random() * 26);
        }
      }

      const likelyFoul = isBackstopFoul || Math.abs(sprayAngleDeg) > 45;

      // Launch angle (degrees): cursor slightly BELOW ball (dy < 0) produces ideal HR lift (24-34 deg)!
      // Cursor above ball (dy > 0) tops it into groundball!
      if (isBackstopFoul) {
        launchAngleDeg = 22 + Math.random() * 34;
      } else if (likelyFoul) {
        launchAngleDeg = 14 + Math.random() * 44;
      } else {
        const sweetLift = -dy * 34; // cursor lower than ball => positive launch lift
        const baseAngle = isPower ? 22 : 14;
        launchAngleDeg = clamp(baseAngle + sweetLift + (Math.random() - 0.5) * (isCpuBatter ? 16 : 9), -10, 66);
        // High/inside fastballs or low breaking balls induce realistic pop-ups or groundouts on CPU swings
        if (isCpuBatter && edgeFactor > 0.55 && contactQuality < 0.56) {
          launchAngleDeg = pitch.plateNorm.ny < -0.2 ? clamp(launchAngleDeg - 14, -10, 10) : clamp(launchAngleDeg + 18, 34, 66);
        }
      }

      // Exit velocity (km/h): authentic Statcast CPBL/MLB distribution (~132-162 km/h routine/hard, 168-182 km/h elite barrel)
      const powerBonus = (powerSkill - 0.75) * 26;
      const modeBonus = isPower ? 11 : 0;
      const hzVeloDelta = hotCold > 0 ? 4.5 : hotCold < 0 ? -6.5 : 0;
      const pitcherSuppression = (pitcher.movement - 82) * 0.22 + extraCpuSuppressionKmh;
      exitVeloKmh = isBackstopFoul
        ? clamp(72 + Math.random() * 32, 68, 108)
        : clamp(
            88 + contactQuality * 68 + powerBonus + modeBonus + hzVeloDelta + powerBoostKmh - pitcherSuppression + (pitch.velocityKmh - 145) * 0.22 + (Math.random() - 0.5) * 5,
            76,
            182
          );
    }

    const batted = simulateBattedBall({
      startPos: { x: pitch.plate.x, y: clamp(pitch.plate.y, 0.45, 1.3), z: 0 },
      exitVeloKmh,
      launchAngleDeg,
      sprayAngleDeg,
      contactQuality,
      batter,
      isCpuBatter,
      defenseLineup,
      allowWallRob,
      isBunt,
      hasRunners,
      defenseShift
    });

    // Fair/Foul verdict is derived 100% from the actual simulated 3D coordinates vs the ±45° chalk foul lines!
    const isFoul = batted.outcome === "FOUL";
    let verdict = "GOOD";
    if (isFoul) verdict = isBunt ? "BUNT FOUL" : "FOUL";
    else if (isBunt) verdict = batted.outcome === "1B" ? "PERFECT BUNT!!" : batted.isSacBunt ? "SAC BUNT!" : "POP BUNT";
    else if (contactQuality >= 0.82) verdict = "PERFECT!!";
    else if (contactQuality >= 0.66) verdict = "GREAT!";
    else if (contactQuality < 0.42) verdict = "WEAK";

    return {
      contact: true,
      isBunt,
      isFoul,
      hotCold,
      verdict,
      timingLabel,
      timingDeltaMs,
      timingNorm,
      sweetSpotPct,
      contactQuality,
      exitVeloKmh: Math.round(exitVeloKmh),
      launchAngleDeg: Math.round(launchAngleDeg),
      sprayAngleDeg: Math.round(sprayAngleDeg),
      batted
    };
  }

  // Exact baseball fair-territory test against the 3D chalk foul lines (x = ±(-z) with z < 0)
  function isInFairTerritory(x, z, lineTolerance = 0.09) {
    return z < -0.05 && Math.abs(x) <= -z + lineTolerance;
  }

  // Simulate full 3D batted ball path with aerodynamic drag + bounce + realistic outfield geometry & play classification
  function simulateBattedBall({ startPos, exitVeloKmh, launchAngleDeg, sprayAngleDeg, contactQuality, batter, isCpuBatter = false, defenseLineup = null, allowWallRob = true, isBunt = false, hasRunners = false, defenseShift = "normal" }) {
    const v0 = exitVeloKmh / 3.6; // m/s
    const elev = (launchAngleDeg * Math.PI) / 180;
    const azim = (sprayAngleDeg * Math.PI) / 180;

    let x = startPos.x;
    let y = startPos.y;
    let z = startPos.z;

    let vx = v0 * Math.cos(elev) * Math.sin(azim);
    let vy = v0 * Math.sin(elev);
    let vz = -v0 * Math.cos(elev) * Math.cos(azim); // negative Z is outfield

    const dt = 0.016;
    const gravity = 9.81;
    const drag = 0.0048; // realistic aerodynamic drag + subtle backspin lift for baseballs
    const backspinLift = launchAngleDeg > 16 && launchAngleDeg < 42 ? 1.85 : 0.4;

    const samples = [{ t: 0, x, y, z }];
    let t = 0;
    let maxHeight = y;
    let apexTime = 0;
    let clearedFenceFair = false;
    let clearedFenceFoul = false;
    let fenceCrossPos = null;
    let fenceCrossTime = null;
    let fenceCrossHeight = 0;
    let hitWall = false;
    let hitWallOnFly = false;
    let wallHitTime = null;
    let wallHitPos = null;
    let hitBackstop = false;
    let firstBounceTime = null;
    let firstBounceDist = 0;
    let firstBouncePos = null;
    let passBasePos = null; // Where an infield grounder crosses 1B/3B base distance (27.43m)
    let bounces = 0;
    let rolling = false;

    for (let step = 0; step < 480; step++) {
      t += dt;
      const speed = Math.hypot(vx, vy, vz);
      const dragAcc = drag * speed;
      if (rolling) {
        // Realistic rolling deceleration across infield dirt & outfield grass
        const hSpd = Math.hypot(vx, vz);
        const hDist = Math.hypot(x, z);
        const rollDecel = hDist < 42 ? 4.2 : 5.4;
        const newSpd = Math.max(0, hSpd - rollDecel * dt);
        if (hSpd > 0.001) {
          const scale = newSpd / hSpd;
          vx *= scale;
          vz *= scale;
        }
        vy = 0;
        x += vx * dt;
        y = 0.04;
        z += vz * dt;
      } else {
        vx -= vx * dragAcc * dt;
        vy -= (gravity - backspinLift * clamp(speed / 40, 0, 1)) * dt + vy * dragAcc * dt;
        vz -= vz * dragAcc * dt;

        x += vx * dt;
        y += vy * dt;
        z += vz * dt;
        if (y > maxHeight) {
          maxHeight = y;
          apexTime = t;
        }
      }

      // Behind-home-plate backstop net bounce for backward foul tips so ball stays cleanly in camera view!
      if (!hitBackstop && z >= 6.2) {
        hitBackstop = true;
        z = 6.2;
        vz = -Math.abs(vz) * 0.22;
        vx *= 0.35;
        vy *= 0.25;
      }

      const horizDist = Math.hypot(x, z);
      if (firstBouncePos && !passBasePos && horizDist >= 27.43) {
        passBasePos = { x, z };
      }

      const currentAngle = Math.atan2(x, -z);
      const fenceDist = getFenceDistanceAtAngle(currentAngle);

      if (!clearedFenceFair && !clearedFenceFoul && z < 0 && horizDist >= fenceDist) {
        const fairAtFence = isInFairTerritory(x, z, 0.22); // Touching the yellow foul pole IS a Fair HR!
        if (!hitWall && !rolling && y >= 3.0) {
          fenceCrossPos = { x, z };
          fenceCrossTime = t;
          fenceCrossHeight = y;
          if (fairAtFence) {
            clearedFenceFair = true;
          } else {
            clearedFenceFoul = true;
          }
        } else if (fairAtFence) {
          // Ball bangs off the fair outfield padded wall (on the fly OR rolling into the warning track wall)!
          const nx = -x / Math.max(0.01, horizDist);
          const nz = -z / Math.max(0.01, horizDist);
          const clampedR = Math.max(10, fenceDist - 0.36);
          x = (x / horizDist) * clampedR;
          z = (z / horizDist) * clampedR;
          if (!hitWall) {
            hitWall = true;
            hitWallOnFly = firstBounceTime === null;
            wallHitTime = t;
            wallHitPos = { x, y: clamp(y, 0.15, 3.05), z };
          }
          const vn = vx * nx + vz * nz;
          if (vn < 0) {
            vx -= 1.46 * vn * nx;
            vz -= 1.46 * vn * nz;
          } else {
            vx *= -0.4;
            vz *= -0.4;
          }
          vx *= 0.64;
          vz *= 0.64;
          vy = rolling ? 0 : Math.abs(vy) * 0.35 + 1.1;
          rolling = false;
        }
      }

      if (!rolling && y <= 0.04) {
        y = 0.04;
        if (firstBounceTime === null) {
          firstBounceTime = t;
          firstBounceDist = horizDist;
          firstBouncePos = { x, z };
        }
        bounces++;
        if (hitBackstop) {
          samples.push({ t, x, y, z });
          break;
        }
        vy = Math.abs(vy) * 0.44;
        vx *= 0.8;
        vz *= 0.8;
        if (bounces >= 3 || vy < 1.15) {
          rolling = true;
          vy = 0;
        }
      }

      samples.push({ t, x, y, z });
      if ((clearedFenceFair || clearedFenceFoul) && horizDist > fenceDist + 22) break;
      if (hitBackstop && bounces >= 1) break;
      if (rolling) {
        const rollSpd = Math.hypot(vx, vz);
        const clearlyFoul = (horizDist >= 27.43 || z >= -0.05) && !isInFairTerritory(x, z, 0.09);
        const minStopTime = hitWall && wallHitTime ? wallHitTime + 1.05 : 0;
        const stopSpd = isBunt ? 1.15 : 2.6;
        if ((rollSpd < stopSpd && t >= minStopTime) || (clearlyFoul && bounces >= 2) || t > 5.4) {
          break;
        }
      }
      if (t > 6.8) break;
    }

    const last = samples[samples.length - 1];
    const carryDistance = Math.round(
      clearedFenceFair || clearedFenceFoul
        ? Math.hypot(last.x, last.z)
        : (firstBounceDist || Math.hypot(last.x, last.z))
    );

    // Helper: sample exact 3D point on the simulated path at time sec
    const sampleAtTime = (sec) => {
      const idxFloat = clamp(sec / dt, 0, samples.length - 1);
      const i0 = Math.floor(idxFloat);
      const i1 = Math.min(samples.length - 1, i0 + 1);
      const f = idxFloat - i0;
      const a = samples[i0];
      const b = samples[i1];
      return {
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        z: a.z + (b.z - a.z) * f
      };
    };

    // Helper: find the exact descending mid-air catch moment BEFORE first bounce at a realistic glove height!
    const findAirCatchSample = (targetHeight = 1.82, fallbackLeadSec = 0.08) => {
      const bounceT = firstBounceTime || t;
      const maxIdx = Math.min(samples.length - 1, Math.floor(bounceT / dt));
      const startIdx = Math.min(maxIdx, Math.max(2, Math.floor(apexTime / dt)));

      for (let i = startIdx; i < maxIdx; i++) {
        const a = samples[i];
        const b = samples[i + 1];
        if (a.y >= targetHeight && b.y <= targetHeight) {
          const frac = (a.y - b.y) > 0.0001 ? clamp((a.y - targetHeight) / (a.y - b.y), 0, 1) : 0;
          const ct = a.t + (b.t - a.t) * frac;
          return {
            t: ct,
            pos: {
              x: a.x + (b.x - a.x) * frac,
              y: targetHeight,
              z: a.z + (b.z - a.z) * frac
            }
          };
        }
      }

      // Low scorching line drive that stayed below targetHeight: catch cleanly in mid-air before hitting grass!
      const catchT = clamp(bounceT - fallbackLeadSec, Math.min(0.35, bounceT * 0.55), Math.max(0.35, bounceT - 0.03));
      const pt = sampleAtTime(catchT);
      return {
        t: catchT,
        pos: { x: pt.x, y: clamp(Math.max(pt.y, targetHeight * 0.62), 0.45, 2.3), z: pt.z }
      };
    };

    // Evaluate closest outfielder & their real coverage reach against a target 3D ground coordinate (respecting Defensive Shift!)
    const activePreset = DEFENSE_SHIFT_PRESETS[defenseShift] || DEFENSE_SHIFT_PRESETS.normal;
    const activeOutfieldHomes = activePreset.slice(4);
    const evaluateOutfieldCoverage = (tx, tz, availTime) => {
      let best = null;
      activeOutfieldHomes.forEach((home) => {
        const player = defenseLineup ? defenseLineup[home.idx] : null;
        const prof = computeOutfieldProfile(player);
        const dist = Math.hypot(tx - home.x, tz - home.z);
        const runTime = Math.max(0, availTime - prof.reactionSec);
        // Natural glove extension reach (~1.95m) on top of sprint distance
        const reachDist = runTime * prof.sprintMps + 1.95;
        const margin = reachDist - dist;
        if (!best || margin > best.margin) {
          best = { idx: home.idx, pos: home.pos, home, player, prof, dist, reachDist, margin };
        }
      });
      return best;
    };

    // Official Baseball Fair / Foul Rule evaluated directly on the simulated 3D coordinates!
    let isFoul = false;
    let foulDetail = "界外球";
    if (clearedFenceFoul) {
      isFoul = true;
      foulDetail = (fenceCrossPos && fenceCrossPos.x >= 0) ? "右外野界外全壘打（標竿外側！）" : "左外野界外全壘打（標竿外側！）";
    } else if (!clearedFenceFair) {
      const landPt = firstBouncePos || { x: last.x, z: last.z };
      const landDist = firstBouncePos ? firstBounceDist : Math.hypot(last.x, last.z);
      if (hitBackstop || landPt.z >= -0.05) {
        isFoul = true;
        foulDetail = "本壘後方擦棒界外";
      } else if (landDist >= 27.43) {
        // Past 1B/3B on the fly: judged strictly by where it FIRST touches the ground!
        if (!isInFairTerritory(landPt.x, landPt.z, 0.09)) {
          isFoul = true;
          foulDetail = landPt.x >= 0 ? "一壘側界外球" : "三壘側界外球";
        }
      } else {
        // Touched down in the infield (< 27.43m): judged by where it passes 1B/3B or comes to rest!
        const checkPt = passBasePos || { x: last.x, z: last.z };
        if (!isInFairTerritory(checkPt.x, checkPt.z, 0.09)) {
          isFoul = true;
          foulDetail = checkPt.z >= -0.05 ? "本壘附近界外球" : (checkPt.x >= 0 ? "一壘線邊界外球" : "三壘線邊界外球");
        }
      }
    }

    // Determine authentic baseball outcome from real 3D trajectory, hang time, outfielder placement & ratings!
    let outcome = "OUT";
    let outcomeDetail = "外野飛球接殺";
    let bases = 0;
    let outfieldPlay = null; // "wall_rob_hr" | "wall_jump" | "diving_catch" | "running_catch" | "routine_fly" | "of_wall_play" | "of_gap_chase" | "of_bloop_charge" | "of_single_field" | "of_ground_charge"
    let assignedFielderIdx = null; // 0..6 OR "C" for foul pop-up behind home plate!
    let catchTime = null;
    let catchPos = null;
    let isWebGem = false;
    let ofDiveMiss = null;
    let isFoulOut = false;
    let isSacBunt = false;

    if (isFoul) {
      // Check for authentic catchable FOUL POP-UP / FOUL FLYOUT inside playable foul territory!
      const landPt = firstBouncePos || { x: last.x, z: last.z };
      const landDist = firstBouncePos ? firstBounceDist : Math.hypot(last.x, last.z);
      const hangTime = firstBounceTime || t;
      const canCheckFoulOut = !clearedFenceFoul && !hitBackstop && launchAngleDeg >= 28 && hangTime >= 1.2;

      if (canCheckFoulOut) {
        const perpOut = landPt.z < 0 ? (Math.abs(landPt.x) - (-landPt.z)) / Math.SQRT2 : landDist;
        const inCatchableBackArea = landPt.z >= -2 && landDist >= 2.2 && landDist <= 13.0;
        const inCatchableSideArea = landPt.z < -2 && perpOut >= 0.25 && perpOut <= 11.2 && landDist >= 6 && landDist <= 86;

        if (inCatchableBackArea || inCatchableSideArea) {
          let foulCatcherRole = null;
          let catchChance = 0;
          if (inCatchableBackArea || landDist < 16) {
            foulCatcherRole = "C";
            catchChance = isBunt ? 0.82 : clamp(0.46 + (hangTime - 1.4) * 0.12 - landDist * 0.015, 0.28, 0.72);
          } else if (landDist < 48) {
            foulCatcherRole = landPt.x >= 0 ? 0 : 3; // 1B (#3) or 3B (#5)
            catchChance = isBunt ? 0.84 : clamp(0.48 + (hangTime - 1.6) * 0.1 - perpOut * 0.025, 0.25, 0.72);
          } else {
            foulCatcherRole = landPt.x >= 0 ? 6 : 4; // RF (#9) or LF (#7)
            const cov = evaluateOutfieldCoverage(landPt.x, landPt.z, hangTime);
            const marginBonus = cov ? clamp(cov.margin * 0.04, -0.22, 0.22) : 0;
            catchChance = clamp(0.46 + marginBonus - perpOut * 0.022, 0.2, 0.68);
          }

          if (foulCatcherRole !== null && Math.random() < catchChance) {
            isFoul = false;
            isFoulOut = true;
            outcome = "OUT";
            bases = 0;
            assignedFielderIdx = foulCatcherRole;
            const cs = findAirCatchSample(1.74, 0.08);
            catchTime = cs.t;
            catchPos = { x: cs.pos.x, y: clamp(cs.pos.y, 1.35, 2.2), z: cs.pos.z };
            if (typeof foulCatcherRole === "number" && foulCatcherRole >= 4) {
              outfieldPlay = perpOut >= 6.0 ? "running_catch" : "routine_fly";
              outcomeDetail = foulCatcherRole === 6 ? "右外野界外飛球接殺！" : "左外野界外飛球接殺！";
            } else if (foulCatcherRole === "C") {
              outcomeDetail = "本壘後方界外高飛接殺！";
            } else {
              outcomeDetail = foulCatcherRole === 0 ? "一壘側界外飛球接殺！" : "三壘側界外飛球接殺！";
            }
          }
        }
      }

      if (isFoul) {
        outcome = "FOUL";
        outcomeDetail = foulDetail;
        bases = 0;
      }
    } else if (isBunt) {
      // ==================== FAIR BUNT RESOLUTION (SACRIFICE BUNT / SQUEEZE / DRAG BUNT SINGLE) ====================
      const landPt = firstBouncePos || { x: last.x, z: last.z };
      const speedFactor = (batter.speed || 78) / 100;
      if (launchAngleDeg > 14) {
        // Popped-up bunt -> caught cleanly in mid-air by infielder or catcher!
        outcome = "OUT";
        outcomeDetail = "短打點成小飛球遭接殺！";
        bases = 0;
        isSacBunt = false;
        const popDist = Math.hypot(landPt.x, landPt.z);
        assignedFielderIdx = popDist < 12 ? "C" : (landPt.x >= 0 ? 0 : 3);
        const cs = findAirCatchSample(1.55, 0.06);
        catchTime = cs.t;
        catchPos = { x: cs.pos.x, y: clamp(cs.pos.y, 1.15, 2.1), z: cs.pos.z };
      } else {
        // Ground bunt rolling down 1B / 3B line!
        const downLine = Math.abs(sprayAngleDeg) >= 22;
        const restDist = Math.hypot(last.x, last.z);
        const deadZone = restDist >= 8.5 && restDist <= 22.5;
        const buntShiftAdj = defenseShift === "in" ? -0.16 : defenseShift === "deep" ? 0.08 : 0;
        const buntSingleProb = clamp(
          (speedFactor - 0.72) * 1.15 + (downLine ? 0.14 : -0.1) + (deadZone ? 0.1 : -0.06) + (contactQuality - 0.65) * 0.25 + buntShiftAdj,
          0.03,
          0.52
        );
        if (Math.random() < buntSingleProb) {
          outcome = "1B";
          outcomeDetail = "突襲短打內野安打!!";
          bases = 1;
          isSacBunt = false;
        } else {
          outcome = "OUT";
          bases = 0;
          isSacBunt = !!hasRunners;
          outcomeDetail = hasRunners ? "犧牲短打成功推進跑者！" : "短打滾地球刺殺";
        }
      }
    } else if (clearedFenceFair) {
      // Check for a jaw-dropping Wall-Scraper Home Run Robbery when the ball barely clears the 3.0m yellow rail!
      let robbedHR = false;
      if (allowWallRob && fenceCrossPos && fenceCrossTime && fenceCrossHeight >= 3.0 && fenceCrossHeight <= 3.74) {
        const cov = evaluateOutfieldCoverage(fenceCrossPos.x, fenceCrossPos.z, fenceCrossTime);
        if (cov && cov.margin >= -2.2) {
          const baseRob = (isCpuBatter ? 0.24 : 0.16) + ((cov.prof.rangeRating - 78) / 100) * 0.65;
          if (Math.random() < clamp(baseRob, 0.1, isCpuBatter ? 0.42 : 0.28)) {
            robbedHR = true;
            clearedFenceFair = false;
            outcome = "OUT";
            outcomeDetail = "沒收全壘打!! 牆前神級跳接!!";
            bases = 0;
            outfieldPlay = "wall_rob_hr";
            assignedFielderIdx = cov.idx;
            isWebGem = true;
            const wallPos = clampInsideOutfieldWall(fenceCrossPos.x, fenceCrossPos.z, 1.15);
            catchTime = fenceCrossTime;
            catchPos = { x: wallPos.x, y: clamp(fenceCrossHeight, 3.02, 3.55), z: wallPos.z };
          }
        }
      }
      if (!robbedHR) {
        outcome = "HR";
        outcomeDetail = carryDistance >= 130 ? "特大號全壘打!!" : "全壘打 HOME RUN!!";
        bases = 4;
      }
    } else {
      const landPt = firstBouncePos || { x: last.x, z: last.z };
      const landDist = firstBouncePos ? firstBounceDist : Math.hypot(last.x, last.z);
      const restDist = Math.hypot(last.x, last.z);
      const hangTime = firstBounceTime || t;
      const speedFactor = (batter.speed || 78) / 100;
      const absSpray = Math.abs(sprayAngleDeg);
      // Infield holes: up the middle (0°..6°) or between 1B/2B & 3B/SS (~24°..31°)
      const inInfieldHole = absSpray <= 6 || (absSpray >= 22 && absSpray <= 32);
      // True Outfield LCF/RCF gaps midway between CF (0°) and LF/RF (±24.7°), plus down-the-line corners!
      const inTrueGap = absSpray >= 8.5 && absSpray <= 17.5;
      const downFoulLine = absSpray >= 33.5;

      if (launchAngleDeg <= 8) {
        // Groundball: infield defense catches most routine grounders; Playing In shrinks reaction time slightly!
        const shiftGroundAdj = defenseShift === "in" ? 0.08 : defenseShift === "deep" ? -0.04 : 0;
        const baseHole = isCpuBatter
          ? (exitVeloKmh - 138) / 68 + (inInfieldHole ? 0.16 : -0.06) + (speedFactor - 0.8) * 0.22 + shiftGroundAdj
          : (exitVeloKmh - 125) / 55 + (inInfieldHole ? 0.24 : 0) + (speedFactor - 0.75) * 0.35 + shiftGroundAdj;
        const holeChance = clamp(baseHole, 0.05, isCpuBatter ? 0.52 : 0.85);
        if (Math.random() < holeChance) {
          outcome = "1B";
          outcomeDetail = "穿越內野安打！";
          bases = 1;
          outfieldPlay = "of_ground_charge";
        } else {
          outcome = "OUT";
          outcomeDetail = "內野滾地球刺殺";
          bases = 0;
        }
      } else if (landDist < 42) {
        // Shallow infield pop-up / line drive
        if (launchAngleDeg <= 21) {
          const ldCatchProb = isCpuBatter ? 0.64 : 0.38;
          if (exitVeloKmh >= 142 && Math.random() > ldCatchProb) {
            outcome = "1B";
            outcomeDetail = "強勁平飛安打！";
            bases = 1;
            outfieldPlay = "of_bloop_charge";
          } else {
            outcome = "OUT";
            outcomeDetail = "內野平飛美技接殺！";
            bases = 0;
            const cs = findAirCatchSample(1.45, 0.06);
            catchTime = cs.t;
            catchPos = cs.pos;
          }
        } else {
          outcome = "OUT";
          outcomeDetail = "內野高飛必死球";
          bases = 0;
          const cs = findAirCatchSample(1.78, 0.08);
          catchTime = cs.t;
          catchPos = cs.pos;
        }
      } else {
        // ==================== TRUE 3D OUTFIELD GEOMETRY & DEFENDER COVERAGE MODEL ====================
        const wallAngle = Math.atan2(landPt.x, -landPt.z);
        const fenceAtLand = getFenceDistanceAtAngle(wallAngle);
        const distToWall = Math.max(0, fenceAtLand - landDist);

        // Always evaluate outfielder coverage against the FIRST-BOUNCE landing spot (or fly wall hit),
        // NOT an unblocked rolling wall tap that a fielder would have easily stopped on one hop!
        const exitHardPenalty = exitVeloKmh >= 152 ? 0.15 : exitVeloKmh >= 140 ? 0.06 : 0;
        const offenseBalanceBias = isCpuBatter ? 1.0 : -1.15;
        const targetRefPos = hitWallOnFly && wallHitPos ? wallHitPos : landPt;
        const targetRefTime = hitWallOnFly && wallHitTime ? wallHitTime : hangTime;
        const cov = evaluateOutfieldCoverage(targetRefPos.x, targetRefPos.z, Math.max(0.25, targetRefTime - exitHardPenalty));
        assignedFielderIdx = cov.idx;
        const effMargin = cov.margin + offenseBalanceBias;
        const isLineDrive = launchAngleDeg <= 21;

        const defHomeDist = Math.hypot(cov.home.x, cov.home.z);
        const pastDef = landDist - defHomeDist;
        const defAngle = Math.atan2(cov.home.x, -cov.home.z);
        const angleSepDeg = Math.abs(wallAngle - defAngle) * (180 / Math.PI);

        // If the ball only rolled to the wall AFTER bouncing in front of an outfielder, the outfielder cuts it off cleanly —
        // it NEVER hits the wall and NEVER triggers an automatic wall double!
        if (hitWall && !hitWallOnFly) {
          const slippedPastFielder =
            pastDef >= 4.5 ||
            (angleSepDeg >= 9.0 && (inTrueGap || downFoulLine) && landDist >= 76 && effMargin <= -4.2);
          if (!slippedPastFielder) {
            hitWall = false;
            wallHitTime = null;
            wallHitPos = null;
          }
        }

        // Authentic CPBL/MLB Outfield Hit Classifier:
        // Hits hit directly toward an outfielder and landing in front of them are cleanly held to 1B singles;
        // genuine 2Bs require hitting the wall, sailing over the fielder's depth, or splitting a real gap / foul line deep!
        const classifyOutfieldHit = (tier) => {
          // tier: "tight" (barely past glove), "dive_miss" (diving edge), "open" (cleanly split)
          let isDouble = false;
          const fieldedInFront = pastDef < 2.5 && angleSepDeg < 8.0;
          if (!fieldedInFront) {
            if (tier === "tight") {
              isDouble =
                (pastDef >= 7.0 && landDist >= 90) ||
                ((inTrueGap || downFoulLine) && angleSepDeg >= 8.5 && landDist >= 86 && restDist >= 98);
            } else if (tier === "dive_miss") {
              isDouble =
                landDist >= 93 ||
                (pastDef >= 6.0 && landDist >= 84) ||
                (inTrueGap && angleSepDeg >= 8.5 && landDist >= 84 && restDist >= 96) ||
                (downFoulLine && angleSepDeg >= 8.0 && landDist >= 76 && restDist >= 90);
            } else {
              isDouble =
                landDist >= 92 ||
                (pastDef >= 5.5 && landDist >= 83) ||
                (inTrueGap && angleSepDeg >= 8.5 && landDist >= 80 && restDist >= 96) ||
                (downFoulLine && angleSepDeg >= 8.0 && landDist >= 74 && restDist >= 90);
            }
          }

          // Strong outfielder arm, slower batter, or Deep Shift holds borderline doubles to a Long 1B Single!
          let heldToSingle = false;
          if (isDouble && landDist < 95) {
            const armFactor = (cov.prof.armRating - 77) * 0.018;
            const slowPenalty = (0.84 - speedFactor) * 0.95;
            const deepBonus = defenseShift === "deep" ? 0.34 : 0;
            const beatBonus = effMargin < -7.5 ? -0.2 : 0;
            const holdProb = clamp(armFactor + slowPenalty + deepBonus + beatBonus, 0, 0.62);
            if (holdProb > 0.04 && Math.random() < holdProb) {
              isDouble = false;
              heldToSingle = true;
            }
          }

          const isTriple =
            isDouble &&
            speedFactor >= 0.9 &&
            landDist >= 96 &&
            (inTrueGap || downFoulLine) &&
            Math.random() < 0.28;

          const isSoftBloop = landDist < 66 && exitVeloKmh < 128 && launchAngleDeg >= 16;
          if (isTriple) {
            outcome = "3B";
            bases = 3;
            outcomeDetail = downFoulLine ? "邊線深遠長打！三壘安打！" : "穿越中外野深遠空檔！三壘安打！";
            outfieldPlay = "of_gap_chase";
          } else if (isDouble) {
            outcome = "2B";
            bases = 2;
            outcomeDetail = downFoulLine
              ? "沿邊線深遠二壘安打！"
              : pastDef >= 5.5
                ? "越過外野手頭頂！二壘安打！"
                : "穿越外野空檔！二壘安打！";
            outfieldPlay = "of_gap_chase";
          } else {
            outcome = "1B";
            bases = 1;
            outcomeDetail = heldToSingle
              ? "外野強肩快速處理！長一壘安打！"
              : isSoftBloop
                ? "淺外野德州安打落地！"
                : "強勁外野一壘安打！";
            outfieldPlay = landDist < 66 ? "of_bloop_charge" : "of_single_field";
          }
        };

        if (hitWall && wallHitPos && wallHitTime) {
          // Deep drive smashing into the outfield padded wall! Check for heroic leaping Wall Catch first!
          const canWallJump = hitWallOnFly && wallHitPos.y >= 1.55 && effMargin >= -2.1 && exitVeloKmh < 166;
          const wallCatchProb = canWallJump
            ? clamp((isCpuBatter ? 0.28 : 0.18) + ((cov.prof.rangeRating - 78) / 100) * 0.55, 0.08, 0.36)
            : 0;
          if (canWallJump && Math.random() < wallCatchProb) {
            outcome = "OUT";
            outcomeDetail = "全壘打牆前跳接美技!!";
            bases = 0;
            outfieldPlay = "wall_jump";
            isWebGem = true;
            const safeW = clampInsideOutfieldWall(wallHitPos.x, wallHitPos.z, 1.15);
            catchTime = Math.max(0.45, wallHitTime - 0.04);
            catchPos = { x: safeW.x, y: clamp(wallHitPos.y + 0.35, 2.35, 3.2), z: safeW.z };
          } else {
            // Bangs off the padded outfield wall: usually 2B, occasional Long 1B if hard rebound right back to a cannon outfielder, rare 3B for speedsters!
            const wallLongSingle = cov.dist < 17 && cov.prof.armRating >= 83 && speedFactor < 0.78 && Math.random() < 0.18;
            const tripleChance = (speedFactor >= 0.89 && landDist >= 100 && (inTrueGap || downFoulLine)) ? 0.3 : (speedFactor >= 0.92 && landDist >= 104) ? 0.18 : 0.04;
            if (wallLongSingle) {
              outcome = "1B";
              bases = 1;
              outcomeDetail = "直擊牆壁快速反彈處理！長一壘安打！";
            } else {
              outcome = Math.random() < tripleChance ? "3B" : "2B";
              outcomeDetail = outcome === "3B" ? "直擊全壘打牆!! 三壘安打!!" : "直擊全壘打牆!! 二壘安打!!";
              bases = outcome === "3B" ? 3 : 2;
            }
            outfieldPlay = "of_wall_play";
          }
        } else if (effMargin >= 3.0 && !(isLineDrive && exitVeloKmh >= 162 && Math.random() < (isCpuBatter ? 0.14 : 0.28))) {
          // Outfielder comfortably tracks under the flyball -> clean mid-air catch!
          outcome = "OUT";
          bases = 0;
          if (distToWall <= 6.2 && landDist >= 88) {
            outfieldPlay = "wall_jump";
            outcomeDetail = "警戒區牆邊精彩接殺！";
            const cs = findAirCatchSample(2.25, 0.08);
            const safeP = clampInsideOutfieldWall(cs.pos.x, cs.pos.z, 1.25);
            catchTime = cs.t;
            catchPos = { x: safeP.x, y: clamp(cs.pos.y, 1.95, 2.75), z: safeP.z };
          } else {
            outfieldPlay = cov.dist >= 12.5 ? "running_catch" : "routine_fly";
            outcomeDetail = landDist > 76 ? "深遠外野飛球接殺" : (isLineDrive ? "外野平飛球接殺" : "外野飛球接殺");
            const cs = findAirCatchSample(outfieldPlay === "running_catch" ? 1.68 : 1.88, 0.07);
            const safeP = clampInsideOutfieldWall(cs.pos.x, cs.pos.z, 1.25);
            catchTime = cs.t;
            catchPos = { x: safeP.x, y: cs.pos.y, z: safeP.z };
          }
        } else if (effMargin >= -0.3) {
          // Tight sprint to the spot: running catch, leaping catch near wall, or screaming liner drop!
          const dropChance = isLineDrive
            ? (isCpuBatter ? 0.24 : 0.48)
            : (effMargin < 0.8 ? (isCpuBatter ? 0.14 : 0.28) : 0.06);
          if (Math.random() > dropChance) {
            outcome = "OUT";
            bases = 0;
            if (distToWall <= 6.8 && landDist >= 86) {
              outfieldPlay = "wall_jump";
              outcomeDetail = "警戒區飛身跳接美技!!";
              isWebGem = true;
              const cs = findAirCatchSample(2.45, 0.08);
              const safeP = clampInsideOutfieldWall(cs.pos.x, cs.pos.z, 1.2);
              catchTime = cs.t;
              catchPos = { x: safeP.x, y: clamp(cs.pos.y, 2.05, 2.95), z: safeP.z };
            } else if (effMargin < 1.1 || (isLineDrive && cov.dist >= 9.5)) {
              outfieldPlay = "diving_catch";
              outcomeDetail = "外野飛撲美技接殺!!";
              isWebGem = true;
              const cs = findAirCatchSample(0.56, 0.06);
              const safeP = clampInsideOutfieldWall(cs.pos.x, cs.pos.z, 1.35);
              catchTime = cs.t;
              catchPos = { x: safeP.x, y: clamp(cs.pos.y, 0.42, 0.95), z: safeP.z };
            } else {
              outfieldPlay = "running_catch";
              outcomeDetail = "外野衝刺行進間美技接殺！";
              const cs = findAirCatchSample(1.65, 0.07);
              const safeP = clampInsideOutfieldWall(cs.pos.x, cs.pos.z, 1.25);
              catchTime = cs.t;
              catchPos = { x: safeP.x, y: cs.pos.y, z: safeP.z };
            }
          } else {
            // Barely drops past the outstretched glove!
            classifyOutfieldHit("tight");
            if (effMargin >= -0.3) {
              ofDiveMiss = { triggered: false, triggerTime: Math.max(0.28, hangTime - 0.14), fielderIdx: cov.idx, ballPos: { x: landPt.x, y: 0.25, z: landPt.z } };
            }
          }
        } else if (effMargin >= -4.2) {
          // Dramatic diving-catch edge zone! Elite rangy outfielders can lay out for Web Gems!
          const diveProb = clamp(
            (isCpuBatter ? 0.28 : 0.17) + ((cov.prof.rangeRating - 78) / 100) * 0.72 + (effMargin + 4.2) * 0.045 - (isLineDrive ? 0.06 : 0),
            0.06,
            isCpuBatter ? 0.48 : 0.32
          );
          if (Math.random() < diveProb) {
            outcome = "OUT";
            bases = 0;
            outfieldPlay = "diving_catch";
            outcomeDetail = "超狂外野飛撲美技接殺!!";
            isWebGem = true;
            const cs = findAirCatchSample(0.52, 0.05);
            const safeP = clampInsideOutfieldWall(cs.pos.x, cs.pos.z, 1.35);
            catchTime = cs.t;
            catchPos = { x: safeP.x, y: clamp(cs.pos.y, 0.38, 0.85), z: safeP.z };
          } else {
            classifyOutfieldHit("dive_miss");
          }
        } else {
          // Cleanly split the gap or bloop into open outfield grass!
          classifyOutfieldHit("open");
        }
      }
    }

    const isGroundBall = launchAngleDeg <= 8 && !isFoulOut;
    const isFlyOut = outcome === "OUT" && !isGroundBall;
    const displayDuration = clamp(
      outcome === "HR"
        ? Math.min(t + 0.6, 4.4)
        : outcome === "FOUL"
          ? (clearedFenceFoul ? Math.min(t + 0.25, 3.6) : Math.min((firstBounceTime || t) + 0.32, 2.2))
          : isFlyOut
            ? (catchTime != null ? catchTime : Math.min(firstBounceTime || t, 4.2))
            : Math.min(t, 4.8),
      0.72,
      4.8
    );

    const safeLandPt = firstBouncePos || { x: last.x, z: last.z };
    const isDeepFoulOF = isFoulOut && typeof assignedFielderIdx === "number" && assignedFielderIdx >= 4 && carryDistance >= 72;
    return {
      samples,
      totalTime: t,
      displayDuration,
      carryDistance: Math.max(8, carryDistance),
      maxHeight,
      apexTime,
      landingPos: { x: safeLandPt.x, y: 0.04, z: safeLandPt.z },
      restPos: { x: last.x, y: 0.04, z: last.z },
      firstBounceTime: firstBounceTime || t,
      firstBounceDist: firstBounceDist || Math.hypot(last.x, last.z),
      hitWall,
      wallHitTime,
      wallHitPos,
      outcome,
      outcomeDetail,
      bases,
      isGroundBall,
      isBunt: !!isBunt,
      isSacBunt: !!isSacBunt,
      isFoulOut: !!isFoulOut,
      isOutfieldBall: !isFoul && (outfieldPlay !== null || (!isFoulOut && (firstBounceDist || carryDistance) >= 42)),
      outfieldPlay,
      assignedFielderIdx,
      catchTime,
      catchPos,
      isWebGem,
      ofDiveMiss,
      isSacFlyCandidate: outcome === "OUT" && !isBunt && ((!isFoulOut && (carryDistance >= 74 || outfieldPlay === "wall_jump" || outfieldPlay === "wall_rob_hr")) || isDeepFoulOF),
      positionAtTime(sec) {
        return sampleAtTime(sec);
      }
    };
  }

  global.CPBLPhysics = {
    STRIKE_ZONE,
    BALL_RADIUS_M,
    PITCH_COLORS,
    DEFENSE_SHIFT_PRESETS,
    OUTFIELD_HOMES,
    clamp,
    normToPlate,
    plateToNorm,
    getFenceDistanceAtAngle,
    computeOutfieldProfile,
    clampInsideOutfieldWall,
    getBatterHotColdZones,
    sampleHotColdZone,
    BATTER_STANCE_STYLES,
    PITCHER_DELIVERY_STYLES,
    getBatterStyleInfo,
    getPitcherStyleInfo,
    createPitchFlight,
    evaluateSwing
  };
})(window);
