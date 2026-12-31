// Core Baseball Match Engine & AI Controller for CPBL RISING
(function (global) {
  const { createPitchFlight, evaluateSwing, clamp } = global.CPBLPhysics;

  class BaseballGameEngine {
    constructor(stadium, vfx, audio, uiCallbacks) {
      this.stadium = stadium;
      this.vfx = vfx;
      this.audio = audio;
      this.cb = uiCallbacks;

      // Celebrate visibly & audibly whenever any runner touches Home Plate!
      this.stadium.onRunnerScoredAtHome = () => {
        this.audio.playLevelUpSound();
        this.vfx.triggerBurst("perfect", 0.5, 0.62);
      };

      this.mode = "match3"; // "match3" | "match9" | "batting" | "derby"
      this.maxInnings = 3;
      this.autoAim = false;
      this.swingMode = "contact"; // "contact" | "power"
      this.tuning = {
        preset: "balanced",
        pitchSpeedScale: 1.0,
        strikeZoneScale: 1.08,
        timingWindowScale: 1.08,
        powerBoostKmh: 3,
        previewMode: "off", // "off" (default, pure visual pitch reading) | "late" | "full"
        showTimingMeter: true,
        cpuDifficulty: "normal" // "easy" | "normal" | "hard"
      };
      this.hrSlowMoTimer = 0;
      this.lastAtBatPitch = null;
      this.samePitchStreak = 0;

      this.awayTeam = null; // Player team
      this.homeTeam = null; // CPU team

      this.resetState();
    }

    setTuning(nextTuning) {
      this.tuning = { ...this.tuning, ...nextTuning };
      this.cb.onUIUpdate();
      this.cb.onPitchPlanUpdate();
    }

    resetState() {
      this.phase = "LOBBY";
      // Phases: LOBBY, PRE_PITCH, PITCH_SELECT, PITCH_TIMING, WINDUP, PITCH_FLIGHT, BALL_IN_PLAY, RESULT_HOLD, GAME_OVER
      this.phaseTimer = 0;
      this.inning = 1;
      this.isTop = true; // Top = Away (Player) bats; Bottom = Home (CPU) bats
      this.awayScore = 0;
      this.homeScore = 0;
      this.balls = 0;
      this.strikes = 0;
      this.outs = 0;
      this.bases = [null, null, null]; // [1B, 2B, 3B]

      this.awayBatterIdx = 0;
      this.homeBatterIdx = 0;
      this.awayPitcherIdx = 0;
      this.homePitcherIdx = 0;

      this.pitchCounts = { away: [0, 0, 0], home: [0, 0, 0] };
      this.absChallenges = { away: 2, home: 2 }; // Official 2 challenges per team (retained on Overturned!)
      this.lastCalledPitchCtx = null; // Snapshot before last called ball/strike for clean ABS rollback
      this.absReview = null; // Active ABS Hawkeye review timer/state
      this.kReplay = null; // Active broadcast slow-motion Pitcher Strikeout Replay state
      this.hrReplay = null; // Active broadcast multi-angle Home Run Replay state
      this.stealReplay = null; // Active broadcast multi-angle Steal Base Replay state
      this.batterStats = {}; // playerId -> { ab, h, hr, rbi, k }
      this.pitcherKs = {}; // pitcherId -> strikeout count this game
      this.atBatPitches = []; // Full pitch-by-pitch sequence of current at-bat for K-Replay breakdown!
      this.teamStats = { awayHits: 0, homeHits: 0, awayHR: 0, homeHR: 0, awayK: 0, homeK: 0 };

      // Home Run Derby counters
      this.derbyPitchesLeft = 10;
      this.derbyHR = 0;
      this.derbyBestDist = 0;

      // Active pitch, batted ball, steal & pickoff state
      this.currentPitch = null;
      this.currentSwing = null;
      this.throwPlan = null; // Multi-stage pro defensive throw queue (Cut-Off relays, 6-4-3 DP, 3U unassisted, etc.)
      this.fieldingScoop = null; // Active groundball glove-scoop / diving stop beat right before DEFENSE_THROW
      this.stealArmed = false;
      this.stealInProgress = null;
      this.stealThrow = null;
      this.pickoffState = null;
      this.pickoffCaution = 0;
      this.hasSwungThisPitch = false;
      this.cpuPlannedSwing = null;

      // Player controls state (normalized screen strike zone coords: -1..1)
      this.batterCursor = { x: 0, y: 0 };
      this.pitchTargetScreen = { x: 0.35, y: -0.25 };
      this.selectedPitchIdx = 0;
      this.releaseMeter = { active: false, progress: 0, duration: 0.78, lockedQuality: 0.85 };
    }

    startMatch({ mode, awayTeam, homeTeam, autoAim }) {
      this.resetState();
      this.mode = mode;
      this.maxInnings = mode === "match9" ? 9 : 3;
      this.autoAim = !!autoAim;
      this.awayTeam = awayTeam;
      this.homeTeam = homeTeam;

      this.pitchCounts = {
        away: new Array(awayTeam.pitchers.length).fill(0),
        home: new Array(homeTeam.pitchers.length).fill(0)
      };

      // Initialize batter box stats (first 9 batters form starting lineup)
      [...awayTeam.batters, ...homeTeam.batters].forEach((b) => {
        this.batterStats[b.id] = { ab: 0, h: 0, hr: 0, rbi: 0, k: 0 };
      });

      // Derby uses Power slugger (clean-up #4 or highest power batter!)
      if (mode === "derby") {
        let bestIdx = 0;
        let bestPow = -1;
        const limit = Math.min(9, awayTeam.batters.length);
        for (let idx = 0; idx < limit; idx++) {
          if (awayTeam.batters[idx].power > bestPow) {
            bestPow = awayTeam.batters[idx].power;
            bestIdx = idx;
          }
        }
        this.awayBatterIdx = bestIdx;
        this.swingMode = "power";
      }

      this.stadium.updateStadiumBranding(homeTeam, awayTeam);
      this.prepareNextPitch(true);
    }

    isPlayerBatting() {
      if (this.mode === "batting" || this.mode === "derby") return true;
      return this.isTop;
    }

    getCurrentMatchup() {
      const battingTeam = this.isPlayerBatting() ? this.awayTeam : this.homeTeam;
      const pitchingTeam = this.isPlayerBatting() ? this.homeTeam : this.awayTeam;
      const lineupSize = Math.min(9, battingTeam.batters.length);
      const batterIdx = this.isPlayerBatting() ? this.awayBatterIdx : this.homeBatterIdx;
      const pitcherIdx = this.isPlayerBatting() ? this.homePitcherIdx : this.awayPitcherIdx;
      const pitchSide = this.isPlayerBatting() ? "home" : "away";

      const batter = battingTeam.batters[batterIdx % lineupSize];
      const pitcher = pitchingTeam.pitchers[pitcherIdx % pitchingTeam.pitchers.length];
      const thrown = this.pitchCounts[pitchSide][pitcherIdx] || 0;
      const maxPitches = Math.max(25, pitcher.stamina * 0.95);
      const staminaRatio = clamp(1 - thrown / maxPitches, 0.22, 1.0);

      return {
        battingTeam,
        pitchingTeam,
        batter,
        pitcher,
        batterOrder: (batterIdx % lineupSize) + 1,
        pitcherIdx,
        pitchCount: thrown,
        staminaRatio,
        batterGameStats: this.batterStats[batter.id] || { ab: 0, h: 0, hr: 0, rbi: 0, k: 0 }
      };
    }

    setSwingMode(mode) {
      this.swingMode = mode === "power" ? "power" : "contact";
      this.cb.onUIUpdate();
    }

    setAutoAim(flag) {
      this.autoAim = !!flag;
      this.cb.onUIUpdate();
    }

    setBatterCursor(sx, sy) {
      this.batterCursor.x = clamp(sx, -1.45, 1.45);
      this.batterCursor.y = clamp(sy, -1.35, 1.35);
    }

    setPitchTarget(sx, sy) {
      this.pitchTargetScreen.x = clamp(sx, -1.4, 1.4);
      this.pitchTargetScreen.y = clamp(sy, -1.35, 1.35);
      this.cb.onPitchPlanUpdate();
    }

    selectPitchType(idx) {
      const m = this.getCurrentMatchup();
      if (idx >= 0 && idx < m.pitcher.pitches.length) {
        this.selectedPitchIdx = idx;
        this.audio.playUiClick(700 + idx * 60);
        this.cb.onPitchPlanUpdate();
      }
    }

    substitutePitcher(newIdx) {
      if (this.isPlayerBatting()) return false; // Player can only sub their own pitcher when pitching
      if (newIdx < 0 || newIdx >= this.awayTeam.pitchers.length) return false;
      this.awayPitcherIdx = newIdx;
      this.selectedPitchIdx = 0;
      this.audio.playUiClick(540);
      this.prepareNextPitch(true);
      this.cb.showCallout("牛棚換投", `${this.awayTeam.pitchers[newIdx].name} 登板！`, "PITCHING CHANGE", "type-k", 1.5);
      return true;
    }

    _syncStadiumScoreboard(bannerText = "", bannerSub = "") {
      if (!this.awayTeam || !this.homeTeam) return;
      const m = this.getCurrentMatchup();
      const b = m.batter;
      const p = m.pitcher;
      const speed = this.currentPitch ? this.currentPitch.velocityKmh : 0;
      const pName = this.currentPitch ? this.currentPitch.pitchSpec.name : "待命";
      this.stadium.updateScoreboardCanvas({
        awayTeam: this.awayTeam,
        homeTeam: this.homeTeam,
        awayScore: this.awayScore,
        homeScore: this.homeScore,
        inning: this.inning,
        isTop: this.isTop,
        batterName: `#${b.number} ${b.name}`,
        batterMeta: `${b.pos} ・ OVR ${b.ovr} ・ 巧${b.contact} 力${b.power} 速${b.speed}`,
        bannerText,
        bannerSub,
        balls: this.balls,
        strikes: this.strikes,
        outs: this.outs,
        bases: this.bases,
        awayHits: this.teamStats.awayHits,
        homeHits: this.teamStats.homeHits,
        awayHR: this.teamStats.awayHR,
        homeHR: this.teamStats.homeHR,
        pitchSpeedKmh: speed,
        pitchName: pName,
        pitcherName: p.name,
        pitcherK: this.pitcherKs[p.id] || 0
      });
    }

    prepareNextPitch(syncVisuals = false, keepPendingPitcherAbs = false) {
      this.currentPitch = null;
      this.currentSwing = null;
      this.throwPlan = null;
      this.fieldingScoop = null;
      if (!keepPendingPitcherAbs) {
        this.lastCalledPitchCtx = null;
      }
      this.absReview = null;
      this.kReplay = null;
      this.hrReplay = null;
      this.stealReplay = null;
      if (this.cb.onKReplayEnd) this.cb.onKReplayEnd();
      if (this.cb.onHrReplayEnd) this.cb.onHrReplayEnd();
      if (this.cb.onStealReplayEnd) this.cb.onStealReplayEnd();
      this.stealArmed = false;
      this.stealInProgress = null;
      this.stealThrow = null;
      this.pickoffState = null;
      this.hasSwungThisPitch = false;
      this.cpuPlannedSwing = null;
      this.stadium.hideBall();
      this.stadium.clearAtBatPitchTrails();
      this.stadium.resetFielders();
      this.stadium.resetPitcherAndCatcherPose();
      this.stadium.stopBaseRunning();

      const m = this.getCurrentMatchup();
      if (syncVisuals) {
        this.stadium.syncMatchupVisuals({
          battingTeam: m.battingTeam,
          pitchingTeam: m.pitchingTeam,
          batter: m.batter,
          pitcher: m.pitcher,
          bases: this.bases
        });
      }

      this._syncStadiumScoreboard();

      if (this.isPlayerBatting()) {
        this.stadium.setCameraMode("batting");
        this.phase = "PRE_PITCH";
        // Give slightly more pre-pitch breath when a steal option is available so player can comfortably arm Steal!
        this.phaseTimer = this.mode === "derby" ? 0.65 : (this.getStealAvailability() ? 1.45 : 0.92);
      } else {
        this.stadium.setCameraMode("pitching");
        this.phase = "PITCH_SELECT";
        this.phaseTimer = 0;
        this.selectedPitchIdx = Math.min(this.selectedPitchIdx, m.pitcher.pitches.length - 1);
      }
      this.cb.onUIUpdate();
      this.cb.onPitchPlanUpdate();
    }

    // ==================== STEAL BASE & PICKOFF TACTICS ====================
    getStealAvailability() {
      if (this.mode === "derby") return null;
      const r1 = this.bases[0];
      const r2 = this.bases[1];
      const r3 = this.bases[2];

      // Steal of Home scenarios (whenever 3B is occupied — solo, 1st & 3rd double steal, 2nd & 3rd, or Bases Loaded!)
      if (r3) {
        const runners = [];
        if (r1) runners.push({ fromBase: 1, toBase: 2, runner: r1 });
        if (r2) runners.push({ fromBase: 2, toBase: 3, runner: r2 });
        runners.push({ fromBase: 3, toBase: 4, runner: r3 });
        const count = runners.length;
        const label =
          count === 3
            ? `滿壘三盜壘衝本壘!! (${r3.name} 速${r3.speed})`
            : count === 2
              ? `雙盜壘盜本壘!! (${r3.name} 速${r3.speed})`
              : `盜本壘!! (${r3.name} 速${r3.speed})`;
        return {
          canSteal: true,
          isStealHome: true,
          isDoubleSteal: count >= 2,
          leadFromBase: 3,
          leadToBase: 4,
          leadRunner: r3,
          runners,
          label
        };
      }

      if (r1 && r2 && !r3) {
        return {
          canSteal: true,
          isStealHome: false,
          isDoubleSteal: true,
          leadFromBase: 2,
          leadToBase: 3,
          leadRunner: r2,
          runners: [
            { fromBase: 1, toBase: 2, runner: r1 },
            { fromBase: 2, toBase: 3, runner: r2 }
          ],
          label: `雙盜壘!! (二→三 ${r2.name} 速${r2.speed})`
        };
      }
      if (r1 && !r2) {
        return {
          canSteal: true,
          isStealHome: false,
          isDoubleSteal: false,
          leadFromBase: 1,
          leadToBase: 2,
          leadRunner: r1,
          runners: [{ fromBase: 1, toBase: 2, runner: r1 }],
          label: `盜二壘 (${r1.name} 速${r1.speed})`
        };
      }
      if (r2 && !r3) {
        return {
          canSteal: true,
          isStealHome: false,
          isDoubleSteal: false,
          leadFromBase: 2,
          leadToBase: 3,
          leadRunner: r2,
          runners: [{ fromBase: 2, toBase: 3, runner: r2 }],
          label: `盜三壘 (${r2.name} 速${r2.speed})`
        };
      }
      return null;
    }

    getPickoffAvailability() {
      if (this.mode === "derby" || this.isPlayerBatting()) return null;
      if (this.phase !== "PITCH_SELECT") return null;
      if (this.bases[2]) {
        return { canPickoff: true, targetBaseKey: "3B", runner: this.bases[2], label: `牽制三壘 (${this.bases[2].name} 速${this.bases[2].speed})` };
      }
      if (this.bases[0]) {
        return { canPickoff: true, targetBaseKey: "1B", runner: this.bases[0], label: `牽制一壘 (${this.bases[0].name} 速${this.bases[0].speed})` };
      }
      if (this.bases[1]) {
        return { canPickoff: true, targetBaseKey: "2B", runner: this.bases[1], label: `牽制二壘 (${this.bases[1].name} 速${this.bases[1].speed})` };
      }
      return null;
    }

    toggleStealOrder() {
      if (!this.isPlayerBatting()) return;
      if (this.phase !== "PRE_PITCH" && this.phase !== "WINDUP") return;
      const avail = this.getStealAvailability();
      if (!avail) return;
      this.stealArmed = !this.stealArmed;
      this.audio.playUiClick(this.stealArmed ? 900 : 480);
      this.cb.onUIUpdate();
    }

    triggerPlayerPickoff() {
      const avail = this.getPickoffAvailability();
      if (!avail) return;
      this.lastCalledPitchCtx = null;
      const m = this.getCurrentMatchup();
      const geom = this.stadium.startPitcherPickoff(avail.targetBaseKey);
      const speedMps = 36;
      const dist = geom.startPos.distanceTo(geom.endPos);
      const duration = clamp(dist / speedMps, 0.36, 0.62);

      // Higher chance to pick off aggressive speedsters trying to get a huge lead!
      const isOut = Math.random() < (avail.runner.speed >= 88 && this.pickoffCaution === 0 ? 0.22 : 0.11);
      this.pickoffCaution = Math.min(4, this.pickoffCaution + 2);

      this.pickoffState = {
        startPos: geom.startPos,
        endPos: geom.endPos,
        targetBaseKey: avail.targetBaseKey,
        scoreCode: geom.scoreCode,
        runner: avail.runner,
        isOut,
        elapsed: 0,
        duration
      };

      this.audio.playPitchWhoosh(135);
      const baseLabel = avail.targetBaseKey === "3B" ? "三壘" : avail.targetBaseKey === "2B" ? "二壘" : "一壘";
      this.cb.showTelemetry(`牽制 ${geom.scoreCode}`, 132, `突襲牽制${baseLabel}！`, "v-strike");
      this.phase = "PICKOFF_PLAY";
      this.stadium.setBallPosition(geom.startPos, 0xfbbf24, true);
      this.cb.onUIUpdate();
    }

    _maybeLaunchStealOnRelease(m) {
      const avail = this.getStealAvailability();
      if (!avail) return;

      let shouldSteal = false;
      if (this.isPlayerBatting()) {
        shouldSteal = this.stealArmed;
      } else {
        // CPU smart steal AI: speedsters steal on breaking balls / favorable counts (including rare daring Steal Home!)
        const spd = avail.leadRunner.speed || 75;
        if (spd >= 83 && this.pickoffCaution <= 0 && this.outs < 2) {
          let prob =
            (spd - 80) * 0.016 +
            (this.currentPitch.pitchSpec.type !== "4SFB" ? 0.12 : -0.04) -
            (avail.isStealHome ? 0.22 : avail.leadToBase === 3 ? 0.1 : 0);
          if (avail.isStealHome && spd >= 90 && this.currentPitch.pitchSpec.type !== "4SFB") {
            prob = Math.max(prob, 0.14); // Elite speedster dares to Steal Home on a slow breaking pitch!
          }
          if (Math.random() < clamp(prob, avail.isStealHome ? 0.02 : 0.04, avail.isStealHome ? 0.18 : 0.36)) {
            shouldSteal = true;
          }
        }
        if (this.pickoffCaution > 0) this.pickoffCaution--;
      }

      if (!shouldSteal) return;

      this.stealArmed = false;
      this.stealInProgress = {
        ...avail,
        isPlayerOffense: this.isPlayerBatting()
      };

      // Launch 3D runners immediately upon pitcher's release!
      const runPlans = avail.runners.map((item) => ({
        startBase: item.fromBase,
        endBase: item.toBase,
        number: item.runner.number,
        speed: item.runner.speed || 85,
        style: "steal",
        overrideRate: 0.62 + ((item.runner.speed || 85) - 80) * 0.008,
        highlightRing: item.fromBase === avail.leadFromBase,
        delay: 0
      }));
      this.stadium.startBaseRunning(runPlans, m.battingTeam);

      if (!this.isPlayerBatting()) {
        this.audio.playUiClick(980);
        const warnTxt = avail.isStealHome ? `${avail.leadRunner.name} 狂奔盜本壘!!` : `${avail.leadRunner.name} 起跑盜壘!!`;
        this.cb.showTelemetry("⚠️ 盜壘警報!", this.currentPitch.velocityKmh, warnTxt, "v-out");
      }
    }

    _beginCatcherThrowdown(m, struckOutOnPitch = false) {
      const st = this.stealInProgress;
      const p = this.currentPitch;
      const isStealHome = !!st.isStealHome;
      const targetBaseKey = isStealHome ? "HOME" : st.leadToBase === 3 ? "3B" : "2B";
      const geom = this.stadium.startCatcherThrowdown(targetBaseKey);

      const relQ = typeof p.releaseQuality === "number" ? p.releaseQuality : 0.8;
      let successProb;
      if (isStealHome) {
        // Stealing Home is a daring, high-reward gamble: speed, breaking/low pitch, and 1st-and-3rd double steal distraction boost odds!
        successProb =
          0.34 +
          ((st.leadRunner.speed || 80) - 80) * 0.018 +
          (p.velocityKmh < 142 ? 0.16 : p.velocityKmh > 152 ? -0.13 : 0) +
          (p.pitchSpec.type !== "4SFB" ? 0.12 : -0.08) +
          (!p.isStrike ? 0.12 : 0) +
          (st.isDoubleSteal ? 0.1 : 0) -
          (relQ >= 0.9 ? 0.07 : 0);
        successProb = clamp(successProb, 0.14, 0.78);
      } else {
        successProb =
          0.54 +
          ((st.leadRunner.speed || 80) - 80) * 0.017 +
          (p.velocityKmh < 142 ? 0.16 : p.velocityKmh > 152 ? -0.14 : 0) +
          (p.pitchSpec.type !== "4SFB" ? 0.11 : -0.06) +
          (!p.isStrike ? 0.09 : 0) -
          (st.leadToBase === 3 ? 0.12 : 0) -
          (relQ >= 0.9 ? 0.08 : 0);
        successProb = clamp(successProb, 0.16, 0.92);
      }
      const isSafe = Math.random() < successProb;

      const speedMps = 39; // 140 km/h catcher pop-time laser throw!
      const dist = geom.startPos.distanceTo(geom.endPos);
      const duration = isStealHome ? 0.72 : clamp(dist / speedMps, 0.56, 0.88);

      // Sync runner arrival visually so SAFE slides cleanly FIRST and OUT gets tagged right in front of the bag/plate!
      this.stadium.baseRunStates.forEach((rs) => {
        const remain = Math.max(0.05, rs.endBase - rs.progress);
        const isLeadOut = !isSafe && rs.endBase === st.leadToBase;
        if (isLeadOut) {
          rs.isTaggedOut = true;
          if (isStealHome) rs.isTaggedOutAtHome = true;
          const stopRemain = Math.max(0.04, (rs.endBase - 0.12) - rs.progress);
          rs.basesPerSec = stopRemain / (duration * 1.06);
        } else {
          rs.basesPerSec = remain / (duration * 0.78);
        }
      });

      this.stealThrow = {
        startPos: geom.startPos,
        endPos: geom.endPos,
        targetBaseKey,
        scoreCode: geom.scoreCode,
        isStealHome,
        isSafe,
        struckOutOnPitch,
        elapsed: 0,
        duration
      };

      if (isStealHome) {
        this.audio.playGlovePop(true);
        this.cb.showTelemetry("本壘攻防 2U", p.velocityKmh, "捕手起身撲前觸殺!!", "v-perfect");
        this.stadium.setCameraMode("home_plate_cam");
      } else {
        this.audio.playPitchWhoosh(142);
        this.cb.showTelemetry(`捕手阻殺 ${geom.scoreCode}`, 140, `快傳${targetBaseKey === "3B" ? "三壘" : "二壘"}抓盜壘！`, "v-perfect");
      }
      this.phase = "STEAL_THROW";
      this.stadium.setBallPosition(geom.startPos, 0xfbbf24, true);
      this.cb.onUIUpdate();
    }

    _resolveStealThrowOutcome() {
      const m = this.getCurrentMatchup();
      const st = this.stealInProgress;
      const th = this.stealThrow;
      this.stealInProgress = null;
      this.stealThrow = null;

      // Apply strikeout first if batter also struck out on the pitch!
      if (th.struckOutOnPitch) {
        this.outs++;
        this.balls = 0;
        this.strikes = 0;
        this.batterStats[m.batter.id].ab++;
        this.batterStats[m.batter.id].k++;
        this.pitcherKs[m.pitcher.id] = (this.pitcherKs[m.pitcher.id] || 0) + 1;
        if (this.isPlayerBatting()) this.teamStats.awayK++;
        else this.teamStats.homeK++;
        this._advanceBatterIndex();
      }

      if (th.isSafe) {
        // SAFE!! Advance stealing runners from highest base downward (endBase === 4 scores a run!)
        let stealRuns = 0;
        const sorted = [...st.runners].sort((a, b) => b.fromBase - a.fromBase);
        sorted.forEach((item) => {
          this.bases[item.fromBase - 1] = null;
          if (item.toBase >= 4) {
            stealRuns++;
          } else {
            this.bases[item.toBase - 1] = item.runner;
          }
        });
        if (stealRuns > 0) {
          this._addRuns(stealRuns);
          this.stadium.launchFireworks();
        }

        this.audio.playCrowdRoar(th.isStealHome ? 1.0 : 0.7);
        this.vfx.triggerBurst(th.isStealHome ? "homerun" : "perfect", 0.5, 0.48);

        if (th.isStealHome) {
          this._syncStadiumScoreboard("STEAL HOME!!", `${st.leadRunner.name} 神技盜本壘得分!!`);
          const title = st.isDoubleSteal ? "雙盜壘盜本壘成功!!" : "盜本壘成功!! STEAL HOME!!";
          const sub = `${st.leadRunner.name}（速度 ${st.leadRunner.speed}）神技滑過本壘得分！`;
          this.cb.showCallout(sub, title, `不可思議的盜本壘！球隊攻下 +1 分！`, "type-hr", 2.6);
        } else {
          const title = st.isDoubleSteal ? "雙盜壘成功!!" : "STEAL SAFE!!";
          const sub = th.struckOutOnPitch
            ? `打者三振出局，但 ${st.leadRunner.name} 盜壘成功！`
            : `${st.leadRunner.name}（速度 ${st.leadRunner.speed}）滑壘成功！`;
          this.cb.showCallout(sub, title, `捕手 ${th.scoreCode} 阻殺不及！成功進佔${st.leadToBase === 3 ? "三壘" : "二壘"}`, "type-hit", 2.0);
        }
      } else {
        // OUT!! Caught Stealing (at 2B, 3B, or tagged out at Home Plate!)
        this.outs++;
        this.bases[st.leadFromBase - 1] = null;
        // On double/triple steal when lead runner is out, trailing runners still advance safely if < 3 outs!
        if (st.isDoubleSteal && this.outs < 3) {
          const trailing = st.runners.filter((item) => item.fromBase !== st.leadFromBase).sort((a, b) => b.fromBase - a.fromBase);
          trailing.forEach((item) => {
            if (this.bases[item.fromBase - 1] === item.runner) {
              this.bases[item.fromBase - 1] = null;
              this.bases[item.toBase - 1] = item.runner;
            }
          });
        }
        this.audio.playStrikeoutSound();
        this.vfx.triggerBurst("strikeout", 0.5, 0.48);
        this.stadium.stopTaggedOutRunners();
        if (th.isStealHome) {
          this._syncStadiumScoreboard("OUT AT HOME!!", `2U 捕手本壘觸殺 ${st.leadRunner.name}!!`);
          const title = th.struckOutOnPitch ? "三振＋本壘觸殺雙殺!!" : "本壘觸殺 OUT!! (2U)";
          const sub = `捕手在本壘前精準觸殺 ${st.leadRunner.name}！`;
          this.cb.showCallout(sub, title, "盜本壘失敗出局！", "type-k", 2.0);
        } else {
          this._syncStadiumScoreboard("CAUGHT STEALING!!", `${th.scoreCode} 捕手雷射肩阻殺 ${st.leadRunner.name}!!`);
          const title = th.struckOutOnPitch ? "三振阻殺雙殺!!" : `盜壘阻殺 OUT! (${th.scoreCode})`;
          const sub = th.struckOutOnPitch
            ? "Strike 'Em Out, Throw 'Em Out!! 精彩雙殺！"
            : `捕手雷射肩 ${th.scoreCode} 觸殺 ${st.leadRunner.name}！`;
          this.cb.showCallout(sub, title, "盜壘失敗出局！", "type-k", 1.9);
        }
      }

      // Launch 3-Angle Multi-Camera Broadcast Steal Replay!
      this._startStealReplay({ matchup: m, steal: st, throwData: th });
    }

    _startStealReplay({ matchup, steal, throwData }) {
      this.stealReplay = {
        matchup,
        steal,
        throwData,
        stage: "steal_catcher", // "steal_catcher" -> "steal_tag" -> "steal_verdict"
        stageElapsed: 0,
        durations: {
          steal_catcher: 1.52,
          steal_tag: 1.88,
          steal_verdict: throwData.isStealHome && throwData.isSafe ? 2.05 : 1.55
        },
        popTriggered: false,
        fireworksTriggered: false
      };
      this.phase = "STEAL_REPLAY";
      this._enterStealReplayStage("steal_catcher", false);
      if (this.cb.onStealReplayStart) this.cb.onStealReplayStart(this.stealReplay);
      this.cb.onUIUpdate();
    }

    _getStealReplayTiming() {
      const sr = this.stealReplay;
      if (!sr) return { totalDur: 1, totalElapsed: 0 };
      const d1 = sr.durations.steal_catcher;
      const d2 = sr.durations.steal_tag;
      const d3 = sr.durations.steal_verdict;
      const totalDur = d1 + d2 + d3;
      const offset = sr.stage === "steal_catcher" ? 0 : sr.stage === "steal_tag" ? d1 : d1 + d2;
      return { totalDur, totalElapsed: offset + sr.stageElapsed };
    }

    _enterStealReplayStage(stage, triggerCutFlash = true) {
      const sr = this.stealReplay;
      if (!sr) return;
      sr.stage = stage;
      sr.stageElapsed = 0;
      sr.popTriggered = false;
      sr.fireworksTriggered = false;

      const stageDur = sr.durations[stage] || 1.6;
      const th = sr.throwData;
      this.stadium.prepareSlowMoStealReplay({
        stage,
        steal: sr.steal,
        throwData: th,
        battingTeam: sr.matchup.battingTeam,
        stageDur
      });

      if (stage === "steal_catcher") {
        this.stadium.setBallPosition(th.startPos, 0xfbbf24, true);
        this.stadium.setCameraMode("steal_replay_catcher", new THREE.Vector3(th.endPos.x, th.endPos.y, th.endPos.z));
      } else if (stage === "steal_tag") {
        const mid = new THREE.Vector3().lerpVectors(th.startPos, th.endPos, 0.42);
        mid.y += th.isStealHome ? 0 : 1.1;
        this.stadium.setBallPosition(mid, 0xfbbf24, true);
        this.stadium.setCameraMode("steal_replay_tag", { x: th.endPos.x, y: th.endPos.y, z: th.endPos.z, w: 0 });
      } else {
        this.stadium.hideBall();
        if (th.isSafe && th.isStealHome) {
          this.stadium.setCameraMode("home_plate_cam");
          this.stadium.launchFireworks();
          this.audio.playCrowdRoar(0.95);
        } else {
          this.stadium.setCameraMode("steal_replay_verdict", { x: th.endPos.x, y: th.endPos.y, z: th.endPos.z, w: 0 });
          if (th.isSafe) this.audio.playCrowdRoar(0.65);
        }
      }

      if (this.cb.onStealReplayUpdate) {
        const tm = this._getStealReplayTiming();
        this.cb.onStealReplayUpdate(sr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), triggerCutFlash);
      }
    }

    jumpStealReplayStage(stage) {
      if (this.phase !== "STEAL_REPLAY" || !this.stealReplay) return false;
      if (!["steal_catcher", "steal_tag", "steal_verdict"].includes(stage)) return false;
      this.audio.playUiClick(780);
      this._enterStealReplayStage(stage, true);
      return true;
    }

    skipStealReplay() {
      if (this.phase !== "STEAL_REPLAY" || !this.stealReplay) return false;
      this.audio.playUiClick(740);
      this._finishStealReplay();
      return true;
    }

    _finishStealReplay() {
      this.stealReplay = null;
      if (this.cb.onStealReplayEnd) this.cb.onStealReplayEnd();
      this.stadium.hideBall();
      this.stadium.stopBaseRunning();
      if (!this._checkHalfInningOrGameOver()) {
        this.prepareNextPitch(true);
      }
    }

    // ==================== ABS ELECTRONIC STRIKE ZONE CHALLENGE ====================
    _recordAtBatPitch(pitch, resultLabel, resultType) {
      if (!pitch || this.mode === "derby") return;
      this.atBatPitches.push({
        pitchNum: this.atBatPitches.length + 1,
        pitchType: pitch.pitchSpec.type,
        pitchName: pitch.pitchSpec.name,
        velocityKmh: pitch.velocityKmh,
        color: pitch.color,
        start: { x: pitch.start.x, y: pitch.start.y, z: pitch.start.z },
        plate: { x: pitch.plate.x, y: pitch.plate.y, z: 0 },
        breakX: pitch.breakX,
        breakY: pitch.breakY,
        resultLabel,
        resultType
      });
    }

    _captureMatchSnapshot() {
      return {
        inning: this.inning,
        isTop: this.isTop,
        awayScore: this.awayScore,
        homeScore: this.homeScore,
        balls: this.balls,
        strikes: this.strikes,
        outs: this.outs,
        bases: [...this.bases],
        awayBatterIdx: this.awayBatterIdx,
        homeBatterIdx: this.homeBatterIdx,
        batterStats: JSON.parse(JSON.stringify(this.batterStats)),
        pitcherKs: { ...this.pitcherKs },
        atBatPitches: JSON.parse(JSON.stringify(this.atBatPitches)),
        teamStats: { ...this.teamStats }
      };
    }

    _restoreMatchSnapshot(snap) {
      this.inning = snap.inning;
      this.isTop = snap.isTop;
      this.awayScore = snap.awayScore;
      this.homeScore = snap.homeScore;
      this.balls = snap.balls;
      this.strikes = snap.strikes;
      this.outs = snap.outs;
      this.bases = [...snap.bases];
      this.awayBatterIdx = snap.awayBatterIdx;
      this.homeBatterIdx = snap.homeBatterIdx;
      this.batterStats = JSON.parse(JSON.stringify(snap.batterStats));
      this.pitcherKs = { ...(snap.pitcherKs || {}) };
      this.atBatPitches = JSON.parse(JSON.stringify(snap.atBatPitches || []));
      this.teamStats = { ...snap.teamStats };
    }

    // Check if the player can challenge the immediately preceding called ball/strike
    getAbsChallengeAvailability() {
      if (this.mode === "derby" || !this.lastCalledPitchCtx) return null;
      const ctx = this.lastCalledPitchCtx;
      if (ctx.alreadyChallenged) return null;
      if (this.absChallenges.away <= 0) return null;

      // Allowed during RESULT_HOLD, K_REPLAY (looking Strike 3!), AND during PITCH_SELECT right before pitcher starts next pitch!
      const inWindow =
        this.phase === "RESULT_HOLD" ||
        this.phase === "K_REPLAY" ||
        (!ctx.wasPlayerBatting && this.phase === "PITCH_SELECT");
      if (!inWindow) return null;

      // Player challenges when a called pitch went AGAINST them (Strike while batting, Ball while pitching)
      const isPlayerBat = ctx.wasPlayerBatting;
      const calledStrike = ctx.umpireCalledStrike;
      const unfavorable = (isPlayerBat && calledStrike) || (!isPlayerBat && !calledStrike);
      if (!unfavorable) return null;

      const timeLeft = this.phase === "K_REPLAY" && this.kReplay
        ? this._getKReplayRemainingTime()
        : this.phaseTimer;

      return {
        canChallenge: true,
        isPitcherChallenge: !isPlayerBat,
        remaining: this.absChallenges.away,
        calledText: calledStrike ? "好球 STRIKE" : "壞球 BALL",
        isBorderline: ctx.pitch.isBorderline,
        inPitchSelect: this.phase === "PITCH_SELECT",
        timeLeft: Math.max(0, timeLeft)
      };
    }

    triggerAbsChallenge(challengerSide = "away") {
      if (!this.lastCalledPitchCtx) return false;
      const ctx = this.lastCalledPitchCtx;
      const validPhase =
        this.phase === "RESULT_HOLD" ||
        this.phase === "K_REPLAY" ||
        (challengerSide === "away" && !ctx.wasPlayerBatting && this.phase === "PITCH_SELECT");
      if (!validPhase) return false;
      if (ctx.alreadyChallenged) return false;
      if ((this.absChallenges[challengerSide] || 0) <= 0) return false;

      if (this.kReplay) {
        this.kReplay = null;
        if (this.cb.onKReplayEnd) this.cb.onKReplayEnd();
      }

      ctx.alreadyChallenged = true;
      const overturned = ctx.umpireCalledStrike !== ctx.trueIsStrike;
      if (!overturned) {
        this.absChallenges[challengerSide] = Math.max(0, this.absChallenges[challengerSide] - 1);
      }

      const challengerTeam = challengerSide === "away" ? this.awayTeam : this.homeTeam;
      const isPitcherSide = (challengerSide === "away" && !ctx.wasPlayerBatting) || (challengerSide === "home" && ctx.wasPlayerBatting);
      this.absReview = {
        challengerSide,
        challengerRoleLabel: isPitcherSide ? "投手／捕手" : "打者",
        challengerTeamName: challengerTeam.name,
        batter: ctx.matchup.batter,
        pitcher: ctx.matchup.pitcher,
        remainingAfter: this.absChallenges[challengerSide],
        pitch: ctx.pitch,
        umpireCalledStrike: ctx.umpireCalledStrike,
        trueIsStrike: ctx.trueIsStrike,
        overturned,
        absMarginCm: ctx.pitch.absMarginCm,
        elapsed: 0,
        verdictPlayed: false,
        duration: 3.1
      };

      this.phase = "ABS_REVIEW";
      this.stadium.stopBaseRunning();
      this.stadium.clearAtBatPitchTrails();
      this.stadium.resetPitcherAndCatcherPose();
      this.stadium.hideBall();
      this.stadium.startAbsTapMotion(isPitcherSide);
      this.audio.playAbsChallengeStart();
      if (this.cb.onAbsStart) this.cb.onAbsStart(this.absReview);
      this.cb.onUIUpdate();
      return true;
    }

    _finishAbsReview() {
      const rev = this.absReview;
      const ctx = this.lastCalledPitchCtx;
      this.absReview = null;
      if (this.cb.onAbsEnd) this.cb.onAbsEnd();

      if (rev && rev.overturned && ctx) {
        // Roll back exact state before the missed call & re-apply the TRUE ABS verdict!
        this._restoreMatchSnapshot(ctx.snapshot);
        this.stadium.syncMatchupVisuals({
          battingTeam: ctx.matchup.battingTeam,
          pitchingTeam: ctx.matchup.pitchingTeam,
          batter: ctx.matchup.batter,
          pitcher: ctx.matchup.pitcher,
          bases: this.bases
        });
        this._applyCalledPitchVerdict(ctx.matchup, ctx.pitch, ctx.trueIsStrike, true);
        return;
      }

      // Upheld -> continue cleanly to next pitch / half-inning check
      this.lastCalledPitchCtx = null;
      if (!this._checkHalfInningOrGameOver()) {
        this.prepareNextPitch(true);
      }
    }

    _applyCalledPitchVerdict(m, p, calledStrike, fromAbsOverturn = false) {
      const prefix = fromAbsOverturn ? "ABS 改判" : "";
      if (calledStrike) {
        this.strikes++;
        this.cb.showTelemetry(p.pitchSpec.name, p.velocityKmh, fromAbsOverturn ? "ABS 改判好球!" : "好球 STRIKE", fromAbsOverturn ? "v-perfect" : "v-strike");
        if (this.stealInProgress && !fromAbsOverturn) {
          if (this.strikes >= 3 && this.outs >= 2) {
            this.stealInProgress = null;
            this._recordStrikeout(m, "站著不動遭三振！（三出局）", true);
            return;
          }
          if (this.strikes < 3) this._recordAtBatPitch(p, "好球", "strike");
          this._beginCatcherThrowdown(m, this.strikes >= 3);
          return;
        }
        if (this.strikes >= 3) {
          this._recordStrikeout(m, fromAbsOverturn ? "ABS 改判三振出局!!" : "站著不動遭三振！", true, fromAbsOverturn);
          return;
        }
        this._recordAtBatPitch(p, fromAbsOverturn ? "ABS改判好球" : "好球", "strike");
        if (fromAbsOverturn) {
          this.cb.showCallout("ABS 電子好球帶改判", "改判好球 STRIKE!", `目前球數 ${this.balls} 壞 ${this.strikes} 好`, "type-k", 1.55);
        }
      } else {
        this.balls++;
        this.cb.showTelemetry(p.pitchSpec.name, p.velocityKmh, fromAbsOverturn ? "ABS 改判壞球!" : "壞球 BALL", "v-ball");
        if (this.balls >= 4) {
          this.stealInProgress = null;
          this._recordWalk(m, fromAbsOverturn ? "ABS 改判四壞球保送!!" : "四壞球保送");
          return;
        }
        this._recordAtBatPitch(p, fromAbsOverturn ? "ABS改判壞球" : "壞球", "ball");
        if (this.stealInProgress && !fromAbsOverturn) {
          this._beginCatcherThrowdown(m, false);
          return;
        }
        if (fromAbsOverturn) {
          this.cb.showCallout("ABS 電子好球帶改判", "改判壞球 BALL!", `目前球數 ${this.balls} 壞 ${this.strikes} 好`, "type-hit", 1.55);
        }
      }

      this._syncStadiumScoreboard();
      this.phase = "RESULT_HOLD";
      // Give generous challenge reaction window when player can challenge a borderline called pitch!
      const canPlayerChallenge = !fromAbsOverturn && !!this.getAbsChallengeAvailability();
      this.phaseTimer = fromAbsOverturn ? 1.55 : (canPlayerChallenge ? (p.isBorderline ? 2.85 : 1.75) : 0.95);
      this.cb.onUIUpdate();

      // Occasionally CPU also challenges a blatant missed call against itself!
      if (!fromAbsOverturn && this.lastCalledPitchCtx && this.absChallenges.home > 0) {
        const cpuHurt = (!this.isPlayerBatting() && calledStrike) || (this.isPlayerBatting() && !calledStrike);
        if (cpuHurt && p.wasMissedCall && Math.random() < 0.55) {
          this.lastCalledPitchCtx.cpuAutoChallengeAt = 0.65;
        }
      }
    }

    // Triggered by player clicking SWING or pressing Space while batting
    triggerPlayerSwing() {
      if (!this.isPlayerBatting()) return;
      if (this.phase !== "PITCH_FLIGHT" || this.hasSwungThisPitch || !this.currentPitch) return;

      this.hasSwungThisPitch = true;
      const m = this.getCurrentMatchup();
      const timingDelta = this.currentPitch.elapsed - this.currentPitch.flightDuration;

      // Auto-aim gently locks onto plate location with slight skill variance
      const cursorX = this.autoAim ? this.currentPitch.plateNorm.nx * 0.94 : this.batterCursor.x;
      const cursorY = this.autoAim ? this.currentPitch.plateNorm.ny * 0.94 - (this.swingMode === "power" ? 0.14 : 0.04) : this.batterCursor.y;

      const result = evaluateSwing({
        pitch: this.currentPitch,
        timingDeltaSec: timingDelta,
        cursorNormX: cursorX,
        cursorNormY: cursorY,
        batter: m.batter,
        pitcher: m.pitcher,
        swingMode: this.swingMode,
        tuning: this.tuning
      });

      if (this.tuning.showTimingMeter && this.cb.onSwingFeedback) {
        this.cb.onSwingFeedback(result);
      }

      this._handleSwingResolution(result, m, true);
    }

    // Triggered by player clicking PITCH or pressing Space while pitching
    triggerPlayerPitchAction() {
      if (this.isPlayerBatting()) return;
      const m = this.getCurrentMatchup();

      if (this.phase === "PITCH_SELECT") {
        // Committing to throw the next pitch closes the previous pitch's ABS challenge window
        this.lastCalledPitchCtx = null;
        // Begin shrinking release accuracy ring!
        this.phase = "PITCH_TIMING";
        this.releaseMeter = { active: true, progress: 0, duration: 0.78, lockedQuality: 0.6 };
        this.audio.playUiClick(580);
        this.cb.onUIUpdate();
      } else if (this.phase === "PITCH_TIMING") {
        // Lock release accuracy: sweet spot is at progress = 0.82
        const diff = Math.abs(this.releaseMeter.progress - 0.82);
        let quality = clamp(1 - diff / 0.36, 0.2, 1.0);
        let releaseText = "GOOD RELEASE";
        if (diff <= 0.065) {
          quality = 1.0;
          releaseText = "PERFECT RELEASE!!";
          this.vfx.triggerBurst("perfect", 0.5, 0.52);
          this.audio.playUiClick(980);
        } else if (diff > 0.22) {
          quality = 0.25;
          releaseText = "控球失投!";
          this.audio.playUiClick(300);
        } else {
          this.audio.playUiClick(740);
        }
        this.releaseMeter.active = false;
        this.releaseMeter.lockedQuality = quality;
        this._launchPitchFromCurrentPlan(m, quality, releaseText);
      }
    }

    _launchPitchFromCurrentPlan(m, releaseQuality, releaseText) {
      const pitchSpec = m.pitcher.pitches[this.selectedPitchIdx] || m.pitcher.pitches[0];
      // Remember: from behind pitcher looking +Z, screen X is inverted vs world X!
      const worldTargetX = -this.pitchTargetScreen.x;
      const worldTargetY = this.pitchTargetScreen.y;

      this.currentPitch = createPitchFlight({
        pitcher: m.pitcher,
        pitchSpec,
        targetNormX: worldTargetX,
        targetNormY: worldTargetY,
        releaseQuality,
        staminaRatio: m.staminaRatio,
        tuning: this.tuning
      });
      this.currentPitch.releaseText = releaseText;

      this.pitchCounts.away[this.awayPitcherIdx]++;
      this.stadium.startPitchMotion(m.pitcher.throws);
      this.phase = "WINDUP";
      this.phaseTimer = 0.34;
      this.cb.onUIUpdate();
    }

    _startCpuPitch() {
      const m = this.getCurrentMatchup();
      const pitches = m.pitcher.pitches;
      let pitchSpec;
      let targetX;
      let targetY;

      if (this.mode === "derby") {
        // Home Run Derby serves juicy hittable fastballs near the zone!
        pitchSpec = pitches[0];
        targetX = (Math.random() - 0.5) * 0.85;
        targetY = (Math.random() - 0.5) * 0.7;
      } else {
        // Smart CPBL pitcher AI adapts to count
        const aheadInCount = this.strikes === 2;
        pitchSpec = pitches[Math.floor(Math.random() * pitches.length)];
        if (aheadInCount && Math.random() < 0.48) {
          // Throw chase breaking pitch near/outside edge
          targetX = (Math.random() > 0.5 ? 1 : -1) * (0.78 + Math.random() * 0.5);
          targetY = -0.75 - Math.random() * 0.45;
        } else if (this.balls >= 3) {
          // Challenge the strike zone
          targetX = (Math.random() - 0.5) * 1.15;
          targetY = (Math.random() - 0.5) * 1.05;
        } else {
          targetX = (Math.random() - 0.5) * 1.75;
          targetY = (Math.random() - 0.5) * 1.65;
        }
      }

      this.currentPitch = createPitchFlight({
        pitcher: m.pitcher,
        pitchSpec,
        targetNormX: targetX,
        targetNormY: targetY,
        releaseQuality: this.mode === "derby" ? 0.92 : 0.78 + Math.random() * 0.2,
        staminaRatio: m.staminaRatio,
        tuning: this.tuning
      });

      this.pitchCounts.home[this.homePitcherIdx]++;
      this.stadium.startPitchMotion(m.pitcher.throws);
      this.phase = "WINDUP";
      this.phaseTimer = 0.36;
      this.cb.onUIUpdate();
    }

    _planCpuBatterDecision(m) {
      const p = this.currentPitch;
      const eyeSkill = m.batter.eye / 100;
      const contactSkill = m.batter.contact / 100;
      const distFromCenter = Math.hypot(p.plateNorm.nx, p.plateNorm.ny);
      const relQ = typeof p.releaseQuality === "number" ? p.releaseQuality : 0.8;

      // Pitch sequencing / speed-change deception (tunneling fastball <-> offspeed/breaking)
      let deceptionBonus = 0;
      if (this.lastAtBatPitch) {
        const speedDiff = Math.abs(p.velocityKmh - this.lastAtBatPitch.velocityKmh);
        const typeChanged = p.pitchSpec.type !== this.lastAtBatPitch.type;
        if (typeChanged) {
          this.samePitchStreak = 0;
          deceptionBonus = clamp(0.02 + speedDiff * 0.0022, 0.02, 0.068);
        } else {
          this.samePitchStreak++;
          deceptionBonus = this.samePitchStreak >= 2 ? -0.022 : 0;
        }
      }
      this.lastAtBatPitch = { type: p.pitchSpec.type, velocityKmh: p.velocityKmh };

      // CPU Difficulty multiplier (easy = easier strikeouts/outs, normal = authentic CPBL, hard = slugger danger)
      const diffMode = (this.tuning && this.tuning.cpuDifficulty) || "normal";
      const diffErrMult = diffMode === "easy" ? 1.32 : diffMode === "hard" ? 0.78 : 1.0;

      let swingProb;
      if (p.isStrike) {
        // Batters occasionally take well-placed painted corners early in the count!
        const cornerFreeze = distFromCenter > 0.78 && this.strikes < 2 ? 0.16 : 0;
        swingProb = clamp(
          0.58 - cornerFreeze + (this.strikes === 2 ? 0.34 : 0) - (this.balls === 3 && this.strikes === 0 ? 0.38 : 0),
          0.18,
          0.92
        );
      } else {
        // Tempting breaking balls near the zone edges draw realistic swings-and-misses (especially at 2 strikes!)
        const breakingBait = p.pitchSpec.type !== "4SFB" ? 0.14 : 0;
        const releaseBait = relQ >= 0.85 ? 0.1 : 0;
        swingProb = clamp(
          0.42 + breakingBait + releaseBait - (distFromCenter - 1.05) * 0.58 - (eyeSkill - 0.8) * 0.45 + (this.strikes === 2 ? 0.24 : 0),
          0.05,
          0.66
        );
      }

      if (Math.random() < swingProb) {
        // Realistic timing & cursor errors that genuinely reward corner painting, PERFECT release, S-grade pitches, & speed changes!
        const edgeDifficulty = clamp((distFromCenter - 0.3) * 0.055, 0, 0.068);
        const releaseDifficulty = (relQ - 0.45) * 0.065; // Mistake pitch (<0.45) makes CPU lock in!
        const pitchGradeBonus = p.pitchSpec.grade === "S" ? 0.028 : p.pitchSpec.grade === "A" ? 0.015 : 0;
        const veloBonus = clamp((p.velocityKmh - 144) * 0.0022, -0.01, 0.032);
        const outOfZonePenalty = p.isStrike ? 0 : 0.052;

        const baseTimingErr =
          (0.118 - contactSkill * 0.042 + edgeDifficulty + releaseDifficulty + pitchGradeBonus + veloBonus + outOfZonePenalty + deceptionBonus) *
          diffErrMult;
        const timingErr = clamp(baseTimingErr, 0.045, 0.22);
        const timingOffset = (Math.random() - 0.5) * 2 * timingErr;

        const cursorSpread =
          (0.92 - contactSkill * 0.34 + edgeDifficulty * 4.2 + releaseDifficulty * 3.8 + (p.isStrike ? 0 : 0.38) + (p.pitchSpec.type !== "4SFB" ? 0.18 : 0)) *
          diffErrMult;

        this.cpuPlannedSwing = {
          triggerAt: p.flightDuration + timingOffset,
          timingOffset,
          cursorX: p.plateNorm.nx + (Math.random() - 0.5) * 2 * cursorSpread,
          cursorY: p.plateNorm.ny + (Math.random() - 0.5) * 2 * cursorSpread
        };
      } else {
        this.cpuPlannedSwing = null;
      }
    }

    _handleSwingResolution(result, m, isPlayer) {
      this.currentSwing = result;
      const isHR = result.contact && result.batted && result.batted.outcome === "HR";
      this.stadium.startSwingMotion(m.batter.bats, this.swingMode === "power", isHR);

      if (!result.contact) {
        this.audio.playSwingWhoosh();
        this.cb.showTelemetry(this.currentPitch.pitchSpec.name, this.currentPitch.velocityKmh, result.verdict, "v-strike");
        // Let ball finish traveling into catcher's glove
        return;
      }

      // Ball contacted!
      this.audio.playBatCrack(result.contactQuality, isHR);
      this.cb.flashContactPoint(this.currentPitch.plateNorm, this.isPlayerBatting());

      if (isHR) {
        this.hrSlowMoTimer = 0.44; // Cinematic slow-mo off the barrel on Home Runs!
        this.vfx.triggerBurst("homerun", 0.5, 0.5);
        this.stadium.launchFireworks();
        this._syncStadiumScoreboard("HOME RUN!!", `#${m.batter.number} ${m.batter.name} ・ ${result.exitVeloKmh} km/h ・ ${result.batted.carryDistance} m`);
      } else if (result.contactQuality >= 0.8) {
        this.vfx.triggerBurst("perfect", 0.5, 0.52);
      } else {
        this.vfx.triggerBurst("contact", 0.5, 0.52);
      }

      this.cb.showTelemetry(
        `${result.verdict} ・ ${result.timingLabel}`,
        result.exitVeloKmh,
        `仰角 ${result.launchAngleDeg}°`,
        result.isFoul ? "v-out" : result.contactQuality >= 0.8 ? "v-perfect" : "v-strike"
      );

      this.phase = "BALL_IN_PLAY";
      this.phaseTimer = 0;
      // Compute realistic defensive intercept time & position so fielders catch flyouts in mid-air
      // and sprint across to field/scoop rolling groundballs cleanly on the infield/outfield arc!
      const b = result.batted;
      const isGroundBall = result.launchAngleDeg <= 10;
      let interceptTime = b.displayDuration;
      b.infieldDiveMiss = null;

      const findTimeAtDist = (targetDist) => {
        if (!b.samples || b.samples.length === 0) return b.displayDuration;
        for (let i = 0; i < b.samples.length; i++) {
          const s = b.samples[i];
          if (Math.hypot(s.x, s.z) >= targetDist) return s.t;
        }
        return b.samples[b.samples.length - 1].t;
      };

      if (b.outcome === "OUT") {
        if (isGroundBall) {
          // Let rolling groundballs genuinely travel to the infielders' fielding arc (~27.5m) so you clearly watch the defender charge & scoop!
          const arcTime = findTimeAtDist(27.5);
          interceptTime = clamp(Math.max(b.firstBounceTime + 0.36, arcTime), 0.86, Math.min(1.68, b.displayDuration));
        } else {
          interceptTime = clamp(b.firstBounceTime, 0.85, b.displayDuration);
        }
      } else if (b.outcome === "1B" || b.outcome === "2B" || b.outcome === "3B") {
        if (isGroundBall && b.outcome === "1B") {
          // Groundball single shoots past a diving infielder and rolls onto the outfield grass (~52m) where LF/CF/RF charges in to scoop!
          const passTime = findTimeAtDist(28.5);
          const ofTime = findTimeAtDist(52.0);
          interceptTime = clamp(Math.max(b.firstBounceTime + 0.72, ofTime), 1.38, b.displayDuration);
          if (passTime < interceptTime - 0.22) {
            const passPt = b.positionAtTime(passTime);
            let bestInf = -1;
            let bestD = Infinity;
            for (let idx = 0; idx < 4; idx++) {
              const home = this.stadium.fielders[idx].home;
              const d = Math.hypot(passPt.x - home.x, passPt.z - home.z);
              if (d < bestD) { bestD = d; bestInf = idx; }
            }
            if (bestInf >= 0 && bestD <= 11.2) {
              b.infieldDiveMiss = {
                triggered: false,
                triggerTime: Math.max(0.18, passTime - 0.14),
                infielderIdx: bestInf,
                ballPos: passPt
              };
            }
          }
        } else {
          interceptTime = clamp(b.firstBounceTime + 0.58, 1.12, b.displayDuration);
        }
      }
      b.interceptTime = interceptTime;
      const icPos = b.positionAtTime(interceptTime);
      b.interceptPos = { x: icPos.x, y: Math.max(0.08, icPos.y), z: icPos.z };

      if (b.outcome !== "FOUL") {
        const allowPitcherPreCover = b.outcome === "OUT" && isGroundBall;
        this.stadium.sendFielderToward(b.interceptPos, b.interceptTime, allowPitcherPreCover, isGroundBall);
      } else {
        this.stadium.sendFielderToward(null);
      }
      if (b.outcome === "FOUL" && this.stealInProgress) {
        // Foul ball halts any in-progress steal/steal-home and returns runners cleanly to their bags
        this.stealInProgress = null;
        this.stadium.restoreLeadOffRunners(this.bases);
      } else {
        this._launchBaseRunningForPlay(m, b);
      }
      this.cb.onUIUpdate();
    }

    _beginDefensiveThrow() {
      const m = this.getCurrentMatchup();
      const sw = this.currentSwing;
      const b = sw.batted;

      // Home Runs, Fouls, and Home Run Derby skip defensive throwing
      if (this.mode === "derby" || b.outcome === "HR" || b.outcome === "FOUL") {
        this._resolveBattedBallOutcome();
        return;
      }

      const plan = this._buildProDefensivePlan(sw, b, m);
      this.throwPlan = plan;

      const step0 = plan.steps && plan.steps[0];
      const isGroundScoop = !!(sw.launchAngleDeg <= 10 || (b.interceptPos && b.interceptPos.y <= 0.95));
      const fRig = step0 ? this.stadium.getRigByRoleIdx(step0.fromRole) : null;
      const rangeDist = (fRig && fRig.home)
        ? Math.hypot(fRig.root.position.x - fRig.home.x, fRig.root.position.z - fRig.home.z)
        : 0;

      let scoopStyle = "fly_catch";
      let scoopDur = 0.18;
      if (isGroundScoop) {
        if (b.outcome === "OUT" && rangeDist >= 11.2 && step0 && typeof step0.fromRole === "number" && step0.fromRole <= 3) {
          scoopStyle = "dive";
          scoopDur = 0.42;
        } else if (rangeDist >= 6.4) {
          scoopStyle = "backhand";
          scoopDur = 0.32;
        } else {
          scoopStyle = "routine";
          scoopDur = 0.28;
        }
      }

      // Synchronize every 3D runner's speed with scoop + defensive throw so SAFE runners ALWAYS slide in BEFORE
      // the ball reaches the glove, and OUT runners ALWAYS get beat by the throw & tagged out short of the bag!
      this._syncRunnersToDefensiveThrow(plan, b, scoopDur);
      this.audio.playGlovePop(false); // Defender fields the ball cleanly into leather glove!

      if (step0) {
        this.stadium.startFieldingScoop({
          roleIdx: step0.fromRole,
          style: scoopStyle,
          ballPos: b.interceptPos,
          targetPos: step0.endPos,
          duration: scoopDur
        });
        if (scoopStyle === "dive") {
          this.cb.showTelemetry("🔥 美技飛撲!!", sw.exitVeloKmh, "守備員橫向飛撲攔截滾地球！", "v-perfect");
        } else if (isGroundScoop && b.outcome === "OUT" && typeof step0.fromRole === "number") {
          const fMeta = this.stadium.getFielderMeta(step0.fromRole);
          if (fMeta) {
            this.cb.showTelemetry(
              `守備 ${fMeta.label}`,
              sw.exitVeloKmh,
              scoopStyle === "backhand" ? "滑步伸手套撈起滾地球！" : "低姿正面穩穩接住滾地球！",
              "v-strike"
            );
          }
        }
        this.fieldingScoop = {
          roleIdx: step0.fromRole,
          style: scoopStyle,
          isGroundScoop,
          duration: scoopDur,
          elapsed: 0
        };
        this.phase = "FIELDING_SCOOP";
        this.phaseTimer = 0;
        this.cb.onUIUpdate();
      } else {
        this._startThrowStep(0);
      }
    }

    // Authentic CPBL/MLB pro defensive decision tree:
    // - 6-4-3 / 4-6-3 / 5-4-3 / 5-2-3 Double Plays (2-step infield relay!)
    // - 3U Unassisted 1B bag touch
    // - 2-out shortest Force Out at 2B (6-4 / 4-6)
    // - Outfield Cut-Off / Relay Man (SS for LF/CF, 2B for RF) on deep throws > 72m!
    // - Real Outfield Assists / Plays at the Plate & 2B/3B (9-2, 8-6-2, 7-4, 9-5) when throw beats a slow/aggressive runner!
    // - Relaxed easy toss back to pitcher/infielder on routine flyouts with no tag-up!
    _buildProDefensivePlan(sw, b, m) {
      const ic = new THREE.Vector3(b.interceptPos.x, 1.5, b.interceptPos.z);
      const fielder = this.stadium.getClosestFielderInfo(b.interceptPos, true);
      const fIdx = fielder.idx; // 0:1B(3), 1:2B(4), 2:SS(6), 3:3B(5), 4:LF(7), 5:CF(8), 6:RF(9)
      const fScore = fielder.scoreNum;

      const makeThrow = (fromRole, startPos, toRole, endPos, speedMps, label, trailColor = 0x38bdf8) => {
        const dist = startPos.distanceTo(endPos);
        const duration = clamp(dist / speedMps, 0.36, 1.05);
        const arcHeight = speedMps < 26 ? clamp(dist * 0.14, 1.2, 4.8) : clamp(dist * 0.062, 0.45, 3.8);
        return { kind: "throw", fromRole, startPos: startPos.clone(), toRole, endPos: endPos.clone(), speedMps, duration, arcHeight, label, trailColor, elapsed: 0 };
      };

      // Helper: build direct throw OR pro 2-step Cut-Off Relay throw from outfield!
      const buildOutfieldThrow = (targetKey, intentLabel) => {
        const dest = this.stadium.getBaseWorldPos(targetKey);
        let toRole = targetKey === "HOME" ? "C" : targetKey === "3B" ? 3 : targetKey === "2B" ? (fIdx === 6 ? 2 : 1) : 0;
        // Guard against any impossible self-throw if an infielder fielded a shallow bloop/infield hit
        if (toRole === fIdx) {
          if (targetKey === "2B") toRole = fIdx === 1 ? 2 : 1;
          else if (targetKey === "3B") toRole = 2;
          else if (targetKey === "1B") toRole = "P";
        }
        const toScore = toRole === "C" ? 2 : toRole === "P" ? 1 : this.stadium.getFielderMeta(toRole).scoreNum;
        const dist = ic.distanceTo(dest);

        // Deep outfield throws (> 72m) route through the pro Cut-Off / Relay Man (SS for LF/CF, 2B for RF)!
        if (fIdx >= 4 && dist > 72 && (targetKey === "HOME" || targetKey === "3B" || targetKey === "2B")) {
          const relayRole = fIdx === 6 ? 1 : 2; // RF -> 2B (#4) cuts; LF/CF -> SS (#6) cuts!
          const relayScore = relayRole === 1 ? 4 : 6;
          const relayName = relayRole === 1 ? "二壘手" : "游擊手";
          const relayPos = new THREE.Vector3().lerpVectors(ic, dest, 0.48);
          relayPos.y = 1.45;

          const s1 = makeThrow(fIdx, ic, relayRole, relayPos, 40, `${fielder.label}回傳轉傳手(${relayName})！`, 0x38bdf8);
          const s2 = makeThrow(relayRole, relayPos, toRole, dest, 41, `${relayName}接力轉傳${intentLabel}！`, 0xfbbf24);
          return {
            steps: [s1, s2],
            scoringCode: `${fScore}-${relayScore}-${toScore}`,
            summaryText: `${fielder.label}經${relayName}轉傳${intentLabel}`
          };
        }

        // Medium/shallow outfield: direct strong-arm laser throw!
        const s1 = makeThrow(fIdx, ic, toRole, dest, 40, `${fielder.label}直傳${intentLabel}！`, 0x38bdf8);
        return {
          steps: [s1],
          scoringCode: `${fScore}-${toScore}`,
          summaryText: `${fielder.label}直傳${intentLabel}`
        };
      };

      const steps = [];
      let scoringCode = `${fScore}-3`;
      let isDoublePlay = false;
      let dpType = null; // "2B_1B" | "HOME_1B"
      let forceOutAt2B = false;
      let finalTargetBase = null; // "1B" | "2B" | "3B" | "HOME"
      let outfieldAssist = null;  // { targetBase, targetNum, runnerStartBase, runnerName }
      let summaryText = `${fielder.label}快傳一壘刺殺`;

      const pos1B = this.stadium.getBaseWorldPos("1B");
      const pos2B = this.stadium.getBaseWorldPos("2B");
      const posHOME = this.stadium.getBaseWorldPos("HOME");

      // Helper: evaluate whether a laser outfield throw genuinely nails a runner racing to HOME / 3B / 2B!
      const evaluateOutfieldAssist = (targetBase, baseOutProb, contestedStartBase, runnerObj) => {
        if (!runnerObj) return null;
        const dest = this.stadium.getBaseWorldPos(targetBase);
        const throwDist = ic.distanceTo(dest);
        const spd = runnerObj.speed || 78;
        // Shorter throw = deadlier outfield cannon; deep wall shot = much easier to beat; faster runner = safer!
        const distAdj = clamp((76 - throwDist) * 0.007, -0.18, 0.2);
        const speedAdj = (80 - spd) * 0.011;
        const twoOutJump = this.outs === 2 ? -0.06 : 0;
        const prob = clamp(baseOutProb + distAdj + speedAdj + twoOutJump, 0.02, 0.44);
        if (Math.random() < prob) {
          const targetNum = targetBase === "HOME" ? 4 : targetBase === "3B" ? 3 : 2;
          return {
            targetBase,
            targetNum,
            runnerStartBase: contestedStartBase,
            runnerName: runnerObj.name
          };
        }
        return null;
      };

      // ==================== CASE A: INFIELD GROUNDOUT ====================
      if (b.outcome === "OUT" && sw.launchAngleDeg <= 10) {
        const hasR1 = !!this.bases[0];
        const basesLoaded = !!(this.bases[0] && this.bases[1] && this.bases[2]);
        const sharpEnoughForDP = sw.exitVeloKmh >= 104 && fIdx <= 3;
        // Hit & Run (steal already in motion) greatly reduces double-play probability!
        const dpChance = this.stealInProgress ? 0.18 : 0.72;

        if (hasR1 && this.outs < 2 && sharpEnoughForDP && Math.random() < dpChance) {
          // PRO DOUBLE PLAY!!
          isDoublePlay = true;
          const finishRole = (fIdx === 0 && ic.distanceTo(pos1B) >= 9.5) ? "P" : 0; // Deep 1B grounder -> Pitcher covers 1B (3-6-1 / 3-2-1)!
          const finishScore = finishRole === "P" ? 1 : 3;
          const finishLabel = finishRole === "P" ? "補位一壘的投手" : "一壘";
          if (basesLoaded && (fIdx === 3 || fIdx === 2 || fIdx === 0) && Math.random() < 0.45) {
            // Bases loaded Home-to-First DP (5-2-3 / 6-2-3 / 3-2-1)!
            dpType = "HOME_1B";
            scoringCode = `${fScore}-2-${finishScore}`;
            summaryText = `${scoringCode} 本壘封殺轉傳一壘雙殺!!`;
            steps.push(makeThrow(fIdx, ic, "C", posHOME, 39, `${fielder.label}先傳本壘封殺！`, 0x38bdf8));
            steps.push(makeThrow("C", posHOME, finishRole, pos1B, 39, `捕手轉傳${finishLabel}完成雙殺!!`, 0xfbbf24));
          } else {
            // Classic 6-4-3 / 4-6-3 / 5-4-3 / 3-6-3 / 3-6-1 Double Play!
            dpType = "2B_1B";
            const pivotRole = fIdx === 1 ? 2 : fIdx === 0 ? 2 : 1; // 2B/1B feeds SS(6); SS/3B feeds 2B(4)!
            const pivotScore = pivotRole === 1 ? 4 : 6;
            const pivotName = pivotRole === 1 ? "二壘手" : "游擊手";
            scoringCode = `${fScore}-${pivotScore}-${finishScore}`;
            summaryText = `${scoringCode} 雙殺守備!! DOUBLE PLAY!!`;
            steps.push(makeThrow(fIdx, ic, pivotRole, pos2B, 38, `${fielder.label}傳向二壘封殺！`, 0x38bdf8));
            steps.push(makeThrow(pivotRole, pos2B, finishRole, pos1B, 40, `${pivotName}轉身快傳${finishLabel}雙殺!!`, 0xfbbf24));
          }
        } else if (hasR1 && this.outs === 2 && (fIdx === 1 || fIdx === 2) && ic.distanceTo(pos2B) < ic.distanceTo(pos1B)) {
          // 2 outs, runner on 1B: take the shortest sure force out at 2B!
          forceOutAt2B = true;
          const coverRole = fIdx === 2 ? 1 : 2;
          const coverScore = coverRole === 1 ? 4 : 6;
          scoringCode = `${fScore}-${coverScore}`;
          summaryText = `${scoringCode} 封殺二壘結束半局！`;
          steps.push(makeThrow(fIdx, ic, coverRole, pos2B, 36, `${fielder.label}順勢拋傳二壘封殺！`, 0x38bdf8));
        } else if (fIdx === 0 && ic.distanceTo(pos1B) < 14) {
          // 1B fields ball near first base -> 3U Unassisted! Sprints straight to bag himself!
          scoringCode = "3U";
          summaryText = "3U 一壘手自踩壘包刺殺！";
          steps.push({
            kind: "unassisted",
            fromRole: 0,
            toRole: null,
            startPos: ic.clone(),
            endPos: pos1B.clone(),
            duration: clamp(ic.distanceTo(pos1B) / 10.5, 0.35, 0.78),
            label: "一壘手自踩一壘壘包刺殺！",
            elapsed: 0
          });
        } else if (fIdx === 0) {
          // 1B fields deep grounder far from 1B -> authentic pro 3-1 play (Pitcher sprints off mound to cover 1B!)
          scoringCode = "3-1";
          summaryText = "3-1 一壘手傳補位投手刺殺！";
          steps.push(makeThrow(0, ic, "P", pos1B, 28, "一壘手快傳補位一壘的投手！", 0x38bdf8));
        } else {
          // Classic pro groundout across the diamond to 1B (6-3 / 5-3 / 4-3)
          scoringCode = `${fScore}-3`;
          summaryText = `${scoringCode} ${fielder.label}快傳一壘刺殺`;
          steps.push(makeThrow(fIdx, ic, 0, pos1B, 40, `${fielder.label}強肩快傳一壘！`, 0x38bdf8));
        }

      // ==================== CASE B: FLYOUT / LINEOUT ====================
      } else if (b.outcome === "OUT") {
        if (b.isSacFlyCandidate && this.outs < 2 && this.bases[2]) {
          // Sacrifice Fly: runner on 3B tags up -> Outfielder fires full power to Home (direct or cut-off relay)!
          const ofPlan = buildOutfieldThrow("HOME", "本壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = `${scoringCode} ${ofPlan.summaryText}`;
          finalTargetBase = "HOME";
          outfieldAssist = evaluateOutfieldAssist("HOME", 0.16, 3, this.bases[2]);
        } else if (fIdx <= 3) {
          // Infield pop-up / lineout: infielder casually tosses ball back to the Pitcher on the mound!
          const moundPos = this.stadium.getBaseWorldPos("MOUND");
          scoringCode = `F${fScore}`;
          summaryText = `${fielder.label}接殺出局`;
          steps.push(makeThrow(fIdx, ic, "P", moundPos, 20, `${fielder.label}接殺後回傳投手`, 0x94a3b8));
        } else {
          // Routine outfield flyout with no tag-up -> calm, relaxed lob back to middle infielder (2B for RF, SS for LF/CF)!
          const recvRole = fIdx === 6 ? 1 : 2;
          const recvPos = this.stadium.fielders[recvRole].home.clone();
          recvPos.y = 1.45;
          scoringCode = `F${fScore}`;
          summaryText = `${fielder.label}接殺出局`;
          steps.push(makeThrow(fIdx, ic, recvRole, recvPos, 21, `${fielder.label}接殺後輕鬆回傳內野`, 0x94a3b8));
        }

      // ==================== CASE C: SINGLE (1B) ====================
      } else if (b.outcome === "1B") {
        const hitRunBonus = this.stealInProgress ? 1 : 0;
        const r2Scores = !!(this.bases[1] && ((this.bases[1].speed || 80) >= 85 || hitRunBonus > 0));
        if (r2Scores || this.bases[2]) {
          // Runner scoring from 2B or 3B -> throw HOME!
          const ofPlan = buildOutfieldThrow("HOME", "本壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = ofPlan.summaryText;
          finalTargetBase = "HOME";
          if (r2Scores) {
            // Aggressive send from 2nd base on a single -> exciting real play at the plate!
            outfieldAssist = evaluateOutfieldAssist("HOME", 0.26, 2, this.bases[1]);
          } else if (this.bases[2]) {
            outfieldAssist = evaluateOutfieldAssist("HOME", 0.05, 3, this.bases[2]);
          }
        } else if (this.bases[0]) {
          // Runner on 1B advancing -> pro throw to 3B to prevent taking third (or nail 1st-to-3rd runner!)
          const ofPlan = buildOutfieldThrow("3B", "三壘封阻");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = ofPlan.summaryText;
          finalTargetBase = "3B";
          if (hitRunBonus > 0) {
            outfieldAssist = evaluateOutfieldAssist("3B", 0.18, 1, this.bases[0]);
          }
        } else {
          // Bases empty single -> crisp return to 2B to hold batter at 1B!
          const ofPlan = buildOutfieldThrow("2B", "二壘");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = ofPlan.summaryText;
          finalTargetBase = "2B";
        }

      // ==================== CASE D: DOUBLE (2B) ====================
      } else if (b.outcome === "2B") {
        if (this.bases[1] || this.bases[2]) {
          // Runners on 2B/3B are scoring -> throw HOME!
          const ofPlan = buildOutfieldThrow("HOME", "本壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = ofPlan.summaryText;
          finalTargetBase = "HOME";
          if (this.bases[1]) {
            outfieldAssist = evaluateOutfieldAssist("HOME", 0.15, 2, this.bases[1]);
          } else if (this.bases[2]) {
            outfieldAssist = evaluateOutfieldAssist("HOME", 0.04, 3, this.bases[2]);
          }
        } else if (this.bases[0]) {
          // Only 1B runner advancing to 3B -> pro throw to 3B!
          const ofPlan = buildOutfieldThrow("3B", "三壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = ofPlan.summaryText;
          finalTargetBase = "3B";
          outfieldAssist = evaluateOutfieldAssist("3B", 0.14, 1, this.bases[0]);
        } else {
          // Bases empty double -> throw to 2B racing the sliding batter!
          const ofPlan = buildOutfieldThrow("2B", "二壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = ofPlan.summaryText;
          finalTargetBase = "2B";
          outfieldAssist = evaluateOutfieldAssist("2B", 0.15, 0, m ? m.batter : null);
        }

      // ==================== CASE E: TRIPLE (3B) ====================
      } else if (b.outcome === "3B") {
        const hasRunner = !!(this.bases[0] || this.bases[1] || this.bases[2]);
        const target = hasRunner ? "HOME" : "3B";
        const ofPlan = buildOutfieldThrow(target, target === "HOME" ? "本壘阻殺" : "三壘阻殺");
        steps.push(...ofPlan.steps);
        scoringCode = ofPlan.scoringCode;
        summaryText = ofPlan.summaryText;
        finalTargetBase = target;
        if (target === "HOME" && this.bases[0]) {
          outfieldAssist = evaluateOutfieldAssist("HOME", 0.16, 1, this.bases[0]);
        } else if (target === "3B") {
          outfieldAssist = evaluateOutfieldAssist("3B", 0.16, 0, m ? m.batter : null);
        }
      }

      return {
        steps,
        currentIdx: 0,
        scoringCode,
        isDoublePlay,
        dpType,
        forceOutAt2B,
        finalTargetBase,
        outfieldAssist,
        summaryText
      };
    }

    // Visually synchronize EVERY 3D runner with the actual defensive throw arrival time!
    // Guarantees: SAFE runners ALWAYS touch/slide into the base BEFORE the ball arrives in the glove;
    // OUT runners ALWAYS get beat by the throw & tagged/forced out cleanly in front of the glove!
    _syncRunnersToDefensiveThrow(plan, b, extraScoopTime = 0) {
      if (!plan || !plan.steps || plan.steps.length === 0) return;
      const totalThrowTime = plan.steps.reduce((acc, s) => acc + s.duration, 0) + extraScoopTime;
      const step1Time = plan.steps[0].duration + extraScoopTime;
      const oa = plan.outfieldAssist;
      const targetNum = plan.finalTargetBase === "HOME" ? 4 : plan.finalTargetBase === "3B" ? 3 : plan.finalTargetBase === "2B" ? 2 : 1;

      this.stadium.baseRunStates.forEach((rs) => {
        if (rs.finished) return;

        // 1. Outfield Assist Tag-Out victim (at Home Plate, 2B, or 3B): ball MUST arrive BEFORE runner reaches the base!
        if (oa && rs.startBase === oa.runnerStartBase && rs.endBase === oa.targetNum) {
          rs.delay = 0;
          rs.isTaggedOut = true;
          if (rs.endBase >= 4) rs.isTaggedOutAtHome = true;
          const stopProg = rs.endBase - 0.12;
          const rem = Math.max(0.04, stopProg - rs.progress);
          rs.basesPerSec = clamp(rem / Math.max(0.32, totalThrowTime * 1.04), 0.22, 1.55);
          return;
        }

        // 2. Groundout / Double Play / Force Out / Sac Fly
        if (b.outcome === "OUT") {
          if (plan.isDoublePlay) {
            if (plan.dpType === "HOME_1B" && rs.startBase === 3) {
              rs.delay = 0;
              rs.isTaggedOut = true;
              rs.isTaggedOutAtHome = true;
              rs.basesPerSec = clamp(Math.max(0.04, 3.88 - rs.progress) / Math.max(0.28, step1Time * 1.06), 0.25, 1.4);
            } else if (plan.dpType === "2B_1B" && rs.startBase === 1) {
              rs.delay = 0;
              rs.isTaggedOut = true;
              rs.basesPerSec = clamp(Math.max(0.04, 1.88 - rs.progress) / Math.max(0.28, step1Time * 1.06), 0.25, 1.4);
            } else if (rs.isBatter) {
              rs.delay = 0;
              rs.isTaggedOut = true;
              rs.basesPerSec = clamp(Math.max(0.04, 0.89 - rs.progress) / Math.max(0.35, totalThrowTime * 1.06), 0.22, 1.3);
            }
          } else if (plan.forceOutAt2B && rs.startBase === 1) {
            rs.delay = 0;
            rs.isTaggedOut = true;
            rs.basesPerSec = clamp(Math.max(0.04, 1.88 - rs.progress) / Math.max(0.28, totalThrowTime * 1.06), 0.25, 1.4);
          } else if (b.isSacFlyCandidate && rs.startBase === 3 && rs.endBase >= 4) {
            // SAFE Sacrifice Fly: runner MUST beat the throw to Home Plate!
            rs.delay = 0;
            const rem = Math.max(0.04, 4.0 - rs.progress);
            rs.basesPerSec = clamp(rem / Math.max(0.3, totalThrowTime * 0.72), 0.48, 2.25);
          } else if (rs.isBatter) {
            // Routine Groundout / Flyout: batter is visibly beat by the throw to 1B!
            rs.delay = 0;
            rs.isTaggedOut = true;
            rs.basesPerSec = clamp(Math.max(0.04, 0.89 - rs.progress) / Math.max(0.32, totalThrowTime * 1.06), 0.22, 1.3);
          }
          return;
        }

        // 3. SAFE Hits (1B / 2B / 3B): runners MUST visibly slide/arrive safely BEFORE the throw hits the glove!
        rs.delay = 0;
        const rem = Math.max(0.04, rs.endBase - rs.progress);
        const isContestedSafe = rs.endBase === targetNum || rs.endBase >= 4;
        // Lead runners ahead of a contested runner arrive even earlier; contested SAFE runner beats the throw cleanly!
        const arrivalFactor = (oa && rs.endBase >= 4) ? 0.52 : (isContestedSafe ? 0.72 : 0.82);
        rs.basesPerSec = clamp(rem / Math.max(0.26, totalThrowTime * arrivalFactor), 0.5, 3.2);
      });
    }

    _startThrowStep(idx) {
      if (!this.throwPlan || idx >= this.throwPlan.steps.length) {
        this.stadium.hideBall();
        this._resolveBattedBallOutcome();
        return;
      }
      this.throwPlan.currentIdx = idx;
      const step = this.throwPlan.steps[idx];
      step.elapsed = 0;

      this.stadium.executeDefenseStep(step);
      if (step.kind === "throw") {
        this.audio.playPitchWhoosh(Math.round(step.speedMps * 3.6));
        this.stadium.setBallPosition(step.startPos, step.trailColor, true);
        this.cb.showTelemetry(
          `守備 ${this.throwPlan.scoringCode}`,
          Math.round(step.speedMps * 3.6),
          step.label,
          idx > 0 ? "v-perfect" : "v-strike"
        );
      } else {
        this.stadium.hideBall();
        this.cb.showTelemetry(`守備 ${this.throwPlan.scoringCode}`, 0, step.label, "v-out");
      }

      this.phase = "DEFENSE_THROW";
      this.phaseTimer = 0;
      this.cb.onUIUpdate();
    }

    _launchBaseRunningForPlay(m, batted) {
      if (!batted || batted.outcome === "FOUL") return;
      const plans = [];

      if (batted.outcome === "OUT") {
        // Batter hustles hard down the 1B line even on outs!
        plans.push({
          startBase: 0,
          endBase: 1,
          number: m.batter.number,
          speed: m.batter.speed || 80,
          style: "sprint",
          delay: 0.22
        });
        // On groundballs, forced runners sprint toward the next base (for authentic 6-4-3 DP / force play visuals!)
        if (this.currentSwing && this.currentSwing.launchAngleDeg <= 10 && this.bases[0]) {
          plans.push({ startBase: 1, endBase: 2, number: this.bases[0].number, speed: this.bases[0].speed || 80, style: "sprint", delay: 0.06 });
          if (this.bases[1]) {
            plans.push({ startBase: 2, endBase: 3, number: this.bases[1].number, speed: this.bases[1].speed || 80, style: "sprint", delay: 0.06 });
            if (this.bases[2]) {
              plans.push({ startBase: 3, endBase: 4, number: this.bases[2].number, speed: this.bases[2].speed || 80, style: "sprint", delay: 0.06 });
            }
          }
        } else if (batted.isSacFlyCandidate && this.outs < 2 && this.bases[2]) {
          // Sacrifice fly: runner on 3B tags up and sprints home to score!
          plans.push({
            startBase: 3,
            endBase: 4,
            number: this.bases[2].number,
            speed: this.bases[2].speed || 82,
            style: "sprint",
            delay: 0.65
          });
        }
      } else {
        const isHR = batted.outcome === "HR";
        const style = isHR ? "homerun" : "sprint";
        const hitBases = batted.bases;

        // Batter-runner advances from Home (0) -> hitBases (1, 2, 3, or 4)
        plans.push({
          startBase: 0,
          endBase: hitBases,
          number: m.batter.number,
          speed: m.batter.speed || 80,
          style,
          delay: isHR ? 0.52 : 0.24
        });

        // Existing runners on 1B, 2B, 3B sprint around the bases!
        const hitAndRunBonus = this.stealInProgress ? 1 : 0;
        for (let i = 0; i < 3; i++) {
          const r = this.bases[i];
          if (!r) continue;
          const extra = (hitBases === 1 && (i === 1 && (r.speed || 80) >= 85 || hitAndRunBonus > 0)) ? 1 : 0;
          const dest = Math.min(4, (i + 1) + hitBases + extra);
          plans.push({
            startBase: i + 1,
            endBase: dest,
            number: r.number,
            speed: r.speed || 80,
            style,
            delay: isHR ? 0.35 : (hitAndRunBonus ? 0 : 0.08)
          });
        }
      }

      if (plans.length > 0) {
        this.stadium.startBaseRunning(plans, m.battingTeam);
      }
    }

    _resolveBallPassedPlate() {
      const m = this.getCurrentMatchup();
      const p = this.currentPitch;
      this.audio.playGlovePop(p.umpireCalledStrike || this.hasSwungThisPitch);

      if (this.mode === "derby") {
        this.derbyPitchesLeft--;
        const sub = this.hasSwungThisPitch ? "揮空！" : "放掉好球";
        this.cb.showCallout(sub, "NO HOME RUN", `剩餘 ${this.derbyPitchesLeft} 球`, "type-out", 1.25);
        this.phase = "RESULT_HOLD";
        this.phaseTimer = 1.3;
        this.cb.onUIUpdate();
        return;
      }

      if (this.hasSwungThisPitch) {
        // Swinging strike (cannot be ABS challenged under official rules)
        this.lastCalledPitchCtx = null;
        this.strikes++;
        this.cb.showTelemetry(p.pitchSpec.name, p.velocityKmh, "空揮 STRIKE", "v-strike");
        if (this.stealInProgress) {
          if (this.strikes >= 3 && this.outs >= 2) {
            this.stealInProgress = null;
            this._recordStrikeout(m, "空揮三振出局！（三出局）");
            return;
          }
          if (this.strikes < 3) this._recordAtBatPitch(p, "揮空", "whiff");
          this._beginCatcherThrowdown(m, this.strikes >= 3);
          return;
        }
        if (this.strikes >= 3) {
          this._recordStrikeout(m, "空揮三振出局！");
          return;
        }
        this._recordAtBatPitch(p, "揮空", "whiff");
        this._syncStadiumScoreboard();
        this.phase = "RESULT_HOLD";
        this.phaseTimer = 0.95;
        this.cb.onUIUpdate();
        return;
      }

      // Called ball or called strike -> record snapshot so ABS Challenge can cleanly reverse even K / Walk!
      if (!this.stealInProgress) {
        this.lastCalledPitchCtx = {
          snapshot: this._captureMatchSnapshot(),
          matchup: m,
          pitch: p,
          wasPlayerBatting: this.isPlayerBatting(),
          umpireCalledStrike: p.umpireCalledStrike,
          trueIsStrike: p.trueIsStrike,
          alreadyChallenged: false,
          cpuAutoChallengeAt: null
        };
      } else {
        this.lastCalledPitchCtx = null;
      }

      this._applyCalledPitchVerdict(m, p, p.umpireCalledStrike, false);
    }

    _recordStrikeout(m, subText, isLooking = false, fromAbsOverturn = false) {
      this.outs++;
      this.balls = 0;
      this.strikes = 0;
      this.batterStats[m.batter.id].ab++;
      this.batterStats[m.batter.id].k++;
      this.pitcherKs[m.pitcher.id] = (this.pitcherKs[m.pitcher.id] || 0) + 1;
      const kNum = this.pitcherKs[m.pitcher.id];
      if (this.isPlayerBatting()) this.teamStats.awayK++;
      else this.teamStats.homeK++;

      // Record this final strikeout pitch into the at-bat pitch sequence before advancing batter!
      const kLabel = fromAbsOverturn ? "ABS三振 K" : isLooking ? "見振三振 K" : "揮空三振 K";
      this._recordAtBatPitch(this.currentPitch, kLabel, "k");
      const atBatPitchesSnapshot = [...this.atBatPitches];

      const velo = this.currentPitch ? this.currentPitch.velocityKmh : m.pitcher.velocity;
      const isClutch = this.outs >= 3 || !!this.bases[1] || !!this.bases[2] || velo >= 152 || m.pitcher.role === "CP";
      const celebStyle = isClutch ? "roar_hop" : isLooking ? "ice_cold" : "fist_pump";

      this.stadium.hideBall();
      this._syncStadiumScoreboard(
        isClutch ? "CLUTCH K!!" : "STRIKE OUT!!",
        `#${m.pitcher.number} ${m.pitcher.name} ・ ${velo} km/h ・ 單場第 ${kNum} K`
      );

      this.audio.playStrikeoutSound();
      this.vfx.triggerBurst("strikeout", 0.5, 0.45);
      this.vfx.addShake(isClutch ? 0.32 : 0.18);

      const kDetail = this.outs >= 3
        ? `${m.pitcher.name} 單場第 ${kNum} K!! 霸氣三振結束半局！`
        : velo >= 152
          ? `${m.pitcher.name} ${velo} km/h 火球飆出單場第 ${kNum} K!!`
          : `${m.pitcher.name} 飆出本場第 ${kNum} 次三振！`;

      this.cb.showCallout(subText, isClutch ? "CLUTCH STRIKE OUT!!" : "STRIKE OUT!", kDetail, "type-k", 1.75);
      this._advanceBatterIndex();

      // Launch 3-Angle Multi-Camera Broadcast Slow-Motion 3D Strikeout Replay (with full At-Bat Pitch Sequence!):
      if (this.currentPitch && this.mode !== "derby") {
        this.kReplay = {
          pitch: this.currentPitch,
          matchup: m,
          atBatPitches: atBatPitchesSnapshot,
          isLooking,
          hadSwing: !isLooking,
          isClutch,
          kNum,
          celebStyle,
          stage: "behind_pitcher", // "behind_pitcher" -> "side_plate" -> "mound"
          stageElapsed: 0,
          durations: {
            behind_pitcher: 1.55,
            side_plate: 1.72,
            mound: isClutch ? 2.1 : 1.72
          },
          swingTriggered: false,
          popTriggered: false
        };
        this.phase = "K_REPLAY";
        this._enterKReplayStage("behind_pitcher", false);
        if (this.cb.onKReplayStart) this.cb.onKReplayStart(this.kReplay);
        this.cb.onUIUpdate();
        return;
      }

      // Fallback without pitch replay
      this.stadium.startStrikeoutCelebration({
        throws: m.pitcher.throws,
        style: celebStyle,
        isClutch
      });
      this.stadium.setCameraMode("strikeout_cam");
      if (isClutch) this.audio.playCrowdRoar(0.85);
      this.phase = "RESULT_HOLD";
      const canAbs = !!this.getAbsChallengeAvailability();
      this.phaseTimer = canAbs ? 3.05 : (isClutch ? 2.5 : 2.2);
      this.cb.onUIUpdate();
    }

    _getKReplayTiming() {
      const kr = this.kReplay;
      if (!kr) return { totalDur: 1, totalElapsed: 0, remain: 0 };
      const d1 = kr.durations.behind_pitcher;
      const d2 = kr.durations.side_plate;
      const d3 = kr.durations.mound;
      const totalDur = d1 + d2 + d3;
      const offset = kr.stage === "behind_pitcher" ? 0 : kr.stage === "side_plate" ? d1 : d1 + d2;
      const totalElapsed = offset + kr.stageElapsed;
      return { totalDur, totalElapsed, remain: Math.max(0, totalDur - totalElapsed) };
    }

    _getKReplayRemainingTime() {
      return this._getKReplayTiming().remain;
    }

    _enterKReplayStage(stage, triggerCutFlash = true) {
      const kr = this.kReplay;
      if (!kr) return;
      kr.stage = stage;
      kr.stageElapsed = 0;
      kr.swingTriggered = false;
      kr.popTriggered = false;

      if (stage === "behind_pitcher" || stage === "side_plate") {
        this.stadium.prepareSlowMoStrikeoutReplay({
          throws: kr.matchup.pitcher.throws,
          bats: kr.matchup.batter.bats
        });
        // Overlay glowing 3D Pitch-Tunneling trajectories for EVERY pitch thrown during this at-bat!
        this.stadium.showAtBatPitchTrails(kr.atBatPitches);
        const sPos = kr.pitch.start;
        this.stadium.setBallPosition(sPos, kr.pitch.color, true);
        const camMode = stage === "behind_pitcher" ? "k_replay_behind_pitcher" : "k_replay_side";
        this.stadium.setCameraMode(camMode, new THREE.Vector3(sPos.x, sPos.y, sPos.z));
      } else {
        this.stadium.hideBall();
        this.stadium.clearAtBatPitchTrails();
        this.stadium.startStrikeoutCelebration({
          throws: kr.matchup.pitcher.throws,
          style: kr.celebStyle,
          isClutch: kr.isClutch
        });
        this.stadium.setCameraMode("strikeout_cam");
        if (kr.isClutch) this.audio.playCrowdRoar(0.85);
        this.vfx.addShake(kr.isClutch ? 0.34 : 0.18);
      }

      if (this.cb.onKReplayUpdate) {
        const tm = this._getKReplayTiming();
        this.cb.onKReplayUpdate(kr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), triggerCutFlash);
      }
    }

    jumpKReplayStage(stage) {
      if (this.phase !== "K_REPLAY" || !this.kReplay) return false;
      if (!["behind_pitcher", "side_plate", "mound"].includes(stage)) return false;
      this.audio.playUiClick(760);
      this._enterKReplayStage(stage, true);
      return true;
    }

    skipKReplay() {
      if (this.phase !== "K_REPLAY" || !this.kReplay) return false;
      this.audio.playUiClick(740);
      this._finishKReplay();
      return true;
    }

    _finishKReplay() {
      this.kReplay = null;
      if (this.cb.onKReplayEnd) this.cb.onKReplayEnd();
      this.stadium.hideBall();
      this.stadium.clearAtBatPitchTrails();
      if (!this._checkHalfInningOrGameOver()) {
        this.prepareNextPitch(true);
      }
    }

    _recordWalk(m, subText = "四壞球保送") {
      this.balls = 0;
      this.strikes = 0;
      let scored = 0;

      // Plan walk base-running jog animations before mutating bases
      const walkPlans = [
        { startBase: 0, endBase: 1, number: m.batter.number, speed: m.batter.speed || 80, style: "jog", delay: 0.12 }
      ];
      if (this.bases[0]) {
        walkPlans.push({ startBase: 1, endBase: 2, number: this.bases[0].number, speed: this.bases[0].speed || 80, style: "jog", delay: 0.08 });
        if (this.bases[1]) {
          walkPlans.push({ startBase: 2, endBase: 3, number: this.bases[1].number, speed: this.bases[1].speed || 80, style: "jog", delay: 0.08 });
          if (this.bases[2]) {
            walkPlans.push({ startBase: 3, endBase: 4, number: this.bases[2].number, speed: this.bases[2].speed || 80, style: "jog", delay: 0.08 });
          }
        }
      }
      this.stadium.startBaseRunning(walkPlans, m.battingTeam);
      // If bases loaded (runner scoring from 3B), showcase Home Plate score!
      this.stadium.setCameraMode(walkPlans.some((p) => p.endBase >= 4) ? "home_plate_cam" : "runner_chase");

      // Force advance runners on walk
      if (this.bases[0] && this.bases[1] && this.bases[2]) {
        scored = 1;
        this.bases[2] = this.bases[1];
        this.bases[1] = this.bases[0];
        this.bases[0] = m.batter;
      } else if (this.bases[0] && this.bases[1]) {
        this.bases[2] = this.bases[1];
        this.bases[1] = this.bases[0];
        this.bases[0] = m.batter;
      } else if (this.bases[0]) {
        this.bases[1] = this.bases[0];
        this.bases[0] = m.batter;
      } else {
        this.bases[0] = m.batter;
      }
      if (scored > 0) {
        this._addRuns(scored);
        this.batterStats[m.batter.id].rbi += scored;
      }
      this.cb.showCallout(subText, "BASE ON BALLS", scored ? "擠回 1 分打點！" : `${m.batter.name} 選到保送上壘`, "type-hit", 2.2);
      this._advanceBatterIndex();
      this.phase = "RESULT_HOLD";
      const canAbs = !!this.getAbsChallengeAvailability();
      this.phaseTimer = canAbs ? 3.4 : 2.65;
      this.cb.onUIUpdate();
    }

    _startHrReplay({ matchup, pitch, swing, batted, hrLabel, runsScored }) {
      this.hrReplay = {
        matchup,
        pitch,
        swing,
        batted,
        hrLabel,
        runsScored,
        stage: "hr_impact", // "hr_impact" -> "hr_flight" -> "hr_home"
        stageElapsed: 0,
        durations: {
          hr_impact: 1.78,
          hr_flight: 2.08,
          hr_home: 2.25
        },
        swingTriggered: false,
        impactTriggered: false,
        fireworksTriggered: false
      };
      this.phase = "HR_REPLAY";
      this._enterHrReplayStage("hr_impact", false);
      if (this.cb.onHrReplayStart) this.cb.onHrReplayStart(this.hrReplay);
      this.cb.onUIUpdate();
    }

    _getHrReplayTiming() {
      const hr = this.hrReplay;
      if (!hr) return { totalDur: 1, totalElapsed: 0 };
      const d1 = hr.durations.hr_impact;
      const d2 = hr.durations.hr_flight;
      const d3 = hr.durations.hr_home;
      const totalDur = d1 + d2 + d3;
      const offset = hr.stage === "hr_impact" ? 0 : hr.stage === "hr_flight" ? d1 : d1 + d2;
      return { totalDur, totalElapsed: offset + hr.stageElapsed };
    }

    _enterHrReplayStage(stage, triggerCutFlash = true) {
      const hr = this.hrReplay;
      if (!hr) return;
      hr.stage = stage;
      hr.stageElapsed = 0;
      hr.swingTriggered = false;
      hr.impactTriggered = false;
      hr.fireworksTriggered = false;

      if (stage === "hr_impact") {
        this.stadium.prepareSlowMoHrReplay({
          throws: hr.matchup.pitcher.throws,
          bats: hr.matchup.batter.bats,
          admiring: false
        });
        const p0 = hr.pitch.positionAt(0.58);
        this.stadium.setBallPosition(p0, hr.pitch.color, true);
        this.stadium.setCameraMode("hr_replay_impact", { x: p0.x, y: p0.y, z: p0.z, w: 0 });
      } else if (stage === "hr_flight") {
        this.stadium.prepareSlowMoHrReplay({
          throws: hr.matchup.pitcher.throws,
          bats: hr.matchup.batter.bats,
          admiring: true
        });
        const b0 = hr.batted.positionAtTime(0.06);
        this.stadium.setBallPosition(b0, 0xfbbf24, true);
        this.stadium.setCameraMode("hr_replay_flight", new THREE.Vector3(b0.x, b0.y, b0.z));
      } else {
        this.stadium.hideBall();
        this.stadium.startHrHomeTouchReplay({
          batter: hr.matchup.batter,
          battingTeam: hr.matchup.battingTeam
        });
        this.stadium.setCameraMode("home_plate_cam");
      }

      if (this.cb.onHrReplayUpdate) {
        const tm = this._getHrReplayTiming();
        this.cb.onHrReplayUpdate(hr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), triggerCutFlash);
      }
    }

    jumpHrReplayStage(stage) {
      if (this.phase !== "HR_REPLAY" || !this.hrReplay) return false;
      if (!["hr_impact", "hr_flight", "hr_home"].includes(stage)) return false;
      this.audio.playUiClick(780);
      this._enterHrReplayStage(stage, true);
      return true;
    }

    skipHrReplay() {
      if (this.phase !== "HR_REPLAY" || !this.hrReplay) return false;
      this.audio.playUiClick(740);
      this._finishHrReplay();
      return true;
    }

    _finishHrReplay() {
      this.hrReplay = null;
      if (this.cb.onHrReplayEnd) this.cb.onHrReplayEnd();
      this.stadium.hideBall();
      this.stadium.stopBaseRunning();
      if (!this._checkHalfInningOrGameOver()) {
        this.prepareNextPitch(true);
      }
    }

    _resolveBattedBallOutcome() {
      const m = this.getCurrentMatchup();
      const sw = this.currentSwing;
      const b = sw.batted;
      const statLine = `擊球初速 ${sw.exitVeloKmh} km/h ・ 仰角 ${sw.launchAngleDeg}° ・ 距離 ${b.carryDistance} m`;

      if (this.mode === "derby") {
        this.derbyPitchesLeft--;
        if (b.outcome === "HR") {
          this.derbyHR++;
          this.awayScore = this.derbyHR;
          if (b.carryDistance > this.derbyBestDist) this.derbyBestDist = b.carryDistance;
          this.cb.showCallout(`${m.batter.name} 轟出全壘打！`, "HOME RUN!!", statLine, "type-hr", 2.0);
          this._startHrReplay({
            matchup: m,
            pitch: this.currentPitch,
            swing: sw,
            batted: b,
            hrLabel: `第 ${this.derbyHR} 轟!!`,
            runsScored: 1
          });
          return;
        }
        this.cb.showCallout(b.outcomeDetail, b.outcome === "FOUL" ? "FOUL" : "差一點！", `${statLine} ｜ 剩餘 ${this.derbyPitchesLeft} 球`, "type-out", 1.45);
        this.phase = "RESULT_HOLD";
        this.phaseTimer = 1.5;
        this.cb.onUIUpdate();
        return;
      }

      if (b.outcome === "FOUL") {
        if (this.strikes < 2) this.strikes++;
        this._recordAtBatPitch(this.currentPitch, "界外", "foul");
        this.cb.showCallout(b.outcomeDetail || "界外球", "FOUL BALL", statLine, "type-out", 1.25);
        this.phase = "RESULT_HOLD";
        this.phaseTimer = 1.3;
        this.cb.onUIUpdate();
        return;
      }

      // Ball in play ends the at-bat
      this.balls = 0;
      this.strikes = 0;
      const st = this.batterStats[m.batter.id];
      st.ab++;

      const tp = this.throwPlan;
      const oa = tp ? tp.outfieldAssist : null;
      if (oa || (b.outcome === "OUT")) {
        this.stadium.stopTaggedOutRunners();
      }

      if (b.outcome === "OUT") {
        if (tp && tp.isDoublePlay && this.outs < 2) {
          // Official Double Play: 2 outs recorded & remove forced lead runner!
          this.outs = Math.min(3, this.outs + 2);
          if (tp.dpType === "HOME_1B") {
            // 5-2-3 / 6-2-3: Runner from 3B forced out at Home; 1B & 2B runners move up
            this.bases[2] = this.bases[1];
            this.bases[1] = this.bases[0];
            this.bases[0] = null;
          } else {
            // 6-4-3 / 4-6-3 / 5-4-3: Runner on 1B forced out at 2B, batter out at 1B
            if (this.outs < 3 && this.bases[2]) {
              // Runner on 3B scores if DP is not the 3rd out (no RBI on GIDP in baseball rules!)
              this._addRuns(1);
              this.bases[2] = null;
            }
            if (this.bases[1]) {
              this.bases[2] = this.bases[1];
              this.bases[1] = null;
            }
            this.bases[0] = null;
          }
          this.vfx.triggerBurst("strikeout", 0.5, 0.45);
          this.audio.playCrowdRoar(0.75);
          this._syncStadiumScoreboard("DOUBLE PLAY!!", `${tp.scoringCode} 精彩雙殺守備!!`);
          this.cb.showCallout(tp.summaryText, "DOUBLE PLAY!!", `雙殺守備（${tp.scoringCode}）！${statLine}`, "type-k", 2.1);
        } else if (oa && oa.targetBase === "HOME" && b.isSacFlyCandidate && this.outs < 2 && this.bases[2]) {
          // Sac Fly Outfield Laser Double Play at Home Plate (8-2 / 9-2 / 7-2)! 0 runs scored!
          this.outs = Math.min(3, this.outs + 2);
          this.bases[2] = null;
          this.audio.playStrikeoutSound();
          this.audio.playCrowdRoar(0.85);
          this.vfx.triggerBurst("strikeout", 0.5, 0.48);
          this._syncStadiumScoreboard("OUT AT HOME!!", `${tp.scoringCode} 外野雷射肩本壘雙殺!!`);
          this.cb.showCallout(`外野雷射肩本壘雙殺!! (${tp.scoringCode})`, "DOUBLE PLAY!!", `${oa.runnerName} 衝本壘遭捕手觸殺出局！得分無效！`, "type-k", 2.35);
        } else {
          this.outs++;
          let sacRun = 0;
          if (b.isSacFlyCandidate && this.outs < 3 && this.bases[2]) {
            // Sacrifice fly scores runner from 3B!
            this.bases[2] = null;
            sacRun = 1;
            this._addRuns(1);
            st.rbi += 1;
          }
          const sub = tp ? tp.summaryText : b.outcomeDetail;
          const headline = sacRun ? "高飛犧牲打！" : (tp && tp.scoringCode ? `OUT! (${tp.scoringCode})` : "OUT!");
          const detail = sacRun ? `三壘跑者搶先滑回本壘得分！${statLine}` : statLine;
          this.cb.showCallout(sub, headline, detail, sacRun ? "type-hit" : "type-out", 1.75);
        }
      } else {
        // Hit! (1B, 2B, 3B, HR)
        st.h++;
        if (this.isPlayerBatting()) this.teamStats.awayHits++;
        else this.teamStats.homeHits++;

        let runsScored = this._advanceRunnersOnHit(b.bases, m.batter);

        // Apply real Outfield Assist Tag-Out at Home Plate, 2B, or 3B!
        if (oa) {
          this.outs++;
          if (oa.targetBase === "HOME") {
            // Runner tagged out at Home Plate -> his run does NOT count!
            runsScored = Math.max(0, runsScored - 1);
            if (runsScored > 0) {
              this._addRuns(runsScored);
              st.rbi += runsScored;
            }
            this.audio.playStrikeoutSound();
            this.audio.playCrowdRoar(0.82);
            this.vfx.triggerBurst("strikeout", 0.5, 0.48);
            this._syncStadiumScoreboard("OUT AT HOME!!", `${tp.scoringCode} 捕手本壘觸殺 ${oa.runnerName}!!`);
            this.cb.showCallout(
              `外野雷射肩本壘阻殺!! (${tp.scoringCode})`,
              "OUT AT HOME!!",
              `${oa.runnerName} 衝本壘遭捕手觸殺出局！得分無效！`,
              "type-k",
              2.35
            );
          } else {
            // Batter or runner tagged out stretching to 2B or 3B!
            if (oa.runnerStartBase === 0) {
              // Batter thrown out trying to stretch into 2B or 3B -> remove batter from that base
              this.bases[oa.targetNum - 1] = null;
            } else {
              // Base runner thrown out stretching to 3B
              this.bases[oa.targetNum - 1] = null;
            }
            if (runsScored > 0) {
              this._addRuns(runsScored);
              st.rbi += runsScored;
            }
            const baseLabel = oa.targetBase === "3B" ? "三壘" : "二壘";
            this.audio.playStrikeoutSound();
            this.audio.playCrowdRoar(0.75);
            this.vfx.triggerBurst("strikeout", 0.5, 0.48);
            this._syncStadiumScoreboard(`OUT AT ${oa.targetBase}!!`, `${tp.scoringCode} 外野強肩觸殺 ${oa.runnerName}!!`);
            this.cb.showCallout(
              `外野強肩阻殺${baseLabel}!! (${tp.scoringCode})`,
              `OUT AT ${oa.targetBase}!!`,
              `${oa.runnerName} 貪壘衝${baseLabel}遭觸殺出局！`,
              "type-k",
              2.25
            );
          }
        } else {
          if (runsScored > 0) {
            this._addRuns(runsScored);
            st.rbi += runsScored;
          }
          if (b.outcome === "HR") {
            st.hr++;
            if (this.isPlayerBatting()) this.teamStats.awayHR++;
            else this.teamStats.homeHR++;
            const hrLabel = runsScored === 4 ? "滿貫全壘打!!" : runsScored === 3 ? "三分砲!!" : runsScored === 2 ? "兩分砲!!" : "陽春砲!!";
            this.cb.showCallout(`${m.batter.name} ${hrLabel}`, "HOME RUN!!", statLine, "type-hr", 2.0);
            this._advanceBatterIndex();
            this.stealInProgress = null;
            this._startHrReplay({
              matchup: m,
              pitch: this.currentPitch,
              swing: sw,
              batted: b,
              hrLabel,
              runsScored
            });
            return;
          } else {
            const hitNames = { "1B": "SINGLE 一壘安打", "2B": "DOUBLE 二壘安打", "3B": "TRIPLE 三壘安打" };
            const rbiTag = runsScored > 0 ? ` ・ 帶有 ${runsScored} 分打點！` : "";
            this.cb.showCallout(b.outcomeDetail, hitNames[b.outcome], statLine + rbiTag, "type-hit", 1.85);
          }
        }
      }

      this._advanceBatterIndex();
      this.phase = "RESULT_HOLD";

      // Check if ANY SAFE runner is scoring at Home Plate (Sac Fly or Hit driving in 2B/3B/1B runner!)
      const scorer = this.stadium.getScoringRunnerState();
      const br = this.stadium.getBatterRunnerState();

      if (oa) {
        this.stadium.setCameraMode(oa.targetBase === "HOME" ? "home_plate_cam" : "diamond");
        this.phaseTimer = 2.35;
      } else if (scorer) {
        // Showcase the runner rounding 3rd & sliding/stomping across Home Plate!
        this.stadium.setCameraMode(scorer.progress >= 3.1 || scorer.homeTouchActive ? "home_plate_cam" : "runner_chase");
        const remToHome = scorer.finished ? 1.35 : ((4 - scorer.progress) / scorer.basesPerSec) + 1.25;
        this.phaseTimer = clamp(remToHome, 1.8, 3.8);
      } else if (b.outcome === "2B" || b.outcome === "3B" || b.outcome === "1B") {
        this.stadium.setCameraMode("runner_chase");
        const remainRunSec = (br && !br.finished) ? Math.max(1.2, ((br.endBase - br.progress) / br.basesPerSec) + 0.55) : 1.35;
        this.phaseTimer = clamp(remainRunSec, 1.45, 2.8);
      } else if (b.outcome === "OUT") {
        this.stadium.setCameraMode("diamond");
        this.phaseTimer = 1.75;
      }
      this.stealInProgress = null;
      this.cb.onUIUpdate();
    }

    _advanceRunnersOnHit(hitBases, batter) {
      let runs = 0;
      const newBases = [null, null, null];

      // Advance existing runners from 3B -> 2B -> 1B (with Hit & Run extra base if steal was already underway!)
      const wasHitAndRun = !!this.stealInProgress;
      for (let i = 2; i >= 0; i--) {
        const runner = this.bases[i];
        if (!runner) continue;
        // Fast runners on 2B score on singles; Hit & Run gives +1 base jump on singles!
        const extra = (hitBases === 1 && ((i === 1 && (runner.speed || 80) >= 85) || wasHitAndRun)) ? 1 : 0;
        const dest = i + hitBases + extra;
        if (dest >= 3) {
          runs++;
        } else {
          newBases[dest] = runner;
        }
      }

      if (hitBases >= 4) {
        runs++;
      } else {
        newBases[hitBases - 1] = batter;
      }

      this.bases = newBases;
      return runs;
    }

    _addRuns(n) {
      if (this.isPlayerBatting()) this.awayScore += n;
      else this.homeScore += n;
    }

    _advanceBatterIndex() {
      this.lastAtBatPitch = null;
      this.samePitchStreak = 0;
      this.atBatPitches = [];
      if (this.isPlayerBatting()) {
        if (this.mode !== "derby") {
          const len = Math.min(9, this.awayTeam.batters.length);
          this.awayBatterIdx = (this.awayBatterIdx + 1) % len;
        }
      } else {
        const len = Math.min(9, this.homeTeam.batters.length);
        this.homeBatterIdx = (this.homeBatterIdx + 1) % len;
      }
    }

    _checkHalfInningOrGameOver() {
      if (this.mode === "derby") {
        if (this.derbyPitchesLeft <= 0) {
          this.phase = "GAME_OVER";
          this.cb.onGameOver(this.getSummaryData());
          return true;
        }
        return false;
      }

      // Walk-off win check in bottom of final/extra inning
      if (this.mode !== "batting" && !this.isTop && this.inning >= this.maxInnings && this.homeScore > this.awayScore) {
        this.phase = "GAME_OVER";
        this.cb.onGameOver(this.getSummaryData());
        return true;
      }

      if (this.outs >= 3) {
        this.outs = 0;
        this.balls = 0;
        this.strikes = 0;
        this.atBatPitches = [];
        this.bases = [null, null, null];

        if (this.mode === "batting") {
          // Batting showdown lasts 3 innings of pure player offense
          if (this.inning >= 3) {
            this.phase = "GAME_OVER";
            this.cb.onGameOver(this.getSummaryData());
            return true;
          }
          this.inning++;
          this.cb.showCallout(`第 ${this.inning} 局打擊挑戰`, `INNING ${this.inning}`, "攻勢重啟！瞄準紅中開轟！", "type-hit", 1.5);
          return false;
        }

        if (this.isTop) {
          // If home team already leads entering bottom of final inning, game over!
          if (this.inning >= this.maxInnings && this.homeScore > this.awayScore) {
            this.phase = "GAME_OVER";
            this.cb.onGameOver(this.getSummaryData());
            return true;
          }
          this.isTop = false;
          this.cb.showCallout("攻守交換", `${this.inning} 局下半`, `輪到你登板投球！壓制 ${this.homeTeam.name} 打線！`, "type-k", 1.65);
        } else {
          if (this.inning >= this.maxInnings && this.awayScore !== this.homeScore) {
            this.phase = "GAME_OVER";
            this.cb.onGameOver(this.getSummaryData());
            return true;
          }
          this.inning++;
          this.isTop = true;
          this.cb.showCallout("攻守交換", `${this.inning} 局上半`, `輪到 ${this.awayTeam.name} 進攻！`, "type-hit", 1.65);
        }
      }
      return false;
    }

    getSummaryData() {
      const winner =
        this.mode === "derby"
          ? `${this.awayTeam.batters[this.awayBatterIdx].name} 轟出 ${this.derbyHR} 支全壘打！`
          : this.mode === "batting"
            ? `${this.awayTeam.name} 攻下 ${this.awayScore} 分！`
            : this.awayScore > this.homeScore
              ? `${this.awayTeam.name} 獲勝！`
              : `${this.homeTeam.name} 獲勝！`;

      return {
        mode: this.mode,
        winner,
        awayTeam: this.awayTeam,
        homeTeam: this.homeTeam,
        awayScore: this.awayScore,
        homeScore: this.homeScore,
        derbyHR: this.derbyHR,
        derbyBestDist: this.derbyBestDist,
        teamStats: this.teamStats,
        inning: this.inning
      };
    }

    update(dt) {
      if (this.phase === "LOBBY" || this.phase === "GAME_OVER") return;

      if (this.phase === "PRE_PITCH") {
        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) {
          this._startCpuPitch();
        }
      } else if (this.phase === "PITCH_TIMING") {
        this.releaseMeter.progress += dt / this.releaseMeter.duration;
        this.cb.onTimingRingUpdate(this.releaseMeter.progress, this.pitchTargetScreen, "pitch");
        if (this.releaseMeter.progress >= 1.12) {
          // Missed release timing -> mistake pitch!
          this.releaseMeter.active = false;
          this._launchPitchFromCurrentPlan(this.getCurrentMatchup(), 0.22, "超時失投!");
        }
      } else if (this.phase === "WINDUP") {
        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) {
          this.phase = "PITCH_FLIGHT";
          this.currentPitch.elapsed = 0;
          this.audio.playPitchWhoosh(this.currentPitch.velocityKmh);
          this.stadium.setBallPosition(this.currentPitch.start, this.currentPitch.color, true);
          const m = this.getCurrentMatchup();
          this._maybeLaunchStealOnRelease(m);
          if (!this.isPlayerBatting()) {
            this._planCpuBatterDecision(m);
          }
          this.cb.onUIUpdate();
        }
      } else if (this.phase === "PITCH_FLIGHT") {
        const p = this.currentPitch;
        p.elapsed += dt;
        const u = p.elapsed / p.flightDuration;
        const pos = p.positionAt(u);
        this.stadium.setBallPosition(pos, p.color, false);

        // Update batting timing ring & auto-aim tracking
        if (this.isPlayerBatting()) {
          const screenTarget = { x: p.plateNorm.nx, y: p.plateNorm.ny };
          this.cb.onTimingRingUpdate(u, screenTarget, "bat");
          if (this.autoAim) {
            const trackLerp = 1 - Math.exp(-dt * 9.5);
            this.batterCursor.x += (p.plateNorm.nx - this.batterCursor.x) * trackLerp;
            this.batterCursor.y += (p.plateNorm.ny - this.batterCursor.y) * trackLerp;
          }
        } else if (this.cpuPlannedSwing && !this.hasSwungThisPitch && p.elapsed >= this.cpuPlannedSwing.triggerAt) {
          this.hasSwungThisPitch = true;
          const m = this.getCurrentMatchup();
          const sw = evaluateSwing({
            pitch: p,
            timingDeltaSec: this.cpuPlannedSwing.timingOffset,
            cursorNormX: this.cpuPlannedSwing.cursorX,
            cursorNormY: this.cpuPlannedSwing.cursorY,
            batter: m.batter,
            pitcher: m.pitcher,
            swingMode: Math.random() < 0.25 ? "power" : "contact",
            isCpuBatter: true
          });
          this._handleSwingResolution(sw, m, false);
          return;
        }

        if (u >= 1.16) {
          this._resolveBallPassedPlate();
        }
      } else if (this.phase === "BALL_IN_PLAY") {
        const b = this.currentSwing.batted;
        const isGroundBall = this.currentSwing && this.currentSwing.launchAngleDeg <= 10;
        let stepDt = dt;
        if (this.hrSlowMoTimer > 0) {
          this.hrSlowMoTimer = Math.max(0, this.hrSlowMoTimer - dt);
          stepDt = dt * 0.36;
        }
        this.phaseTimer += stepDt;
        const pos = b.positionAtTime(this.phaseTimer);
        const trailHex = b.outcome === "HR" ? 0xfbbf24 : b.outcome === "FOUL" ? 0xfb7185 : 0xffffff;
        this.stadium.setBallPosition(pos, trailHex, false);

        // Trigger infielder diving/lunging attempt as a groundball single shoots through the infield hole!
        if (b.infieldDiveMiss && !b.infieldDiveMiss.triggered && this.phaseTimer >= b.infieldDiveMiss.triggerTime) {
          b.infieldDiveMiss.triggered = true;
          this.stadium.triggerInfieldDiveAttempt(b.infieldDiveMiss.infielderIdx, b.infieldDiveMiss.ballPos);
        }

        const focusVec = new THREE.Vector3(pos.x, Math.max(0.3, pos.y), pos.z);
        if (b.outcome === "HR") {
          this.stadium.setCameraMode("homerun", focusVec);
        } else if (b.outcome === "FOUL") {
          this.stadium.setCameraMode("follow", focusVec);
        } else if (isGroundBall) {
          // Keep the broadcast groundball camera locked onto BOTH the rolling ball AND the charging/crouching fielder!
          const actRig = this.stadium.activeFielderIdx >= 0 ? this.stadium.fielders[this.stadium.activeFielderIdx] : null;
          this.stadium.setCameraMode("grounder_field", {
            ballPos: focusVec,
            fielderPos: actRig ? actRig.root.position : focusVec,
            scooping: false
          });
        } else if (this.phaseTimer > b.firstBounceTime + 0.25) {
          this.stadium.setCameraMode("runner_chase");
        } else {
          this.stadium.setCameraMode("follow", focusVec);
        }

        if (this.phaseTimer >= (b.interceptTime || b.displayDuration)) {
          this._beginDefensiveThrow();
        }
      } else if (this.phase === "FIELDING_SCOOP" && this.fieldingScoop) {
        const fs = this.fieldingScoop;
        fs.elapsed += dt;
        const gloveBall = this.stadium.getFieldingBallWorldPos();
        if (gloveBall) {
          this.stadium.setBallPosition(gloveBall, 0x38bdf8, false);
        }
        const fRig = this.stadium.getRigByRoleIdx(fs.roleIdx);
        const fPos = fRig ? fRig.root.position : (gloveBall || new THREE.Vector3(0, 0, -25));
        if (fs.isGroundScoop) {
          this.stadium.setCameraMode("grounder_field", {
            ballPos: gloveBall || fPos,
            fielderPos: fPos,
            scooping: true
          });
        } else {
          this.stadium.setCameraMode("throw_follow", new THREE.Vector3(fPos.x, 1.5, fPos.z));
        }

        if (fs.elapsed >= fs.duration) {
          this.fieldingScoop = null;
          this._startThrowStep(0);
        }
      } else if (this.phase === "DEFENSE_THROW" && this.throwPlan) {
        const step = this.throwPlan.steps[this.throwPlan.currentIdx];
        step.elapsed += dt;
        const u = clamp(step.elapsed / step.duration, 0, 1);

        if (step.kind === "throw") {
          // Smooth parabolic throw from defender's hand into receiving/cut-off glove!
          const x = step.startPos.x + (step.endPos.x - step.startPos.x) * u;
          const z = step.startPos.z + (step.endPos.z - step.startPos.z) * u;
          const y = step.startPos.y + (step.endPos.y - step.startPos.y) * u + Math.sin(u * Math.PI) * step.arcHeight;
          this.stadium.setBallPosition({ x, y, z }, step.trailColor, false);

          // On throws heading to Catcher at Home Plate, cut cleanly to home_plate_cam to watch the slide-vs-tag race!
          if (step.toRole === "C" && u >= 0.35) {
            this.stadium.setCameraMode("home_plate_cam");
          } else {
            const camFocus = new THREE.Vector3(
              (x + step.endPos.x) * 0.5,
              Math.max(1.2, y),
              (z + step.endPos.z) * 0.5
            );
            this.stadium.setCameraMode("throw_follow", camFocus);
          }
        } else {
          // Unassisted 3U bag touch: frame 1B bag cleanly
          this.stadium.setCameraMode("throw_follow", step.endPos);
        }

        if (u >= 1) {
          this.audio.playGlovePop(true);
          const nextIdx = this.throwPlan.currentIdx + 1;
          if (nextIdx < this.throwPlan.steps.length) {
            // Immediately trigger Stage 2 relay / double-play pivot throw!
            this._startThrowStep(nextIdx);
          } else {
            this.stadium.hideBall();
            this._resolveBattedBallOutcome();
          }
        }
      } else if (this.phase === "STEAL_THROW" && this.stealThrow) {
        const th = this.stealThrow;
        th.elapsed += dt;
        const u = clamp(th.elapsed / th.duration, 0, 1);

        if (th.isStealHome) {
          // Play at Home Plate: catcher holds the ball sweeping down for the tag while runner slides in!
          this.stadium.setBallPosition({ x: 0.25 - u * 0.25, y: 1.15 - u * 0.75, z: -0.25 }, 0xfbbf24, false);
          this.stadium.setCameraMode("home_plate_cam");
        } else {
          const x = th.startPos.x + (th.endPos.x - th.startPos.x) * u;
          const z = th.startPos.z + (th.endPos.z - th.startPos.z) * u;
          const y = th.startPos.y + (th.endPos.y - th.startPos.y) * u + Math.sin(u * Math.PI) * 1.45;
          this.stadium.setBallPosition({ x, y, z }, 0xfbbf24, false);
          this.stadium.setCameraMode("steal_cam", th.endPos);
        }

        if (u >= 1) {
          this.audio.playGlovePop(true);
          this.stadium.hideBall();
          this._resolveStealThrowOutcome();
        }
      } else if (this.phase === "PICKOFF_PLAY" && this.pickoffState) {
        const po = this.pickoffState;
        po.elapsed += dt;
        const u = clamp(po.elapsed / po.duration, 0, 1);

        const x = po.startPos.x + (po.endPos.x - po.startPos.x) * u;
        const z = po.startPos.z + (po.endPos.z - po.startPos.z) * u;
        const y = po.startPos.y + (po.endPos.y - po.startPos.y) * u + Math.sin(u * Math.PI) * 0.75;
        this.stadium.setBallPosition({ x, y, z }, 0xfbbf24, false);
        this.stadium.setCameraMode("steal_cam", po.endPos);

        if (u >= 1) {
          this.audio.playGlovePop(true);
          this.stadium.hideBall();
          this.pickoffState = null;
          const baseIdx = po.targetBaseKey === "3B" ? 2 : po.targetBaseKey === "2B" ? 1 : 0;
          const baseName = po.targetBaseKey === "3B" ? "三壘" : po.targetBaseKey === "2B" ? "二壘" : "一壘";
          if (po.isOut) {
            this.outs++;
            this.bases[baseIdx] = null;
            this.audio.playStrikeoutSound();
            this.vfx.triggerBurst("strikeout", 0.5, 0.45);
            this.cb.showCallout(`漂亮牽制 (${po.scoreCode})！`, "PICKOFF OUT!!", `${po.runner.name} 回壘不及遭牽制出局！`, "type-k", 1.9);
            this.phase = "RESULT_HOLD";
            this.phaseTimer = 1.95;
          } else {
            this.cb.showCallout(`牽制${baseName}`, "SAFE (壓制離壘)", `${po.runner.name} 撲回壘包，盜壘意圖大幅降低！`, "type-out", 1.25);
            this.phase = "RESULT_HOLD";
            this.phaseTimer = 1.3;
          }
          this.cb.onUIUpdate();
        }
      } else if (this.phase === "ABS_REVIEW" && this.absReview) {
        const rev = this.absReview;
        rev.elapsed += dt;
        if (this.cb.onAbsFrame) this.cb.onAbsFrame(rev);

        // Trigger dramatic verdict sound & VFX at 1.45s when Hawkeye reveals the call!
        if (!rev.verdictPlayed && rev.elapsed >= 1.45) {
          rev.verdictPlayed = true;
          this.audio.playAbsVerdict(rev.overturned);
          if (rev.overturned) {
            this.vfx.triggerBurst("perfect", 0.5, 0.45);
            this.audio.playCrowdRoar(0.8);
          } else {
            this.vfx.addShake(0.28);
          }
        }

        if (rev.elapsed >= rev.duration) {
          this._finishAbsReview();
        }
      } else if (this.phase === "K_REPLAY" && this.kReplay) {
        const kr = this.kReplay;
        kr.stageElapsed += dt;

        // Keep ABS challenge countdown ticking smoothly across all 3 replay angles!
        const tm = this._getKReplayTiming();
        if (this.lastCalledPitchCtx && this.cb.onAbsCountdown) {
          this.cb.onAbsCountdown(tm.remain);
        }
        if (this.lastCalledPitchCtx && this.lastCalledPitchCtx.cpuAutoChallengeAt !== null) {
          this.lastCalledPitchCtx.cpuAutoChallengeAt -= dt;
          if (this.lastCalledPitchCtx.cpuAutoChallengeAt <= 0) {
            this.lastCalledPitchCtx.cpuAutoChallengeAt = null;
            if (this.triggerAbsChallenge("home")) return;
          }
        }

        const stageDur = kr.durations[kr.stage] || 1.6;
        if (kr.stage === "behind_pitcher" || kr.stage === "side_plate") {
          // Angle 1 (Behind Pitcher) & Angle 2 (Side Profile): Replay the exact strikeout pitch in ultra slow motion!
          const u = clamp(kr.stageElapsed / (stageDur * 0.8), 0, 1.12);
          const pos = kr.pitch.positionAt(u);
          this.stadium.setBallPosition(pos, kr.pitch.color, false);

          const camMode = kr.stage === "behind_pitcher" ? "k_replay_behind_pitcher" : "k_replay_side";
          this.stadium.setCameraMode(camMode, new THREE.Vector3(pos.x, pos.y, pos.z));

          if (kr.hadSwing && !kr.swingTriggered && u >= 0.66) {
            kr.swingTriggered = true;
            this.stadium.startSwingMotion(kr.matchup.batter.bats, false, false, kr.stage === "side_plate" ? 0.96 : 0.84);
            this.audio.playSwingWhoosh();
          }

          if (!kr.popTriggered && u >= 0.99) {
            kr.popTriggered = true;
            this.stadium.snapCatcherGloveOnReplay();
            this.audio.playGlovePop(true);
            this.vfx.triggerBurst("contact", 0.5, 0.52);
          }

          if (this.cb.onKReplayUpdate) {
            this.cb.onKReplayUpdate(kr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }

          if (kr.stageElapsed >= stageDur) {
            const nextStage = kr.stage === "behind_pitcher" ? "side_plate" : "mound";
            this._enterKReplayStage(nextStage, true);
          }
        } else {
          // Angle 3: Mound Hero Celebration Close-Up!
          if (this.cb.onKReplayUpdate) {
            this.cb.onKReplayUpdate(kr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (kr.stageElapsed >= stageDur) {
            this._finishKReplay();
          }
        }
      } else if (this.phase === "HR_REPLAY" && this.hrReplay) {
        const hr = this.hrReplay;
        hr.stageElapsed += dt;
        const tm = this._getHrReplayTiming();
        const stageDur = hr.durations[hr.stage] || 1.8;

        if (hr.stage === "hr_impact") {
          // Angle 1: Ultra slow-mo (0.28x) pitch meeting the barrel -> golden bat crack -> rocket launch off bat!
          const impactTime = 0.56;
          const p = clamp(hr.stageElapsed / stageDur, 0, 1);

          if (!hr.swingTriggered && hr.stageElapsed >= 0.24) {
            hr.swingTriggered = true;
            this.stadium.startSwingMotion(hr.matchup.batter.bats, true, true, 1.38);
          }

          let ballPos;
          if (hr.stageElapsed < impactTime) {
            const u = 0.58 + (hr.stageElapsed / impactTime) * 0.42;
            ballPos = hr.pitch.positionAt(u);
            this.stadium.setBallPosition(ballPos, hr.pitch.color, false);
          } else {
            if (!hr.impactTriggered) {
              hr.impactTriggered = true;
              this.audio.playBatCrack(1.0, true);
              this.vfx.triggerBurst("homerun", 0.5, 0.52);
              this.vfx.addShake(0.28);
              this.stadium.setBallPosition(hr.batted.positionAtTime(0), 0xfbbf24, true);
            }
            const postT = (hr.stageElapsed - impactTime) * 0.28;
            ballPos = hr.batted.positionAtTime(postT);
            this.stadium.setBallPosition(ballPos, 0xfbbf24, false);
          }

          this.stadium.setCameraMode("hr_replay_impact", { x: ballPos.x, y: ballPos.y, z: ballPos.z, w: p });

          if (this.cb.onHrReplayUpdate) {
            this.cb.onHrReplayUpdate(hr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (hr.stageElapsed >= stageDur) {
            this._enterHrReplayStage("hr_flight", true);
          }
        } else if (hr.stage === "hr_flight") {
          // Angle 2: Hero low-angle behind Home Plate gazing up at the towering golden HR arc over the fence!
          const frac = clamp(hr.stageElapsed / stageDur, 0, 1);
          const simTime = 0.06 + frac * Math.min(hr.batted.totalTime, 3.8);
          const pos = hr.batted.positionAtTime(simTime);
          this.stadium.setBallPosition(pos, 0xfbbf24, false);
          this.stadium.setCameraMode("hr_replay_flight", new THREE.Vector3(pos.x, pos.y, pos.z));

          if (!hr.fireworksTriggered && frac >= 0.55) {
            hr.fireworksTriggered = true;
            this.stadium.launchFireworks();
            this.audio.playCrowdRoar(0.88);
          }

          if (this.cb.onHrReplayUpdate) {
            this.cb.onHrReplayUpdate(hr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (hr.stageElapsed >= stageDur) {
            this._enterHrReplayStage("hr_home", true);
          }
        } else {
          // Angle 3: Home Plate Touch & Stomp Celebration!
          if (this.cb.onHrReplayUpdate) {
            this.cb.onHrReplayUpdate(hr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (hr.stageElapsed >= stageDur) {
            this._finishHrReplay();
          }
        }
      } else if (this.phase === "STEAL_REPLAY" && this.stealReplay) {
        const sr = this.stealReplay;
        sr.stageElapsed += dt;
        const tm = this._getStealReplayTiming();
        const stageDur = sr.durations[sr.stage] || 1.6;
        const th = sr.throwData;
        const p = clamp(sr.stageElapsed / stageDur, 0, 1);

        if (sr.stage === "steal_catcher") {
          // Angle 1: Slow-motion throwdown from behind catcher's shoulder (or 3B coach angle on Steal Home!)
          const u = clamp(sr.stageElapsed / (stageDur * 0.88), 0, 1);
          if (th.isStealHome) {
            this.stadium.setBallPosition({ x: 0.25 - u * 0.25, y: 1.15 - u * 0.72, z: -0.25 }, 0xfbbf24, false);
          } else {
            const x = th.startPos.x + (th.endPos.x - th.startPos.x) * u;
            const z = th.startPos.z + (th.endPos.z - th.startPos.z) * u;
            const y = th.startPos.y + (th.endPos.y - th.startPos.y) * u + Math.sin(u * Math.PI) * 1.45;
            this.stadium.setBallPosition({ x, y, z }, 0xfbbf24, false);
            this.stadium.setCameraMode("steal_replay_catcher", new THREE.Vector3(x, y, z));
          }
          if (!sr.popTriggered && u >= 0.98) {
            sr.popTriggered = true;
            this.audio.playGlovePop(true);
            if (!th.isSafe) this.stadium.stopTaggedOutRunners();
          }
          if (this.cb.onStealReplayUpdate) {
            this.cb.onStealReplayUpdate(sr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (sr.stageElapsed >= stageDur) {
            this._enterStealReplayStage("steal_tag", true);
          }
        } else if (sr.stage === "steal_tag") {
          // Angle 2: Ultra slow-motion (0.30x) dirt-level slide-vs-tag close-up at the base!
          const ballFinishFrac = th.isSafe ? 0.86 : 0.72;
          const u = clamp(0.42 + (p / ballFinishFrac) * 0.58, 0.42, 1);
          if (th.isStealHome) {
            const tagU = clamp(p / ballFinishFrac, 0, 1);
            this.stadium.setBallPosition({ x: 0.28 - tagU * 0.3, y: 1.12 - tagU * 0.74, z: -0.22 }, 0xfbbf24, false);
          } else {
            const x = th.startPos.x + (th.endPos.x - th.startPos.x) * u;
            const z = th.startPos.z + (th.endPos.z - th.startPos.z) * u;
            const y = th.startPos.y + (th.endPos.y - th.startPos.y) * u + Math.sin(u * Math.PI) * 1.45;
            this.stadium.setBallPosition({ x, y, z }, 0xfbbf24, false);
          }
          this.stadium.setCameraMode("steal_replay_tag", { x: th.endPos.x, y: th.endPos.y, z: th.endPos.z, w: p });

          if (!sr.popTriggered && u >= 0.99) {
            sr.popTriggered = true;
            this.audio.playGlovePop(true);
            if (th.isSafe) {
              this.vfx.triggerBurst("perfect", 0.5, 0.52);
            } else {
              this.stadium.stopTaggedOutRunners();
              this.vfx.triggerBurst("strikeout", 0.5, 0.52);
              this.vfx.addShake(0.24);
            }
          }

          if (this.cb.onStealReplayUpdate) {
            this.cb.onStealReplayUpdate(sr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (sr.stageElapsed >= stageDur) {
            this._enterStealReplayStage("steal_verdict", true);
          }
        } else {
          // Angle 3: Verdict Close-Up!
          if (!(th.isSafe && th.isStealHome)) {
            this.stadium.setCameraMode("steal_replay_verdict", { x: th.endPos.x, y: th.endPos.y, z: th.endPos.z, w: p });
          }
          if (this.cb.onStealReplayUpdate) {
            this.cb.onStealReplayUpdate(sr, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
          }
          if (sr.stageElapsed >= stageDur) {
            this._finishStealReplay();
          }
        }
      } else if (this.phase === "RESULT_HOLD") {
        // Handle optional CPU auto-challenge on missed calls against CPU
        if (this.lastCalledPitchCtx && this.lastCalledPitchCtx.cpuAutoChallengeAt !== null) {
          this.lastCalledPitchCtx.cpuAutoChallengeAt -= dt;
          if (this.lastCalledPitchCtx.cpuAutoChallengeAt <= 0) {
            this.lastCalledPitchCtx.cpuAutoChallengeAt = null;
            if (this.triggerAbsChallenge("home")) return;
          }
        }
        // Keep ABS countdown button text ticking smoothly
        if (this.lastCalledPitchCtx && this.cb.onAbsCountdown) {
          this.cb.onAbsCountdown(this.phaseTimer);
        }

        this.phaseTimer -= dt;
        if (this.phaseTimer <= 0) {
          if (!this._checkHalfInningOrGameOver()) {
            // Keep pitcher's pending ABS challenge button available into PITCH_SELECT when at-bat continues!
            const keepPitcherAbs = !!(
              this.lastCalledPitchCtx &&
              !this.lastCalledPitchCtx.wasPlayerBatting &&
              !this.lastCalledPitchCtx.alreadyChallenged &&
              !this.lastCalledPitchCtx.umpireCalledStrike &&
              (this.balls > 0 || this.strikes > 0)
            );
            this.prepareNextPitch(true, keepPitcherAbs);
          }
        }
      }
    }
  }

  global.CPBLGameEngine = BaseballGameEngine;
})(window);
