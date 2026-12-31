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

  // Create a realistic pitch flight object with late Magnus break
  function createPitchFlight({ pitcher, pitchSpec, targetNormX, targetNormY, releaseQuality = 1.0, staminaRatio = 1.0, tuning = null }) {
    const isLefty = pitcher.throws === "L";
    // Facing +Z (toward home plate), pitcher's right arm is on 3B side (-X) and left arm is on 1B side (+X)
    const startX = isLefty ? 0.42 : -0.42;
    const startY = 1.88;
    const startZ = -17.2; // release point in front of rubber

    const staminaPenalty = 1 - (1 - staminaRatio) * 0.08;
    const qualityBonus = (releaseQuality - 0.5) * 4.5; // ±2.25 km/h
    const velocityKmh = Math.round(
      clamp((pitcher.velocity + pitchSpec.speedOffset) * staminaPenalty + qualityBonus + (Math.random() - 0.5) * 2.2, 114, 163)
    );

    // Control scatter if pitch release wasn't PERFECT
    const scatterScale = (1 - releaseQuality) * (1.28 - (pitcher.control / 100) * 0.55);
    const actualNormX = clamp(targetNormX + (Math.random() - 0.5) * scatterScale * 0.9, -1.65, 1.65);
    const actualNormY = clamp(targetNormY + (Math.random() - 0.5) * scatterScale * 0.9, -1.55, 1.55);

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
      elapsed: 0,
      // Evaluate 3D position at progress u in [0, 1.25]
      positionAt(u) {
        // Straight line from release to "pre-break" aim point, plus late quadratic/cubic break
        const preEndX = this.plate.x - this.breakX;
        const preEndY = this.plate.y - this.breakY;
        const lateBreak = Math.pow(Math.max(0, u), 2.25);
        // Subtle gravity arc for slower breaking balls
        const arcBoost = Math.sin(clamp(u, 0, 1) * Math.PI) * (this.pitchSpec.type === "CB" ? 0.32 : 0.08);
        return {
          x: this.start.x + (preEndX - this.start.x) * u + this.breakX * lateBreak,
          y: this.start.y + (preEndY - this.start.y) * u + this.breakY * lateBreak + arcBoost,
          z: this.start.z + (0 - this.start.z) * u
        };
      }
    };
  }

  // Evaluate batting swing outcome from timing + PCI cursor alignment + batter/pitcher ratings + live tuning
  function evaluateSwing({ pitch, timingDeltaSec, cursorNormX, cursorNormY, batter, pitcher, swingMode = "contact", tuning = null, isCpuBatter = false }) {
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

    // Effective sweet-spot radius (larger in Contact mode, smaller but deadlier in Power mode)
    const isPower = swingMode === "power";
    const timingWindow = (isPower ? 0.148 : 0.182) * timingScale;
    const maxCursorDist = isCpuBatter
      ? ((isPower ? 0.68 : 0.82) + (contactSkill - 0.82) * 0.24)
      : (((isPower ? 0.8 : 1.08) + (contactSkill - 0.8) * 0.35) * (0.9 + timingScale * 0.1));

    const dx = cursorNormX - pitch.plateNorm.nx;
    const dy = cursorNormY - pitch.plateNorm.ny;
    const cursorDist = Math.hypot(dx * 0.88, dy * 1.02);

    const timingDeltaMs = Math.round(timingDeltaSec * 1000);
    const sweetSpotPct = Math.round(clamp(1 - cursorDist / maxCursorDist, 0, 1) * 100);
    const timingNorm = clamp(timingDeltaSec / timingWindow, -1.25, 1.25);

    if (absTiming > timingWindow || cursorDist > maxCursorDist) {
      return {
        contact: false,
        verdict: absTiming > timingWindow ? (timingDeltaSec < 0 ? "EARLY WHIFF" : "LATE WHIFF") : "SWING & MISS",
        timingLabel: timingDeltaSec < -0.045 ? "過早" : timingDeltaSec > 0.045 ? "過慢" : "未對準球心",
        timingDeltaMs,
        timingNorm,
        sweetSpotPct
      };
    }

    // Normalized quality scores [0, 1]
    const timingScore = clamp(1 - absTiming / timingWindow, 0, 1);
    const cursorScore = clamp(1 - cursorDist / maxCursorDist, 0, 1);
    let contactQuality = clamp(timingScore * 0.56 + cursorScore * 0.44, 0.06, 1.0);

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

    // Weak grazing contact on tough pitches causes a REAL foul-off whose 3D trajectory visibly flies into foul territory!
    const foulCutoff = isCpuBatter ? 0.34 : 0.22;
    const grazingFoulOff =
      timingLabel !== "PERFECT" &&
      Math.abs(sprayAngleDeg) <= 45 &&
      contactQuality < foulCutoff &&
      Math.random() < (isCpuBatter ? 0.52 : 0.56);

    let isBackstopFoul = false;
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
    let launchAngleDeg;
    if (isBackstopFoul) {
      launchAngleDeg = 22 + Math.random() * 34;
    } else if (likelyFoul) {
      launchAngleDeg = 10 + Math.random() * 38;
    } else {
      const sweetLift = -dy * 34; // cursor lower than ball => positive launch lift
      const baseAngle = isPower ? 22 : 14;
      launchAngleDeg = clamp(baseAngle + sweetLift + (Math.random() - 0.5) * (isCpuBatter ? 16 : 9), -10, 66);
      // High/inside fastballs or low breaking balls induce realistic pop-ups or groundouts on CPU swings
      if (isCpuBatter && edgeFactor > 0.55 && contactQuality < 0.56) {
        launchAngleDeg = pitch.plateNorm.ny < -0.2 ? clamp(launchAngleDeg - 14, -10, 10) : clamp(launchAngleDeg + 18, 34, 66);
      }
    }

    // Exit velocity (km/h): scales with batter power, pitch velo, swing mode, live tuning & barrel contact quality
    const powerBonus = (powerSkill - 0.75) * 32;
    const modeBonus = isPower ? 13 : 0;
    const pitcherSuppression = (pitcher.movement - 82) * 0.2 + extraCpuSuppressionKmh;
    const exitVeloKmh = isBackstopFoul
      ? clamp(72 + Math.random() * 32, 68, 108)
      : clamp(
          94 + contactQuality * 76 + powerBonus + modeBonus + powerBoostKmh - pitcherSuppression + (pitch.velocityKmh - 145) * 0.25 + (Math.random() - 0.5) * 5,
          78,
          192
        );

    const batted = simulateBattedBall({
      startPos: { x: pitch.plate.x, y: clamp(pitch.plate.y, 0.45, 1.3), z: 0 },
      exitVeloKmh,
      launchAngleDeg,
      sprayAngleDeg,
      contactQuality,
      batter,
      isCpuBatter
    });

    // Fair/Foul verdict is derived 100% from the actual simulated 3D coordinates vs the ±45° chalk foul lines!
    const isFoul = batted.outcome === "FOUL";
    let verdict = "GOOD";
    if (isFoul) verdict = "FOUL";
    else if (contactQuality >= 0.82) verdict = "PERFECT!!";
    else if (contactQuality >= 0.66) verdict = "GREAT!";
    else if (contactQuality < 0.42) verdict = "WEAK";

    return {
      contact: true,
      isFoul,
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

  // Simulate full 3D batted ball path with aerodynamic drag + bounce + authentic 3D fair/foul baseball outcome
  function simulateBattedBall({ startPos, exitVeloKmh, launchAngleDeg, sprayAngleDeg, contactQuality, batter, isCpuBatter = false }) {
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
    let clearedFenceFair = false;
    let clearedFenceFoul = false;
    let fenceCrossPos = null;
    let hitWall = false;
    let hitBackstop = false;
    let firstBounceTime = null;
    let firstBounceDist = 0;
    let firstBouncePos = null;
    let passBasePos = null; // Where an infield grounder crosses 1B/3B base distance (27.43m)
    let bounces = 0;
    let rolling = false;

    for (let step = 0; step < 440; step++) {
      t += dt;
      const speed = Math.hypot(vx, vy, vz);
      const dragAcc = drag * speed;
      if (rolling) {
        // Realistic rolling deceleration across infield dirt & outfield grass
        const hSpd = Math.hypot(vx, vz);
        const hDist = Math.hypot(x, z);
        const rollDecel = hDist < 42 ? 4.4 : 6.2;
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
        if (y > maxHeight) maxHeight = y;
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

      if (!clearedFenceFair && !clearedFenceFoul && !hitWall && z < 0 && horizDist >= fenceDist) {
        const fairAtFence = isInFairTerritory(x, z, 0.22); // Touching the yellow foul pole IS a Fair HR!
        if (y >= 3.0) {
          fenceCrossPos = { x, z };
          if (fairAtFence) {
            clearedFenceFair = true;
          } else {
            clearedFenceFoul = true;
          }
        } else if (fairAtFence) {
          // Ball bangs off the fair outfield padded wall!
          hitWall = true;
          vx *= -0.35;
          vz *= -0.35;
          vy *= 0.4;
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
        if (rollSpd < 4.0 || horizDist >= 84 || (clearlyFoul && bounces >= 2) || t > 3.6) {
          break;
        }
      }
      if (t > 6.5) break;
    }

    const last = samples[samples.length - 1];
    const carryDistance = Math.round(
      clearedFenceFair || clearedFenceFoul
        ? Math.hypot(last.x, last.z)
        : (firstBounceDist || Math.hypot(last.x, last.z))
    );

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

    // Determine authentic baseball outcome from trajectory, hang time, and fielder reach
    let outcome = "OUT";
    let outcomeDetail = "外野飛球出局";
    let bases = 0;

    if (isFoul) {
      outcome = "FOUL";
      outcomeDetail = foulDetail;
      bases = 0;
    } else if (clearedFenceFair) {
      outcome = "HR";
      outcomeDetail = carryDistance >= 130 ? "特大號全壘打!!" : "全壘打 HOME RUN!!";
      bases = 4;
    } else {
      const landDist = firstBounceDist || Math.hypot(last.x, last.z);
      const hangTime = firstBounceTime || t;
      const speedFactor = (batter.speed || 78) / 100;
      const inGap = Math.abs(Math.abs(sprayAngleDeg) - 22) < 10; // Left-Center or Right-Center gap

      if (launchAngleDeg <= 8) {
        // Groundball: infield defense catches most routine grounders (especially against CPU batters)
        const baseHole = isCpuBatter
          ? (exitVeloKmh - 138) / 68 + (inGap ? 0.16 : -0.06) + (speedFactor - 0.8) * 0.22
          : (exitVeloKmh - 125) / 55 + (inGap ? 0.24 : 0) + (speedFactor - 0.75) * 0.35;
        const holeChance = clamp(baseHole, 0.05, isCpuBatter ? 0.52 : 0.85);
        if (Math.random() < holeChance) {
          outcome = "1B";
          outcomeDetail = "穿越內野安打！";
          bases = 1;
        } else {
          outcome = "OUT";
          outcomeDetail = "內野滾地球刺殺";
          bases = 0;
        }
      } else if (launchAngleDeg <= 21) {
        // Sharp line drive: fielders can snag line drives hit right at them
        const ldCatchProb = isCpuBatter ? (inGap ? 0.26 : 0.56) : (inGap ? 0.08 : 0.2);
        if (hitWall || (landDist > 80 && inGap && Math.random() > ldCatchProb * 0.5)) {
          outcome = speedFactor > 0.89 && landDist > 92 ? "3B" : "2B";
          outcomeDetail = outcome === "3B" ? "深遠三壘安打！" : "長打！二壘安打！";
          bases = outcome === "3B" ? 3 : 2;
        } else if ((landDist >= 48 || exitVeloKmh >= 142) && Math.random() > ldCatchProb) {
          outcome = "1B";
          outcomeDetail = "平飛安打！";
          bases = 1;
        } else {
          outcome = "OUT";
          outcomeDetail = "平飛球美技接殺！";
          bases = 0;
        }
      } else {
        // Fly ball / Pop-up
        const gapDropProb = isCpuBatter ? 0.42 : 0.78;
        if (hitWall) {
          outcome = speedFactor > 0.88 && Math.random() < 0.35 ? "3B" : "2B";
          outcomeDetail = "直擊全壘打牆！長打！";
          bases = outcome === "3B" ? 3 : 2;
        } else if (landDist >= 64 && landDist <= 96 && hangTime < 3.35 && (inGap || contactQuality > 0.68) && Math.random() < gapDropProb) {
          outcome = landDist > 82 ? "2B" : "1B";
          outcomeDetail = outcome === "2B" ? "外野空檔二壘安打！" : "德州安打落地！";
          bases = outcome === "2B" ? 2 : 1;
        } else {
          outcome = "OUT";
          outcomeDetail = landDist > 72 ? "深遠外野飛球接殺" : landDist < 42 ? "內野高飛必死球" : "外野飛球接殺";
          bases = 0;
        }
      }
    }

    const isGroundBall = launchAngleDeg <= 10;
    const isFlyOut = outcome === "OUT" && launchAngleDeg > 8;
    const displayDuration = clamp(
      outcome === "HR"
        ? Math.min(t + 0.6, 4.2)
        : outcome === "FOUL"
          ? (clearedFenceFoul ? Math.min(t + 0.25, 3.6) : Math.min((firstBounceTime || t) + 0.32, 2.2))
          : isFlyOut
            ? Math.min(firstBounceTime || t, 3.85)
            : Math.min(t, 3.2),
      0.85,
      4.2
    );

    return {
      samples,
      totalTime: t,
      displayDuration,
      carryDistance: Math.max(8, carryDistance),
      maxHeight,
      landingPos: { x: last.x, y: 0.04, z: last.z },
      firstBounceTime: firstBounceTime || t,
      outcome,
      outcomeDetail,
      bases,
      isGroundBall,
      isSacFlyCandidate: outcome === "OUT" && carryDistance >= 76,
      positionAtTime(sec) {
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
      }
    };
  }

  global.CPBLPhysics = {
    STRIKE_ZONE,
    BALL_RADIUS_M,
    PITCH_COLORS,
    clamp,
    normToPlate,
    plateToNorm,
    getFenceDistanceAtAngle,
    createPitchFlight,
    evaluateSwing
  };
})(window);
