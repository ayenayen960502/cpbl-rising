// Core Baseball Match Engine & AI Controller for CPBL RISING
(function (global) {
  const { createPitchFlight, evaluateSwing, computeOutfieldProfile, clampInsideOutfieldWall, sampleHotColdZone, clamp } = global.CPBLPhysics;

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

      this.awayTeam = null; // Away team (bats Top)
      this.homeTeam = null; // Home team (bats Bottom & owns home stadium)
      this.playerSide = "away"; // "away" (先攻) | "home" (後攻・可拚再見勝)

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
      this.usedAwayPitchers = new Set(); // Pitchers already removed from the game (cannot re-enter)
      this.usedHomePitchers = new Set(); // CPU pitchers already removed from the game
      this.homeInningRunsAllowed = 0;    // Runs surrendered by current CPU pitcher in this inning
      this.awayBenchUsedIds = new Set(); // Bench players already inserted via PH / PR
      this.awayRemovedIds = new Set();   // Starters already substituted out of the game
      this.defenseShift = "normal";      // Tactical Defensive Alignment: "in" | "normal" | "deep"
      this.activeSkills = { batter: null, pitcher: null }; // Situational Clutch Skill activations
      this._announcedSkillKeys = new Set();
      this.battedBallLog = [];           // Statcast Spray Chart log for every fair ball in play
      this.walkOffInfo = null;           // Walk-Off Victory celebration metadata
      this._walkOffSplashFlags = { s1: false, s2: false };
      this._lastScoringContext = null;   // Tracks hero & play kind for Walk-Off detection
      this.inningScores = { away: [], home: [] }; // Per-inning Line Score arrays
      this.absChallenges = { away: 2, home: 2 }; // Official 2 challenges per team (retained on Overturned!)
      this.lastCalledPitchCtx = null; // Snapshot before last called ball/strike for clean ABS rollback
      this.absReview = null; // Active ABS Hawkeye review timer/state
      this.kReplay = null; // Active broadcast slow-motion Pitcher Strikeout Replay state
      this.hrReplay = null; // Active broadcast multi-angle Home Run Replay state
      this.stealReplay = null; // Active broadcast multi-angle Steal Base Replay state
      this.webGemReplay = null; // Active broadcast multi-angle Outfield Web Gem / Laser Assist Replay state
      this.batterStats = {}; // playerId -> { ab, h, hr, rbi, bb, k, sb }
      this.pitcherStats = {}; // pitcherId -> { outs, h, r, hr, bb, k, pitches, appeared }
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

    startMatch({ mode, awayTeam, homeTeam, autoAim, playerSide = "away" }) {
      this.resetState();
      this.mode = mode;
      this.maxInnings = mode === "match9" ? 9 : 3;
      this.autoAim = !!autoAim;
      this.playerSide = (mode === "match3" || mode === "match9") && playerSide === "home" ? "home" : "away";
      // Deep-clone match rosters so Pinch-Hitting / Pinch-Running substitutions NEVER mutate base saved rosters!
      this.awayTeam = JSON.parse(JSON.stringify(awayTeam));
      this.homeTeam = JSON.parse(JSON.stringify(homeTeam));

      this.pitchCounts = {
        away: new Array(this.awayTeam.pitchers.length).fill(0),
        home: new Array(this.homeTeam.pitchers.length).fill(0)
      };

      // Initialize batter & pitcher box stats for starters, bench, and bullpen
      [...this.awayTeam.batters, ...this.homeTeam.batters].forEach((b) => {
        this.batterStats[b.id] = { ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, k: 0, sb: 0 };
      });
      [...this.awayTeam.pitchers, ...this.homeTeam.pitchers].forEach((p) => {
        this.pitcherStats[p.id] = { outs: 0, h: 0, r: 0, hr: 0, bb: 0, k: 0, pitches: 0, appeared: false };
      });
      if (this.awayTeam.pitchers[0] && (mode === "match3" || mode === "match9")) {
        this.pitcherStats[this.awayTeam.pitchers[0].id].appeared = true;
      }
      if (this.homeTeam.pitchers[0]) this.pitcherStats[this.homeTeam.pitchers[0].id].appeared = true;
      this.inningScores = { away: [0], home: [] };

      // Derby uses Power slugger (clean-up #4 or highest power batter!)
      if (mode === "derby") {
        let bestIdx = 0;
        let bestPow = -1;
        const limit = Math.min(9, this.awayTeam.batters.length);
        for (let idx = 0; idx < limit; idx++) {
          if (this.awayTeam.batters[idx].power > bestPow) {
            bestPow = this.awayTeam.batters[idx].power;
            bestIdx = idx;
          }
        }
        this.awayBatterIdx = bestIdx;
        this.swingMode = "power";
      } else {
        this.swingMode = "contact";
      }

      this.stadium.updateStadiumBranding(this.homeTeam, this.awayTeam);
      this.prepareNextPitch(true);
    }

    getPlayerSide() {
      return this.playerSide === "home" ? "home" : "away";
    }

    getCpuSide() {
      return this.playerSide === "home" ? "away" : "home";
    }

    getPlayerTeam() {
      return this.playerSide === "home" ? this.homeTeam : this.awayTeam;
    }

    getCpuTeam() {
      return this.playerSide === "home" ? this.awayTeam : this.homeTeam;
    }

    getBattingSide() {
      if (this.mode === "batting" || this.mode === "derby") return "away";
      return this.isTop ? "away" : "home";
    }

    isPlayerBatting() {
      if (this.mode === "batting" || this.mode === "derby") return true;
      return this.getBattingSide() === this.getPlayerSide();
    }

    getCheerStatus() {
      const inactive = this.phase === "LOBBY" || this.phase === "GAME_OVER" || this.phase === "WALKOFF_CELEB" || !this.awayTeam || !this.homeTeam;
      if (inactive) {
        return { active: false, teamId: "my_team", teamName: "", themeName: "", isChance: false, isWalkOffChance: false, ducked: false };
      }
      const batSide = this.getBattingSide();
      const batTeam = batSide === "away" ? this.awayTeam : this.homeTeam;
      const risp = !!(this.bases[1] || this.bases[2]);
      const isWalkOffChance = !!(
        this.mode !== "batting" &&
        this.mode !== "derby" &&
        !this.isTop &&
        this.inning >= this.maxInnings &&
        this.homeScore <= this.awayScore &&
        (this.homeScore === this.awayScore || risp || (this.bases[0] && this.homeScore + 1 >= this.awayScore))
      );
      const isChance = this.mode !== "derby" && (risp || isWalkOffChance);
      const ducked =
        this.phase === "K_REPLAY" ||
        this.phase === "HR_REPLAY" ||
        this.phase === "STEAL_REPLAY" ||
        this.phase === "WEB_GEM_REPLAY" ||
        this.phase === "ABS_REVIEW";
      const theme = this.audio && this.audio.getCheerThemeInfo ? this.audio.getCheerThemeInfo(batTeam.id) : { name: "主場應援曲" };
      return {
        active: true,
        teamId: batTeam.id,
        teamName: batTeam.shortName,
        themeName: theme.name,
        isChance,
        isWalkOffChance,
        ducked
      };
    }

    _syncCheerAudio() {
      if (!this.audio || !this.audio.setCheerState) return;
      this.audio.setCheerState(this.getCheerStatus());
    }

    getCurrentMatchup() {
      const batSide = this.getBattingSide();
      const pitchSide = batSide === "away" ? "home" : "away";
      const battingTeam = batSide === "away" ? this.awayTeam : this.homeTeam;
      const pitchingTeam = pitchSide === "away" ? this.awayTeam : this.homeTeam;
      const lineupSize = Math.min(9, battingTeam.batters.length);
      const batterIdx = batSide === "away" ? this.awayBatterIdx : this.homeBatterIdx;
      const pitcherIdx = pitchSide === "away" ? this.awayPitcherIdx : this.homePitcherIdx;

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
      if (mode === "bunt" && this.mode === "derby") return;
      this.swingMode = mode === "power" ? "power" : mode === "bunt" ? "bunt" : "contact";
      if (this.stadium && this.stadium.setBatterBuntStance) {
        this.stadium.setBatterBuntStance(this.isPlayerBatting() && this.swingMode === "bunt");
      }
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

    setDefenseShift(shift, silent = false) {
      const next = shift === "in" ? "in" : shift === "deep" ? "deep" : "normal";
      const changed = this.defenseShift !== next;
      this.defenseShift = next;
      if (this.stadium && this.stadium.setDefenseShift) {
        this.stadium.setDefenseShift(next, changed);
      }
      if (!silent) {
        this.audio.playUiClick(next === "in" ? 760 : next === "deep" ? 560 : 660);
        const shiftText = next === "in"
          ? "趨前守備：壓迫短打＆淺外野，提防深遠長打！"
          : next === "deep"
            ? "防長打深站位：嚴防牆邊長打，淺外野空檔較大！"
            : "標準守備：均衡覆蓋內外野各守備區域";
        this.cb.showTelemetry("守備佈陣", "戰術切換", shiftText, next === "normal" ? "v-strike" : "v-perfect");
      }
      this.cb.onUIUpdate();
    }

    _applyCpuDefenseShift(m) {
      if (!this.isPlayerBatting() || this.mode === "derby") return;
      let want = "normal";
      const cpuScore = this.getCpuSide() === "home" ? this.homeScore : this.awayScore;
      const playerScore = this.getPlayerSide() === "home" ? this.homeScore : this.awayScore;
      const lead = cpuScore - playerScore;
      if (this.bases[2] && this.outs < 2 && Math.abs(lead) <= 2) {
        want = "in";
      } else if (this.inning >= this.maxInnings && lead >= 1 && lead <= 2 && !this.bases[2] && m && m.batter && (m.batter.power || 80) >= 85) {
        want = "deep";
      }
      if (want !== this.defenseShift) {
        this.setDefenseShift(want, true);
        if (want === "in") {
          this.cb.showTelemetry("對手佈陣", "對手戰術", "⚠️ 對手改採趨前守備（防德州安打／強迫取分）！", "v-out");
        } else if (want === "deep") {
          this.cb.showTelemetry("對手佈陣", "對手戰術", "🛡️ 對手改採防長打深站位（外野退深警戒區）！", "v-strike");
        }
      } else if (this.stadium && this.stadium.setDefenseShift) {
        this.stadium.setDefenseShift(want, false);
      }
    }

    // ==================== SITUATIONAL SKILL ACTIVATION & CLUTCH BUFFS ====================
    _resolveSkillDefinition(actor, isPitcher) {
      if (!actor) return null;
      const catalog = isPitcher
        ? {
            "火球連發": { name: "火球連發", desc: "球速 +3 km/h", bonus: { velocity: 3 } },
            "三振機器": { name: "三振機器", desc: "變化 +6", bonus: { movement: 6 } },
            "精密控球": { name: "精密控球", desc: "控球 +6", bonus: { control: 6 } },
            "鐵腕續航": { name: "鐵腕續航", desc: "控球 +4・變化 +3", bonus: { control: 4, movement: 3 } },
            "王牌壓制": { name: "王牌壓制", desc: "球速 +2・變化 +4", bonus: { velocity: 2, movement: 4 } },
            "終結者威壓": { name: "終結者威壓", desc: "球速 +3・變化 +4", bonus: { velocity: 3, movement: 4 } }
          }
        : {
            "重砲威壓": { name: "重砲威壓", desc: "力量 +6", bonus: { power: 6 } },
            "安打製造機": { name: "安打製造機", desc: "巧打 +6", bonus: { contact: 6 } },
            "鷹眼選球": { name: "鷹眼選球", desc: "選球 +6・巧打 +2", bonus: { eye: 6, contact: 2 } },
            "疾風快腿": { name: "疾風快腿", desc: "速度 +6・巧打 +3", bonus: { speed: 6, contact: 3 } },
            "台灣隊長氣場": { name: "台灣隊長氣場", desc: "巧打 +4・力量 +4", bonus: { contact: 4, power: 4 } },
            "五拍子球星": { name: "五拍子球星", desc: "全打擊能力 +3", bonus: { contact: 3, power: 3, eye: 3, speed: 3 } }
          };

      if (actor.skillName && catalog[actor.skillName]) {
        return catalog[actor.skillName];
      }

      // Derive signature clutch skill for CPBL default roster stars so every key matchup feels alive
      if (isPitcher) {
        if (actor.role === "CP") return catalog["終結者威壓"];
        if ((actor.velocity || 0) >= 152) return catalog["火球連發"];
        if ((actor.movement || 0) >= 87) return catalog["三振機器"];
        if ((actor.control || 0) >= 86) return catalog["精密控球"];
        if ((actor.ovr || 0) >= 86) return catalog["王牌壓制"];
        return null;
      } else {
        if ((actor.ovr || 0) >= 89) return catalog["台灣隊長氣場"];
        if ((actor.power || 0) >= 86) return catalog["重砲威壓"];
        if ((actor.contact || 0) >= 86) return catalog["安打製造機"];
        if ((actor.speed || 0) >= 88) return catalog["疾風快腿"];
        if ((actor.eye || 0) >= 87) return catalog["鷹眼選球"];
        return null;
      }
    }

    _evaluateActiveSkills(m) {
      if (!m || !m.batter || !m.pitcher) {
        this.activeSkills = { batter: null, pitcher: null };
        return;
      }
      const risp = !!(this.bases[1] || this.bases[2]);
      const basesLoaded = !!(this.bases[0] && this.bases[1] && this.bases[2]);
      const closeLate = this.inning >= this.maxInnings && Math.abs(this.awayScore - this.homeScore) <= 2;
      const fullCount = this.balls === 3 && this.strikes === 2;
      const twoStrikes = this.strikes === 2;
      const twoOutJam = this.outs === 2 && !!(this.bases[0] || this.bases[1] || this.bases[2]);

      let batSkill = null;
      const bDef = this._resolveSkillDefinition(m.batter, false);
      if (bDef) {
        let trig = null;
        if (this.mode === "derby") trig = "全壘打大賽";
        else if (basesLoaded) trig = "滿壘一擊";
        else if (risp) trig = "得點圈機會";
        else if (closeLate) trig = "決勝局關鍵打席";
        else if (fullCount) trig = "滿球數對決";
        if (trig) {
          batSkill = { ...bDef, triggerLabel: trig, actorName: m.batter.name };
        }
      }

      let pitSkill = null;
      const pDef = this._resolveSkillDefinition(m.pitcher, true);
      if (pDef && this.mode !== "derby") {
        let trig = null;
        if (m.pitcher.role === "CP" && this.inning >= this.maxInnings) trig = "終結者關門";
        else if (basesLoaded) trig = "滿壘危機壓制";
        else if (twoStrikes && (risp || closeLate || m.pitcher.ovr >= 86)) trig = "兩好球決勝球";
        else if (twoOutJam) trig = "兩出局化解危機";
        else if (risp && closeLate) trig = "得點圈危機";
        if (trig) {
          pitSkill = { ...pDef, triggerLabel: trig, actorName: m.pitcher.name };
        }
      }

      this.activeSkills = { batter: batSkill, pitcher: pitSkill };

      // Announce newly triggered clutch skills once per at-bat with crisp broadcast VFX!
      const maybeAnnounce = (side, sk) => {
        if (!sk) return;
        const key = `${side}:${sk.actorName}:${sk.name}`;
        if (this._announcedSkillKeys.has(key)) return;
        this._announcedSkillKeys.add(key);
        if (this.cb.onSkillActivated) {
          this.cb.onSkillActivated(side, sk);
        }
      };
      maybeAnnounce("batter", batSkill);
      maybeAnnounce("pitcher", pitSkill);
    }

    _getBuffedActor(actor, activeSkill) {
      if (!actor || !activeSkill || !activeSkill.bonus) return actor;
      const b = activeSkill.bonus;
      return {
        ...actor,
        contact: b.contact ? clamp((actor.contact || 75) + b.contact, 40, 99) : actor.contact,
        power: b.power ? clamp((actor.power || 75) + b.power, 40, 99) : actor.power,
        eye: b.eye ? clamp((actor.eye || 75) + b.eye, 40, 99) : actor.eye,
        speed: b.speed ? clamp((actor.speed || 75) + b.speed, 40, 99) : actor.speed,
        velocity: b.velocity ? clamp((actor.velocity || 145) + b.velocity, 120, 165) : actor.velocity,
        control: b.control ? clamp((actor.control || 75) + b.control, 40, 99) : actor.control,
        movement: b.movement ? clamp((actor.movement || 75) + b.movement, 40, 99) : actor.movement
      };
    }

    // ==================== INTENTIONAL WALK (IBB) SYSTEM ====================
    getIntentionalWalkAvailability() {
      if (this.mode === "derby" || this.isPlayerBatting()) return null;
      if (this.phase !== "PITCH_SELECT" || this.stealInProgress) return null;
      const firstOpenRisp = !this.bases[0] && !!(this.bases[1] || this.bases[2]);
      return {
        canIbb: true,
        isRecommended: firstOpenRisp,
        label: firstOpenRisp ? "敬遠保送 (I)" : "敬遠 (I)"
      };
    }

    triggerPlayerIntentionalWalk() {
      const avail = this.getIntentionalWalkAvailability();
      if (!avail) return false;
      this.lastCalledPitchCtx = null;
      this.audio.playUiClick(520);
      const m = this.getCurrentMatchup();
      this.cb.showTelemetry("敬遠保送", "IBB 戰術", `避開強打 #${m.batter.number} ${m.batter.name}，送上一壘！`, "v-ball");
      this._recordWalk(m, "戰術敬遠保送 (IBB)", true);
      return true;
    }

    _maybeCpuIntentionalWalk(m) {
      if (!this.isPlayerBatting() || this.mode === "derby" || this.mode === "batting") return false;
      if (this.balls !== 0 || this.strikes !== 0) return false;
      if (this.bases[0] || !(this.bases[1] || this.bases[2]) || this.outs >= 2) return false;
      const closeLate = this.inning >= this.maxInnings && Math.abs(this.homeScore - this.awayScore) <= 2;
      if (!closeLate) return false;
      if ((m.batter.power || 75) < 88) return false;
      if (Math.random() > 0.34) return false;

      this.lastCalledPitchCtx = null;
      const cpuTeam = this.getCpuTeam();
      this.cb.showTelemetry("對手戰術", "IBB 敬遠", `對手選擇敬遠保送強打 #${m.batter.number} ${m.batter.name}！`, "v-ball");
      this._recordWalk(m, `${cpuTeam ? cpuTeam.shortName : "對手"} 戰術敬遠保送 (IBB)`, true);
      return true;
    }

    _ensurePitcherStat(pitcher) {
      if (!pitcher) return null;
      if (!this.pitcherStats[pitcher.id]) {
        this.pitcherStats[pitcher.id] = { outs: 0, h: 0, r: 0, hr: 0, bb: 0, k: 0, pitches: 0, appeared: true };
      }
      this.pitcherStats[pitcher.id].appeared = true;
      return this.pitcherStats[pitcher.id];
    }

    _ensureInningSlot() {
      const idx = Math.max(0, this.inning - 1);
      const side = this.getBattingSide();
      while (this.inningScores[side].length <= idx) {
        this.inningScores[side].push(0);
      }
    }

    substitutePitcher(newIdx) {
      if (this.isPlayerBatting()) return false; // Player can only sub their own pitcher when pitching
      const pSide = this.getPlayerSide();
      const pTeam = this.getPlayerTeam();
      const curIdx = pSide === "away" ? this.awayPitcherIdx : this.homePitcherIdx;
      const usedSet = pSide === "away" ? this.usedAwayPitchers : this.usedHomePitchers;
      if (!pTeam || newIdx < 0 || newIdx >= pTeam.pitchers.length) return false;
      if (newIdx === curIdx || usedSet.has(newIdx)) return false;
      usedSet.add(curIdx);
      if (pSide === "away") this.awayPitcherIdx = newIdx;
      else this.homePitcherIdx = newIdx;
      this._ensurePitcherStat(pTeam.pitchers[newIdx]);
      this.selectedPitchIdx = 0;
      this.audio.playUiClick(540);
      this.prepareNextPitch(true);
      this.cb.showCallout("牛棚換投", `#${pTeam.pitchers[newIdx].number} ${pTeam.pitchers[newIdx].name} 登板！`, "PITCHING CHANGE", "type-k", 1.65);
      return true;
    }

    // ==================== CPU AUTOMATIC BULLPEN MANAGER AI ====================
    _maybeCpuPitchingChange() {
      const cpuTeam = this.getCpuTeam();
      if (this.mode === "derby" || !this.isPlayerBatting() || !cpuTeam) return null;
      if (this.balls !== 0 || this.strikes !== 0) return null; // Only evaluate between batters / start of half-inning
      const staff = cpuTeam.pitchers || [];
      if (staff.length <= 1) return null;

      const cpuSide = this.getCpuSide();
      const curIdx = cpuSide === "away" ? this.awayPitcherIdx : this.homePitcherIdx;
      const usedSet = cpuSide === "away" ? this.usedAwayPitchers : this.usedHomePitchers;
      const curP = staff[curIdx];
      const thrown = this.pitchCounts[cpuSide][curIdx] || 0;
      const maxP = Math.max(25, (curP.stamina || 85) * 0.95);
      const stamRatio = clamp(1 - thrown / maxP, 0.22, 1.0);
      const availIdxList = staff
        .map((p, i) => ({ p, i }))
        .filter((item) => item.i !== curIdx && !usedSet.has(item.i));
      if (availIdxList.length === 0) return null;

      const isFinalOrExtra = this.inning >= this.maxInnings;
      const cpuScore = cpuSide === "home" ? this.homeScore : this.awayScore;
      const playerScore = this.getPlayerSide() === "home" ? this.homeScore : this.awayScore;
      const lead = cpuScore - playerScore;
      const isShortMatch = this.maxInnings <= 3;

      let targetIdx = -1;
      let reason = "";

      // 1. Save / Tie-Game Closer Situation in the final or extra inning -> summon CP!
      if (isFinalOrExtra && lead >= 0 && lead <= 3 && curP.role !== "CP") {
        const closer = availIdxList.find((x) => x.p.role === "CP");
        if (closer) {
          targetIdx = closer.i;
          reason = lead > 0 ? `第 ${this.inning} 局領先關門！終結者登板！` : `決勝局平手危機！終結者提前登板！`;
        }
      }

      // 2. Fatigue or heavy damage -> call fresh RP (or CP in late innings / fresh SP as emergency long relief)
      if (targetIdx < 0) {
        const lowStamina = stamRatio <= (isShortMatch ? 0.56 : 0.44);
        const shelledThisInning = this.homeInningRunsAllowed >= (isShortMatch ? 2 : 3);
        const highPitchCount = thrown >= (isShortMatch ? 24 : 62) && (this.homeInningRunsAllowed >= 1 || this.bases[0] || this.bases[1] || this.bases[2]);
        const lateRelief = isFinalOrExtra && thrown >= 14 && curP.role === "SP";

        if (lowStamina || shelledThisInning || highPitchCount || lateRelief) {
          const priority = isFinalOrExtra ? ["CP", "RP", "SP"] : ["RP", "SP", "CP"];
          for (const roleWant of priority) {
            const pick = availIdxList.find((x) => x.p.role === roleWant);
            if (pick) {
              targetIdx = pick.i;
              break;
            }
          }
          if (targetIdx < 0) targetIdx = availIdxList[0].i;
          reason = shelledThisInning
            ? `原投手遭遇亂流失分，對手緊急換投止血！`
            : lowStamina
              ? `先發體力下降（${Math.round(stamRatio * 100)}%），牛棚接力登板！`
              : `戰術牛棚調度，換上生力軍登板！`;
        }
      }

      if (targetIdx < 0) return null;

      const oldP = curP;
      const newP = staff[targetIdx];
      usedSet.add(curIdx);
      if (cpuSide === "away") this.awayPitcherIdx = targetIdx;
      else this.homePitcherIdx = targetIdx;
      this._ensurePitcherStat(newP);
      this.homeInningRunsAllowed = 0;
      this.lastAtBatPitch = null;
      this.samePitchStreak = 0;
      return { oldPitcher: oldP, newPitcher: newP, reason };
    }

    // ==================== PINCH HITTER (PH) & PINCH RUNNER (PR) BENCH SYSTEM ====================
    getBenchOptions() {
      const pTeam = this.getPlayerTeam();
      if (!pTeam || this.mode === "derby") {
        return { canSubstitute: false, reason: "全壘打大賽不支援板凳調度", bench: [], runnersOnBase: [], activeBatter: null };
      }
      const isOffense = this.isPlayerBatting();
      const validPhase = this.phase === "PRE_PITCH" || this.phase === "WINDUP" || this.phase === "RESULT_HOLD";
      const lineupSize = Math.min(9, pTeam.batters.length);
      const pBatIdx = this.getPlayerSide() === "away" ? this.awayBatterIdx : this.homeBatterIdx;
      const activeSlot = pBatIdx % lineupSize;
      const activeBatter = pTeam.batters[activeSlot] || null;
      const bench = [];
      for (let i = lineupSize; i < pTeam.batters.length; i++) {
        const p = pTeam.batters[i];
        if (!p) continue;
        bench.push({
          benchIdx: i,
          player: p,
          used: this.awayBenchUsedIds.has(p.id)
        });
      }
      const baseLabels = ["一壘", "二壘", "三壘"];
      const runnersOnBase = [];
      for (let b = 0; b < 3; b++) {
        if (this.bases[b]) {
          runnersOnBase.push({ baseIdx: b, baseLabel: baseLabels[b], runner: this.bases[b] });
        }
      }
      return {
        canSubstitute: isOffense && validPhase && !this.stealInProgress,
        isOffense,
        validPhase,
        activeSlot,
        activeBatter,
        runnersOnBase,
        bench
      };
    }

    pinchHit(benchIdx) {
      const opts = this.getBenchOptions();
      if (!opts.canSubstitute) return false;
      const entry = opts.bench.find((x) => x.benchIdx === benchIdx && !x.used);
      if (!entry) return false;

      const pTeam = this.getPlayerTeam();
      const slotIdx = opts.activeSlot;
      const oldBatter = pTeam.batters[slotIdx];
      const newBatter = entry.player;

      // Preserve the vacated lineup slot's defensive position so all 9 field positions remain intact when switching to defense!
      const assignedPos = oldBatter ? oldBatter.pos : newBatter.pos;
      newBatter.primaryPos = newBatter.primaryPos || newBatter.pos;
      newBatter.pos = assignedPos;
      newBatter.isPinchSub = true;

      pTeam.batters[slotIdx] = newBatter;
      this.awayBenchUsedIds.add(newBatter.id);
      if (oldBatter) this.awayRemovedIds.add(oldBatter.id);
      if (!this.batterStats[newBatter.id]) {
        this.batterStats[newBatter.id] = { ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, k: 0, sb: 0 };
      }

      const m = this.getCurrentMatchup();
      this.stadium.syncMatchupVisuals({
        battingTeam: m.battingTeam,
        pitchingTeam: m.pitchingTeam,
        batter: m.batter,
        pitcher: m.pitcher,
        bases: this.bases
      });
      if (this.stadium.setBatterBuntStance) {
        this.stadium.setBatterBuntStance(this.swingMode === "bunt");
      }
      this._syncStadiumScoreboard("PINCH HITTER!!", `代打 #${newBatter.number} ${newBatter.name} 登場！`);
      this.audio.playLevelUpSound();
      this.cb.showCallout(
        `代打登場！接替 ${oldBatter ? oldBatter.name : ""}`,
        `#${newBatter.number} ${newBatter.name}`,
        `OVR ${newBatter.ovr} ・ 巧打 ${newBatter.contact} ・ 力量 ${newBatter.power} ・ 速度 ${newBatter.speed}`,
        "type-hit",
        1.85
      );
      if (this.phase === "PRE_PITCH") {
        this.phaseTimer = Math.max(this.phaseTimer, 1.35);
      }
      this.cb.onUIUpdate();
      return true;
    }

    pinchRun(baseIdx, benchIdx) {
      const opts = this.getBenchOptions();
      if (!opts.canSubstitute) return false;
      if (baseIdx < 0 || baseIdx > 2 || !this.bases[baseIdx]) return false;
      const entry = opts.bench.find((x) => x.benchIdx === benchIdx && !x.used);
      if (!entry) return false;

      const pTeam = this.getPlayerTeam();
      const oldRunner = this.bases[baseIdx];
      const newRunner = entry.player;
      const lineupSize = Math.min(9, pTeam.batters.length);
      const slotIdx = pTeam.batters.slice(0, lineupSize).findIndex((b) => b && b.id === oldRunner.id);

      const assignedPos = oldRunner.pos || newRunner.pos;
      newRunner.primaryPos = newRunner.primaryPos || newRunner.pos;
      newRunner.pos = assignedPos;
      newRunner.isPinchSub = true;

      if (slotIdx >= 0) {
        pTeam.batters[slotIdx] = newRunner;
      }
      this.bases[baseIdx] = newRunner;
      this.awayBenchUsedIds.add(newRunner.id);
      this.awayRemovedIds.add(oldRunner.id);
      if (!this.batterStats[newRunner.id]) {
        this.batterStats[newRunner.id] = { ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, k: 0, sb: 0 };
      }

      const m = this.getCurrentMatchup();
      this.stadium.syncMatchupVisuals({
        battingTeam: m.battingTeam,
        pitchingTeam: m.pitchingTeam,
        batter: m.batter,
        pitcher: m.pitcher,
        bases: this.bases
      });
      this._syncStadiumScoreboard("PINCH RUNNER!!", `快腿代跑 #${newRunner.number} ${newRunner.name} 上壘！`);
      this.audio.playLevelUpSound();
      const baseLabel = baseIdx === 0 ? "一壘" : baseIdx === 1 ? "二壘" : "三壘";
      this.cb.showCallout(
        `${baseLabel}代跑登場！接替 ${oldRunner.name}`,
        `#${newRunner.number} ${newRunner.name}`,
        `速度 ${newRunner.speed}！隨時準備發動盜壘施壓！`,
        "type-hit",
        1.85
      );
      if (this.phase === "PRE_PITCH") {
        this.phaseTimer = Math.max(this.phaseTimer, 1.45);
      }
      this.cb.onUIUpdate();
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
      this.webGemReplay = null;
      if (this.cb.onKReplayEnd) this.cb.onKReplayEnd();
      if (this.cb.onHrReplayEnd) this.cb.onHrReplayEnd();
      if (this.cb.onStealReplayEnd) this.cb.onStealReplayEnd();
      if (this.cb.onWebGemReplayEnd) this.cb.onWebGemReplayEnd();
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

      // Evaluate CPU automatic bullpen change between batters / at start of inning!
      const cpuSub = this._maybeCpuPitchingChange();
      if (cpuSub) syncVisuals = true;

      this._ensureInningSlot();
      const m = this.getCurrentMatchup();
      this._ensurePitcherStat(m.pitcher);
      this._evaluateActiveSkills(m);
      if (this.isPlayerBatting()) {
        this._applyCpuDefenseShift(m);
      } else if (this.stadium && this.stadium.setDefenseShift) {
        this.stadium.setDefenseShift(this.defenseShift, false);
      }
      if (syncVisuals) {
        this.stadium.syncMatchupVisuals({
          battingTeam: m.battingTeam,
          pitchingTeam: m.pitchingTeam,
          batter: m.batter,
          pitcher: m.pitcher,
          bases: this.bases
        });
      }
      if (this.stadium.setBatterBuntStance) {
        this.stadium.setBatterBuntStance(this.isPlayerBatting() && this.swingMode === "bunt");
      }

      if (!cpuSub && this._maybeCpuIntentionalWalk(m)) {
        return;
      }

      if (cpuSub) {
        const cpuT = this.getCpuTeam() || this.homeTeam;
        this.audio.playUiClick(780);
        this._syncStadiumScoreboard("PITCHING CHANGE", `${cpuT.shortName}換投 #${cpuSub.newPitcher.number} ${cpuSub.newPitcher.name} (${cpuSub.newPitcher.role})`);
        this.cb.showCallout(
          `${cpuT.name} 牛棚換投 (${cpuSub.newPitcher.role})`,
          `#${cpuSub.newPitcher.number} ${cpuSub.newPitcher.name} 登板！`,
          cpuSub.reason,
          "type-k",
          2.05
        );
      } else {
        this._syncStadiumScoreboard();
      }

      if (this.isPlayerBatting()) {
        this.stadium.setCameraMode("batting");
        this.phase = "PRE_PITCH";
        // Give slightly more pre-pitch breath when a steal option or CPU pitching change just happened!
        this.phaseTimer = cpuSub
          ? 2.15
          : this.mode === "derby"
            ? 0.65
            : (this.getStealAvailability() ? 1.45 : 0.92);
      } else {
        this.stadium.setCameraMode("pitching");
        this.phase = "PITCH_SELECT";
        this.phaseTimer = 0;
        this.selectedPitchIdx = Math.min(this.selectedPitchIdx, m.pitcher.pitches.length - 1);
      }
      this._syncCheerAudio();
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
      const pStat = this._ensurePitcherStat(m.pitcher);
      if (th.struckOutOnPitch) {
        this.outs++;
        this.balls = 0;
        this.strikes = 0;
        this.batterStats[m.batter.id].ab++;
        this.batterStats[m.batter.id].k++;
        if (pStat) { pStat.k++; pStat.outs++; }
        this.pitcherKs[m.pitcher.id] = (this.pitcherKs[m.pitcher.id] || 0) + 1;
        if (this.getBattingSide() === "away") this.teamStats.awayK++;
        else this.teamStats.homeK++;
        this._advanceBatterIndex();
      }

      if (th.isSafe) {
        // SAFE!! Advance stealing runners from highest base downward (endBase === 4 scores a run!)
        let stealRuns = 0;
        const sorted = [...st.runners].sort((a, b) => b.fromBase - a.fromBase);
        sorted.forEach((item) => {
          if (item.runner && this.batterStats[item.runner.id]) {
            this.batterStats[item.runner.id].sb = (this.batterStats[item.runner.id].sb || 0) + 1;
          }
          if (item.toBase >= 4) {
            this._lastScoringContext = { kind: "STEAL", hero: item.runner || m.batter, detail: "盜本壘逆轉超前分！" };
          }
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
        if (pStat) pStat.outs++;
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
      this._syncCheerAudio();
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
        pitcherStats: JSON.parse(JSON.stringify(this.pitcherStats)),
        inningScores: JSON.parse(JSON.stringify(this.inningScores)),
        battedBallLog: JSON.parse(JSON.stringify(this.battedBallLog)),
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
      if (snap.pitcherStats) this.pitcherStats = JSON.parse(JSON.stringify(snap.pitcherStats));
      if (snap.inningScores) this.inningScores = JSON.parse(JSON.stringify(snap.inningScores));
      if (snap.battedBallLog) this.battedBallLog = JSON.parse(JSON.stringify(snap.battedBallLog));
      this.pitcherKs = { ...(snap.pitcherKs || {}) };
      this.atBatPitches = JSON.parse(JSON.stringify(snap.atBatPitches || []));
      this.teamStats = { ...snap.teamStats };
    }

    // Check if the player can challenge the immediately preceding called ball/strike
    getAbsChallengeAvailability() {
      if (this.mode === "derby" || !this.lastCalledPitchCtx) return null;
      const ctx = this.lastCalledPitchCtx;
      if (ctx.alreadyChallenged) return null;
      const pSide = this.getPlayerSide();
      if ((this.absChallenges[pSide] || 0) <= 0) return null;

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
        remaining: this.absChallenges[pSide],
        calledText: calledStrike ? "好球 STRIKE" : "壞球 BALL",
        isBorderline: ctx.pitch.isBorderline,
        inPitchSelect: this.phase === "PITCH_SELECT",
        timeLeft: Math.max(0, timeLeft)
      };
    }

    triggerAbsChallenge(challengerSide = null) {
      if (!this.lastCalledPitchCtx) return false;
      const side = challengerSide || this.getPlayerSide();
      const isPlayerChallenger = side === this.getPlayerSide();
      const ctx = this.lastCalledPitchCtx;
      const validPhase =
        this.phase === "RESULT_HOLD" ||
        this.phase === "K_REPLAY" ||
        (isPlayerChallenger && !ctx.wasPlayerBatting && this.phase === "PITCH_SELECT");
      if (!validPhase) return false;
      if (ctx.alreadyChallenged) return false;
      if ((this.absChallenges[side] || 0) <= 0) return false;

      if (this.kReplay) {
        this.kReplay = null;
        if (this.cb.onKReplayEnd) this.cb.onKReplayEnd();
      }

      ctx.alreadyChallenged = true;
      const overturned = ctx.umpireCalledStrike !== ctx.trueIsStrike;
      if (!overturned) {
        this.absChallenges[side] = Math.max(0, this.absChallenges[side] - 1);
      }

      const challengerTeam = side === "away" ? this.awayTeam : this.homeTeam;
      const isPitcherSide = (isPlayerChallenger && !ctx.wasPlayerBatting) || (!isPlayerChallenger && ctx.wasPlayerBatting);
      this.absReview = {
        challengerSide: side,
        challengerRoleLabel: isPitcherSide ? "投手／捕手" : "打者",
        challengerTeamName: challengerTeam.name,
        batter: ctx.matchup.batter,
        pitcher: ctx.matchup.pitcher,
        remainingAfter: this.absChallenges[side],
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
      this._syncCheerAudio();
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
      const cpuSide = this.getCpuSide();
      if (!fromAbsOverturn && this.lastCalledPitchCtx && (this.absChallenges[cpuSide] || 0) > 0) {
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

      const buffedBat = this._getBuffedActor(m.batter, this.activeSkills.batter);
      const buffedPit = this._getBuffedActor(m.pitcher, this.activeSkills.pitcher);
      const result = evaluateSwing({
        pitch: this.currentPitch,
        timingDeltaSec: timingDelta,
        cursorNormX: cursorX,
        cursorNormY: cursorY,
        batter: buffedBat,
        pitcher: buffedPit,
        swingMode: this.swingMode,
        tuning: this.tuning,
        defenseLineup: this.stadium.getDefensiveRosterMap(),
        allowWallRob: this.mode !== "derby",
        hasRunners: !!(this.bases[0] || this.bases[1] || this.bases[2]),
        defenseShift: this.defenseShift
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

      const buffedPit = this._getBuffedActor(m.pitcher, this.activeSkills.pitcher);
      this.currentPitch = createPitchFlight({
        pitcher: buffedPit,
        pitchSpec,
        targetNormX: worldTargetX,
        targetNormY: worldTargetY,
        releaseQuality,
        staminaRatio: m.staminaRatio,
        tuning: this.tuning
      });
      this.currentPitch.releaseText = releaseText;

      const pSide = this.getPlayerSide();
      const pPitIdx = pSide === "away" ? this.awayPitcherIdx : this.homePitcherIdx;
      this.pitchCounts[pSide][pPitIdx]++;
      const psPlayer = this._ensurePitcherStat(m.pitcher);
      if (psPlayer) psPlayer.pitches++;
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

      const buffedCpuPit = this._getBuffedActor(m.pitcher, this.activeSkills.pitcher);
      this.currentPitch = createPitchFlight({
        pitcher: buffedCpuPit,
        pitchSpec,
        targetNormX: targetX,
        targetNormY: targetY,
        releaseQuality: this.mode === "derby" ? 0.92 : 0.78 + Math.random() * 0.2,
        staminaRatio: m.staminaRatio,
        tuning: this.tuning
      });

      const cpuSide = this.getCpuSide();
      const cPitIdx = cpuSide === "away" ? this.awayPitcherIdx : this.homePitcherIdx;
      this.pitchCounts[cpuSide][cPitIdx]++;
      const psCpu = this._ensurePitcherStat(m.pitcher);
      if (psCpu) psCpu.pitches++;
      this.stadium.startPitchMotion(m.pitcher.throws);
      this.phase = "WINDUP";
      this.phaseTimer = 0.36;
      this.cb.onUIUpdate();
    }

    _planCpuBatterDecision(m) {
      const p = this.currentPitch;
      const buffedBat = this._getBuffedActor(m.batter, this.activeSkills.batter);
      const eyeSkill = buffedBat.eye / 100;
      const contactSkill = buffedBat.contact / 100;
      const distFromCenter = Math.hypot(p.plateNorm.nx, p.plateNorm.ny);
      const relQ = typeof p.releaseQuality === "number" ? p.releaseQuality : 0.8;
      const hotCold = sampleHotColdZone(buffedBat, p.plateNorm.nx, p.plateNorm.ny);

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
        // Batters love attacking their Red Hot Zones and freeze slightly more on painted Cold corners!
        const cornerFreeze = distFromCenter > 0.78 && this.strikes < 2 ? 0.16 : 0;
        const hzAggro = hotCold > 0 ? 0.11 : hotCold < 0 ? -0.05 : 0;
        swingProb = clamp(
          0.58 - cornerFreeze + hzAggro + (this.strikes === 2 ? 0.34 : 0) - (this.balls === 3 && this.strikes === 0 ? 0.38 : 0),
          0.18,
          0.94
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
        // Realistic timing & cursor errors that genuinely reward corner painting, Cold Zone targeting, PERFECT release & speed changes!
        const edgeDifficulty = clamp((distFromCenter - 0.3) * 0.055, 0, 0.068);
        const releaseDifficulty = (relQ - 0.45) * 0.065; // Mistake pitch (<0.45) makes CPU lock in!
        const pitchGradeBonus = p.pitchSpec.grade === "S" ? 0.028 : p.pitchSpec.grade === "A" ? 0.015 : 0;
        const veloBonus = clamp((p.velocityKmh - 144) * 0.0022, -0.01, 0.032);
        const outOfZonePenalty = p.isStrike ? 0 : 0.052;
        const hzErrMult = hotCold > 0 ? 0.84 : hotCold < 0 ? 1.18 : 1.0;

        const baseTimingErr =
          (0.118 - contactSkill * 0.042 + edgeDifficulty + releaseDifficulty + pitchGradeBonus + veloBonus + outOfZonePenalty + deceptionBonus) *
          diffErrMult * hzErrMult;
        const timingErr = clamp(baseTimingErr, 0.042, 0.24);
        const timingOffset = (Math.random() - 0.5) * 2 * timingErr;

        const cursorSpread =
          (0.92 - contactSkill * 0.34 + edgeDifficulty * 4.2 + releaseDifficulty * 3.8 + (p.isStrike ? 0 : 0.38) + (p.pitchSpec.type !== "4SFB" ? 0.18 : 0)) *
          diffErrMult * hzErrMult;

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

    // Unified Tag-Up evaluator so outfield throw target, 3D runners, and scoring logic ALWAYS match 100%!
    _getTagUpFlags(b) {
      const canTag = !!(b && b.outcome === "OUT" && b.isSacFlyCandidate && this.outs < 2);
      const r3Tags = !!(canTag && this.bases[2]);
      const deepCenterOrRight = b && (b.assignedFielderIdx === 5 || b.assignedFielderIdx === 6 || (b.carryDistance || 0) >= 82);
      const r2CanAdvance = !!(this.bases[1] && (!this.bases[2] || r3Tags));
      const r2Tags = !!(canTag && r2CanAdvance && (deepCenterOrRight || (this.bases[1].speed || 80) >= 82));
      return { r3Tags, r2Tags, anyTag: r3Tags || r2Tags };
    }

    _handleSwingResolution(result, m, isPlayer) {
      this.currentSwing = result;
      const isHR = result.contact && result.batted && result.batted.outcome === "HR";
      this.stadium.startSwingMotion(m.batter.bats, this.swingMode === "power", isHR, null, !!result.isBunt);

      if (!result.contact) {
        this.audio.playSwingWhoosh();
        this.cb.showTelemetry(this.currentPitch.pitchSpec.name, this.currentPitch.velocityKmh, result.verdict, "v-strike");
        // Let ball finish traveling into catcher's glove
        return;
      }

      // Ball contacted!
      this.audio.playBatCrack(result.isBunt ? 0.28 : result.contactQuality, isHR);
      this.cb.flashContactPoint(this.currentPitch.plateNorm, this.isPlayerBatting());

      if (isHR) {
        this.hrSlowMoTimer = 0.44; // Cinematic slow-mo off the barrel on Home Runs!
        this.vfx.triggerBurst("homerun", 0.5, 0.5);
        this.stadium.launchFireworks();
        this._syncStadiumScoreboard("HOME RUN!!", `#${m.batter.number} ${m.batter.name} ・ ${result.exitVeloKmh} km/h ・ ${result.batted.carryDistance} m`);
      } else if (!result.isBunt && result.contactQuality >= 0.8) {
        this.vfx.triggerBurst("perfect", 0.5, 0.52);
      } else {
        this.vfx.triggerBurst("contact", 0.5, 0.52);
      }

      const hzTag = !result.isFoul && !result.isBunt && result.hotCold > 0
        ? " ・ 🔥紅區狙擊"
        : !result.isFoul && !result.isBunt && result.hotCold < 0
          ? " ・ ❄️冷區壓制"
          : "";
      this.cb.showTelemetry(
        `${result.verdict} ・ ${result.timingLabel}`,
        result.exitVeloKmh,
        (result.isBunt ? "短打觸擊" : `仰角 ${result.launchAngleDeg}°`) + hzTag,
        result.isFoul ? "v-out" : result.contactQuality >= 0.8 ? "v-perfect" : "v-strike"
      );

      this.phase = "BALL_IN_PLAY";
      this.phaseTimer = 0;
      // Compute realistic defensive intercept time & 3D glove height so fielders snag flyballs cleanly IN MID-AIR
      // (including diving layouts, wall-leaping HR robberies, & foul pop-outs!) and charge short bunts cleanly!
      const b = result.batted;
      const isGroundBall = !!b.isGroundBall;
      let interceptTime = b.displayDuration;
      let customInterceptPos = null;
      b.infieldDiveMiss = null;
      b.wallImpactTriggered = false;
      b.bounceDustTriggered = false;

      const findTimeAtDist = (targetDist) => {
        if (!b.samples || b.samples.length === 0) return b.displayDuration;
        for (let i = 0; i < b.samples.length; i++) {
          const s = b.samples[i];
          if (Math.hypot(s.x, s.z) >= targetDist) return s.t;
        }
        return b.samples[b.samples.length - 1].t;
      };

      if (b.isBunt && isGroundBall && b.outcome !== "FOUL") {
        // Short deadened bunt rolling down 1B or 3B line (10-22m): Catcher, 3B, or 1B charges aggressively!
        interceptTime = clamp(Math.min(b.totalTime, Math.max(b.firstBounceTime + 0.42, 0.92)), 0.78, 1.55);
        const bPt = b.positionAtTime(interceptTime);
        const bDist = Math.hypot(bPt.x, bPt.z);
        if (bDist < 8.5) b.assignedFielderIdx = "C";
        else b.assignedFielderIdx = bPt.x >= 0 ? 0 : 3;
      } else if (b.outcome === "OUT") {
        if (isGroundBall) {
          // Let rolling groundballs genuinely travel to the infielders' fielding arc (~27.5m) so you clearly watch the defender charge & scoop!
          const arcTime = findTimeAtDist(27.5);
          interceptTime = clamp(Math.max(b.firstBounceTime + 0.36, arcTime), 0.86, Math.min(1.68, b.displayDuration));
        } else if (b.catchTime != null && b.catchPos) {
          // Authentic mid-air catch point BEFORE the ball touches the grass (fixes ground-scoop bug on flyouts!)
          interceptTime = clamp(b.catchTime, 0.45, Math.max(0.5, b.totalTime));
          customInterceptPos = { x: b.catchPos.x, y: Math.max(0.4, b.catchPos.y), z: b.catchPos.z };
        } else {
          interceptTime = clamp(Math.max(0.55, b.firstBounceTime - 0.1), 0.55, b.displayDuration);
          const airPt = b.positionAtTime(interceptTime);
          customInterceptPos = { x: airPt.x, y: Math.max(1.55, airPt.y), z: airPt.z };
        }
      } else if (b.outcome === "1B" || b.outcome === "2B" || b.outcome === "3B") {
        if (isGroundBall && b.outcome === "1B") {
          // Groundball single shoots past a diving infielder and rolls onto the outfield grass (~54m) where LF/CF/RF charges in to scoop!
          const passTime = findTimeAtDist(28.5);
          const ofTime = findTimeAtDist(54.0);
          interceptTime = clamp(Math.max(b.firstBounceTime + 0.72, ofTime), 1.38, b.totalTime);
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
        } else if (b.hitWall && b.wallHitTime != null) {
          // Wall-banging extra-base hit: let ball smash the padded outfield wall & carom into the warning track first!
          interceptTime = clamp(b.wallHitTime + 0.58, b.wallHitTime + 0.34, Math.min(b.totalTime, 4.75));
        } else {
          // Outfield gap double/triple or bloop/line-drive single: let ball land & bounce across grass as outfielder runs it down!
          const chaseExtra = b.outcome === "1B" ? 0.56 : 0.88;
          interceptTime = clamp(b.firstBounceTime + chaseExtra, 1.15, Math.min(b.totalTime, 4.65));
        }
      }
      b.interceptTime = interceptTime;
      if (customInterceptPos) {
        b.interceptPos = customInterceptPos;
      } else {
        const icPos = b.positionAtTime(interceptTime);
        const safeIc = icPos.z < -18 ? clampInsideOutfieldWall(icPos.x, icPos.z, 1.25) : icPos;
        b.interceptPos = { x: safeIc.x, y: Math.max(0.08, icPos.y), z: safeIc.z };
      }

      if (b.outcome !== "FOUL") {
        const allowPitcherPreCover = b.outcome === "OUT" && isGroundBall;
        const isHitPlay = b.outcome === "1B" || b.outcome === "2B" || b.outcome === "3B";
        const tagFlags = this._getTagUpFlags(b);
        const cutOffTargetBase = (this.bases[1] || this.bases[2] || tagFlags.r3Tags)
          ? (tagFlags.r2Tags && !tagFlags.r3Tags ? "3B" : "HOME")
          : (this.bases[0] || b.outcome === "3B")
            ? "3B"
            : "2B";

        this.stadium.sendFielderToward(b.interceptPos, b.interceptTime, allowPitcherPreCover, isGroundBall, {
          forcedIdx: b.assignedFielderIdx !== null && b.assignedFielderIdx !== undefined ? b.assignedFielderIdx : undefined,
          playType: b.outfieldPlay,
          isHit: isHitPlay,
          isSacFly: tagFlags.anyTag,
          cutOffTargetBase
        });

        // Show broadcast 3D landing target ring on the grass for fair aerial balls & catchable foul pop-ups!
        if (!isGroundBall && b.outcome !== "HR") {
          const ringPos = b.outcome === "OUT" ? b.interceptPos : (b.wallHitPos || b.landingPos);
          const ringDur = b.outcome === "OUT" ? b.interceptTime : (b.wallHitTime || b.firstBounceTime);
          this.stadium.showFlyLandingRing(ringPos, ringDur, !!b.isWebGem || !!b.isFoulOut, isHitPlay);
        }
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
      this.stadium.hideFlyLandingRing();

      // Home Runs, Fouls, and Home Run Derby skip defensive throwing
      if (this.mode === "derby" || b.outcome === "HR" || b.outcome === "FOUL") {
        this._resolveBattedBallOutcome();
        return;
      }

      const plan = this._buildProDefensivePlan(sw, b, m);
      this.throwPlan = plan;

      const step0 = plan.steps && plan.steps[0];
      const fRole = step0 ? step0.fromRole : this.stadium.activeFielderIdx;
      const isOutfielder = typeof fRole === "number" && fRole >= 4;
      const isFlyOut = b.outcome === "OUT" && !b.isGroundBall;
      const isGroundScoop = !isFlyOut && (!!b.isGroundBall || b.outcome !== "OUT" || (b.interceptPos && b.interceptPos.y <= 0.85));
      const fRig = step0 ? this.stadium.getRigByRoleIdx(step0.fromRole) : null;
      const fMeta = (typeof fRole === "number" || fRole === "C") ? this.stadium.getFielderMeta(fRole) : null;
      const fielderDisplayName = fMeta ? fMeta.fullLabel : "守備員";
      const rangeDist = (fRig && fRig.home)
        ? Math.hypot(fRig.root.position.x - fRig.home.x, fRig.root.position.z - fRig.home.z)
        : 0;

      let scoopStyle = "fly_catch";
      let scoopDur = 0.28;
      if (isFlyOut && isOutfielder) {
        if (b.outfieldPlay === "wall_rob_hr") {
          scoopStyle = "wall_rob_hr";
          scoopDur = 0.96;
        } else if (b.outfieldPlay === "wall_jump") {
          scoopStyle = "wall_jump";
          scoopDur = 0.78;
        } else if (b.outfieldPlay === "diving_catch") {
          scoopStyle = "of_dive";
          scoopDur = 0.82;
        } else if (b.outfieldPlay === "running_catch" || rangeDist >= 12.5) {
          scoopStyle = "of_running_catch";
          scoopDur = 0.48;
        } else {
          scoopStyle = "fly_catch";
          scoopDur = 0.34;
        }
      } else if (isOutfielder && b.outcome !== "OUT") {
        // Outfield hit pickup (groundball single, gap double/triple, or wall carom) -> Pro Crow-Hop gather into laser throw!
        scoopStyle = "of_crow_hop";
        scoopDur = 0.48;
      } else if (isGroundScoop) {
        if (b.outcome === "OUT" && rangeDist >= 11.2 && typeof fRole === "number" && fRole <= 3) {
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
      this.audio.playGlovePop(scoopStyle === "wall_rob_hr" || scoopStyle === "of_dive" || scoopStyle === "wall_jump");

      // Extra Web Gem audio, VFX, screen shake, and stadium Jumbotron takeover!
      if (scoopStyle === "wall_rob_hr") {
        this.audio.playWebGemCheer(true);
        this.vfx.triggerBurst("homerun", 0.5, 0.45);
        this.vfx.addShake(0.32);
        this._syncStadiumScoreboard("HR ROBBED!!", `${fielderDisplayName} 全壘打牆前跳接沒收!!`);
        this.cb.showTelemetry("🔥 沒收全壘打!!", sw.exitVeloKmh, `${fielderDisplayName} 牆前神級跳接!!`, "v-perfect");
      } else if (scoopStyle === "wall_jump") {
        this.audio.playWebGemCheer(false);
        this.vfx.triggerBurst("perfect", 0.5, 0.46);
        this.vfx.addShake(0.2);
        this._syncStadiumScoreboard("SUPER CATCH!!", `${fielderDisplayName} 警戒區牆邊美技跳接!!`);
        this.cb.showTelemetry("🔥 牆邊跳接!!", sw.exitVeloKmh, `${fielderDisplayName} 警戒區美技接殺！`, "v-perfect");
      } else if (scoopStyle === "of_dive") {
        this.audio.playDiveSlide();
        this.audio.playWebGemCheer(false);
        this.vfx.triggerBurst("perfect", 0.5, 0.48);
        this.vfx.addShake(0.24);
        this._syncStadiumScoreboard("WEB GEM!!", `${fielderDisplayName} 外野飛撲美技沒收安打!!`);
        this.cb.showTelemetry("🔥 外野飛撲美技!!", sw.exitVeloKmh, `${fielderDisplayName} 魚躍撲接沒收安打!!`, "v-perfect");
      } else if (scoopStyle === "of_running_catch") {
        this.cb.showTelemetry(`美技 ${fMeta ? fMeta.pos : "OF"}`, sw.exitVeloKmh, `${fielderDisplayName} 衝刺行進間接殺！`, "v-strike");
      } else if (scoopStyle === "of_crow_hop") {
        const crowDesc = b.hitWall
          ? `${fielderDisplayName} 精準處理反彈球墊步強傳！`
          : `${fielderDisplayName} 迎前撈球墊步助跑回傳！`;
        this.cb.showTelemetry(`外野守備 ${fMeta ? fMeta.pos : "OF"}`, sw.exitVeloKmh, crowDesc, "v-strike");
      } else if (scoopStyle === "dive") {
        this.cb.showTelemetry("🔥 美技飛撲!!", sw.exitVeloKmh, `${fielderDisplayName} 橫向飛撲攔截滾地球！`, "v-perfect");
      } else if (isGroundScoop && b.outcome === "OUT" && fMeta) {
        this.cb.showTelemetry(
          `守備 ${fMeta.pos}`,
          sw.exitVeloKmh,
          scoopStyle === "backhand" ? `${fielderDisplayName} 滑步伸手套撈起滾地球！` : `${fielderDisplayName} 低姿正面穩穩接住滾地球！`,
          "v-strike"
        );
      }

      if (step0) {
        this.stadium.startFieldingScoop({
          roleIdx: step0.fromRole,
          style: scoopStyle,
          ballPos: b.interceptPos,
          targetPos: step0.endPos,
          duration: scoopDur
        });
        this.fieldingScoop = {
          roleIdx: step0.fromRole,
          style: scoopStyle,
          isGroundScoop,
          isOutfield: isOutfielder,
          isWallPlay: scoopStyle === "wall_jump" || scoopStyle === "wall_rob_hr" || !!b.hitWall,
          isDive: scoopStyle === "of_dive",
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
    // - Outfield Cut-Off / Relay Man (SS for LF/CF, 2B for RF) + real outfielder Arm Velocity & Cannon Assists!
    // - Real Outfield Assists / Plays at the Plate & 2B/3B (9-2, 8-6-2, 7-4, 9-5) weighted by real roster arm strength!
    // - Relaxed easy toss back to pitcher/infielder on routine flyouts with no tag-up!
    _buildProDefensivePlan(sw, b, m) {
      const ic = new THREE.Vector3(b.interceptPos.x, 1.5, b.interceptPos.z);
      const fielder = this.stadium.getClosestFielderInfo(b.interceptPos, true);
      const fIdx = fielder.idx; // 0:1B(3), 1:2B(4), 2:SS(6), 3:3B(5), 4:LF(7), 5:CF(8), 6:RF(9)
      const fScore = fielder.scoreNum;
      const fDisplay = fielder.fullLabel || fielder.label;
      const ofProfile = fIdx >= 4 ? computeOutfieldProfile(fielder.player) : null;
      const ofArmMps = ofProfile ? ofProfile.armSpeedMps : 40;

      const makeThrow = (fromRole, startPos, toRole, endPos, speedMps, label, trailColor = 0x38bdf8) => {
        const dist = startPos.distanceTo(endPos);
        const duration = clamp(dist / speedMps, 0.36, 1.05);
        const arcHeight = speedMps < 26 ? clamp(dist * 0.14, 1.2, 4.8) : clamp(dist * 0.056, 0.42, 3.4);
        return { kind: "throw", fromRole, startPos: startPos.clone(), toRole, endPos: endPos.clone(), speedMps, duration, arcHeight, label, trailColor, elapsed: 0 };
      };

      // Helper: build direct laser cannon OR pro 2-step Cut-Off Relay throw from outfield using real player arm velocity!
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

        // Strong-arm cannon outfielders (>= 41.5 m/s) can air it out directly up to 79m; deeper throws route via Cut-Off Man!
        const relayThreshold = ofArmMps >= 41.5 ? 79 : 68;
        if (fIdx >= 4 && dist > relayThreshold && (targetKey === "HOME" || targetKey === "3B" || targetKey === "2B")) {
          const relayRole = fIdx === 6 ? 1 : 2; // RF -> 2B (#4) cuts; LF/CF -> SS (#6) cuts!
          const relayMeta = this.stadium.getFielderMeta(relayRole);
          const relayScore = relayRole === 1 ? 4 : 6;
          const relayName = relayMeta ? relayMeta.fullLabel : (relayRole === 1 ? "二壘手" : "游擊手");
          // Anchor relay spot to the proactively positioned cut-off infielder if close, otherwise geometric midpoint!
          const relayRig = this.stadium.getRigByRoleIdx(relayRole);
          const geoRelay = new THREE.Vector3().lerpVectors(ic, dest, 0.48);
          const relayPos = (relayRig && relayRig.root.position.distanceTo(geoRelay) < 12)
            ? new THREE.Vector3(relayRig.root.position.x, 1.45, relayRig.root.position.z)
            : geoRelay;
          relayPos.y = 1.45;

          const s1 = makeThrow(fIdx, ic, relayRole, relayPos, ofArmMps, `${fDisplay}回傳轉傳手(${relayName})！`, 0x38bdf8);
          const s2 = makeThrow(relayRole, relayPos, toRole, dest, 41.5, `${relayName}接力轉傳${intentLabel}！`, 0xfbbf24);
          return {
            steps: [s1, s2],
            scoringCode: `${fScore}-${relayScore}-${toScore}`,
            summaryText: `${fDisplay}經${relayName}轉傳${intentLabel}`
          };
        }

        // Medium/shallow outfield OR elite cannon arm: direct laser throw!
        const laserTag = ofArmMps >= 41.5 ? "雷射肩直傳" : "直傳";
        const s1 = makeThrow(fIdx, ic, toRole, dest, ofArmMps, `${fDisplay}${laserTag}${intentLabel}！`, ofArmMps >= 41.5 ? 0xfbbf24 : 0x38bdf8);
        return {
          steps: [s1],
          scoringCode: `${fScore}-${toScore}`,
          summaryText: `${fDisplay}${laserTag}${intentLabel}`
        };
      };

      const steps = [];
      let scoringCode = `${fScore}-3`;
      let isDoublePlay = false;
      let dpType = null; // "2B_1B" | "HOME_1B"
      let forceOutAt2B = false;
      let finalTargetBase = null; // "1B" | "2B" | "3B" | "HOME"
      let outfieldAssist = null;  // { targetBase, targetNum, runnerStartBase, runnerName, fielderName }
      let summaryText = `${fDisplay}快傳一壘刺殺`;

      const pos1B = this.stadium.getBaseWorldPos("1B");
      const pos2B = this.stadium.getBaseWorldPos("2B");
      const posHOME = this.stadium.getBaseWorldPos("HOME");

      // Helper: evaluate whether a laser outfield throw genuinely nails a runner racing to HOME / 3B / 2B!
      const evaluateOutfieldAssist = (targetBase, baseOutProb, contestedStartBase, runnerObj) => {
        if (!runnerObj) return null;
        const dest = this.stadium.getBaseWorldPos(targetBase);
        const throwDist = ic.distanceTo(dest);
        const spd = runnerObj.speed || 78;
        const armRating = ofProfile ? ofProfile.armRating : 80;
        // Shorter throw + stronger outfielder arm = deadlier outfield cannon; deep wall shot + fast runner = safer!
        const distAdj = clamp((76 - throwDist) * 0.007, -0.18, 0.2);
        const armAdj = (armRating - 80) * 0.0085;
        const speedAdj = (80 - spd) * 0.011;
        const twoOutJump = this.outs === 2 ? -0.06 : 0;
        const prob = clamp(baseOutProb + distAdj + armAdj + speedAdj + twoOutJump, 0.02, 0.48);
        if (Math.random() < prob) {
          const targetNum = targetBase === "HOME" ? 4 : targetBase === "3B" ? 3 : 2;
          return {
            targetBase,
            targetNum,
            runnerStartBase: contestedStartBase,
            runnerName: runnerObj.name,
            fielderName: fDisplay
          };
        }
        return null;
      };

      // ==================== CASE A: INFIELD GROUNDOUT & SACRIFICE BUNT ====================
      if (b.outcome === "OUT" && b.isGroundBall) {
        const hasR1 = !!this.bases[0];
        const basesLoaded = !!(this.bases[0] && this.bases[1] && this.bases[2]);
        const sharpEnoughForDP = !b.isSacBunt && !b.isBunt && sw.exitVeloKmh >= 104 && typeof fIdx === "number" && fIdx <= 3;
        // Hit & Run (steal already in motion) greatly reduces double-play probability!
        const dpChance = this.stealInProgress ? 0.18 : 0.72;

        if (b.isBunt) {
          // Sacrifice / Ground Bunt: defender charges forward and takes the sure out at 1B while runners advance!
          if (fIdx === 0 && ic.distanceTo(pos1B) < 13) {
            scoringCode = "3U";
            summaryText = `3U ${fDisplay}趨前撿短打自踩一壘`;
            steps.push({
              kind: "unassisted",
              fromRole: 0,
              toRole: null,
              startPos: ic.clone(),
              endPos: pos1B.clone(),
              duration: clamp(ic.distanceTo(pos1B) / 10.5, 0.35, 0.72),
              label: `${fDisplay}自踩一壘刺殺短打者！`,
              elapsed: 0
            });
          } else if (fIdx === 0) {
            scoringCode = "3-1";
            summaryText = `3-1 ${fDisplay}撿短打傳補位投手刺殺`;
            steps.push(makeThrow(0, ic, "P", pos1B, 30, `${fDisplay}快傳補位一壘的投手！`, 0x38bdf8));
          } else {
            scoringCode = `${fScore}-3`;
            summaryText = `${scoringCode} ${fDisplay}趨前快傳一壘刺殺`;
            steps.push(makeThrow(fIdx, ic, 0, pos1B, 36, `${fDisplay}衝前撿起短打球快傳一壘！`, 0x38bdf8));
          }
        } else if (hasR1 && this.outs < 2 && sharpEnoughForDP && Math.random() < dpChance) {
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

      // ==================== CASE B: FLYOUT / LINEOUT / FOUL OUT ====================
      } else if (b.outcome === "OUT") {
        const tagFlags = this._getTagUpFlags(b);
        if (tagFlags.r3Tags) {
          // Sacrifice Fly: runner on 3B tags up (and 2B runner may also advance!) -> Outfielder fires full power to Home!
          const ofPlan = buildOutfieldThrow("HOME", "本壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = `${scoringCode} ${ofPlan.summaryText}`;
          finalTargetBase = "HOME";
          outfieldAssist = evaluateOutfieldAssist("HOME", 0.16, 3, this.bases[2]);
        } else if (tagFlags.r2Tags) {
          // 2B Runner Tag-Up racing to 3rd Base on deep flyout! Outfielder fires to 3B to try to gun him down!
          const ofPlan = buildOutfieldThrow("3B", "三壘阻殺");
          steps.push(...ofPlan.steps);
          scoringCode = ofPlan.scoringCode;
          summaryText = `${scoringCode} ${ofPlan.summaryText}`;
          finalTargetBase = "3B";
          outfieldAssist = evaluateOutfieldAssist("3B", 0.15, 2, this.bases[1]);
        } else if (fIdx === "C" || fIdx <= 3) {
          // Catcher or Infield pop-up / foul-out / lineout: tosses ball back to the Pitcher on the mound!
          const moundPos = this.stadium.getBaseWorldPos("MOUND");
          scoringCode = `F${fScore}`;
          summaryText = b.isFoulOut ? `${fDisplay} 界外飛球接殺出局！` : `${fDisplay}接殺出局`;
          steps.push(makeThrow(fIdx, ic, "P", moundPos, 20, `${fDisplay}接殺後回傳投手`, 0x94a3b8));
        } else {
          // Routine, Foul-Out, or Web Gem outfield flyout with no tag-up -> calm return to middle infielder!
          const recvRole = fIdx === 6 ? 1 : 2;
          const recvRig = this.stadium.getRigByRoleIdx(recvRole);
          const recvPos = recvRig ? recvRig.root.position.clone() : this.stadium.fielders[recvRole].home.clone();
          recvPos.y = 1.45;
          scoringCode = `F${fScore}`;
          summaryText = b.outfieldPlay === "wall_rob_hr"
            ? `${fDisplay} 牆前跳接沒收全壘打!!`
            : b.outfieldPlay === "diving_catch"
              ? `${fDisplay} 外野飛撲美技接殺!!`
              : b.outfieldPlay === "wall_jump"
                ? `${fDisplay} 牆邊跳接美技接殺!!`
                : b.isFoulOut
                  ? `${fDisplay} 界外飛球美技接殺！`
                  : `${fDisplay}接殺出局`;
          steps.push(makeThrow(fIdx, ic, recvRole, recvPos, 22, `${fDisplay}接殺後回傳內野`, 0x94a3b8));
        }

      // ==================== CASE C: SINGLE (1B) & DRAG BUNT SINGLE ====================
      } else if (b.outcome === "1B") {
        if (b.isBunt) {
          // Drag bunt beat-out single: defender fires frantically to 1B, but speedster beats the throw!
          const toRole = fIdx === 0 ? "P" : 0;
          const toScore = toRole === "P" ? 1 : 3;
          scoringCode = `${fScore}-${toScore}`;
          summaryText = `${fDisplay}急傳一壘不及！突襲短打安打！`;
          steps.push(makeThrow(fIdx, ic, toRole, pos1B, 34, `${fDisplay}急傳一壘搶抓短打跑者！`, 0xfbbf24));
          finalTargetBase = "1B";
        } else {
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

        // 2. Groundout / Sac Bunt / Double Play / Force Out / Sac Fly & 2B Tag-Up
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
          } else if (b.isSacBunt && !rs.isBatter) {
            // SAFE Sacrifice Bunt / Squeeze Play: advancing runners beat the throw to their next bases!
            rs.delay = 0;
            const rem = Math.max(0.04, rs.endBase - rs.progress);
            rs.basesPerSec = clamp(rem / Math.max(0.28, totalThrowTime * 0.74), 0.55, 2.4);
          } else if (b.isSacFlyCandidate && rs.startBase === 3 && rs.endBase >= 4) {
            // SAFE Sacrifice Fly: runner MUST beat the throw to Home Plate!
            rs.delay = 0;
            const rem = Math.max(0.04, 4.0 - rs.progress);
            rs.basesPerSec = clamp(rem / Math.max(0.3, totalThrowTime * 0.72), 0.48, 2.25);
          } else if (b.isSacFlyCandidate && rs.startBase === 2 && rs.endBase === 3) {
            // SAFE 2B-to-3B Tag-Up: runner beats the throw and slides safely into 3rd Base!
            rs.delay = 0;
            const rem = Math.max(0.04, 3.0 - rs.progress);
            rs.basesPerSec = clamp(rem / Math.max(0.3, totalThrowTime * 0.72), 0.48, 2.25);
          } else if (rs.isBatter) {
            // Routine Groundout / Bunt Out / Flyout: batter is visibly beat by the throw to 1B!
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
        // On sacrifice bunts (< 2 outs), ALL runners on base sprint forward 1 base (including Squeeze Play from 3B!)
        if (batted.isSacBunt && this.outs < 2) {
          for (let i = 0; i < 3; i++) {
            if (this.bases[i]) {
              plans.push({
                startBase: i + 1,
                endBase: i + 2,
                number: this.bases[i].number,
                speed: this.bases[i].speed || 82,
                style: "sprint",
                delay: 0.05
              });
            }
          }
        } else if (batted.isGroundBall && this.bases[0]) {
          // On groundballs, forced runners sprint toward the next base (for authentic 6-4-3 DP / force play visuals!)
          plans.push({ startBase: 1, endBase: 2, number: this.bases[0].number, speed: this.bases[0].speed || 80, style: "sprint", delay: 0.06 });
          if (this.bases[1]) {
            plans.push({ startBase: 2, endBase: 3, number: this.bases[1].number, speed: this.bases[1].speed || 80, style: "sprint", delay: 0.06 });
            if (this.bases[2]) {
              plans.push({ startBase: 3, endBase: 4, number: this.bases[2].number, speed: this.bases[2].speed || 80, style: "sprint", delay: 0.06 });
            }
          }
        } else {
          const tagFlags = this._getTagUpFlags(batted);
          if (tagFlags.r3Tags && this.bases[2]) {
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
          if (tagFlags.r2Tags && this.bases[1]) {
            // Deep flyout Tag-Up: runner on 2B sprints to take 3rd Base!
            plans.push({
              startBase: 2,
              endBase: 3,
              number: this.bases[1].number,
              speed: this.bases[1].speed || 82,
              style: "sprint",
              delay: 0.65
            });
          }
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

      // Wild Pitch in the dirt when runners are on base (cannot be ABS-challenged!)
      const hasAnyRunner = !!(this.bases[0] || this.bases[1] || this.bases[2]);
      if (p.isWildPitch && hasAnyRunner) {
        this._handleWildPitch(m, p);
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
      const pStatK = this._ensurePitcherStat(m.pitcher);
      if (pStatK) { pStatK.k++; pStatK.outs++; }
      this.pitcherKs[m.pitcher.id] = (this.pitcherKs[m.pitcher.id] || 0) + 1;
      const kNum = this.pitcherKs[m.pitcher.id];
      if (this.getBattingSide() === "away") this.teamStats.awayK++;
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
        this._syncCheerAudio();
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

    _handleWildPitch(m, p) {
      this.lastCalledPitchCtx = null;
      this.stealInProgress = null;
      this.audio.playWallThud();
      this.audio.playCrowdRoar(0.72);
      this.vfx.addShake(0.24);

      this.balls++;
      this._recordAtBatPitch(p, "暴投壞球", "ball");

      // Advance every runner on base +1 base (3B runner scores!)
      const plans = [];
      let wpScored = 0;
      const newBases = [null, null, null];
      if (this.bases[2]) {
        wpScored = 1;
        plans.push({ startBase: 3, endBase: 4, number: this.bases[2].number, speed: this.bases[2].speed || 82, style: "sprint", delay: 0.04 });
      }
      if (this.bases[1]) {
        newBases[2] = this.bases[1];
        plans.push({ startBase: 2, endBase: 3, number: this.bases[1].number, speed: this.bases[1].speed || 82, style: "sprint", delay: 0.05 });
      }
      if (this.bases[0]) {
        newBases[1] = this.bases[0];
        plans.push({ startBase: 1, endBase: 2, number: this.bases[0].number, speed: this.bases[0].speed || 82, style: "sprint", delay: 0.06 });
      }

      const walkedOnWp = this.balls >= 4;
      if (walkedOnWp) {
        this.balls = 0;
        this.strikes = 0;
        if (this.batterStats[m.batter.id]) this.batterStats[m.batter.id].bb = (this.batterStats[m.batter.id].bb || 0) + 1;
        const pStatBB = this._ensurePitcherStat(m.pitcher);
        if (pStatBB) pStatBB.bb++;
        newBases[0] = m.batter;
        plans.push({ startBase: 0, endBase: 1, number: m.batter.number, speed: m.batter.speed || 80, style: "jog", delay: 0.14 });
        this._advanceBatterIndex();
      }

      this.bases = newBases;
      if (wpScored > 0) {
        this._lastScoringContext = { kind: "WILD_PITCH", hero: m.batter, detail: "挖地瓜暴投三壘跑者狂奔滑回再見致勝分！" };
        this._addRuns(wpScored);
      }

      this.stadium.startBaseRunning(plans, m.battingTeam);
      this.stadium.setCameraMode(wpScored > 0 ? "home_plate_cam" : "runner_chase");
      this._syncStadiumScoreboard(
        wpScored > 0 ? "WILD PITCH RUN!!" : "WILD PITCH!!",
        wpScored > 0 ? "挖地瓜暴投！三壘跑者趁勢衝回本壘得分！" : "挖地瓜暴投！壘上跑者全部推進一壘！"
      );
      this.cb.showTelemetry(p.pitchSpec.name, p.velocityKmh, wpScored > 0 ? "💥 暴投失分!!" : "💥 挖地瓜暴投！", "v-out");
      this.cb.showCallout(
        walkedOnWp ? "暴投四壞球保送！" : "捕手擋球不及！挖地瓜暴投！",
        wpScored > 0 ? "WILD PITCH RUN!!" : "WILD PITCH!!",
        wpScored > 0 ? "三壘跑者滑回本壘得分！其餘跑者同步推進！" : "壘上跑者趁球滾向本壘後方全部推進一壘！",
        wpScored > 0 ? "type-hit" : "type-k",
        2.35
      );
      this.phase = "RESULT_HOLD";
      this.phaseTimer = wpScored > 0 ? 2.85 : 2.35;
      this.cb.onUIUpdate();
    }

    _recordWalk(m, subText = "四壞球保送", isIbb = false) {
      this.balls = 0;
      this.strikes = 0;
      let scored = 0;
      if (this.batterStats[m.batter.id]) this.batterStats[m.batter.id].bb = (this.batterStats[m.batter.id].bb || 0) + 1;
      const pStatBB = this._ensurePitcherStat(m.pitcher);
      if (pStatBB) pStatBB.bb++;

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
        this._lastScoringContext = { kind: "WALK", hero: m.batter, detail: isIbb ? "滿壘敬遠擠回再見分！" : `${m.batter.name} 滿壘選到再見四壞球保送！` };
        this._addRuns(scored);
        this.batterStats[m.batter.id].rbi += scored;
      }
      this.cb.showCallout(
        subText,
        isIbb ? "INTENTIONAL WALK" : "BASE ON BALLS",
        scored ? "擠回 1 分打點！" : isIbb ? `${m.batter.name} 獲敬遠保送直接站上一壘` : `${m.batter.name} 選到保送上壘`,
        "type-hit",
        2.2
      );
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
      this._syncCheerAudio();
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

    // ==================== OUTFIELD WEB GEM & LASER ASSIST 3-ANGLE REPLAY ====================
    _startWebGemReplay(wg) {
      const stages = wg.kind === "catch"
        ? ["wg_approach", "wg_catch", "wg_hero"]
        : ["wg_throw", "wg_tag", "wg_hero"];
      const durations = wg.kind === "catch"
        ? { wg_approach: 1.55, wg_catch: 1.85, wg_hero: 1.65 }
        : { wg_throw: 1.55, wg_tag: 1.85, wg_hero: 1.55 };

      this.webGemReplay = {
        ...wg,
        stages,
        durations,
        stage: stages[0],
        stageElapsed: 0,
        effectFired: false
      };
      this.phase = "WEB_GEM_REPLAY";
      this._syncCheerAudio();
      this._enterWebGemReplayStage(stages[0], false);
      if (this.cb.onWebGemReplayStart) this.cb.onWebGemReplayStart(this.webGemReplay);
      this.cb.onUIUpdate();
    }

    _getWebGemReplayTiming() {
      const wg = this.webGemReplay;
      if (!wg) return { totalDur: 1, totalElapsed: 0 };
      const [s0, s1, s2] = wg.stages;
      const d0 = wg.durations[s0];
      const d1 = wg.durations[s1];
      const d2 = wg.durations[s2];
      const totalDur = d0 + d1 + d2;
      const offset = wg.stage === s0 ? 0 : wg.stage === s1 ? d0 : d0 + d1;
      return { totalDur, totalElapsed: offset + wg.stageElapsed };
    }

    _enterWebGemReplayStage(stage, triggerCutFlash = true) {
      const wg = this.webGemReplay;
      if (!wg) return;
      wg.stage = stage;
      wg.stageElapsed = 0;
      wg.effectFired = false;
      const stageDur = wg.durations[stage] || 1.65;

      this.stadium.prepareSlowMoWebGemReplay({ stage, wg, stageDur });

      if (wg.kind === "catch") {
        const b = wg.batted;
        const fRig = this.stadium.getRigByRoleIdx(wg.fielderIdx);
        const fPos = fRig ? fRig.root.position : wg.interceptPos;
        if (stage === "wg_approach") {
          const t0 = Math.max(0.2, (wg.interceptTime || 1.6) - 0.85);
          const p0 = b.positionAtTime(t0);
          this.stadium.setBallPosition(p0, 0xfbbf24, true);
          this.stadium.setCameraMode("webgem_replay_approach", { fielderPos: fPos, ballPos: p0 });
        } else if (stage === "wg_catch") {
          const p0 = wg.interceptPos;
          this.stadium.setBallPosition(p0, 0xfbbf24, true);
          this.stadium.setCameraMode("webgem_replay_catch", { fielderPos: fPos, w: 0 });
        } else {
          this.stadium.hideBall();
          this.stadium.setCameraMode("webgem_replay_hero", { w: 0 });
          this.audio.playCrowdRoar(0.85);
        }
      } else {
        const sp = wg.throwStartPos || wg.interceptPos;
        const ep = wg.throwEndPos || this.stadium.getBaseWorldPos(wg.targetBaseKey || "HOME");
        if (stage === "wg_throw") {
          this.stadium.setBallPosition(sp, 0xfbbf24, true);
          this.audio.playPitchWhoosh(Math.round((wg.armSpeedMps || 41) * 3.6));
          this.stadium.setCameraMode("webgem_replay_throw", { startPos: sp, ballPos: sp });
        } else if (stage === "wg_tag") {
          const mid = { x: (sp.x + ep.x) * 0.5, y: Math.max(1.5, ep.y + 1.2), z: (sp.z + ep.z) * 0.5 };
          this.stadium.setBallPosition(mid, 0xfbbf24, true);
          this.stadium.setCameraMode("webgem_replay_tag", { w: 0 });
        } else {
          this.stadium.hideBall();
          this.stadium.setCameraMode("webgem_replay_hero", { w: 0 });
          this.audio.playCrowdRoar(0.85);
        }
      }

      if (this.cb.onWebGemReplayUpdate) {
        const tm = this._getWebGemReplayTiming();
        this.cb.onWebGemReplayUpdate(wg, clamp(tm.totalElapsed / tm.totalDur, 0, 1), triggerCutFlash);
      }
    }

    jumpWebGemReplayStage(stage) {
      if (this.phase !== "WEB_GEM_REPLAY" || !this.webGemReplay) return false;
      if (!this.webGemReplay.stages.includes(stage)) return false;
      this.audio.playUiClick(780);
      this._enterWebGemReplayStage(stage, true);
      return true;
    }

    skipWebGemReplay() {
      if (this.phase !== "WEB_GEM_REPLAY" || !this.webGemReplay) return false;
      this.audio.playUiClick(740);
      this._finishWebGemReplay();
      return true;
    }

    _finishWebGemReplay() {
      this.webGemReplay = null;
      if (this.cb.onWebGemReplayEnd) this.cb.onWebGemReplayEnd();
      this.stadium.hideBall();
      this.stadium.stopBaseRunning();
      if (!this._checkHalfInningOrGameOver()) {
        this.prepareNextPitch(true);
      }
    }

    _logBattedBall(m, sw, b) {
      if (!b || b.outcome === "FOUL") return;
      const pt = b.outcome === "HR" ? (b.restPos || b.landingPos) : (b.catchPos || b.landingPos || b.restPos);
      if (!pt) return;
      this.battedBallLog.push({
        side: this.getBattingSide(),
        inning: this.inning,
        batterName: m.batter ? m.batter.name : "",
        batterNumber: m.batter ? m.batter.number : 0,
        outcome: b.outcome,
        isHit: b.outcome !== "OUT",
        isHR: b.outcome === "HR",
        exitVeloKmh: sw.exitVeloKmh || 0,
        launchAngleDeg: sw.launchAngleDeg || 0,
        carryDistance: b.carryDistance || 0,
        landingX: Number((pt.x || 0).toFixed(2)),
        landingZ: Number((pt.z || 0).toFixed(2))
      });
    }

    _resolveBattedBallOutcome() {
      const m = this.getCurrentMatchup();
      const sw = this.currentSwing;
      const b = sw.batted;
      const statLine = `擊球初速 ${sw.exitVeloKmh} km/h ・ 仰角 ${sw.launchAngleDeg}° ・ 距離 ${b.carryDistance} m`;

      if (this.mode === "derby") {
        this._logBattedBall(m, sw, b);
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
        // Official Baseball Rule: Bunting foul with 2 strikes is an immediate STRIKEOUT!
        if (sw.isBunt && this.strikes >= 2) {
          this._recordStrikeout(m, "兩好球短打界外！三振出局！");
          return;
        }
        if (this.strikes < 2) this.strikes++;
        this._recordAtBatPitch(this.currentPitch, sw.isBunt ? "短打界外" : "界外", "foul");
        this.cb.showCallout(b.outcomeDetail || "界外球", sw.isBunt ? "BUNT FOUL" : "FOUL BALL", statLine, "type-out", 1.25);
        this.phase = "RESULT_HOLD";
        this.phaseTimer = 1.3;
        this.cb.onUIUpdate();
        return;
      }

      // Ball in play ends the at-bat -> record Statcast Spray Chart coordinates!
      this._logBattedBall(m, sw, b);
      this.balls = 0;
      this.strikes = 0;
      const st = this.batterStats[m.batter.id];
      const pStat = this._ensurePitcherStat(m.pitcher);
      const outsBefore = this.outs;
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
          const tagFlags = this._getTagUpFlags(b);
          this.outs = Math.min(3, this.outs + 2);
          this.bases[2] = null;
          if (this.outs < 3 && tagFlags.r2Tags && this.bases[1]) {
            // 2B runner tagged up safely to 3rd while throw went Home!
            this.bases[2] = this.bases[1];
            this.bases[1] = null;
          }
          this.audio.playStrikeoutSound();
          this.audio.playCrowdRoar(0.85);
          this.vfx.triggerBurst("strikeout", 0.5, 0.48);
          this._syncStadiumScoreboard("OUT AT HOME!!", `${tp.scoringCode} ${oa.fielderName || "外野"}雷射肩本壘雙殺!!`);
          this.cb.showCallout(`${oa.fielderName || "外野"}雷射肩本壘雙殺!! (${tp.scoringCode})`, "DOUBLE PLAY!!", `${oa.runnerName} 衝本壘遭捕手觸殺出局！得分無效！`, "type-k", 2.35);
        } else if (oa && oa.targetBase === "3B" && b.isSacFlyCandidate && this.outs < 2 && this.bases[1]) {
          // 2B-to-3B Tag-Up Outfield Laser Double Play at 3rd Base (9-5 / 8-5 / 8-6-5)!
          this.outs = Math.min(3, this.outs + 2);
          this.bases[1] = null;
          this.audio.playStrikeoutSound();
          this.audio.playCrowdRoar(0.82);
          this.vfx.triggerBurst("strikeout", 0.5, 0.48);
          this._syncStadiumScoreboard("OUT AT 3B!!", `${tp.scoringCode} ${oa.fielderName || "外野"}雷射肩三壘雙殺!!`);
          this.cb.showCallout(`${oa.fielderName || "外野"}雷射肩三壘雙殺!! (${tp.scoringCode})`, "DOUBLE PLAY!!", `${oa.runnerName} 趁傳衝三壘遭觸殺出局！`, "type-k", 2.3);
        } else if (b.isSacBunt && this.outs < 2 && (this.bases[0] || this.bases[1] || this.bases[2])) {
          // Official Sacrifice Bunt / Squeeze Play: batter is out at 1B (no AB charged!), all runners advance 1 base!
          this.outs++;
          st.ab = Math.max(0, st.ab - 1);
          let squeezeRun = 0;
          if (this.bases[2]) {
            squeezeRun = 1;
            this._lastScoringContext = { kind: "SAC_FLY", hero: m.batter, detail: `${m.batter.name} 強迫取分再見短打建功！` };
            this._addRuns(1);
            st.rbi += 1;
            this.bases[2] = null;
          }
          if (this.bases[1]) {
            this.bases[2] = this.bases[1];
            this.bases[1] = null;
          }
          if (this.bases[0]) {
            this.bases[1] = this.bases[0];
            this.bases[0] = null;
          }
          if (squeezeRun > 0) {
            this.audio.playCrowdRoar(0.85);
            this.vfx.triggerBurst("perfect", 0.5, 0.5);
            this._syncStadiumScoreboard("SQUEEZE PLAY!!", `${m.batter.name} 強迫取分短打建功!!`);
            this.cb.showCallout("強迫取分短打成功!!", "SQUEEZE PLAY!!", `三壘跑者趁傳滑回本壘得分！${tp ? tp.scoringCode : ""}`, "type-hit", 2.1);
          } else {
            this.cb.showCallout(tp ? tp.summaryText : "犧牲觸擊成功！", "SACRIFICE BUNT!", `壘上跑者成功推進！（不計打數）`, "type-hit", 1.85);
          }
        } else {
          const tagFlags = this._getTagUpFlags(b);
          this.outs++;
          let sacRun = 0;
          let tag2BTo3B = false;
          if (tagFlags.r3Tags && this.outs < 3 && this.bases[2]) {
            // Sacrifice fly scores runner from 3B! (Official rule: no AB charged!)
            this.bases[2] = null;
            sacRun = 1;
            st.ab = Math.max(0, st.ab - 1);
            this._lastScoringContext = { kind: "SAC_FLY", hero: m.batter, detail: `${m.batter.name} 再見高飛犧牲打送回致勝分！` };
            this._addRuns(1);
            st.rbi += 1;
          }
          if (tagFlags.r2Tags && this.outs < 3 && this.bases[1] && !this.bases[2]) {
            // 2B runner tags up cleanly to 3rd Base on deep flyout!
            this.bases[2] = this.bases[1];
            this.bases[1] = null;
            tag2BTo3B = true;
          }
          const sub = tp ? tp.summaryText : b.outcomeDetail;
          const isWebGemOut = !sacRun && !tag2BTo3B && (b.outfieldPlay === "wall_rob_hr" || b.outfieldPlay === "diving_catch" || b.outfieldPlay === "wall_jump");
          const headline = sacRun
            ? "高飛犧牲打！"
            : tag2BTo3B
              ? "趁傳搶佔三壘！"
              : b.isFoulOut
                ? `界外接殺! (${tp && tp.scoringCode ? tp.scoringCode : "FOUL OUT"})`
                : b.outfieldPlay === "wall_rob_hr"
                  ? "HR ROBBED!!"
                  : b.outfieldPlay === "diving_catch" || b.outfieldPlay === "wall_jump"
                    ? "WEB GEM!!"
                    : (tp && tp.scoringCode ? `OUT! (${tp.scoringCode})` : "OUT!");
          const detail = sacRun && tag2BTo3B
            ? `三壘跑者回本壘得分，二壘跑者同步趁傳搶佔三壘！${statLine}`
            : sacRun
              ? `三壘跑者搶先滑回本壘得分！${statLine}`
              : tag2BTo3B
                ? `二壘跑者趁外野深飛球接殺順利推進三壘！${statLine}`
                : statLine;
          this.cb.showCallout(sub, headline, detail, (sacRun || tag2BTo3B) ? "type-hit" : isWebGemOut ? "type-k" : "type-out", isWebGemOut ? 2.15 : 1.85);
        }
      } else {
        // Hit! (1B, 2B, 3B, HR)
        st.h++;
        if (pStat) pStat.h++;
        if (this.getBattingSide() === "away") this.teamStats.awayHits++;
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
            this._syncStadiumScoreboard("OUT AT HOME!!", `${tp.scoringCode} ${oa.fielderName || "外野"}雷射肩本壘觸殺 ${oa.runnerName}!!`);
            this.cb.showCallout(
              `${oa.fielderName || "外野"}雷射肩本壘阻殺!! (${tp.scoringCode})`,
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
            this._syncStadiumScoreboard(`OUT AT ${oa.targetBase}!!`, `${tp.scoringCode} ${oa.fielderName || "外野"}強肩觸殺 ${oa.runnerName}!!`);
            this.cb.showCallout(
              `${oa.fielderName || "外野"}強肩阻殺${baseLabel}!! (${tp.scoringCode})`,
              `OUT AT ${oa.targetBase}!!`,
              `${oa.runnerName} 貪壘衝${baseLabel}遭觸殺出局！`,
              "type-k",
              2.25
            );
          }
        } else {
          if (runsScored > 0) {
            this._lastScoringContext = {
              kind: b.outcome === "HR" ? "HR" : "HIT",
              hero: m.batter,
              detail: b.outcome === "HR"
                ? `${m.batter.name} 轟出 ${b.carryDistance} m 再見全壘打!!（初速 ${sw.exitVeloKmh} km/h）`
                : `${m.batter.name} 敲出再見${b.outcome === "3B" ? "三壘" : b.outcome === "2B" ? "二壘" : ""}安打！${statLine}`
            };
            this._addRuns(runsScored);
            st.rbi += runsScored;
          }
          if (b.outcome === "HR") {
            st.hr++;
            if (pStat) pStat.hr++;
            if (this.getBattingSide() === "away") this.teamStats.awayHR++;
            else this.teamStats.homeHR++;
            const isWalkOffHr = this.mode !== "batting" && this.mode !== "derby" && !this.isTop && this.inning >= this.maxInnings && this.homeScore > this.awayScore;
            const hrLabel = isWalkOffHr
              ? (runsScored === 4 ? "再見滿貫全壘打!!" : runsScored === 3 ? "再見三分砲!!" : runsScored === 2 ? "再見兩分砲!!" : "再見全壘打!!")
              : (runsScored === 4 ? "滿貫全壘打!!" : runsScored === 3 ? "三分砲!!" : runsScored === 2 ? "兩分砲!!" : "陽春砲!!");
            this.cb.showCallout(`${m.batter.name} ${hrLabel}`, isWalkOffHr ? "WALK-OFF HR!!" : "HOME RUN!!", statLine, "type-hr", 2.15);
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
            const hitNames = { "1B": b.isBunt ? "BUNT SINGLE!! 短打安打" : "SINGLE 一壘安打", "2B": "DOUBLE 二壘安打", "3B": "TRIPLE 三壘安打" };
            const rbiTag = runsScored > 0 ? ` ・ 帶有 ${runsScored} 分打點！` : "";
            this.cb.showCallout(b.outcomeDetail, hitNames[b.outcome], statLine + rbiTag, "type-hit", 1.85);
          }
        }
      }

      const outsRecordedHere = Math.max(0, this.outs - outsBefore);
      if (pStat && outsRecordedHere > 0) {
        pStat.outs += outsRecordedHere;
      }

      this._advanceBatterIndex();
      this.stealInProgress = null;

      // Trigger 3-Angle Multi-Camera Broadcast WEB GEM REPLAY on Outfield Diving Catches, Wall-Jump / HR Robberies, & Laser Outfield Assists!
      const isWebGemCatch = b.outcome === "OUT" && (b.outfieldPlay === "wall_rob_hr" || b.outfieldPlay === "wall_jump" || b.outfieldPlay === "diving_catch");
      const fRole0 = tp && tp.steps && tp.steps[0] ? tp.steps[0].fromRole : this.stadium.activeFielderIdx;
      const fMeta0 = typeof fRole0 === "number" ? this.stadium.getFielderMeta(fRole0) : null;
      if (this.mode !== "derby" && (isWebGemCatch || oa) && typeof fRole0 === "number" && fRole0 >= 4) {
        const lastStep = tp && tp.steps && tp.steps.length > 0 ? tp.steps[tp.steps.length - 1] : null;
        const firstStep = tp && tp.steps && tp.steps.length > 0 ? tp.steps[0] : null;
        if (oa) {
          this._startWebGemReplay({
            kind: "assist",
            headline: `外野雷射肩阻殺!! (${tp.scoringCode})`,
            metaText: `${fMeta0 ? fMeta0.fullLabel : "外野手"} ・ ${Math.round((firstStep ? firstStep.speedMps : 41) * 3.6)} km/h 阻殺 ${oa.runnerName}`,
            fielderIdx: fRole0,
            interceptPos: b.interceptPos,
            throwStartPos: firstStep ? firstStep.startPos.clone() : new THREE.Vector3(b.interceptPos.x, 1.5, b.interceptPos.z),
            throwEndPos: lastStep ? lastStep.endPos.clone() : this.stadium.getBaseWorldPos(oa.targetBase),
            targetBaseKey: oa.targetBase,
            targetNum: oa.targetNum,
            armSpeedMps: firstStep ? firstStep.speedMps : 41,
            runnerNumber: m.batter ? m.batter.number : 0,
            battingTeam: m.battingTeam,
            batted: b
          });
          return;
        } else if (isWebGemCatch) {
          const playStyle = b.outfieldPlay === "wall_rob_hr" ? "wall_rob_hr" : b.outfieldPlay === "wall_jump" ? "wall_jump" : "of_dive";
          const fRigHome = this.stadium.fielders[fRole0] ? this.stadium.fielders[fRole0].home.clone() : null;
          this._startWebGemReplay({
            kind: "catch",
            headline: playStyle === "wall_rob_hr" ? "HR ROBBED!! 沒收全壘打" : playStyle === "wall_jump" ? "SUPER CATCH!! 牆邊跳接" : "WEB GEM!! 外野飛撲美技",
            metaText: `${fMeta0 ? fMeta0.fullLabel : "外野手"} ・ 擊球初速 ${sw.exitVeloKmh} km/h ・ 飛行 ${b.carryDistance} m`,
            fielderIdx: fRole0,
            playStyle,
            outfieldPlay: b.outfieldPlay,
            fielderStartPos: fRigHome,
            interceptPos: b.interceptPos,
            interceptTime: b.interceptTime || b.displayDuration,
            batted: b
          });
          return;
        }
      }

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
      if (!n || n <= 0) return;
      this._ensureInningSlot();
      const idx = Math.max(0, this.inning - 1);
      const m = this.getCurrentMatchup();
      const pStat = m ? this._ensurePitcherStat(m.pitcher) : null;
      if (pStat) pStat.r += n;
      const batSide = this.getBattingSide();
      if (this.isPlayerBatting()) {
        this.homeInningRunsAllowed += n; // Tracks runs surrendered by current CPU pitcher this inning
      }
      if (batSide === "away") {
        this.awayScore += n;
        this.inningScores.away[idx] = (this.inningScores.away[idx] || 0) + n;
      } else {
        this.homeScore += n;
        this.inningScores.home[idx] = (this.inningScores.home[idx] || 0) + n;
      }
    }

    _advanceBatterIndex() {
      this.lastAtBatPitch = null;
      this.samePitchStreak = 0;
      this.atBatPitches = [];
      this._announcedSkillKeys.clear();
      if (this.swingMode === "bunt") {
        this.swingMode = "contact"; // Auto-reset bunt stance for the next batter
      }
      const batSide = this.getBattingSide();
      if (batSide === "away") {
        if (this.mode !== "derby") {
          const len = Math.min(9, this.awayTeam.batters.length);
          this.awayBatterIdx = (this.awayBatterIdx + 1) % len;
        }
      } else {
        const len = Math.min(9, this.homeTeam.batters.length);
        this.homeBatterIdx = (this.homeBatterIdx + 1) % len;
      }
    }

    _placeExtraInningTieBreakerRunner() {
      if (this.mode === "batting" || this.mode === "derby") return null;
      if (this.inning <= this.maxInnings) return null;
      const team = this.isTop ? this.awayTeam : this.homeTeam;
      if (!team || !team.batters || team.batters.length === 0) return null;
      const lineupSize = Math.min(9, team.batters.length);
      const curIdx = this.isTop ? this.awayBatterIdx : this.homeBatterIdx;
      const prevIdx = (curIdx - 1 + lineupSize) % lineupSize;
      const runner = team.batters[prevIdx];
      this.bases = [null, runner, null];
      return runner;
    }

    _startWalkOffCelebration() {
      const ctx = this._lastScoringContext || { kind: "HIT", hero: this.homeTeam.batters[0], detail: `${this.homeTeam.name} 轟出再見致勝分！` };
      const hero = ctx.hero || this.homeTeam.batters[0];
      const kindMap = {
        HR: "WALK-OFF HOME RUN!!",
        HIT: "WALK-OFF HIT!!",
        SAC_FLY: "WALK-OFF SAC FLY!!",
        WALK: "WALK-OFF WALK!!",
        WILD_PITCH: "WALK-OFF WILD PITCH!!",
        STEAL: "WALK-OFF STEAL HOME!!"
      };
      const kindZhMap = {
        HR: "再見全壘打",
        HIT: "再見安打",
        SAC_FLY: "再見犧牲打",
        WALK: "再見保送",
        WILD_PITCH: "再見暴投",
        STEAL: "再見盜本壘"
      };
      const headline = kindMap[ctx.kind] || "WALK-OFF VICTORY!!";
      const kindZh = kindZhMap[ctx.kind] || "再見勝";
      const playerWalkOff = this.getPlayerSide() === "home";

      this.walkOffInfo = {
        isWalkOff: true,
        playerWalkOff,
        kind: ctx.kind,
        kindZh,
        headline,
        heroName: hero ? hero.name : "",
        heroNumber: hero ? hero.number : 0,
        detail: ctx.detail || `${this.homeTeam.name} ${kindZh}逆轉獲勝！`
      };
      this._walkOffSplashFlags = { s1: false, s2: false };

      this.phase = "WALKOFF_CELEB";
      this.phaseTimer = 3.9;
      this.audio.stopCheer();
      this.audio.playWalkOffAnthem();
      this.vfx.triggerBurst("homerun", 0.5, 0.48);
      this.vfx.addShake(0.32);
      this.stadium.startWalkOffCelebration(this.homeTeam, hero ? String(hero.number) : "24");
      this._syncStadiumScoreboard(
        "WALK-OFF VICTORY!!",
        `🎆 ${this.homeTeam.shortName} #${hero ? hero.number : ""} ${hero ? hero.name : ""} ${kindZh}!!`
      );
      this.cb.showCallout(
        playerWalkOff ? `🎆 主場逆轉再見勝！隊友衝場灑水慶祝！` : `${this.homeTeam.name} 轟出${kindZh}！`,
        headline,
        this.walkOffInfo.detail,
        "type-hr",
        3.65
      );
      this.cb.onUIUpdate();
    }

    skipWalkOffCelebration() {
      if (this.phase !== "WALKOFF_CELEB" || this.phaseTimer > 3.1) return false;
      this.phaseTimer = 0;
      return true;
    }

    _finishGameOver() {
      this.phase = "GAME_OVER";
      this.audio.stopCheer();
      this.stadium.stopWalkOffCelebration();
      this.cb.onGameOver(this.getSummaryData());
    }

    _checkHalfInningOrGameOver() {
      if (this.mode === "derby") {
        if (this.derbyPitchesLeft <= 0) {
          this._finishGameOver();
          return true;
        }
        return false;
      }

      // Walk-off win check in bottom of final/extra inning -> launch 3D Home Plate Water-Cooler Mob Celebration!
      if (this.mode !== "batting" && !this.isTop && this.inning >= this.maxInnings && this.homeScore > this.awayScore) {
        if (!this.walkOffInfo) {
          this._startWalkOffCelebration();
          return true;
        }
        this._finishGameOver();
        return true;
      }

      if (this.outs >= 3) {
        this.outs = 0;
        this.balls = 0;
        this.strikes = 0;
        this.homeInningRunsAllowed = 0;
        this.defenseShift = "normal";
        this.atBatPitches = [];
        this.bases = [null, null, null];

        if (this.mode === "batting") {
          // Batting showdown lasts 3 innings of pure player offense
          if (this.inning >= 3) {
            this._finishGameOver();
            return true;
          }
          this.inning++;
          this.cb.showCallout(`第 ${this.inning} 局打擊挑戰`, `INNING ${this.inning}`, "攻勢重啟！瞄準紅中開轟！", "type-hit", 1.5);
          return false;
        }

        if (this.isTop) {
          // If home team already leads entering bottom of final inning, game over!
          if (this.inning >= this.maxInnings && this.homeScore > this.awayScore) {
            this._finishGameOver();
            return true;
          }
          this.isTop = false;
          const playerNowBat = this.isPlayerBatting();
          const tbRunner = this._placeExtraInningTieBreakerRunner();
          if (tbRunner) {
            this._syncStadiumScoreboard("TIE-BREAKER!!", `延長第 ${this.inning} 局下突破僵局制・#${tbRunner.number} ${tbRunner.name} 站二壘`);
            this.cb.showCallout(
              `突破僵局制・延長第 ${this.inning} 局下半`,
              "TIE-BREAKER!!",
              playerNowBat
                ? `零出局二壘有人（#${tbRunner.number} ${tbRunner.name}）！敲出安打就能再見勝！`
                : `零出局二壘有人（#${tbRunner.number} ${tbRunner.name}）！嚴陣以待！`,
              playerNowBat ? "type-hit" : "type-k",
              2.35
            );
          } else {
            const isWalkOffInning = this.inning >= this.maxInnings && playerNowBat && this.homeScore <= this.awayScore;
            this.cb.showCallout(
              isWalkOffInning ? "🔥 決勝下半局・拚再見勝！" : "攻守交換",
              `${this.inning} 局下半`,
              playerNowBat
                ? `輪到 ${this.homeTeam.name} 主場進攻！${isWalkOffInning ? "敲出超前分即享再見勝慶祝！" : ""}`
                : `輪到你登板投球！壓制 ${this.homeTeam.name} 打線！`,
              playerNowBat ? "type-hit" : "type-k",
              1.75
            );
          }
        } else {
          if (this.inning >= this.maxInnings && this.awayScore !== this.homeScore) {
            this._finishGameOver();
            return true;
          }
          this.inning++;
          this.isTop = true;
          const playerNowBat = this.isPlayerBatting();
          const tbRunner = this._placeExtraInningTieBreakerRunner();
          if (tbRunner) {
            this._syncStadiumScoreboard("TIE-BREAKER!!", `延長第 ${this.inning} 局上突破僵局制・#${tbRunner.number} ${tbRunner.name} 站二壘`);
            this.cb.showCallout(
              `突破僵局制・延長第 ${this.inning} 局上半`,
              "TIE-BREAKER!!",
              playerNowBat
                ? `自動配置二壘跑者 #${tbRunner.number} ${tbRunner.name}（零出局）！短打或強攻搶分！`
                : `對手二壘有人（#${tbRunner.number} ${tbRunner.name}）！守住半局拚下半局再見勝！`,
              playerNowBat ? "type-hit" : "type-k",
              2.35
            );
          } else {
            this.cb.showCallout(
              "攻守交換",
              `${this.inning} 局上半`,
              playerNowBat
                ? `輪到 ${this.awayTeam.name} 進攻！`
                : `輪到你登板投球！壓制 ${this.awayTeam.name} 打線！`,
              playerNowBat ? "type-hit" : "type-k",
              1.65
            );
          }
        }
      }
      return false;
    }

    _formatInningsPitched(outs) {
      const full = Math.floor((outs || 0) / 3);
      const rem = (outs || 0) % 3;
      return `${full}.${rem}`;
    }

    getSummaryData() {
      const winner =
        this.mode === "derby"
          ? `${this.awayTeam.batters[this.awayBatterIdx].name} 轟出 ${this.derbyHR} 支全壘打！`
          : this.mode === "batting"
            ? `${this.awayTeam.name} 攻下 ${this.awayScore} 分！`
            : this.walkOffInfo
              ? `🎆 ${this.homeTeam.name} ${this.walkOffInfo.kindZh}逆轉勝！`
              : this.awayScore > this.homeScore
                ? `${this.awayTeam.name} 獲勝！`
                : `${this.homeTeam.name} 獲勝！`;

      const buildBatterRows = (team) => {
        const seen = new Set();
        const rows = [];
        (team.batters || []).forEach((b, idx) => {
          if (!b || seen.has(b.id)) return;
          const st = this.batterStats[b.id] || { ab: 0, h: 0, hr: 0, rbi: 0, bb: 0, k: 0, sb: 0 };
          const participated = idx < 9 || st.ab > 0 || st.bb > 0 || st.sb > 0 || b.isPinchSub;
          if (!participated) return;
          seen.add(b.id);
          rows.push({
            id: b.id,
            order: idx < 9 ? idx + 1 : "代",
            number: b.number,
            name: b.name,
            pos: b.pos,
            ab: st.ab || 0,
            h: st.h || 0,
            hr: st.hr || 0,
            rbi: st.rbi || 0,
            bb: st.bb || 0,
            k: st.k || 0,
            sb: st.sb || 0
          });
        });
        return rows;
      };

      const buildPitcherRows = (team) => {
        const rows = [];
        (team.pitchers || []).forEach((p) => {
          const ps = this.pitcherStats[p.id];
          if (!ps || (ps.pitches === 0 && ps.outs === 0)) return;
          rows.push({
            id: p.id,
            number: p.number,
            name: p.name,
            role: p.role,
            ip: this._formatInningsPitched(ps.outs),
            outs: ps.outs,
            pitches: ps.pitches,
            h: ps.h,
            r: ps.r,
            hr: ps.hr,
            bb: ps.bb,
            k: ps.k
          });
        });
        return rows;
      };

      const awayBatters = buildBatterRows(this.awayTeam);
      const homeBatters = buildBatterRows(this.homeTeam);
      const awayPitchers = buildPitcherRows(this.awayTeam);
      const homePitchers = buildPitcherRows(this.homeTeam);

      // Select Single-Game MVP from winning side (or player side in Batting Challenge / tie)
      const pickAway = this.mode === "batting" || this.awayScore >= this.homeScore;
      const mvpTeam = pickAway ? this.awayTeam : this.homeTeam;
      const candBat = pickAway ? awayBatters : homeBatters;
      const candPit = pickAway ? awayPitchers : homePitchers;
      let mvp = null;
      let bestScore = -999;

      candBat.forEach((b) => {
        const sc = b.hr * 4.5 + b.rbi * 2.4 + b.h * 1.8 + b.sb * 1.2 + b.bb * 0.7 - b.k * 0.35;
        if (sc > bestScore) {
          bestScore = sc;
          mvp = {
            teamName: mvpTeam.shortName,
            role: b.pos,
            number: b.number,
            name: b.name,
            badge: b.hr > 0 ? "MVP 強打英雄" : "MVP 單場最佳打者",
            line: `${b.ab} 打數 ${b.h} 安打${b.hr ? ` ・ ${b.hr} 全壘打` : ""}${b.rbi ? ` ・ ${b.rbi} 打點` : ""}${b.sb ? ` ・ ${b.sb} 盜壘` : ""}`
          };
        }
      });

      if (this.mode !== "batting" && this.mode !== "derby") {
        candPit.forEach((p) => {
          const sc = (p.outs / 3) * 2.4 + p.k * 1.75 - p.r * 2.1 - p.h * 0.35;
          if (sc > bestScore) {
            bestScore = sc;
            mvp = {
              teamName: mvpTeam.shortName,
              role: p.role,
              number: p.number,
              name: p.name,
              badge: "MVP 王牌壓制",
              line: `投 ${p.ip} 局 ・ ${p.k} 次三振 ・ 被敲 ${p.h} 安打 ・ 失 ${p.r} 分`
            };
          }
        });
      }

      const totalInnings = Math.max(
        this.mode === "batting" ? 3 : this.maxInnings,
        this.inning,
        this.inningScores.away.length,
        this.inningScores.home.length
      );

      return {
        mode: this.mode,
        playerSide: this.playerSide,
        walkOff: this.walkOffInfo,
        winner,
        awayTeam: this.awayTeam,
        homeTeam: this.homeTeam,
        awayScore: this.awayScore,
        homeScore: this.homeScore,
        derbyHR: this.derbyHR,
        derbyBestDist: this.derbyBestDist,
        teamStats: this.teamStats,
        inning: this.inning,
        inningScores: {
          away: [...this.inningScores.away],
          home: [...this.inningScores.home],
          totalInnings
        },
        boxScore: { awayBatters, homeBatters, awayPitchers, homePitchers },
        sprayChart: [...this.battedBallLog],
        mvp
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
          const cpuUseBunt = !!(
            this.outs === 0 &&
            this.bases[0] &&
            !this.bases[2] &&
            (m.batter.power || 80) < 79 &&
            this.strikes < 2 &&
            Math.random() < 0.22
          );
          const buffedCpuBat = this._getBuffedActor(m.batter, this.activeSkills.batter);
          const buffedPlayerPit = this._getBuffedActor(m.pitcher, this.activeSkills.pitcher);
          const sw = evaluateSwing({
            pitch: p,
            timingDeltaSec: this.cpuPlannedSwing.timingOffset,
            cursorNormX: this.cpuPlannedSwing.cursorX,
            cursorNormY: this.cpuPlannedSwing.cursorY,
            batter: buffedCpuBat,
            pitcher: buffedPlayerPit,
            swingMode: cpuUseBunt ? "bunt" : (Math.random() < 0.25 ? "power" : "contact"),
            isCpuBatter: true,
            defenseLineup: this.stadium.getDefensiveRosterMap(),
            allowWallRob: true,
            hasRunners: !!(this.bases[0] || this.bases[1] || this.bases[2]),
            defenseShift: this.defenseShift
          });
          this._handleSwingResolution(sw, m, false);
          return;
        }

        if (u >= 1.16) {
          this._resolveBallPassedPlate();
        }
      } else if (this.phase === "BALL_IN_PLAY") {
        const b = this.currentSwing.batted;
        const isGroundBall = !!b.isGroundBall;
        let stepDt = dt;
        if (this.hrSlowMoTimer > 0) {
          this.hrSlowMoTimer = Math.max(0, this.hrSlowMoTimer - dt);
          stepDt = dt * 0.36;
        }
        this.phaseTimer += stepDt;
        const pos = b.positionAtTime(this.phaseTimer);
        const trailHex = b.outcome === "HR" ? 0xfbbf24 : b.outcome === "FOUL" ? 0xfb7185 : 0xffffff;
        this.stadium.setBallPosition(pos, trailHex, false);

        // Trigger padded outfield wall thud + shockwave at the exact moment a deep drive smashes the fence!
        if (b.hitWall && b.wallHitTime != null && !b.wallImpactTriggered && this.phaseTimer >= b.wallHitTime) {
          b.wallImpactTriggered = true;
          this.stadium.hideFlyLandingRing();
          this.stadium.triggerWallImpact(b.wallHitPos || pos);
          this.audio.playWallThud();
          this.vfx.addShake(0.24);
          this.cb.showTelemetry("💥 直擊全壘打牆!!", this.currentSwing.exitVeloKmh, "球反彈回警戒區！外野手全力處理！", "v-perfect");
        }

        // Hide landing ring & puff grass dust the instant an outfield hit touches down!
        if (!isGroundBall && b.outcome !== "OUT" && b.outcome !== "HR" && b.outcome !== "FOUL" && !b.bounceDustTriggered && this.phaseTimer >= b.firstBounceTime) {
          b.bounceDustTriggered = true;
          this.stadium.hideFlyLandingRing();
          this.stadium._spawnTurfSpray(new THREE.Vector3(pos.x, 0.1, pos.z), 0.95, false);
        }

        // Trigger infielder diving/lunging attempt as a groundball single shoots through the infield hole!
        if (b.infieldDiveMiss && !b.infieldDiveMiss.triggered && this.phaseTimer >= b.infieldDiveMiss.triggerTime) {
          b.infieldDiveMiss.triggered = true;
          this.stadium.triggerInfieldDiveAttempt(b.infieldDiveMiss.infielderIdx, b.infieldDiveMiss.ballPos);
        }

        // Trigger dramatic outfielder lunge-miss when a sinking liner barely tips past their glove!
        if (b.ofDiveMiss && !b.ofDiveMiss.triggered && this.phaseTimer >= b.ofDiveMiss.triggerTime) {
          b.ofDiveMiss.triggered = true;
          this.stadium.triggerOutfieldDiveMiss(b.ofDiveMiss.fielderIdx, b.ofDiveMiss.ballPos);
          this.audio.playDiveSlide();
        }

        const focusVec = new THREE.Vector3(pos.x, Math.max(0.3, pos.y), pos.z);
        const targetIntercept = b.interceptTime || b.displayDuration;
        const remainToIntercept = targetIntercept - this.phaseTimer;
        const isOutfieldAction = b.isOutfieldBall || this.stadium.activeFielderIdx >= 4;
        const actRig = this.stadium.activeFielderRole === "C"
          ? this.stadium.catcherRig
          : (this.stadium.activeFielderIdx >= 0 ? this.stadium.fielders[this.stadium.activeFielderIdx] : null);

        if (b.outcome === "HR") {
          this.stadium.setCameraMode("homerun", focusVec);
        } else if (b.outcome === "FOUL") {
          this.stadium.setCameraMode("follow", focusVec);
        } else if (isGroundBall) {
          // Keep the broadcast groundball camera locked onto BOTH the rolling ball AND the charging/crouching fielder!
          this.stadium.setCameraMode("grounder_field", {
            ballPos: focusVec,
            fielderPos: actRig ? actRig.root.position : focusVec,
            scooping: false
          });
        } else if (isOutfieldAction) {
          // Dedicated TV Outfield Broadcast Camera: tracks the soaring ball & sprinting fielder -> zooms into hero close-up right before the catch/pickup!
          const ballHoriz = Math.hypot(pos.x, pos.z);
          if (this.phaseTimer < 0.34 && ballHoriz < 26) {
            this.stadium.setCameraMode("follow", focusVec);
          } else if (remainToIntercept <= 0.56) {
            this.stadium.setCameraMode("outfield_catch", {
              fielderPos: actRig ? actRig.root.position : focusVec,
              ballPos: focusVec,
              isWallPlay: b.outfieldPlay === "wall_jump" || b.outfieldPlay === "wall_rob_hr" || !!b.hitWall,
              isDive: b.outfieldPlay === "diving_catch"
            });
          } else {
            this.stadium.setCameraMode("outfield_track", {
              ballPos: focusVec,
              fielderPos: actRig ? actRig.root.position : focusVec,
              landingPos: b.interceptPos || b.landingPos,
              progress: clamp(this.phaseTimer / Math.max(0.5, targetIntercept), 0, 1)
            });
          }
        } else {
          this.stadium.setCameraMode("follow", focusVec);
        }

        if (this.phaseTimer >= targetIntercept) {
          this._beginDefensiveThrow();
        }
      } else if (this.phase === "FIELDING_SCOOP" && this.fieldingScoop) {
        const fs = this.fieldingScoop;
        fs.elapsed += dt;
        const gloveBall = this.stadium.getFieldingBallWorldPos();
        if (gloveBall) {
          const ballTrailHex = (fs.style === "wall_rob_hr" || fs.style === "of_dive" || fs.style === "wall_jump") ? 0xfbbf24 : 0x38bdf8;
          this.stadium.setBallPosition(gloveBall, ballTrailHex, false);
        }
        const fRig = this.stadium.getRigByRoleIdx(fs.roleIdx);
        const fPos = fRig ? fRig.root.position : (gloveBall || new THREE.Vector3(0, 0, -25));
        if (fs.isOutfield) {
          this.stadium.setCameraMode("outfield_catch", {
            fielderPos: fPos,
            ballPos: gloveBall || fPos,
            isWallPlay: !!fs.isWallPlay,
            isDive: !!fs.isDive
          });
        } else if (fs.isGroundScoop) {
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
            const curM = this.getCurrentMatchup();
            const poStat = curM ? this._ensurePitcherStat(curM.pitcher) : null;
            if (poStat) poStat.outs++;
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
      } else if (this.phase === "WEB_GEM_REPLAY" && this.webGemReplay) {
        const wg = this.webGemReplay;
        wg.stageElapsed += dt;
        const tm = this._getWebGemReplayTiming();
        const stageDur = wg.durations[wg.stage] || 1.65;
        const p = clamp(wg.stageElapsed / stageDur, 0, 1);

        if (wg.kind === "catch") {
          const b = wg.batted;
          const fRig = this.stadium.getRigByRoleIdx(wg.fielderIdx);
          const fPos = fRig ? fRig.root.position : wg.interceptPos;
          if (wg.stage === "wg_approach") {
            const tEnd = wg.interceptTime || 1.6;
            const tStart = Math.max(0.2, tEnd - 0.85);
            const curT = tStart + p * (tEnd - tStart);
            const bp = b.positionAtTime(curT);
            this.stadium.setBallPosition(bp, 0xfbbf24, false);
            this.stadium.setCameraMode("webgem_replay_approach", { fielderPos: fPos, ballPos: bp });
            if (wg.stageElapsed >= stageDur) {
              this._enterWebGemReplayStage("wg_catch", true);
            }
          } else if (wg.stage === "wg_catch") {
            const gloveBall = this.stadium.getFieldingBallWorldPos();
            if (gloveBall) this.stadium.setBallPosition(gloveBall, 0xfbbf24, false);
            this.stadium.setCameraMode("webgem_replay_catch", { fielderPos: fPos, w: p });
            if (!wg.effectFired && p >= 0.22) {
              wg.effectFired = true;
              this.audio.playGlovePop(true);
              if (wg.playStyle === "of_dive") this.audio.playDiveSlide();
              this.vfx.triggerBurst("perfect", 0.5, 0.48);
            }
            if (wg.stageElapsed >= stageDur) {
              this._enterWebGemReplayStage("wg_hero", true);
            }
          } else {
            this.stadium.setCameraMode("webgem_replay_hero", { w: p });
            if (wg.stageElapsed >= stageDur) {
              this._finishWebGemReplay();
            }
          }
        } else {
          const sp = wg.throwStartPos || wg.interceptPos;
          const ep = wg.throwEndPos || this.stadium.getBaseWorldPos(wg.targetBaseKey || "HOME");
          if (wg.stage === "wg_throw") {
            const u = clamp(p / 0.92, 0, 1);
            const bx = sp.x + (ep.x - sp.x) * u;
            const bz = sp.z + (ep.z - sp.z) * u;
            const by = sp.y + (ep.y - sp.y) * u + Math.sin(u * Math.PI) * 2.4;
            this.stadium.setBallPosition({ x: bx, y: by, z: bz }, 0xfbbf24, false);
            this.stadium.setCameraMode("webgem_replay_throw", { startPos: sp, ballPos: { x: bx, y: by, z: bz } });
            if (wg.stageElapsed >= stageDur) {
              this._enterWebGemReplayStage("wg_tag", true);
            }
          } else if (wg.stage === "wg_tag") {
            const u = clamp(0.45 + (p / 0.78) * 0.55, 0.45, 1);
            const bx = sp.x + (ep.x - sp.x) * u;
            const bz = sp.z + (ep.z - sp.z) * u;
            const by = sp.y + (ep.y - sp.y) * u + Math.sin(u * Math.PI) * 2.2;
            this.stadium.setBallPosition({ x: bx, y: by, z: bz }, 0xfbbf24, false);
            this.stadium.setCameraMode("webgem_replay_tag", { w: p });
            if (!wg.effectFired && u >= 0.99) {
              wg.effectFired = true;
              this.audio.playGlovePop(true);
              this.stadium.stopTaggedOutRunners();
              this.vfx.triggerBurst("strikeout", 0.5, 0.5);
              this.vfx.addShake(0.22);
            }
            if (wg.stageElapsed >= stageDur) {
              this._enterWebGemReplayStage("wg_hero", true);
            }
          } else {
            this.stadium.setCameraMode("webgem_replay_hero", { w: p });
            if (wg.stageElapsed >= stageDur) {
              this._finishWebGemReplay();
            }
          }
        }

        if (this.cb.onWebGemReplayUpdate) {
          this.cb.onWebGemReplayUpdate(wg, clamp(tm.totalElapsed / tm.totalDur, 0, 1), false);
        }
      } else if (this.phase === "WALKOFF_CELEB") {
        this.phaseTimer -= dt;
        const elapsed = 3.9 - this.phaseTimer;
        if (!this._walkOffSplashFlags.s1 && elapsed >= 0.92) {
          this._walkOffSplashFlags.s1 = true;
          this.audio.playWaterSplash();
          this.vfx.triggerBurst("perfect", 0.5, 0.5);
        }
        if (!this._walkOffSplashFlags.s2 && elapsed >= 1.85) {
          this._walkOffSplashFlags.s2 = true;
          this.audio.playWaterSplash();
          this.vfx.triggerBurst("homerun", 0.5, 0.46);
        }
        if (this.phaseTimer <= 0) {
          this._finishGameOver();
        }
      } else if (this.phase === "RESULT_HOLD") {
        // Handle optional CPU auto-challenge on missed calls against CPU
        if (this.lastCalledPitchCtx && this.lastCalledPitchCtx.cpuAutoChallengeAt !== null) {
          this.lastCalledPitchCtx.cpuAutoChallengeAt -= dt;
          if (this.lastCalledPitchCtx.cpuAutoChallengeAt <= 0) {
            this.lastCalledPitchCtx.cpuAutoChallengeAt = null;
            if (this.triggerAbsChallenge(this.getCpuSide())) return;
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
