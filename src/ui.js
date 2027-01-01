// UI Controller, Interactive Strike Zone HUD, Portrait/Landscape Switcher & JSON Roster Studio
(function (global) {
  const STORAGE_KEY = "cpbl_rising_custom_rosters_v1";
  const TUNING_KEY = "cpbl_rising_tuning_v2";

  const TUNING_PRESETS = {
    arcade: {
      preset: "arcade",
      pitchSpeedScale: 0.85,
      strikeZoneScale: 1.18,
      timingWindowScale: 1.24,
      powerBoostKmh: 8,
      previewMode: "off",
      showTimingMeter: true,
      cpuDifficulty: "easy"
    },
    balanced: {
      preset: "balanced",
      pitchSpeedScale: 1.0,
      strikeZoneScale: 1.08,
      timingWindowScale: 1.08,
      powerBoostKmh: 3,
      previewMode: "off",
      showTimingMeter: true,
      cpuDifficulty: "normal"
    },
    sim: {
      preset: "sim",
      pitchSpeedScale: 1.28,
      strikeZoneScale: 0.95,
      timingWindowScale: 0.88,
      powerBoostKmh: 0,
      previewMode: "off",
      showTimingMeter: true,
      cpuDifficulty: "hard"
    }
  };

  class UIController {
    constructor(deps) {
      this.stadium = deps.stadium;
      this.vfx = deps.vfx;
      this.audio = deps.audio;
      this.engine = null;
      this.cardSystem = null;
      this.cardUI = null;

      this.rosters = this._loadRosters();
      this.tuning = this._loadTuning();
      this.selectedMode = "match3";
      this.selectedPlayerTeamId = "my_team";
      this.selectedCpuTeamId = this.rosters.teams[0].id;
      this.selectedEnv = "night";
      this.selectedSide = "away";
      this.selectedAim = "manual";
      this.rosterEditorTeamIdx = 0;

      this.calloutTimeout = null;
      this.telemetryTimeout = null;
      this.swingFeedbackTimeout = null;
      this.skillFlashTimeout = null;
      this.showHotZones = true;
      this.keysDown = {};

      this._cacheDom();
      this._applyTuningVisuals();
      this._bindLobbyEvents();
      this._bindDuelEvents();
      this._bindRosterModalEvents();
      this._bindTuningModalEvents();
    }

    attachEngine(engine) {
      this.engine = engine;
      this.engine.setTuning(this.tuning);
    }

    attachCardSystem(cardSystem, cardUI) {
      this.cardSystem = cardSystem;
      this.cardUI = cardUI;
      this._renderLobbyTeams();
    }

    launchWithMyTeam() {
      this.selectedPlayerTeamId = "my_team";
      this._renderLobbyTeams();
      this._startCurrentMatch();
    }

    _clone(obj) {
      return JSON.parse(JSON.stringify(obj));
    }

    _loadRosters() {
      const latestVer = global.CPBL_DEFAULT_ROSTERS.version;
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          // Upgrade seamlessly if older built-in roster version (unless user marked custom)
          if (parsed && Array.isArray(parsed.teams) && parsed.teams.length >= 2 && (parsed.userEdited || parsed.version === latestVer)) {
            return parsed;
          }
        }
      } catch (_) {}
      return this._clone(global.CPBL_DEFAULT_ROSTERS);
    }

    _loadTuning() {
      try {
        const raw = localStorage.getItem(TUNING_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return { ...TUNING_PRESETS.balanced, ...parsed };
        }
      } catch (_) {}
      return { ...TUNING_PRESETS.balanced };
    }

    _saveTuning() {
      try {
        localStorage.setItem(TUNING_KEY, JSON.stringify(this.tuning));
      } catch (_) {}
      this._applyTuningVisuals();
      if (this.engine) this.engine.setTuning(this.tuning);
    }

    _applyTuningVisuals() {
      if (this.el && this.el.stageFrame) {
        this.el.stageFrame.style.setProperty("--sz-scale", String(this.tuning.strikeZoneScale || 1.08));
      }
    }

    _saveRosters(data) {
      this.rosters = data;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch (_) {}
      this._renderLobbyTeams();
    }

    _cacheDom() {
      const $ = (id) => document.getElementById(id);
      this.el = {
        appShell: $("app-shell"),
        stageFrame: $("stage-frame"),
        duelOverlay: $("duel-overlay"),
        lobbyOverlay: $("lobby-overlay"),
        modePills: $("mode-pills"),
        playerTeamGrid: $("player-team-grid"),
        cpuTeamGrid: $("cpu-team-grid"),
        envPills: $("env-pills"),
        sideSection: $("side-section"),
        sidePills: $("side-pills"),
        labelPlayerTeam: $("label-player-team"),
        labelCpuTeam: $("label-cpu-team"),
        aimPills: $("aim-pills"),
        btnStartGame: $("btn-start-game"),
        btnOpenRoster: $("btn-open-roster"),

        // Scorebug
        sbAway: $("sb-away"),
        sbHome: $("sb-home"),
        sbAwayStripe: $("sb-away-stripe"),
        sbHomeStripe: $("sb-home-stripe"),
        sbAwayName: $("sb-away-name"),
        sbHomeName: $("sb-home-name"),
        sbAwayRuns: $("sb-away-runs"),
        sbHomeRuns: $("sb-home-runs"),
        sbAwayAbs: $("sb-away-abs"),
        sbHomeAbs: $("sb-home-abs"),
        sbHalfArrow: $("sb-half-arrow"),
        sbInningNum: $("sb-inning-num"),
        base1: $("base-1"),
        base2: $("base-2"),
        base3: $("base-3"),
        bDots: [$("b1"), $("b2"), $("b3")],
        sDots: [$("s1"), $("s2")],
        oDots: [$("o1"), $("o2")],
        derbyCounter: $("derby-counter"),
        derbyStats: $("derby-stats"),

        // Toolbar & Cheer Pill
        cheerStatusPill: $("cheer-status-pill"),
        cheerStatusIcon: $("cheer-status-icon"),
        cheerStatusText: $("cheer-status-text"),
        btnTuning: $("btn-tuning"),
        btnHotZones: $("btn-hotzones"),
        btnLobbyTuning: $("btn-lobby-tuning"),
        btnOrientation: $("btn-orientation"),
        btnAtmosphere: $("btn-atmosphere"),
        btnCheer: $("btn-cheer"),
        btnSound: $("btn-sound"),
        btnBench: $("btn-bench"),
        btnBullpen: $("btn-bullpen"),
        btnMenu: $("btn-menu"),

        // Swing Feedback Gauge
        swingFeedbackBar: $("swing-feedback-bar"),
        sfReadout: $("sf-readout"),
        sfNeedle: $("sf-needle"),

        // ABS Challenge & Hawkeye Replay
        absChallengePrompt: $("abs-challenge-prompt"),
        btnAbsChallenge: $("btn-abs-challenge"),
        absBtnSub: $("abs-btn-sub"),
        absReplayOverlay: $("abs-replay-overlay"),
        absChallengerLine: $("abs-challenger-line"),
        absOrigCall: $("abs-orig-call"),
        absReplayCanvas: $("abs-replay-canvas"),
        absScanLabel: $("abs-scan-label"),
        absVerdictBox: $("abs-verdict-box"),
        absVerdictMain: $("abs-verdict-main"),
        absVerdictSub: $("abs-verdict-sub"),

        // Broadcast Multi-Angle Replay Overlay (Shared by K REPLAY, HR REPLAY & STEAL REPLAY!)
        kReplayOverlay: $("k-replay-overlay"),
        kReplayCutFlash: $("kreplay-cut-flash"),
        kReplaySpeedPill: $("kreplay-speed-pill"),
        kReplayMeta: $("kreplay-meta"),
        kReplayAnglePills: $("kreplay-angle-pills"),
        kReplayProgressFill: $("kreplay-progress-fill"),
        kReplaySeqPanel: $("kreplay-seq-panel"),
        kReplaySeqCount: $("kreplay-seq-count"),
        kReplaySeqCanvas: $("kreplay-seq-canvas"),
        kReplaySeqList: $("kreplay-seq-list"),
        btnSkipKReplay: $("btn-skip-kreplay"),

        // Tuning Modal
        tuningModal: $("tuning-modal"),
        btnCloseTuning: $("btn-close-tuning"),
        tuningPresets: $("tuning-presets"),
        tunePitchSpeed: $("tune-pitch-speed"),
        tuneSzScale: $("tune-sz-scale"),
        tuneTimingScale: $("tune-timing-scale"),
        tunePowerBoost: $("tune-power-boost"),
        valPitchSpeed: $("val-pitch-speed"),
        valSzScale: $("val-sz-scale"),
        valTimingScale: $("val-timing-scale"),
        valPowerBoost: $("val-power-boost"),
        tunePreviewPills: $("tune-preview-pills"),
        tuneCpuPills: $("tune-cpu-pills"),
        tuneMeterToggle: $("tune-meter-toggle"),
        btnResetTuning: $("btn-reset-tuning"),
        btnDoneTuning: $("btn-done-tuning"),

        // Banners & Telemetry
        calloutBanner: $("callout-banner"),
        calloutSub: $("callout-sub"),
        calloutMain: $("callout-main"),
        calloutTelemetry: $("callout-telemetry"),
        telemetryPill: $("telemetry-pill"),
        telPitchType: $("tel-pitch-type"),
        telVelo: $("tel-velo"),
        telVerdict: $("tel-verdict"),
        skillFlashBanner: $("skill-flash-banner"),
        skTag: $("sk-tag"),
        skName: $("sk-name"),
        skDetail: $("sk-detail"),

        // Strike zone elements
        szBox: $("strike-zone-box"),
        szCells: Array.from(document.querySelectorAll("#strike-zone-box .sz-grid span")),
        pitchTargetMarker: $("pitch-target-marker"),
        timingRing: $("timing-ring"),
        pitchBreakSvg: $("pitch-break-svg"),
        pitchBreakPath: $("pitch-break-path"),
        batterCursor: $("batter-cursor"),
        contactFlash: $("contact-flash"),

        // Live cards
        batCard: $("batter-card"),
        batRarity: $("bat-rarity"),
        batLive: $("bat-live"),
        batOvr: $("bat-ovr"),
        batNum: $("bat-num"),
        batName: $("bat-name"),
        batMeta: $("bat-meta"),
        batCon: $("bat-con"),
        batPow: $("bat-pow"),
        batEye: $("bat-eye"),
        batSpd: $("bat-spd"),
        batSkillPill: $("bat-skill-pill"),
        batLine: $("bat-line"),

        pitCard: $("pitcher-card"),
        pitRarity: $("pit-rarity"),
        pitLive: $("pit-live"),
        pitOvr: $("pit-ovr"),
        pitNum: $("pit-num"),
        pitName: $("pit-name"),
        pitMeta: $("pit-meta"),
        pitStaminaVal: $("pit-stamina-val"),
        pitStaminaFill: $("pit-stamina-fill"),
        pitStaminaTrail: $("pit-stamina-trail"),
        pitVel: $("pit-vel"),
        pitCtl: $("pit-ctl"),
        pitMov: $("pit-mov"),
        pitSkillPill: $("pit-skill-pill"),

        // Action Dock
        actionDock: $("action-dock"),
        battingControls: $("batting-controls"),
        pitchingControls: $("pitching-controls"),
        btnModeContact: $("btn-mode-contact"),
        btnModePower: $("btn-mode-power"),
        btnModeBunt: $("btn-mode-bunt"),
        btnAutoAim: $("btn-auto-aim"),
        btnSteal: $("btn-steal"),
        btnSwing: $("btn-swing"),
        defenseShiftGroup: $("defense-shift-group"),
        pitchSelector: $("pitch-selector"),
        btnPickoff: $("btn-pickoff"),
        btnIbb: $("btn-ibb"),
        btnPitch: $("btn-pitch"),
        btnPitchTitle: $("btn-pitch-title"),
        btnPitchHint: $("btn-pitch-hint"),
        controlHintBar: $("control-hint-bar"),

        // Modals
        rosterModal: $("roster-modal"),
        btnCloseRoster: $("btn-close-roster"),
        rosterTeamBar: $("roster-team-bar"),
        rosterPitchersList: $("roster-pitchers-list"),
        rosterBattersList: $("roster-batters-list"),
        jsonTextarea: $("json-editor-textarea"),
        jsonStatus: $("json-status"),
        inputImportJson: $("input-import-json"),
        btnExportJson: $("btn-export-json"),
        btnResetRoster: $("btn-reset-roster"),
        btnSaveRoster: $("btn-save-roster"),
        tabVisual: $("tab-visual"),
        tabJson: $("tab-json"),

        bullpenModal: $("bullpen-modal"),
        btnCloseBullpen: $("btn-close-bullpen"),
        bullpenList: $("bullpen-list"),

        benchModal: $("bench-modal"),
        btnCloseBench: $("btn-close-bench"),
        benchModalSub: $("bench-modal-sub"),
        benchList: $("bench-list"),

        gameoverModal: $("gameover-modal"),
        goTag: $("go-tag"),
        goTitle: $("go-title"),
        goScore: $("go-score"),
        goLineScore: $("go-linescore"),
        goMvp: $("go-mvp"),
        goBoxScore: $("go-boxscore"),
        goSummary: $("go-summary"),
        btnRematch: $("btn-rematch"),
        btnBackLobby: $("btn-back-lobby")
      };
    }

    _bindLobbyEvents() {
      this.el.modePills.addEventListener("click", (e) => {
        const btn = e.target.closest(".mode-pill");
        if (!btn) return;
        this.selectedMode = btn.dataset.mode;
        this.el.modePills.querySelectorAll(".mode-pill").forEach((b) => b.classList.toggle("active", b === btn));
        this._syncSideSelectorUI();
        this.audio.playUiClick(660);
      });

      if (this.el.sidePills) {
        this.el.sidePills.addEventListener("click", (e) => {
          const btn = e.target.closest(".env-pill");
          if (!btn) return;
          if (this.selectedMode === "batting" || this.selectedMode === "derby") return;
          this.selectedSide = btn.dataset.side === "home" ? "home" : "away";
          this.el.sidePills.querySelectorAll(".env-pill").forEach((b) => b.classList.toggle("active", b === btn));
          this._syncSideSelectorUI();
          this.audio.playUiClick(640);
        });
      }
      this._syncSideSelectorUI();

      this.el.envPills.addEventListener("click", (e) => {
        const btn = e.target.closest(".env-pill");
        if (!btn) return;
        this.selectedEnv = btn.dataset.env;
        this.el.envPills.querySelectorAll(".env-pill").forEach((b) => b.classList.toggle("active", b === btn));
        this.stadium.setAtmosphere(this.selectedEnv);
        this._syncAtmosphereBtnLabel();
        this.audio.playUiClick(600);
      });

      this.el.aimPills.addEventListener("click", (e) => {
        const btn = e.target.closest(".env-pill");
        if (!btn) return;
        this.selectedAim = btn.dataset.aim;
        this.el.aimPills.querySelectorAll(".env-pill").forEach((b) => b.classList.toggle("active", b === btn));
        this.audio.playUiClick(640);
      });

      this.el.btnStartGame.addEventListener("click", () => {
        this.audio.playUiClick(820);
        this._startCurrentMatch();
      });

      this.el.btnRematch.addEventListener("click", () => {
        this.el.gameoverModal.classList.add("hidden");
        this._startCurrentMatch();
      });

      this.el.btnBackLobby.addEventListener("click", () => {
        this.el.gameoverModal.classList.add("hidden");
        this.showLobby();
      });
    }

    _syncSideSelectorUI() {
      const singleSide = this.selectedMode === "batting" || this.selectedMode === "derby";
      if (this.el.sideSection) {
        this.el.sideSection.classList.toggle("disabled-group", singleSide);
      }
      const isHome = !singleSide && this.selectedSide === "home";
      if (this.el.labelPlayerTeam) {
        this.el.labelPlayerTeam.textContent = singleSide
          ? "2. 選擇你的球隊（玩家進攻）"
          : isHome
            ? "2. 選擇你的球隊（主場後攻・可拚再見勝！）"
            : "2. 選擇你的球隊（客場先攻／玩家控制）";
      }
      if (this.el.labelCpuTeam) {
        this.el.labelCpuTeam.textContent = singleSide
          ? "3. 選擇對手球隊（守備投手／CPU）"
          : isHome
            ? "3. 選擇對手球隊（客場先攻／CPU）"
            : "3. 選擇對手球隊（主場後攻／CPU）";
      }
    }

    _startCurrentMatch() {
      let playerTeam;
      if (this.selectedPlayerTeamId === "my_team" && this.cardSystem) {
        playerTeam = this.cardSystem.buildMyTeamObject();
      } else {
        playerTeam = this.rosters.teams.find((t) => t.id === this.selectedPlayerTeamId) || this.rosters.teams[0];
      }
      const cpuTeam = this.rosters.teams.find((t) => t.id === this.selectedCpuTeamId) || this.rosters.teams[1];
      const isMatchMode = this.selectedMode === "match3" || this.selectedMode === "match9";
      const playerSide = isMatchMode && this.selectedSide === "home" ? "home" : "away";
      const awayTeam = playerSide === "home" ? cpuTeam : playerTeam;
      const homeTeam = playerSide === "home" ? playerTeam : cpuTeam;

      this.stadium.setAtmosphere(this.selectedEnv);
      this._syncAtmosphereBtnLabel();

      this.el.lobbyOverlay.classList.add("hidden");
      this.el.duelOverlay.classList.remove("hidden");
      this.engine.startMatch({
        mode: this.selectedMode,
        awayTeam,
        homeTeam,
        playerSide,
        autoAim: this.selectedAim === "auto"
      });
    }

    showLobby() {
      this.engine.phase = "LOBBY";
      this.audio.stopCheer();
      if (this.stadium.stopWalkOffCelebration) this.stadium.stopWalkOffCelebration();
      this.stadium.hideBall();
      this.stadium.clearAtBatPitchTrails();
      this.stadium.setCameraMode("lobby");
      this.el.kReplayOverlay.classList.add("hidden");
      this.el.absReplayOverlay.classList.add("hidden");
      this.el.absChallengePrompt.classList.add("hidden");
      if (this.el.cheerStatusPill) this.el.cheerStatusPill.classList.add("hidden");
      this.el.duelOverlay.classList.add("hidden");
      this.el.lobbyOverlay.classList.remove("hidden");
    }

    _renderLobbyTeams() {
      const renderGrid = (container, selectedId, onPick, includeMyTeam) => {
        container.innerHTML = "";
        const list = includeMyTeam && this.cardSystem
          ? [this.cardSystem.buildMyTeamObject(), ...this.rosters.teams]
          : this.rosters.teams;

        list.forEach((team) => {
          const card = document.createElement("button");
          card.className =
            "team-card" +
            (team.isMyTeam ? " my-team-card" : "") +
            (team.isLegends ? " legends-team-card" : "") +
            (team.id === selectedId ? " selected" : "");
          card.style.setProperty("--card-accent", team.colors.primary);
          const star = team.batters.reduce((best, b) => (b.ovr > best.ovr ? b : best), team.batters[0]);
          const subText = team.isMyTeam
            ? `★ 自訂陣容 (${team.avgOvr})`
            : team.isLegends
              ? `👑 彭政閔・陳金鋒`
              : `⭐ ${star.name} (${star.ovr})`;
          card.innerHTML = `
            <span class="team-emblem" style="background:${team.colors.primary};color:${team.colors.textOnPrimary || "#fff"}">${team.shortName}</span>
            <span class="team-card-name">${team.name}</span>
            <span class="team-card-star">${subText}</span>
          `;
          card.addEventListener("click", () => {
            this.audio.playUiClick(700);
            onPick(team.id);
          });
          container.appendChild(card);
        });
      };

      renderGrid(this.el.playerTeamGrid, this.selectedPlayerTeamId, (id) => {
        this.selectedPlayerTeamId = id;
        this._renderLobbyTeams();
      }, true);
      renderGrid(this.el.cpuTeamGrid, this.selectedCpuTeamId, (id) => {
        this.selectedCpuTeamId = id;
        this._renderLobbyTeams();
      }, false);
    }

    _bindDuelEvents() {
      // Portrait / Landscape toggle (inspired by Pro Yakyu Rising!)
      this.el.btnOrientation.addEventListener("click", () => {
        const isPortrait = this.el.appShell.classList.toggle("layout-portrait");
        this.el.appShell.classList.toggle("layout-landscape", !isPortrait);
        this.el.btnOrientation.textContent = isPortrait ? "🖥️ 橫屏" : "📱 直屏";
        this.audio.playUiClick(680);
        requestAnimationFrame(() => {
          this.stadium.resize();
          this.vfx.resize();
          this.updatePitchPlanOverlay();
        });
      });

      // Atmosphere live cycle (Night -> Day -> Taipei Dome)
      this.el.btnAtmosphere.addEventListener("click", () => {
        const order = ["night", "day", "dome"];
        const next = order[(order.indexOf(this.stadium.atmosphere) + 1) % order.length];
        this.selectedEnv = next;
        this.stadium.setAtmosphere(next);
        if (this.engine && this.engine.homeTeam) {
          this.stadium.updateStadiumBranding(this.engine.homeTeam, this.engine.awayTeam);
          this.engine._syncStadiumScoreboard();
        }
        this._syncAtmosphereBtnLabel();
        this.audio.playUiClick(620);
      });

      // Sound mute toggle
      this.el.btnSound.addEventListener("click", () => {
        const next = !this.audio.enabled;
        this.audio.setEnabled(next);
        this.el.btnSound.textContent = next ? "🔊 音效" : "🔇 靜音";
        if (next) this.audio.playUiClick(720);
        this.updateHUD();
      });

      // Taiwanese Stadium Cheer Music toggle
      if (this.el.btnCheer) {
        this.el.btnCheer.addEventListener("click", () => this.toggleCheerMusic());
      }

      // Batter 3x3 Hot/Cold Zone heatmap toggle
      if (this.el.btnHotZones) {
        this.el.btnHotZones.addEventListener("click", () => this.toggleHotZones());
      }

      // Bench PH / PR modal
      this.el.btnBench.addEventListener("click", () => this._openBenchModal());
      this.el.btnCloseBench.addEventListener("click", () => this.el.benchModal.classList.add("hidden"));

      // Bullpen modal
      this.el.btnBullpen.addEventListener("click", () => this._openBullpenModal());
      this.el.btnCloseBullpen.addEventListener("click", () => this.el.bullpenModal.classList.add("hidden"));

      // Back to menu
      this.el.btnMenu.addEventListener("click", () => {
        this.audio.playUiClick(520);
        this.showLobby();
      });

      // Batting buttons
      this.el.btnModeContact.addEventListener("click", () => {
        this.engine.setSwingMode("contact");
        this.audio.playUiClick(660);
      });
      this.el.btnModePower.addEventListener("click", () => {
        this.engine.setSwingMode("power");
        this.audio.playUiClick(540);
      });
      this.el.btnModeBunt.addEventListener("click", () => {
        this.engine.setSwingMode("bunt");
        this.audio.playUiClick(480);
      });
      this.el.btnAutoAim.addEventListener("click", () => {
        this.engine.setAutoAim(!this.engine.autoAim);
        this.audio.playUiClick(720);
      });
      this.el.btnSteal.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.engine.toggleStealOrder();
      });
      this.el.btnSwing.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.engine.triggerPlayerSwing();
      });

      // Pitching action & Tactical Defensive Shift buttons
      if (this.el.defenseShiftGroup) {
        this.el.defenseShiftGroup.addEventListener("click", (e) => {
          const btn = e.target.closest("button[data-shift]");
          if (!btn || !this.engine || this.engine.isPlayerBatting()) return;
          this.engine.setDefenseShift(btn.dataset.shift);
        });
      }
      this.el.btnPickoff.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.engine.triggerPlayerPickoff();
      });
      if (this.el.btnIbb) {
        this.el.btnIbb.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          this.engine.triggerPlayerIntentionalWalk();
        });
      }
      this.el.btnPitch.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.engine.triggerPlayerPitchAction();
      });

      this.el.btnAbsChallenge.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.engine.triggerAbsChallenge(this.engine.getPlayerSide());
      });

      this.el.btnSkipKReplay.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (this.engine.phase === "WEB_GEM_REPLAY") this.engine.skipWebGemReplay();
        else if (this.engine.phase === "STEAL_REPLAY") this.engine.skipStealReplay();
        else if (this.engine.phase === "HR_REPLAY") this.engine.skipHrReplay();
        else this.engine.skipKReplay();
      });

      this.el.kReplayAnglePills.addEventListener("pointerdown", (e) => {
        const btn = e.target.closest("button[data-stage]");
        if (!btn) return;
        e.preventDefault();
        if (this.engine.phase === "WEB_GEM_REPLAY") this.engine.jumpWebGemReplayStage(btn.dataset.stage);
        else if (this.engine.phase === "STEAL_REPLAY") this.engine.jumpStealReplayStage(btn.dataset.stage);
        else if (this.engine.phase === "HR_REPLAY") this.engine.jumpHrReplayStage(btn.dataset.stage);
        else this.engine.jumpKReplayStage(btn.dataset.stage);
      });

      // Pointer aiming inside Strike Zone & tapping viewport to swing/pitch
      let draggingPitchTarget = false;
      const mapPointerToZone = (clientX, clientY) => {
        const rect = this.el.szBox.getBoundingClientRect();
        const nx = ((clientX - rect.left) / rect.width - 0.5) * 2;
        const ny = (0.5 - (clientY - rect.top) / rect.height) * 2;
        return { nx, ny };
      };

      this.el.stageFrame.addEventListener("pointermove", (e) => {
        if (!this.engine || this.engine.phase === "LOBBY" || this.engine.phase === "GAME_OVER") return;
        if (this.engine.isPlayerBatting() && !this.engine.autoAim) {
          const { nx, ny } = mapPointerToZone(e.clientX, e.clientY);
          this.engine.setBatterCursor(nx, ny);
        } else if (!this.engine.isPlayerBatting() && draggingPitchTarget && this.engine.phase === "PITCH_SELECT") {
          const { nx, ny } = mapPointerToZone(e.clientX, e.clientY);
          this.engine.setPitchTarget(nx, ny);
        }
      });

      this.el.szBox.addEventListener("pointerdown", (e) => {
        if (!this.engine) return;
        if (!this.engine.isPlayerBatting() && this.engine.phase === "PITCH_SELECT") {
          draggingPitchTarget = true;
          const { nx, ny } = mapPointerToZone(e.clientX, e.clientY);
          this.engine.setPitchTarget(nx, ny);
          e.stopPropagation();
        }
      });

      window.addEventListener("pointerup", () => {
        draggingPitchTarget = false;
      });

      // One-tap anywhere on 3D canvas to Swing or Release Pitch (Pro Yakyu Rising signature UX!)
      this.el.stageFrame.addEventListener("pointerdown", (e) => {
        if (!this.engine || this.engine.phase === "LOBBY" || this.engine.phase === "GAME_OVER") return;
        if (this.isModalPaused()) return;
        if (e.target.closest("button") || e.target.closest(".modal-window") || e.target.closest("#scorebug")) return;

        if (this.engine.isPlayerBatting()) {
          if (this.engine.phase === "PITCH_FLIGHT") {
            if (!this.engine.autoAim) {
              const { nx, ny } = mapPointerToZone(e.clientX, e.clientY);
              this.engine.setBatterCursor(nx, ny);
            }
            this.engine.triggerPlayerSwing();
          }
        } else if (this.engine.phase === "PITCH_TIMING") {
          this.engine.triggerPlayerPitchAction();
        }
      });

      // Keyboard controls (Space, WASD/Arrows, 1-4 pitch types, Q/E Contact/Power)
      window.addEventListener("keydown", (e) => {
        const tag = e.target && e.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        this.keysDown[e.code] = true;
        if (!this.engine || this.engine.phase === "LOBBY" || this.engine.phase === "GAME_OVER") return;
        if (this.isModalPaused()) return;

        if (e.code === "Space") {
          e.preventDefault();
          if (this.engine.phase === "WALKOFF_CELEB") this.engine.skipWalkOffCelebration();
          else if (this.engine.phase === "WEB_GEM_REPLAY") this.engine.skipWebGemReplay();
          else if (this.engine.phase === "STEAL_REPLAY") this.engine.skipStealReplay();
          else if (this.engine.phase === "HR_REPLAY") this.engine.skipHrReplay();
          else if (this.engine.phase === "K_REPLAY") this.engine.skipKReplay();
          else if (this.engine.isPlayerBatting()) this.engine.triggerPlayerSwing();
          else this.engine.triggerPlayerPitchAction();
        } else if (e.code === "KeyQ") {
          this.engine.setSwingMode("contact");
        } else if (e.code === "KeyE") {
          this.engine.setSwingMode("power");
        } else if (e.code === "KeyB" && this.engine.isPlayerBatting()) {
          this.engine.setSwingMode("bunt");
        } else if (e.code === "KeyR" && this.engine.isPlayerBatting()) {
          this.engine.toggleStealOrder();
        } else if (e.code === "KeyP" && !this.engine.isPlayerBatting()) {
          this.engine.triggerPlayerPickoff();
        } else if (e.code === "KeyI" && !this.engine.isPlayerBatting() && this.engine.phase === "PITCH_SELECT") {
          this.engine.triggerPlayerIntentionalWalk();
        } else if (e.code === "KeyH") {
          this.toggleHotZones();
        } else if (e.code === "KeyM") {
          this.toggleCheerMusic();
        } else if (e.code === "KeyF" && !this.engine.isPlayerBatting() && this.engine.phase === "PITCH_SELECT") {
          const order = ["normal", "in", "deep"];
          const next = order[(order.indexOf(this.engine.defenseShift) + 1) % order.length];
          this.engine.setDefenseShift(next);
        } else if (e.code === "KeyC") {
          this.engine.triggerAbsChallenge(this.engine.getPlayerSide());
        } else if (this.engine.phase === "WEB_GEM_REPLAY" && this.engine.webGemReplay) {
          const st = this.engine.webGemReplay.stages;
          if (e.code === "Digit1" && st[0]) this.engine.jumpWebGemReplayStage(st[0]);
          if (e.code === "Digit2" && st[1]) this.engine.jumpWebGemReplayStage(st[1]);
          if (e.code === "Digit3" && st[2]) this.engine.jumpWebGemReplayStage(st[2]);
        } else if (this.engine.phase === "STEAL_REPLAY") {
          if (e.code === "Digit1") this.engine.jumpStealReplayStage("steal_catcher");
          if (e.code === "Digit2") this.engine.jumpStealReplayStage("steal_tag");
          if (e.code === "Digit3") this.engine.jumpStealReplayStage("steal_verdict");
        } else if (this.engine.phase === "HR_REPLAY") {
          if (e.code === "Digit1") this.engine.jumpHrReplayStage("hr_impact");
          if (e.code === "Digit2") this.engine.jumpHrReplayStage("hr_flight");
          if (e.code === "Digit3") this.engine.jumpHrReplayStage("hr_home");
        } else if (this.engine.phase === "K_REPLAY") {
          if (e.code === "Digit1") this.engine.jumpKReplayStage("behind_pitcher");
          if (e.code === "Digit2") this.engine.jumpKReplayStage("side_plate");
          if (e.code === "Digit3") this.engine.jumpKReplayStage("mound");
        } else if (!this.engine.isPlayerBatting() && this.engine.phase === "PITCH_SELECT") {
          if (e.code === "Digit1") this.engine.selectPitchType(0);
          if (e.code === "Digit2") this.engine.selectPitchType(1);
          if (e.code === "Digit3") this.engine.selectPitchType(2);
          if (e.code === "Digit4") this.engine.selectPitchType(3);
        }
      });

      window.addEventListener("keyup", (e) => {
        this.keysDown[e.code] = false;
      });
    }

    _syncAtmosphereBtnLabel() {
      const labels = { night: "🌙 夜賽", day: "☀️ 日賽", dome: "🏟️ 大巨蛋" };
      this.el.btnAtmosphere.textContent = labels[this.stadium.atmosphere] || "🌙 夜賽";
    }

    isModalPaused() {
      return !!(
        (this.el.benchModal && !this.el.benchModal.classList.contains("hidden")) ||
        (this.el.bullpenModal && !this.el.bullpenModal.classList.contains("hidden")) ||
        (this.el.tuningModal && !this.el.tuningModal.classList.contains("hidden")) ||
        (this.el.rosterModal && !this.el.rosterModal.classList.contains("hidden"))
      );
    }

    _openBenchModal() {
      if (!this.engine) return;
      const opts = this.engine.getBenchOptions();
      if (!opts.isOffense) {
        this.showCallout("提示", "進攻半局才能派代打／代跑", "防守半局請點擊「⚾ 換投」進行牛棚調度", "type-out", 1.35);
        return;
      }
      if (!opts.canSubstitute) {
        this.showCallout("提示", "請於下一球開投前調度", "球在飛行或場上守備進行中無法替換球員", "type-out", 1.3);
        return;
      }
      const list = this.el.benchList;
      list.innerHTML = "";
      const curBat = opts.activeBatter;
      const runnerSummary = opts.runnersOnBase.length > 0
        ? ` ｜ 壘上跑者：${opts.runnersOnBase.map((r) => `${r.baseLabel} ${r.runner.name}(速${r.runner.speed})`).join("、")}`
        : "";
      this.el.benchModalSub.textContent = curBat
        ? `目前打者：#${curBat.number} ${curBat.name} (巧${curBat.contact} 力${curBat.power} 速${curBat.speed})${runnerSummary}`
        : "挑選板凳球星上場代打或代跑。";

      if (opts.bench.length === 0) {
        const empty = document.createElement("div");
        empty.style.cssText = "padding:16px;text-align:center;color:#94a3b8;font-size:13px";
        empty.textContent = "目前沒有可用的板凳球員（可前往抽卡招募更多球星加入夢幻隊板凳！）";
        list.appendChild(empty);
      } else {
        const head = document.createElement("div");
        head.className = "bench-section-head";
        head.textContent = `板凳可用球星（${opts.bench.filter((x) => !x.used).length} / ${opts.bench.length} 人）`;
        list.appendChild(head);

        opts.bench.forEach((entry) => {
          const p = entry.player;
          const card = document.createElement("div");
          card.className = "bench-item" + (entry.used ? " used" : "");
          card.innerHTML = `
            <div class="bench-item-top">
              <div>
                <strong>#${p.number} ${p.name}</strong>
                <span style="color:#38bdf8;font-size:12px"> (${p.pos} / ${p.bats === "L" ? "左打" : "右打"} / OVR ${p.ovr})</span>
                <div style="font-size:12px;color:#cbd5e1">巧打 ${p.contact} ・ 力量 ${p.power} ・ 選球 ${p.eye} ・ 速度 ${p.speed}</div>
              </div>
              ${entry.used ? `<span style="font-size:12px;color:#94a3b8;font-weight:700">已上場</span>` : ""}
            </div>
          `;

          if (!entry.used) {
            const actions = document.createElement("div");
            actions.className = "bench-actions-row";

            const phBtn = document.createElement("button");
            phBtn.className = "bench-sub-btn";
            phBtn.textContent = `🏏 代打接替 ${curBat ? curBat.name : "打者"}`;
            phBtn.addEventListener("click", () => {
              if (this.engine.pinchHit(entry.benchIdx)) {
                this.el.benchModal.classList.add("hidden");
              }
            });
            actions.appendChild(phBtn);

            opts.runnersOnBase.forEach((r) => {
              const spdDiff = (p.speed || 75) - (r.runner.speed || 75);
              const diffStr = spdDiff > 0 ? ` (+${spdDiff}速)` : "";
              const prBtn = document.createElement("button");
              prBtn.className = "bench-sub-btn pr-btn";
              prBtn.textContent = `🏃 代跑${r.baseLabel} ${r.runner.name}${diffStr}`;
              prBtn.addEventListener("click", () => {
                if (this.engine.pinchRun(r.baseIdx, entry.benchIdx)) {
                  this.el.benchModal.classList.add("hidden");
                }
              });
              actions.appendChild(prBtn);
            });

            card.appendChild(actions);
          }

          list.appendChild(card);
        });
      }

      this.el.benchModal.classList.remove("hidden");
    }

    _openBullpenModal() {
      if (!this.engine || this.engine.isPlayerBatting()) {
        this.showCallout("提示", "投球半局才能換投", "請等攻守交換輪到你投球時進行牛棚調度", "type-out", 1.3);
        return;
      }
      const list = this.el.bullpenList;
      list.innerHTML = "";
      const pSide = this.engine.getPlayerSide();
      const pTeam = this.engine.getPlayerTeam();
      const curPitIdx = pSide === "away" ? this.engine.awayPitcherIdx : this.engine.homePitcherIdx;
      const usedSet = pSide === "away" ? this.engine.usedAwayPitchers : this.engine.usedHomePitchers;
      pTeam.pitchers.forEach((p, idx) => {
        const thrown = this.engine.pitchCounts[pSide][idx] || 0;
        const maxP = Math.max(25, p.stamina * 0.95);
        const pct = Math.round(global.CPBLPhysics.clamp(1 - thrown / maxP, 0.22, 1) * 100);
        const isCurrent = idx === curPitIdx;
        const isUsed = usedSet && usedSet.has(idx);
        const disabled = isCurrent || isUsed;
        const item = document.createElement("div");
        item.className = "bullpen-item" + (isCurrent ? " active-p" : isUsed ? " used-p" : "");
        item.innerHTML = `
          <div>
            <strong>#${p.number} ${p.name}</strong> <span style="color:#38bdf8;font-size:12px">(${p.role} / ${p.throws === "L" ? "左投" : "右投"})</span>
            <div style="font-size:12px;color:#94a3b8">OVR ${p.ovr} ・ 極速 ${p.velocity} km/h ・ 剩餘體力 ${pct}%</div>
          </div>
          <button class="${disabled ? "secondary-btn" : "start-game-btn compact"}" ${disabled ? "disabled" : ""}>
            ${isCurrent ? "投球中" : isUsed ? "已退場" : "派上場"}
          </button>
        `;
        const btn = item.querySelector("button");
        if (!disabled) {
          btn.addEventListener("click", () => {
            this.engine.substitutePitcher(idx);
            this.el.bullpenModal.classList.add("hidden");
          });
        }
        list.appendChild(item);
      });
      this.el.bullpenModal.classList.remove("hidden");
    }

    // Update keyboard cursor movement & render batter cursor each frame
    updatePerFrame(dt) {
      if (!this.engine || this.engine.phase === "LOBBY") return;

      // Keyboard cursor control (WASD / Arrow keys)
      let moveX = 0;
      let moveY = 0;
      if (this.keysDown["ArrowLeft"] || this.keysDown["KeyA"]) moveX -= 1;
      if (this.keysDown["ArrowRight"] || this.keysDown["KeyD"]) moveX += 1;
      if (this.keysDown["ArrowUp"] || this.keysDown["KeyW"]) moveY += 1;
      if (this.keysDown["ArrowDown"] || this.keysDown["KeyS"]) moveY -= 1;

      if (moveX !== 0 || moveY !== 0) {
        if (this.engine.isPlayerBatting() && !this.engine.autoAim) {
          this.engine.setBatterCursor(this.engine.batterCursor.x + moveX * dt * 2.6, this.engine.batterCursor.y + moveY * dt * 2.6);
        } else if (!this.engine.isPlayerBatting() && this.engine.phase === "PITCH_SELECT") {
          this.engine.setPitchTarget(this.engine.pitchTargetScreen.x + moveX * dt * 2.0, this.engine.pitchTargetScreen.y + moveY * dt * 2.0);
        }
      }

      // Position batter PCI cursor smoothly inside strike zone box (aligned 1:1 with 3D strike zone!)
      if (this.engine.isPlayerBatting()) {
        this._syncBattingStrikeZoneBox();
        const rect = this.el.szBox.getBoundingClientRect();
        const px = (this.engine.batterCursor.x * 0.5 + 0.5) * rect.width;
        const py = (0.5 - this.engine.batterCursor.y * 0.5) * rect.height;
        this.el.batterCursor.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
      }
    }

    _syncBattingStrikeZoneBox() {
      const box = this.el.szBox;
      if (!this.engine || !this.engine.isPlayerBatting()) {
        // Pitching mode: restore centered CSS-controlled interactive strike zone box
        if (box.dataset.projected === "1") {
          box.dataset.projected = "0";
          box.style.position = "";
          box.style.left = "";
          box.style.top = "";
          box.style.width = "";
          box.style.height = "";
          box.style.transform = "";
        }
        return;
      }
      const proj = this.stadium.getProjectedStrikeZoneRect();
      if (!proj) return;
      box.dataset.projected = "1";
      box.style.position = "absolute";
      box.style.left = `${proj.left.toFixed(1)}px`;
      box.style.top = `${proj.top.toFixed(1)}px`;
      box.style.width = `${proj.width.toFixed(1)}px`;
      box.style.height = `${proj.height.toFixed(1)}px`;
      box.style.transform = "none";
    }

    updateHUD() {
      if (!this.engine || !this.engine.awayTeam) return;
      const e = this.engine;
      const m = e.getCurrentMatchup();

      // Scorebug
      this.el.sbAwayStripe.style.background = e.awayTeam.colors.primary;
      this.el.sbHomeStripe.style.background = e.homeTeam.colors.primary;
      this.el.sbAwayName.textContent = e.awayTeam.shortName;
      this.el.sbHomeName.textContent = e.homeTeam.shortName;
      this.el.sbAwayRuns.textContent = e.awayScore;
      this.el.sbHomeRuns.textContent = e.homeScore;
      const absGlyph = (n) => "●".repeat(Math.max(0, n)) + "○".repeat(Math.max(0, 2 - n));
      this.el.sbAwayAbs.textContent = absGlyph(e.absChallenges.away);
      this.el.sbHomeAbs.textContent = absGlyph(e.absChallenges.home);
      this.el.sbAway.classList.toggle("batting-now", e.getBattingSide() === "away");
      this.el.sbHome.classList.toggle("batting-now", e.getBattingSide() === "home");
      this.el.sbAway.classList.toggle("is-player-side", e.getPlayerSide() === "away");
      this.el.sbHome.classList.toggle("is-player-side", e.getPlayerSide() === "home");

      // Taiwanese Stadium Cheer & Chance Status Pill
      if (this.el.cheerStatusPill) {
        const cs = e.getCheerStatus();
        const showCheerPill = cs.active && (cs.isChance || cs.isWalkOffChance || (this.audio.enabled && this.audio.cheerEnabled));
        this.el.cheerStatusPill.classList.toggle("hidden", !showCheerPill);
        if (showCheerPill) {
          this.el.cheerStatusPill.classList.toggle("is-chance", cs.isChance && !cs.isWalkOffChance);
          this.el.cheerStatusPill.classList.toggle("is-walkoff-chance", cs.isWalkOffChance);
          if (this.el.cheerStatusIcon) {
            this.el.cheerStatusIcon.textContent = cs.isWalkOffChance ? "🔥" : cs.isChance ? "⚡" : "🎺";
          }
          if (this.el.cheerStatusText) {
            this.el.cheerStatusText.textContent = cs.isWalkOffChance
              ? `WALK-OFF CHANCE!! ${cs.teamName}再見勝機會！`
              : cs.isChance
                ? `CHANCE!! ${cs.teamName}得點圈嗆司應援！`
                : `${cs.teamName} ・ ${cs.themeName}`;
          }
        }
      }

      this.el.sbHalfArrow.textContent = e.isTop ? "▲" : "▼";
      this.el.sbInningNum.textContent = e.inning;

      this.el.base1.classList.toggle("occupied", !!e.bases[0]);
      this.el.base2.classList.toggle("occupied", !!e.bases[1]);
      this.el.base3.classList.toggle("occupied", !!e.bases[2]);

      this.el.bDots.forEach((d, i) => d.classList.toggle("on-b", i < e.balls));
      this.el.sDots.forEach((d, i) => d.classList.toggle("on-s", i < e.strikes));
      this.el.oDots.forEach((d, i) => d.classList.toggle("on-o", i < e.outs));

      const isDerby = e.mode === "derby";
      this.el.derbyCounter.classList.toggle("hidden", !isDerby);
      if (isDerby) {
        this.el.derbyStats.textContent = `HR ${e.derbyHR} ｜ 剩餘 ${e.derbyPitchesLeft} 球`;
      }

      // Batter Live Card
      const b = m.batter;
      this.el.batRarity.textContent = b.rarity || "LIVE";
      this.el.batRarity.className = `rarity-badge ${b.rarity || "LIVE"}`;
      const bDelta = b.liveDelta || 0;
      this.el.batLive.textContent = bDelta >= 0 ? `LIVE ▲+${bDelta}` : `LIVE ▼${bDelta}`;
      this.el.batLive.classList.toggle("down", bDelta < 0);
      this.el.batOvr.textContent = b.ovr;
      this.el.batNum.textContent = `#${b.number}`;
      this.el.batName.textContent = b.name;
      const bLvlTag = b.level ? ` ・ Lv.${b.level}` : "";
      const bStance = global.CPBLPhysics && global.CPBLPhysics.getBatterStyleInfo ? global.CPBLPhysics.getBatterStyleInfo(b).stanceLabel : "";
      const bStanceTag = bStance ? ` ・ ${bStance}` : "";
      const bSkillTag = b.skillName ? ` ・ ✨${b.skillName}` : "";
      this.el.batMeta.textContent = `${b.pos} ・ ${b.bats === "L" ? "左打" : "右打"} ・ 第 ${m.batterOrder} 棒${bStanceTag}${bLvlTag}${bSkillTag}`;
      this.el.batCon.textContent = b.contact;
      this.el.batPow.textContent = b.power;
      this.el.batEye.textContent = b.eye;
      this.el.batSpd.textContent = b.speed;
      const gs = m.batterGameStats;
      this.el.batLine.textContent = `今日：${gs.ab}-${gs.h}${gs.hr ? ` (${gs.hr}HR)` : ""} ｜ 打點 ${gs.rbi}`;

      // Pitcher Live Card
      const p = m.pitcher;
      this.el.pitRarity.textContent = p.rarity || "LIVE";
      this.el.pitRarity.className = `rarity-badge ${p.rarity || "LIVE"}`;
      const pDelta = p.liveDelta || 0;
      this.el.pitLive.textContent = pDelta >= 0 ? `LIVE ▲+${pDelta}` : `LIVE ▼${pDelta}`;
      this.el.pitLive.classList.toggle("down", pDelta < 0);
      this.el.pitOvr.textContent = p.ovr;
      this.el.pitNum.textContent = `#${p.number}`;
      this.el.pitName.textContent = p.name;
      const pLvlTag = p.level ? ` ・ Lv.${p.level}` : "";
      const pDelivery = global.CPBLPhysics && global.CPBLPhysics.getPitcherStyleInfo ? global.CPBLPhysics.getPitcherStyleInfo(p).deliveryLabel : "";
      const pDeliveryTag = pDelivery ? ` ・ ${pDelivery}` : "";
      const pSkillTag = p.skillName ? ` ・ ✨${p.skillName}` : "";
      this.el.pitMeta.textContent = `${p.role} ・ ${p.throws === "L" ? "左投" : "右投"}${pDeliveryTag} ・ ${m.pitchCount} 球${pLvlTag}${pSkillTag}`;
      const stamPct = Math.round(m.staminaRatio * 100);
      this.el.pitStaminaVal.textContent = `${stamPct}%`;
      this.el.pitStaminaFill.style.transform = `scaleX(${m.staminaRatio.toFixed(3)})`;
      this.el.pitStaminaTrail.style.transform = `scaleX(${m.staminaRatio.toFixed(3)})`;
      this.el.pitVel.textContent = p.velocity;
      this.el.pitCtl.textContent = p.control;
      this.el.pitMov.textContent = p.movement;

      // Context-sensitive Action Dock & Strike Zone visibility
      const isBat = e.isPlayerBatting();
      this._syncBattingStrikeZoneBox();
      const hideZone =
        e.phase === "BALL_IN_PLAY" ||
        e.phase === "FIELDING_SCOOP" ||
        e.phase === "DEFENSE_THROW" ||
        e.phase === "STEAL_THROW" ||
        e.phase === "PICKOFF_PLAY" ||
        e.phase === "ABS_REVIEW" ||
        e.phase === "K_REPLAY" ||
        e.phase === "HR_REPLAY" ||
        e.phase === "STEAL_REPLAY" ||
        e.phase === "WEB_GEM_REPLAY" ||
        e.phase === "WALKOFF_CELEB" ||
        e.phase === "RESULT_HOLD" ||
        e.phase === "GAME_OVER";
      this.el.szBox.classList.toggle("faded", hideZone);

      // ABS Challenge floating button availability (Batting & Pitching!)
      const absAvail = e.getAbsChallengeAvailability();
      this.el.absChallengePrompt.classList.toggle("hidden", !absAvail);
      if (absAvail) {
        const edgeHint = absAvail.isBorderline ? "邊角球！" : "";
        const topEl = this.el.btnAbsChallenge.querySelector(".abs-btn-top");
        if (topEl) {
          topEl.textContent = absAvail.isPitcherChallenge
            ? "🧢 投手／捕手申請 ABS 挑戰 (C)"
            : "⛑️ 打者申請 ABS 挑戰 (C)";
        }
        const timerStr = absAvail.inPitchSelect ? "下一球開投前有效" : `${absAvail.timeLeft.toFixed(1)}s`;
        this.el.absBtnSub.textContent = `${edgeHint}原判：${absAvail.calledText} ・ 剩餘 ${absAvail.remaining} 次 ・ ${timerStr}`;
      }

      const hideControls =
        e.phase === "K_REPLAY" || e.phase === "HR_REPLAY" || e.phase === "STEAL_REPLAY" || e.phase === "WEB_GEM_REPLAY" || e.phase === "ABS_REVIEW" || e.phase === "WALKOFF_CELEB";
      const inPlayHideDock =
        hideControls ||
        e.phase === "BALL_IN_PLAY" ||
        e.phase === "FIELDING_SCOOP" ||
        e.phase === "DEFENSE_THROW" ||
        e.phase === "STEAL_THROW" ||
        e.phase === "PICKOFF_PLAY" ||
        e.phase === "RESULT_HOLD" ||
        e.phase === "GAME_OVER";
      this.el.battingControls.classList.toggle("hidden", !isBat || hideControls);
      this.el.pitchingControls.classList.toggle("hidden", isBat || hideControls);
      if (this.el.actionDock) this.el.actionDock.classList.toggle("in-play-hidden", inPlayHideDock);
      if (this.el.controlHintBar) this.el.controlHintBar.classList.toggle("in-play-hidden", inPlayHideDock);

      // Steal Base tactical button (Batting)
      const stealAvail = isBat ? e.getStealAvailability() : null;
      const showStealBtn = !!(stealAvail && (e.phase === "PRE_PITCH" || e.phase === "WINDUP" || e.phase === "PITCH_FLIGHT"));
      this.el.btnSteal.classList.toggle("hidden", !showStealBtn);
      if (showStealBtn) {
        this.el.btnSteal.classList.toggle("armed", !!e.stealArmed || !!e.stealInProgress);
        this.el.btnSteal.classList.toggle("steal-home", !!stealAvail.isStealHome);
        this.el.btnSteal.textContent = e.stealInProgress
          ? (e.stealInProgress.isStealHome ? "🔥 衝向本壘盜本壘!!" : "🏃 盜壘起跑中!!")
          : e.stealArmed
            ? (stealAvail.isStealHome ? "🔥 已預約盜本壘！開投起跑 (R)" : "⚡ 已預約！開投起跑 (R)")
            : `${stealAvail.isStealHome ? "🔥" : "⚡"} ${stealAvail.label} (R)`;
      }

      // Pickoff & Intentional Walk (IBB) tactical buttons (Pitching)
      const pickAvail = !isBat ? e.getPickoffAvailability() : null;
      this.el.btnPickoff.classList.toggle("hidden", !pickAvail);
      if (pickAvail) {
        this.el.btnPickoff.textContent = `👀 ${pickAvail.label} (P)`;
      }
      const ibbAvail = !isBat ? e.getIntentionalWalkAvailability() : null;
      if (this.el.btnIbb) {
        this.el.btnIbb.classList.toggle("hidden", !ibbAvail);
        if (ibbAvail) {
          this.el.btnIbb.classList.toggle("recommended", !!ibbAvail.isRecommended);
          this.el.btnIbb.textContent = `🚶 ${ibbAvail.label}`;
        }
      }

      // Live Situational Clutch Skill Badges & Card Aura
      const batSk = e.activeSkills ? e.activeSkills.batter : null;
      const pitSk = e.activeSkills ? e.activeSkills.pitcher : null;
      if (this.el.batCard) this.el.batCard.classList.toggle("skill-active", !!batSk);
      if (this.el.batSkillPill) {
        this.el.batSkillPill.classList.toggle("hidden", !batSk);
        if (batSk) this.el.batSkillPill.textContent = `⚡ ${batSk.name}（${batSk.desc}）`;
      }
      if (this.el.pitCard) this.el.pitCard.classList.toggle("skill-active", !!pitSk);
      if (this.el.pitSkillPill) {
        this.el.pitSkillPill.classList.toggle("hidden", !pitSk);
        if (pitSk) this.el.pitSkillPill.textContent = `⚡ ${pitSk.name}（${pitSk.desc}）`;
      }

      // Batter 3x3 Hot/Cold Zone Heatmap inside Strike Zone Box
      this.updateHotColdZoneGrid(m.batter, isBat);
      this.el.batterCursor.classList.toggle("hidden", !isBat || hideZone);
      this.el.batterCursor.classList.toggle("power-mode", e.swingMode === "power");
      this.el.btnModeContact.classList.toggle("active", e.swingMode === "contact");
      this.el.btnModePower.classList.toggle("active", e.swingMode === "power");
      if (this.el.btnModeBunt) {
        this.el.btnModeBunt.classList.toggle("hidden", isDerby);
        this.el.btnModeBunt.classList.toggle("active", e.swingMode === "bunt");
      }
      if (this.el.btnBench) {
        this.el.btnBench.classList.toggle("hidden", isDerby);
      }
      const isBuntMode = e.swingMode === "bunt";
      this.el.btnSwing.classList.toggle("bunt-mode", isBuntMode);
      const swingTitle = this.el.btnSwing.querySelector(".btn-title");
      const swingHint = this.el.btnSwing.querySelector(".btn-hint");
      if (swingTitle) swingTitle.textContent = isBuntMode ? "BUNT 觸擊短打" : "SWING 揮棒";
      if (swingHint) swingHint.textContent = isBuntMode ? "輕點滾向邊線推進跑者（兩好球界外三振！）" : "點擊畫面 / 空白鍵 Space";
      this.el.btnAutoAim.classList.toggle("active", e.autoAim);

      if (e.phase !== "PITCH_FLIGHT" && e.phase !== "PITCH_TIMING") {
        this.el.timingRing.classList.add("hidden");
        this.el.timingRing.classList.remove("sweet-pulse");
        this.el.batterCursor.classList.remove("locked-sweet");
        if (isBat) this.el.pitchTargetMarker.classList.add("hidden");
      }

      if (!isBat) {
        if (this.el.defenseShiftGroup) {
          this.el.defenseShiftGroup.querySelectorAll("button[data-shift]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.shift === e.defenseShift);
          });
        }
        const timingMode = e.phase === "PITCH_TIMING";
        this.el.btnPitch.classList.toggle("release-ready", timingMode);
        this.el.btnPitchTitle.textContent = timingMode ? "RELEASE!! 放球！" : "PITCH 開始投球";
        this.el.btnPitchHint.textContent = timingMode
          ? "等金環縮至藍圈時立即點擊／空白鍵！"
          : "選球種 → 拖曳好球帶選點 → 按下開始";
        this.el.controlHintBar.textContent = "投球操作：1-4 選球種 ｜ 拖曳好球帶選點 ｜ F 守備佈陣 ｜ H 冷熱區 ｜ I 敬遠 ｜ P 牽制 ｜ Space 投球放球";
      } else {
        this.el.controlHintBar.textContent = e.autoAim
          ? "單鍵打擊：緊盯 3D 來球點擊或 Space！(Q 巧打 / E 強振 / B 短打 / R 盜壘 / H 冷熱區)"
          : "手動打擊：滑鼠或 WASD 對準進壘點點擊／Space！(Q 巧打 / E 強振 / B 短打 / R 盜壘 / H 冷熱區)";
      }
    }

    toggleCheerMusic() {
      const next = !this.audio.cheerEnabled;
      this.audio.setCheerEnabled(next);
      if (this.el.btnCheer) {
        this.el.btnCheer.classList.toggle("active", next);
        this.el.btnCheer.textContent = next ? "🎺 應援" : "🔕 應援關";
      }
      this.audio.playUiClick(next ? 760 : 500);
      if (this.engine && this.engine._syncCheerAudio) this.engine._syncCheerAudio();
      this.showTelemetry(
        "台式球場應援",
        next ? "應援曲開啟" : "應援曲關閉",
        next ? "各隊專屬小喇叭應援＋得點圈自動切換嗆司曲！" : "已關閉應援曲（保留擊球與球場音效）",
        next ? "v-perfect" : "v-strike"
      );
      this.updateHUD();
    }

    toggleHotZones() {
      this.showHotZones = !this.showHotZones;
      if (this.el.btnHotZones) {
        this.el.btnHotZones.classList.toggle("active", this.showHotZones);
        this.el.btnHotZones.textContent = this.showHotZones ? "🔥 冷熱區" : "❄️ 冷熱區關";
      }
      this.audio.playUiClick(this.showHotZones ? 740 : 520);
      this.showTelemetry(
        "打者冷熱區",
        this.showHotZones ? "熱圖開啟" : "熱圖隱藏",
        this.showHotZones ? "紅格＝打者強打熱區 ｜ 藍格＝弱點冷區" : "已隱藏九宮格冷熱區顏色標示",
        this.showHotZones ? "v-perfect" : "v-strike"
      );
      this.updateHUD();
    }

    updateHotColdZoneGrid(batter, isPlayerBatting) {
      if (!this.el.szCells || this.el.szCells.length !== 9) return;
      const show = this.showHotZones && !!batter;
      this.el.szBox.classList.toggle("hz-subtle", isPlayerBatting);
      if (!show) {
        this.el.szCells.forEach((cell) => {
          cell.classList.remove("hz-hot", "hz-cold");
        });
        return;
      }
      const zones = global.CPBLPhysics.getBatterHotColdZones(batter);
      for (let r = 0; r < 3; r++) {
        for (let sc = 0; sc < 3; sc++) {
          // Pitcher POV looks +Z so screen X is mirrored vs world/catcher X!
          const worldCol = isPlayerBatting ? sc : (2 - sc);
          const v = zones[r * 3 + worldCol] || 0;
          const cell = this.el.szCells[r * 3 + sc];
          cell.classList.toggle("hz-hot", v > 0);
          cell.classList.toggle("hz-cold", v < 0);
        }
      }
    }

    showSkillActivation(side, skill) {
      if (!skill || !this.el.skillFlashBanner) return;
      this.audio.playLevelUpSound();
      const isBat = side === "batter";
      this.el.skillFlashBanner.classList.remove("is-batter", "is-pitcher", "hidden");
      this.el.skillFlashBanner.classList.add(isBat ? "is-batter" : "is-pitcher");
      this.el.skTag.textContent = isBat ? `${skill.actorName} 技能發動` : `${skill.actorName} 投手技能`;
      this.el.skName.textContent = skill.name;
      this.el.skDetail.textContent = `${skill.triggerLabel} ・ ${skill.desc}`;

      // Re-trigger slide-in pulse
      this.el.skillFlashBanner.style.animation = "none";
      void this.el.skillFlashBanner.offsetWidth;
      this.el.skillFlashBanner.style.animation = "";

      clearTimeout(this.skillFlashTimeout);
      this.skillFlashTimeout = setTimeout(() => {
        this.el.skillFlashBanner.classList.add("hidden");
      }, 2600);
    }

    updatePitchPlanOverlay() {
      if (!this.engine || !this.engine.awayTeam) return;
      const e = this.engine;
      const isBat = e.isPlayerBatting();

      if (isBat) {
        this.el.pitchTargetMarker.classList.add("hidden");
        this.el.pitchBreakSvg.classList.add("hidden");
        return;
      }

      const m = e.getCurrentMatchup();
      // Rebuild pitch type selector cards
      this.el.pitchSelector.innerHTML = "";
      m.pitcher.pitches.forEach((p, idx) => {
        const btn = document.createElement("button");
        btn.className = "pitch-card-btn" + (idx === e.selectedPitchIdx ? " selected" : "");
        const estSpeed = Math.round(m.pitcher.velocity + p.speedOffset);
        btn.innerHTML = `
          <span class="pitch-card-name">${idx + 1}. ${p.name}</span>
          <span class="pitch-card-meta">${p.grade}級 ・ ~${estSpeed} km/h</span>
        `;
        btn.addEventListener("click", () => e.selectPitchType(idx));
        this.el.pitchSelector.appendChild(btn);
      });

      const showPlan = e.phase === "PITCH_SELECT" || e.phase === "PITCH_TIMING";
      this.el.pitchTargetMarker.classList.toggle("hidden", !showPlan);
      this.el.pitchBreakSvg.classList.toggle("hidden", !showPlan);

      if (showPlan) {
        const rect = this.el.szBox.getBoundingClientRect();
        const tx = (e.pitchTargetScreen.x * 0.5 + 0.5) * rect.width;
        const ty = (0.5 - e.pitchTargetScreen.y * 0.5) * rect.height;
        this.el.pitchTargetMarker.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;

        // Draw sleek slim SVG pitch break preview curve (start -> curved break to target)
        const spec = m.pitcher.pitches[e.selectedPitchIdx] || m.pitcher.pitches[0];
        // Note: SVG viewBox is 0..100 mapping over box+40px margin
        const endSvgX = 50 + e.pitchTargetScreen.x * 34;
        const endSvgY = 50 - e.pitchTargetScreen.y * 34;
        // Pitcher view break direction matches spec.breakX directly (RHP slider breakX < 0 => breaks left on pitcher screen)
        const startSvgX = endSvgX - spec.breakX * 38;
        const startSvgY = endSvgY + spec.breakY * 38;
        const ctrlX = (startSvgX + endSvgX) / 2;
        const ctrlY = startSvgY;
        this.el.pitchBreakPath.setAttribute(
          "d",
          `M ${startSvgX.toFixed(1)} ${startSvgY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endSvgX.toFixed(1)} ${endSvgY.toFixed(1)}`
        );
      }
    }

    updateTimingRing(progress, normSpot, mode) {
      const rect = this.el.szBox.getBoundingClientRect();
      const px = (normSpot.x * 0.5 + 0.5) * rect.width;
      const py = (0.5 - normSpot.y * 0.5) * rect.height;

      const ring = this.el.timingRing;

      if (mode === "bat") {
        const pMode = this.tuning.previewMode || "off";
        if (pMode === "off" || (pMode === "late" && progress < 0.45)) {
          ring.classList.add("hidden");
          this.el.pitchTargetMarker.classList.add("hidden");
          this.el.batterCursor.classList.remove("locked-sweet");
          return;
        }

        ring.classList.remove("hidden");
        // Shrink from 3.1x down to 0.85x as pitch reaches home plate (progress = 1.0)
        const scale = Math.max(0.55, 3.0 - progress * 2.15);
        const nearSweet = Math.abs(progress - 0.96) < 0.14;
        ring.classList.toggle("sweet-pulse", nearSweet);
        ring.style.borderColor = nearSweet ? "#fef08a" : "#38bdf8";
        ring.style.opacity = progress > 1.08 ? "0.2" : "0.95";
        ring.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;

        // Also show crisp ball landing preview marker
        this.el.pitchTargetMarker.classList.remove("hidden");
        this.el.pitchTargetMarker.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;

        // Sweet-spot lock glow when batter cursor overlaps incoming pitch spot
        if (this.engine) {
          const dist = Math.hypot(this.engine.batterCursor.x - normSpot.x, this.engine.batterCursor.y - normSpot.y);
          this.el.batterCursor.classList.toggle("locked-sweet", dist < 0.45);
        }
      } else {
        ring.classList.remove("hidden");
        // Pitching accuracy ring shrinks to 1.0 at progress = 0.82
        const scale = Math.max(0.45, 2.85 - (progress / 0.82) * 1.85);
        const nearSweet = Math.abs(progress - 0.82) < 0.08;
        ring.classList.toggle("sweet-pulse", nearSweet);
        ring.style.borderColor = nearSweet ? "#fef08a" : "#fb923c";
        ring.style.opacity = "0.98";
        ring.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      }
    }

    // ==================== BROADCAST MULTI-ANGLE REPLAY UI (K REPLAY + HR REPLAY) ====================
    _setReplayAngleButtons(items) {
      this.el.kReplayAnglePills.innerHTML = items
        .map((it) => `<button class="kreplay-angle-btn" data-stage="${it.stage}">${it.label}</button>`)
        .join("");
    }

    _triggerReplayCutFlash() {
      if (!this.el.kReplayCutFlash) return;
      this.el.kReplayCutFlash.classList.remove("flash");
      void this.el.kReplayCutFlash.offsetWidth;
      this.el.kReplayCutFlash.classList.add("flash");
    }

    _hexToCss(hexNum) {
      if (typeof hexNum === "string") return hexNum;
      return "#" + (hexNum >>> 0).toString(16).padStart(6, "0");
    }

    _renderAtBatPitchSequence(pitches, batter) {
      if (!this.el.kReplaySeqPanel) return;
      if (!pitches || pitches.length === 0) {
        this.el.kReplaySeqPanel.classList.add("hidden");
        return;
      }

      this.el.kReplaySeqPanel.classList.remove("hidden");
      this.el.kReplaySeqCount.textContent = `共 ${pitches.length} 球`;

      // 1. Render pitch-by-pitch sequence list (shows every pitch type, speed, & result of this at-bat!)
      this.el.kReplaySeqList.innerHTML = pitches
        .map((item) => {
          const col = this._hexToCss(item.color);
          const isK = item.resultType === "k";
          return `
            <div class="kreplay-seq-row${isK ? " is-k" : ""}">
              <span class="kseq-num" style="background:${col}">${item.pitchNum}</span>
              <div class="kseq-info">
                <span class="kseq-name">${item.pitchName}</span>
                <span class="kseq-velo">${item.velocityKmh} km/h</span>
              </div>
              <span class="kseq-res ${item.resultType}">${isK ? "🔥 " : ""}${item.resultLabel}</span>
            </div>
          `;
        })
        .join("");
      this.el.kReplaySeqList.scrollTop = this.el.kReplaySeqList.scrollHeight;

      // 2. Render 1:1 mini Electronic Strike Zone pitch-location plot!
      const { STRIKE_ZONE, BALL_RADIUS_M } = global.CPBLPhysics;
      const canvas = this.el.kReplaySeqCanvas;
      const ctx = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const pxPerM = 112;
      const cx = w * 0.5;
      const cy = h * 0.46;
      const szW = STRIKE_ZONE.halfWidth * 2 * pxPerM;
      const szH = STRIKE_ZONE.halfHeight * 2 * pxPerM;
      const left = cx - szW / 2;
      const top = cy - szH / 2;

      // Subtle batter handedness label
      const isLeftBat = batter && batter.bats === "L";
      ctx.fillStyle = "rgba(148, 163, 184, 0.55)";
      ctx.font = "700 9px 'Noto Sans TC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(isLeftBat ? "左打" : "右打", isLeftBat ? w - 14 : 14, cy + 3);

      // Home plate pentagon
      const ph = 0.216 * pxPerM;
      ctx.fillStyle = "rgba(255,255,255,0.2)";
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx - ph, h - 18);
      ctx.lineTo(cx + ph, h - 18);
      ctx.lineTo(cx + ph, h - 12);
      ctx.lineTo(cx, h - 6);
      ctx.lineTo(cx - ph, h - 12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Strike zone 3x3 box
      ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
      ctx.fillRect(left, top, szW, szH);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath(); ctx.moveTo(left + (szW * i) / 3, top); ctx.lineTo(left + (szW * i) / 3, top + szH); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(left, top + (szH * i) / 3); ctx.lineTo(left + szW, top + (szH * i) / 3); ctx.stroke();
      }
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.6;
      ctx.strokeRect(left, top, szW, szH);

      // Draw 3D-projected flight trajectories for EVERY pitch in this at-bat leading into the zone!
      const projectMini3D = (x, y, z) => {
        const camZ = 4.2;
        const persp = camZ / Math.max(0.5, camZ - z);
        return {
          x: cx + x * pxPerM * persp,
          y: cy - (y - STRIKE_ZONE.centerY) * pxPerM * persp
        };
      };
      pitches.forEach((item, idx) => {
        const isFinal = idx === pitches.length - 1;
        const st = item.start || { x: -0.42, y: 1.88, z: -17.2 };
        const pl = item.plate || { x: 0, y: STRIKE_ZONE.centerY };
        const bx = item.breakX || 0;
        const by = item.breakY || 0;
        const preEndX = pl.x - bx;
        const preEndY = pl.y - by;
        const col = this._hexToCss(item.color);

        ctx.save();
        ctx.strokeStyle = col;
        ctx.globalAlpha = isFinal ? 0.92 : 0.48;
        ctx.lineWidth = isFinal ? 2.4 : 1.4;
        ctx.beginPath();
        const segs = 18;
        for (let s = 0; s <= segs; s++) {
          const u = s / segs;
          const late = Math.pow(u, 2.25);
          const arc = Math.sin(u * Math.PI) * (item.pitchType === "CB" ? 0.32 : 0.08);
          const wx = st.x + (preEndX - st.x) * u + bx * late;
          const wy = st.y + (preEndY - st.y) * u + by * late + arc;
          const wz = st.z + (0 - st.z) * u;
          const pt = projectMini3D(wx, wy, wz);
          if (s === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();
        ctx.restore();
      });

      // Plot every pitch of the at-bat in sequence order (final K pitch drawn last on top with golden halo!)
      const dotR = Math.max(6.8, BALL_RADIUS_M * pxPerM * 1.65);
      pitches.forEach((item, idx) => {
        const bx = Math.max(dotR + 2, Math.min(w - dotR - 2, cx + item.plate.x * pxPerM));
        const by = Math.max(dotR + 2, Math.min(h - dotR - 18, cy - (item.plate.y - STRIKE_ZONE.centerY) * pxPerM));
        const col = this._hexToCss(item.color);
        const isFinal = idx === pitches.length - 1;

        ctx.save();
        if (isFinal) {
          ctx.strokeStyle = "#fef08a";
          ctx.lineWidth = 2.2;
          ctx.shadowColor = "#fbbf24";
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(bx, by, dotR + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = col;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = isFinal ? 1.8 : 1.1;
        ctx.beginPath();
        ctx.arc(bx, by, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.font = "900 9.5px 'Bahnschrift', sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(item.pitchNum), bx, by + 0.5);
        ctx.restore();
      });
    }

    startKReplayOverlay(kr) {
      const p = kr.matchup.pitcher;
      const spec = kr.pitch.pitchSpec;
      const kindTxt = kr.isLooking ? "見振三振" : "揮空三振";
      this.el.kReplayOverlay.classList.remove("hr-mode", "steal-mode");
      const titleEl = this.el.kReplayOverlay.querySelector(".kreplay-title");
      if (titleEl) titleEl.textContent = "K REPLAY ・ 多視角三振重播";
      this._setReplayAngleButtons([
        { stage: "behind_pitcher", label: "1 投手後方" },
        { stage: "side_plate", label: "2 側面特寫" },
        { stage: "mound", label: "3 投手丘" }
      ]);
      this.el.kReplayMeta.textContent = `#${p.number} ${p.name} ・ ${spec.name} ${kr.pitch.velocityKmh} km/h ・ ${kindTxt}（單場第 ${kr.kNum} K）`;
      this._renderAtBatPitchSequence(kr.atBatPitches, kr.matchup.batter);
      this.el.kReplayOverlay.classList.remove("hidden");
      this.updateKReplayOverlay(kr, 0, true);
    }

    updateKReplayOverlay(kr, progress, flashCut = false) {
      const st = kr.stage;
      this.el.kReplaySpeedPill.textContent =
        st === "behind_pitcher" ? "0.40x 投手後方" : st === "side_plate" ? "0.34x 側面特寫" : "MOUND 慶祝特寫";
      this.el.kReplaySpeedPill.classList.toggle("side-cam", st === "side_plate");
      this.el.kReplaySpeedPill.classList.toggle("mound-cam", st === "mound");
      this.el.kReplayProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(3)})`;

      this.el.kReplayAnglePills.querySelectorAll("button[data-stage]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.stage === st);
      });

      if (flashCut) this._triggerReplayCutFlash();
    }

    endKReplayOverlay() {
      if (this.el.kReplaySeqPanel) this.el.kReplaySeqPanel.classList.add("hidden");
      if (this.engine && (this.engine.phase === "HR_REPLAY" || this.engine.phase === "STEAL_REPLAY" || this.engine.phase === "WEB_GEM_REPLAY")) return;
      this.el.kReplayOverlay.classList.add("hidden");
      this.el.kReplayOverlay.classList.remove("hr-mode", "steal-mode", "webgem-mode");
    }

    startHrReplayOverlay(hr) {
      const b = hr.matchup.batter;
      if (this.el.kReplaySeqPanel) this.el.kReplaySeqPanel.classList.add("hidden");
      this.el.kReplayOverlay.classList.remove("steal-mode");
      this.el.kReplayOverlay.classList.add("hr-mode");
      const titleEl = this.el.kReplayOverlay.querySelector(".kreplay-title");
      if (titleEl) titleEl.textContent = "HR REPLAY ・ 全壘打多視角重播";
      this._setReplayAngleButtons([
        { stage: "hr_impact", label: "1 擊球瞬間" },
        { stage: "hr_flight", label: "2 飛行軌跡" },
        { stage: "hr_home", label: "3 回本壘慶祝" }
      ]);
      this.el.kReplayMeta.textContent = `#${b.number} ${b.name} ・ ${hr.hrLabel} ・ 初速 ${hr.swing.exitVeloKmh} km/h ・ 仰角 ${hr.swing.launchAngleDeg}° ・ ${hr.batted.carryDistance} m`;
      this.el.kReplayOverlay.classList.remove("hidden");
      this.updateHrReplayOverlay(hr, 0, true);
    }

    updateHrReplayOverlay(hr, progress, flashCut = false) {
      const st = hr.stage;
      this.el.kReplaySpeedPill.textContent =
        st === "hr_impact" ? "0.28x 擊球瞬間" : st === "hr_flight" ? "0.48x 飛行軌跡" : "HOME PLATE 慶祝";
      this.el.kReplaySpeedPill.classList.toggle("side-cam", st === "hr_flight");
      this.el.kReplaySpeedPill.classList.toggle("mound-cam", st === "hr_home");
      this.el.kReplayProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(3)})`;

      this.el.kReplayAnglePills.querySelectorAll("button[data-stage]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.stage === st);
      });

      if (flashCut) this._triggerReplayCutFlash();
    }

    endHrReplayOverlay() {
      if (this.engine && (this.engine.phase === "K_REPLAY" || this.engine.phase === "STEAL_REPLAY" || this.engine.phase === "WEB_GEM_REPLAY")) return;
      this.el.kReplayOverlay.classList.add("hidden");
      this.el.kReplayOverlay.classList.remove("hr-mode", "steal-mode", "webgem-mode");
    }

    startStealReplayOverlay(sr) {
      const r = sr.steal.leadRunner;
      if (this.el.kReplaySeqPanel) this.el.kReplaySeqPanel.classList.add("hidden");
      const th = sr.throwData;
      const baseText = th.isStealHome ? "盜本壘" : th.targetBaseKey === "3B" ? "盜三壘" : "盜二壘";
      const verdictTxt = th.isSafe ? (th.isStealHome ? "SAFE!! +1 分" : "SAFE!! 成功") : `OUT!! (${th.scoreCode})`;
      this.el.kReplayOverlay.classList.remove("hr-mode");
      this.el.kReplayOverlay.classList.add("steal-mode");
      const titleEl = this.el.kReplayOverlay.querySelector(".kreplay-title");
      if (titleEl) titleEl.textContent = "STEAL REPLAY ・ 盜壘多視角重播";
      this._setReplayAngleButtons([
        { stage: "steal_catcher", label: th.isStealHome ? "1 三壘起跑" : "1 捕手阻殺" },
        { stage: "steal_tag", label: "2 滑壘觸殺" },
        { stage: "steal_verdict", label: "3 判決特寫" }
      ]);
      this.el.kReplayMeta.textContent = `#${r.number} ${r.name}（速 ${r.speed}） ・ ${baseText} ${verdictTxt}`;
      this.el.kReplayOverlay.classList.remove("hidden");
      this.updateStealReplayOverlay(sr, 0, true);
    }

    updateStealReplayOverlay(sr, progress, flashCut = false) {
      const st = sr.stage;
      const th = sr.throwData;
      this.el.kReplaySpeedPill.textContent =
        st === "steal_catcher"
          ? (th.isStealHome ? "0.42x 三壘起跑" : "0.42x 捕手阻殺")
          : st === "steal_tag"
            ? "0.30x 滑壘觸殺"
            : (th.isSafe ? "SAFE!! 判決" : "OUT!! 阻殺");
      this.el.kReplaySpeedPill.classList.toggle("side-cam", st === "steal_tag");
      this.el.kReplaySpeedPill.classList.toggle("mound-cam", st === "steal_verdict");
      this.el.kReplayProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(3)})`;

      this.el.kReplayAnglePills.querySelectorAll("button[data-stage]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.stage === st);
      });

      if (flashCut) this._triggerReplayCutFlash();
    }

    endStealReplayOverlay() {
      if (this.engine && (this.engine.phase === "K_REPLAY" || this.engine.phase === "HR_REPLAY" || this.engine.phase === "WEB_GEM_REPLAY")) return;
      this.el.kReplayOverlay.classList.add("hidden");
      this.el.kReplayOverlay.classList.remove("hr-mode", "steal-mode", "webgem-mode");
    }

    startWebGemReplayOverlay(wg) {
      if (this.el.kReplaySeqPanel) this.el.kReplaySeqPanel.classList.add("hidden");
      this.el.kReplayOverlay.classList.remove("hr-mode", "steal-mode");
      this.el.kReplayOverlay.classList.add("webgem-mode");
      const titleEl = this.el.kReplayOverlay.querySelector(".kreplay-title");
      if (titleEl) {
        titleEl.textContent = wg.kind === "assist"
          ? "LASER ASSIST ・ 外野雷射肩阻殺重播"
          : "WEB GEM REPLAY ・ 外野美技多視角重播";
      }
      if (wg.kind === "catch") {
        this._setReplayAngleButtons([
          { stage: "wg_approach", label: "1 追球俯瞰" },
          { stage: "wg_catch", label: wg.playStyle === "wall_rob_hr" || wg.playStyle === "wall_jump" ? "2 牆緣跳接" : "2 飛撲特寫" },
          { stage: "wg_hero", label: "3 英雄致敬" }
        ]);
      } else {
        this._setReplayAngleButtons([
          { stage: "wg_throw", label: "1 雷射肩出手" },
          { stage: "wg_tag", label: "2 壘包觸殺" },
          { stage: "wg_hero", label: "3 強肩致敬" }
        ]);
      }
      this.el.kReplayMeta.textContent = `${wg.headline} ・ ${wg.metaText}`;
      this.el.kReplayOverlay.classList.remove("hidden");
      this.updateWebGemReplayOverlay(wg, 0, true);
    }

    updateWebGemReplayOverlay(wg, progress, flashCut = false) {
      const st = wg.stage;
      this.el.kReplaySpeedPill.textContent =
        st === "wg_approach"
          ? "0.42x 追球軌跡"
          : st === "wg_catch"
            ? "0.28x 美技瞬間"
            : st === "wg_throw"
              ? "0.42x 雷射肩回傳"
              : st === "wg_tag"
                ? "0.28x 觸殺特寫"
                : "WEB GEM 英雄特寫";
      this.el.kReplaySpeedPill.classList.toggle("side-cam", st === "wg_catch" || st === "wg_tag");
      this.el.kReplaySpeedPill.classList.toggle("mound-cam", st === "wg_hero");
      this.el.kReplayProgressFill.style.transform = `scaleX(${Math.max(0, Math.min(1, progress)).toFixed(3)})`;
      this.el.kReplayAnglePills.querySelectorAll("button[data-stage]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.stage === st);
      });
      if (flashCut) this._triggerReplayCutFlash();
    }

    endWebGemReplayOverlay() {
      if (this.engine && (this.engine.phase === "K_REPLAY" || this.engine.phase === "HR_REPLAY" || this.engine.phase === "STEAL_REPLAY")) return;
      this.el.kReplayOverlay.classList.add("hidden");
      this.el.kReplayOverlay.classList.remove("hr-mode", "steal-mode", "webgem-mode");
    }

    // ==================== ABS HAWK-EYE REPLAY RENDERER ====================
    updateAbsCountdown(timeLeft) {
      if (!this.engine) return;
      const absAvail = this.engine.getAbsChallengeAvailability();
      if (!absAvail) {
        this.el.absChallengePrompt.classList.add("hidden");
        return;
      }
      const edgeHint = absAvail.isBorderline ? "邊角球！" : "";
      const timerStr = absAvail.inPitchSelect ? "下一球開投前有效" : `${Math.max(0, timeLeft).toFixed(1)}s`;
      this.el.absBtnSub.textContent = `${edgeHint}原判：${absAvail.calledText} ・ 剩餘 ${absAvail.remaining} 次 ・ ${timerStr}`;
    }

    startAbsOverlay(rev) {
      this.el.absChallengePrompt.classList.add("hidden");
      this.el.calloutBanner.classList.add("hidden");
      const role = rev.challengerRoleLabel || "";
      this.el.absChallengerLine.textContent = `${rev.challengerTeamName}（${role}）申請電子好球帶挑戰`;
      this.el.absOrigCall.textContent = `主審原判：${rev.umpireCalledStrike ? "好球 STRIKE" : "壞球 BALL"}`;
      this.el.absScanLabel.textContent = `${rev.pitch.pitchSpec.name} ${rev.pitch.velocityKmh} km/h ・ 追蹤進壘彈道中...`;
      this.el.absVerdictBox.classList.add("hidden");
      this.el.absReplayOverlay.classList.remove("hidden");
      this.renderAbsReplayFrame(rev);
    }

    endAbsOverlay() {
      this.el.absReplayOverlay.classList.add("hidden");
    }

    renderAbsReplayFrame(rev) {
      const { STRIKE_ZONE, BALL_RADIUS_M } = global.CPBLPhysics;
      const canvas = this.el.absReplayCanvas;
      const ctx = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Background subtle broadcast grid
      ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 28) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 28) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }

      // Uniform exact meter-to-pixel scale so ball radius & zone rectangle match physics.js 100.0% on all edges & corners!
      const pxPerM = 270;
      const cx = w * 0.5;
      const cy = h * 0.47;
      const szW = STRIKE_ZONE.halfWidth * 2 * pxPerM;   // 0.54m -> 145.8px
      const szH = STRIKE_ZONE.halfHeight * 2 * pxPerM;  // 0.66m -> 178.2px
      const left = cx - szW / 2;
      const top = cy - szH / 2;
      const ballRadius = BALL_RADIUS_M * pxPerM;        // 0.037m -> 10.0px (realistic 20px baseball!)

      // Batter handedness & inside/outside orientation indicator (Catcher/Broadcast view: 3B on left, 1B on right)
      const isLeftBat = rev.batter && rev.batter.bats === "L";
      const batBoxX = isLeftBat ? left + szW + 38 : left - 38;
      ctx.save();
      ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1;
      ctx.fillRect(batBoxX - 24, top + 6, 48, szH - 12);
      ctx.strokeRect(batBoxX - 24, top + 6, 48, szH - 12);
      ctx.fillStyle = "rgba(203, 213, 225, 0.72)";
      ctx.font = "700 11px 'Noto Sans TC', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(isLeftBat ? "左打者" : "右打者", batBoxX, cy - 6);
      ctx.fillStyle = "rgba(251, 191, 36, 0.75)";
      ctx.font = "700 10px 'Noto Sans TC', sans-serif";
      ctx.fillText("內角", batBoxX, cy + 12);
      const outLabelX = isLeftBat ? left - 26 : left + szW + 26;
      ctx.fillStyle = "rgba(148, 163, 184, 0.65)";
      ctx.fillText("外角", outLabelX, cy + 4);
      ctx.restore();

      // Home plate pentagon accurately proportioned directly below the Strike Zone
      const plateHalfPx = (0.216 * pxPerM);
      ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.58)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - plateHalfPx, h - 34);
      ctx.lineTo(cx + plateHalfPx, h - 34);
      ctx.lineTo(cx + plateHalfPx, h - 22);
      ctx.lineTo(cx, h - 10);
      ctx.lineTo(cx - plateHalfPx, h - 22);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // True pinhole 3D projection matching our 3D batting camera onto (cx, cy, pxPerM) at z = 0!
      const project3D = (pt) => {
        const camZ = 4.2;
        const depth = Math.max(0.5, camZ - pt.z);
        const persp = camZ / depth;
        return {
          x: cx + pt.x * pxPerM * persp,
          y: cy - (pt.y - STRIKE_ZONE.centerY) * pxPerM * persp,
          persp
        };
      };

      // Depth guide rails into the distance (mound perspective)
      const vanish = project3D({ x: 0, y: STRIKE_ZONE.centerY + 0.35, z: -17.2 });
      ctx.strokeStyle = "rgba(56, 189, 248, 0.18)";
      ctx.setLineDash([4, 4]);
      [[left, top], [left + szW, top], [left, top + szH], [left + szW, top + szH]].forEach(([px, py]) => {
        ctx.beginPath();
        ctx.moveTo(vanish.x + (px - vanish.x) * 0.38, vanish.y + (py - vanish.y) * 0.38);
        ctx.lineTo(px, py);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // Electronic Strike Zone 3x3 grid + crisp 1:1 glowing border
      ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
      ctx.fillRect(left, top, szW, szH);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath(); ctx.moveTo(left + (szW * i) / 3, top); ctx.lineTo(left + (szW * i) / 3, top + szH); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(left, top + (szH * i) / 3); ctx.lineTo(left + szW, top + (szH * i) / 3); ctx.stroke();
      }
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2.2;
      ctx.strokeRect(left, top, szW, szH);

      // Exact ball crossing coordinates at z = 0 (100% matching physics.js trueIsStrike & absMarginCm!)
      const ballX = cx + rev.pitch.plate.x * pxPerM;
      const ballY = cy - (rev.pitch.plate.y - STRIKE_ZONE.centerY) * pxPerM;

      // Phase 1 (0..0.85s): Project the ACTUAL 3D pitch.positionAt(u) curve streaking in from the pitcher's hand!
      const p1 = Math.min(1, rev.elapsed / 0.85);
      const ease1 = 1 - Math.pow(1 - p1, 2.2);

      ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      const steps = 32;
      let curPt = project3D(rev.pitch.positionAt(0));
      for (let i = 0; i <= steps; i++) {
        const u = (i / steps) * ease1;
        const proj = project3D(rev.pitch.positionAt(u));
        if (i === 0) ctx.moveTo(proj.x, proj.y);
        else ctx.lineTo(proj.x, proj.y);
        curPt = proj;
      }
      ctx.stroke();

      const curX = ease1 >= 0.999 ? ballX : curPt.x;
      const curY = ease1 >= 0.999 ? ballY : curPt.y;
      const curR = Math.max(3.2, ballRadius * (ease1 >= 0.999 ? 1.0 : curPt.persp));

      const revealed = rev.elapsed >= 1.45;
      const fillCol = revealed ? (rev.trueIsStrike ? "#ef4444" : "#22c55e") : "#ffffff";

      // Expanding electronic scan ring between 0.85s and 1.45s
      if (rev.elapsed >= 0.85 && !revealed) {
        const sp = (rev.elapsed - 0.85) / 0.6;
        ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - sp).toFixed(2)})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(ballX, ballY, ballRadius + sp * 34, 0, Math.PI * 2);
        ctx.stroke();
        this.el.absScanLabel.textContent = "HAWKEYE 毫米精度掃描判定中...";
      }

      // Draw closest-point distance marker on verdict reveal so borderline calls are visually unmistakable!
      if (revealed) {
        const nearX = Math.max(left, Math.min(left + szW, ballX));
        const nearY = Math.max(top, Math.min(top + szH, ballY));
        ctx.save();
        ctx.strokeStyle = rev.trueIsStrike ? "#fca5a5" : "#86efac";
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(nearX, nearY);
        ctx.lineTo(ballX, ballY);
        ctx.stroke();
        ctx.restore();
      }

      // Draw crisp baseball circle (exact radius = BALL_RADIUS_M * pxPerM) with red seam detail!
      ctx.save();
      ctx.shadowColor = fillCol;
      ctx.shadowBlur = revealed ? 16 : 8;
      ctx.fillStyle = fillCol;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(curX, curY, curR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Phase 3 (>= 1.45s): Show exact millimeter margin + Verdict Box!
      if (revealed) {
        const marginText = rev.absMarginCm >= 0
          ? `球皮壓進好球帶 +${rev.absMarginCm.toFixed(1)} cm（好球）`
          : `球皮偏離好球帶 ${rev.absMarginCm.toFixed(1)} cm（壞球）`;
        this.el.absScanLabel.textContent = `ABS 實測結果：${rev.trueIsStrike ? "好球 STRIKE" : "壞球 BALL"} ・ ${marginText}`;

        if (this.el.absVerdictBox.classList.contains("hidden")) {
          const trueLabel = rev.trueIsStrike ? "好球 STRIKE" : "壞球 BALL";
          this.el.absVerdictBox.className = "abs-verdict-box " + (rev.overturned ? "overturned" : "upheld");
          this.el.absVerdictMain.textContent = rev.overturned
            ? `OVERTURNED!! 挑戰成功・改判${trueLabel}！`
            : `CALL STANDS・維持原判（${trueLabel}）`;
          this.el.absVerdictSub.textContent = rev.overturned
            ? `${marginText} ｜ 挑戰成功保留次數（剩餘 ${rev.remainingAfter} 次）`
            : `${marginText} ｜ 挑戰失敗扣除 1 次（剩餘 ${rev.remainingAfter} 次）`;
          this.el.absVerdictBox.classList.remove("hidden");
        }
      }
    }

    showSwingFeedback(result) {
      if (!result || typeof result.timingNorm !== "number") return;
      const pct = global.CPBLPhysics.clamp(50 + result.timingNorm * 40, 4, 96);
      this.el.sfNeedle.style.left = `${pct.toFixed(1)}%`;

      const msSign = result.timingDeltaMs > 0 ? "+" : "";
      const msStr = `${msSign}${result.timingDeltaMs}ms`;
      let label = "";
      let cls = "sf-good";
      if (!result.contact) {
        label = `${result.timingLabel} (${msStr}) ・ 球心吻合 ${result.sweetSpotPct}%`;
        cls = "sf-miss";
      } else if (result.timingLabel === "PERFECT") {
        label = `✦ PERFECT 完美時機 (${msStr}) ・ 球心吻合 ${result.sweetSpotPct}%`;
        cls = "sf-perfect";
      } else if (result.timingLabel === "JUST") {
        label = `JUST 絕佳時機 (${msStr}) ・ 球心吻合 ${result.sweetSpotPct}%`;
        cls = "sf-good";
      } else {
        const dirText = result.timingLabel === "EARLY" ? "稍早出棒" : "稍晚出棒";
        label = `${dirText} (${msStr}) ・ 球心吻合 ${result.sweetSpotPct}%`;
        cls = "sf-warn";
      }

      this.el.sfReadout.textContent = label;
      this.el.sfReadout.className = cls;
      this.el.swingFeedbackBar.classList.remove("hidden");
      clearTimeout(this.swingFeedbackTimeout);
      this.swingFeedbackTimeout = setTimeout(() => {
        this.el.swingFeedbackBar.classList.add("hidden");
      }, 2200);
    }

    _bindTuningModalEvents() {
      const openTuning = () => {
        this.audio.playUiClick(650);
        this._syncTuningUI();
        this.el.tuningModal.classList.remove("hidden");
      };
      this.el.btnTuning.addEventListener("click", openTuning);
      this.el.btnLobbyTuning.addEventListener("click", openTuning);

      const closeTuning = () => {
        this.audio.playUiClick(740);
        this.el.tuningModal.classList.add("hidden");
      };
      this.el.btnCloseTuning.addEventListener("click", closeTuning);
      this.el.btnDoneTuning.addEventListener("click", closeTuning);

      this.el.tuningPresets.addEventListener("click", (e) => {
        const btn = e.target.closest(".mode-pill");
        if (!btn) return;
        const p = TUNING_PRESETS[btn.dataset.preset];
        if (!p) return;
        this.tuning = { ...p };
        this._saveTuning();
        this._syncTuningUI();
        this.audio.playUiClick(720);
      });

      const onSlider = () => {
        this.tuning.preset = "custom";
        this.tuning.pitchSpeedScale = parseFloat(this.el.tunePitchSpeed.value);
        this.tuning.strikeZoneScale = parseFloat(this.el.tuneSzScale.value);
        this.tuning.timingWindowScale = parseFloat(this.el.tuneTimingScale.value);
        this.tuning.powerBoostKmh = parseInt(this.el.tunePowerBoost.value, 10);
        this._saveTuning();
        this._syncTuningUI();
      };
      this.el.tunePitchSpeed.addEventListener("input", onSlider);
      this.el.tuneSzScale.addEventListener("input", onSlider);
      this.el.tuneTimingScale.addEventListener("input", onSlider);
      this.el.tunePowerBoost.addEventListener("input", onSlider);

      this.el.tunePreviewPills.addEventListener("click", (e) => {
        const btn = e.target.closest(".env-pill");
        if (!btn) return;
        this.tuning.previewMode = btn.dataset.preview;
        this._saveTuning();
        this._syncTuningUI();
        this.audio.playUiClick(640);
      });

      this.el.tuneCpuPills.addEventListener("click", (e) => {
        const btn = e.target.closest(".env-pill");
        if (!btn) return;
        this.tuning.cpuDifficulty = btn.dataset.cpu;
        this._saveTuning();
        this._syncTuningUI();
        this.audio.playUiClick(640);
      });

      this.el.tuneMeterToggle.addEventListener("click", () => {
        this.tuning.showTimingMeter = !this.tuning.showTimingMeter;
        this._saveTuning();
        this._syncTuningUI();
        this.audio.playUiClick(680);
      });

      this.el.btnResetTuning.addEventListener("click", () => {
        this.tuning = { ...TUNING_PRESETS.balanced };
        this._saveTuning();
        this._syncTuningUI();
        this.audio.playUiClick(600);
      });
    }

    _syncTuningUI() {
      const t = this.tuning;
      this.el.tunePitchSpeed.value = t.pitchSpeedScale.toFixed(2);
      this.el.tuneSzScale.value = t.strikeZoneScale.toFixed(2);
      this.el.tuneTimingScale.value = t.timingWindowScale.toFixed(2);
      this.el.tunePowerBoost.value = String(t.powerBoostKmh);

      const spdTag = t.pitchSpeedScale <= 0.85 ? "練習慢球" : t.pitchSpeedScale >= 1.2 ? "火球壓迫" : "標準順手";
      this.el.valPitchSpeed.textContent = `${t.pitchSpeedScale.toFixed(2)}x（${spdTag}）`;
      this.el.valSzScale.textContent = `${t.strikeZoneScale.toFixed(2)}x`;
      this.el.valTimingScale.textContent = `${t.timingWindowScale.toFixed(2)}x`;
      this.el.valPowerBoost.textContent = `${t.powerBoostKmh >= 0 ? "+" : ""}${t.powerBoostKmh} km/h`;

      this.el.tuningPresets.querySelectorAll(".mode-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.preset === t.preset);
      });
      this.el.tunePreviewPills.querySelectorAll(".env-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.preview === t.previewMode);
      });
      this.el.tuneCpuPills.querySelectorAll(".env-pill").forEach((b) => {
        b.classList.toggle("active", b.dataset.cpu === (t.cpuDifficulty || "normal"));
      });
      this.el.tuneMeterToggle.classList.toggle("active", !!t.showTimingMeter);
      this.el.tuneMeterToggle.textContent = t.showTimingMeter ? "✓ 已開啟" : "✕ 已關閉";
    }

    flashContactPoint(plateNorm, isPlayerBatting) {
      const sx = isPlayerBatting ? plateNorm.nx : -plateNorm.nx;
      const rect = this.el.szBox.getBoundingClientRect();
      const px = (sx * 0.5 + 0.5) * rect.width;
      const py = (0.5 - plateNorm.ny * 0.5) * rect.height;
      const el = this.el.contactFlash;
      el.classList.remove("hidden");
      el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) scale(1.6)`;
      setTimeout(() => el.classList.add("hidden"), 260);
    }

    showTelemetry(pitchName, speedKmh, verdictText, verdictClass = "v-strike") {
      this.el.telPitchType.textContent = pitchName;
      this.el.telVelo.textContent = typeof speedKmh === "string"
        ? speedKmh
        : speedKmh > 0
          ? `${speedKmh} km/h`
          : "守備刺殺";
      this.el.telVerdict.textContent = verdictText;
      this.el.telVerdict.className = `tel-verdict ${verdictClass}`;
      this.el.telemetryPill.classList.remove("hidden");
      clearTimeout(this.telemetryTimeout);
      this.telemetryTimeout = setTimeout(() => {
        this.el.telemetryPill.classList.add("hidden");
      }, 2600);
    }

    showCallout(sub, main, telemetry = "", typeClass = "type-hit", durationSec = 1.7) {
      this.el.calloutSub.textContent = sub;
      this.el.calloutMain.textContent = main;
      this.el.calloutTelemetry.textContent = telemetry;
      this.el.calloutTelemetry.classList.toggle("hidden", !telemetry);
      this.el.calloutBanner.className = typeClass;
      this.el.calloutBanner.classList.remove("hidden");

      clearTimeout(this.calloutTimeout);
      this.calloutTimeout = setTimeout(() => {
        this.el.calloutBanner.classList.add("hidden");
      }, durationSec * 1000);
    }

    showGameOver(summary) {
      this.el.goTag.textContent = summary.mode === "derby"
        ? "HOME RUN DERBY FINISH"
        : (summary.walkOff && summary.walkOff.isWalkOff)
          ? "🎆 WALK-OFF VICTORY ・ 再見逆轉勝！"
          : "GAME SET ・ 比賽結束";
      this.el.goTitle.textContent = summary.winner;
      this.el.goScore.textContent =
        summary.mode === "derby"
          ? `${summary.derbyHR} HR`
          : summary.mode === "batting"
            ? `${summary.awayScore} 分`
            : `${summary.awayScore} - ${summary.homeScore}`;

      let rewardHtml = "";
      if (this.cardSystem) {
        const reward = this.cardSystem.awardMatchRewards(summary);
        if (this.cardUI) this.cardUI.refreshHubCounters();
        const woNote = (summary.walkOff && summary.walkOff.playerWalkOff) ? "（含🎆再見勝加碼！）" : "";
        rewardHtml = `<div class="reward-banner-box">🎁 比賽結算獎勵：⭐ +${reward.stars} 星鑽 ｜ ⚾ +${reward.tp} 訓練點 TP${woNote}</div>`;
      }
      const walkOffBannerHtml = (summary.walkOff && summary.walkOff.isWalkOff)
        ? `<div class="walkoff-hero-banner">🎆 ${summary.walkOff.headline} — #${summary.walkOff.heroNumber} ${summary.walkOff.heroName} ・ ${summary.walkOff.detail}</div>`
        : "";

      if (summary.mode === "derby") {
        if (this.el.goLineScore) this.el.goLineScore.classList.add("hidden");
        if (this.el.goMvp) this.el.goMvp.classList.add("hidden");
        if (this.el.goBoxScore) {
          if (summary.sprayChart && summary.sprayChart.length > 0) {
            this.el.goBoxScore.innerHTML = `<div class="boxscore-panel" data-bs-panel="spray"></div>`;
            this._mountSprayChartPanel(this.el.goBoxScore.querySelector('[data-bs-panel="spray"]'), summary, true);
            this.el.goBoxScore.classList.remove("hidden");
          } else {
            this.el.goBoxScore.classList.add("hidden");
          }
        }
        this.el.goSummary.innerHTML = `
          <div>🔥 總全壘打數：<strong>${summary.derbyHR} 支</strong></div>
          <div>🚀 最遠飛行距離：<strong>${summary.derbyBestDist} 公尺</strong></div>
          <div>⚾ 代表球隊：<strong>${summary.awayTeam.name}</strong></div>
          ${rewardHtml}
        `;
      } else {
        // 1. Official Per-Inning Line Score Table (1..N | R | H | HR)
        if (this.el.goLineScore && summary.inningScores) {
          const n = summary.inningScores.totalInnings || 3;
          const headers = [];
          for (let i = 1; i <= n; i++) headers.push(`<th>${i}</th>`);
          const renderInningCells = (arr, isHomeSide) => {
            const cells = [];
            for (let i = 0; i < n; i++) {
              const hasVal = i < arr.length;
              const val = hasVal ? arr[i] : (isHomeSide && summary.mode === "batting" ? "-" : (i === n - 1 && isHomeSide && summary.homeScore > summary.awayScore ? "X" : "-"));
              cells.push(`<td>${val}</td>`);
            }
            return cells.join("");
          };
          this.el.goLineScore.innerHTML = `
            <table class="linescore-table">
              <thead>
                <tr>
                  <th class="ls-team-col">球隊</th>
                  ${headers.join("")}
                  <th class="ls-tot r">R</th>
                  <th class="ls-tot">H</th>
                  <th class="ls-tot">HR</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="ls-team-col"><span class="ls-dot" style="background:${summary.awayTeam.colors.primary}"></span>${summary.awayTeam.shortName}</td>
                  ${renderInningCells(summary.inningScores.away, false)}
                  <td class="ls-tot r">${summary.awayScore}</td>
                  <td class="ls-tot">${summary.teamStats.awayHits}</td>
                  <td class="ls-tot">${summary.teamStats.awayHR}</td>
                </tr>
                ${summary.mode !== "batting" ? `
                <tr>
                  <td class="ls-team-col"><span class="ls-dot" style="background:${summary.homeTeam.colors.primary}"></span>${summary.homeTeam.shortName}</td>
                  ${renderInningCells(summary.inningScores.home, true)}
                  <td class="ls-tot r">${summary.homeScore}</td>
                  <td class="ls-tot">${summary.teamStats.homeHits}</td>
                  <td class="ls-tot">${summary.teamStats.homeHR}</td>
                </tr>` : ""}
              </tbody>
            </table>
          `;
          this.el.goLineScore.classList.remove("hidden");
        }

        // 2. Single-Game MVP Honor Card
        if (this.el.goMvp && summary.mvp) {
          this.el.goMvp.innerHTML = `
            <div class="mvp-banner">
              <div class="mvp-badge">🏆 ${summary.mvp.badge}</div>
              <div class="mvp-main">
                <strong>#${summary.mvp.number} ${summary.mvp.name}</strong>
                <span>${summary.mvp.teamName} ・ ${summary.mvp.role}</span>
              </div>
              <div class="mvp-line">${summary.mvp.line}</div>
            </div>
          `;
          this.el.goMvp.classList.remove("hidden");
        } else if (this.el.goMvp) {
          this.el.goMvp.classList.add("hidden");
        }

        // 3. Interactive Box Score Tabs (Away Batting / Home Batting / Pitching)
        if (this.el.goBoxScore && summary.boxScore) {
          const bs = summary.boxScore;
          const renderBatTable = (rows) => `
            <table class="boxscore-table">
              <thead><tr><th>棒</th><th class="bs-name">球員</th><th>位</th><th>AB</th><th>H</th><th>HR</th><th>RBI</th><th>BB</th><th>K</th><th>SB</th></tr></thead>
              <tbody>
                ${rows.map((r) => `
                  <tr class="${r.hr > 0 || r.h >= 2 ? "bs-hot" : ""}">
                    <td>${r.order}</td>
                    <td class="bs-name">#${r.number} ${r.name}</td>
                    <td>${r.pos}</td>
                    <td>${r.ab}</td>
                    <td><strong>${r.h}</strong></td>
                    <td>${r.hr || "-"}</td>
                    <td>${r.rbi || "-"}</td>
                    <td>${r.bb || "-"}</td>
                    <td>${r.k || "-"}</td>
                    <td>${r.sb || "-"}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          `;
          const renderPitTable = (awayRows, homeRows) => {
            const renderGroup = (teamName, color, rows) => rows.length === 0 ? "" : `
              <tr class="bs-group-row"><td colspan="8"><span class="ls-dot" style="background:${color}"></span>${teamName} 投手群</td></tr>
              ${rows.map((p) => `
                <tr>
                  <td class="bs-name">#${p.number} ${p.name}</td>
                  <td>${p.role}</td>
                  <td><strong>${p.ip}</strong></td>
                  <td>${p.pitches}</td>
                  <td>${p.h}</td>
                  <td>${p.r}</td>
                  <td>${p.bb}</td>
                  <td><strong>${p.k}</strong></td>
                </tr>
              `).join("")}
            `;
            return `
              <table class="boxscore-table">
                <thead><tr><th class="bs-name">投手</th><th>定位</th><th>IP</th><th>球數</th><th>H</th><th>R</th><th>BB</th><th>K</th></tr></thead>
                <tbody>
                  ${renderGroup(summary.awayTeam.shortName, summary.awayTeam.colors.primary, awayRows)}
                  ${renderGroup(summary.homeTeam.shortName, summary.homeTeam.colors.primary, homeRows)}
                </tbody>
              </table>
            `;
          };

          const showHomeBat = summary.mode !== "batting";
          this.el.goBoxScore.innerHTML = `
            <div class="boxscore-tabs">
              <button class="bs-tab active" data-bs="awayBat">${summary.awayTeam.shortName} 打擊</button>
              ${showHomeBat ? `<button class="bs-tab" data-bs="homeBat">${summary.homeTeam.shortName} 打擊</button>` : ""}
              <button class="bs-tab" data-bs="pitch">投球數據</button>
              <button class="bs-tab" data-bs="spray">🎯 擊球分布</button>
            </div>
            <div class="boxscore-panel" data-bs-panel="awayBat">${renderBatTable(bs.awayBatters)}</div>
            ${showHomeBat ? `<div class="boxscore-panel hidden" data-bs-panel="homeBat">${renderBatTable(bs.homeBatters)}</div>` : ""}
            <div class="boxscore-panel hidden" data-bs-panel="pitch">${renderPitTable(bs.awayPitchers, bs.homePitchers)}</div>
            <div class="boxscore-panel hidden" data-bs-panel="spray"></div>
          `;
          const sprayPanel = this.el.goBoxScore.querySelector('[data-bs-panel="spray"]');
          this._mountSprayChartPanel(sprayPanel, summary, false);
          this.el.goBoxScore.querySelectorAll(".bs-tab").forEach((tabBtn) => {
            tabBtn.addEventListener("click", () => {
              const target = tabBtn.dataset.bs;
              this.el.goBoxScore.querySelectorAll(".bs-tab").forEach((b) => b.classList.toggle("active", b === tabBtn));
              this.el.goBoxScore.querySelectorAll(".boxscore-panel").forEach((p) => {
                p.classList.toggle("hidden", p.dataset.bsPanel !== target);
              });
              this.audio.playUiClick(660);
            });
          });
          this.el.goBoxScore.classList.remove("hidden");
        }

        this.el.goSummary.innerHTML = walkOffBannerHtml + (rewardHtml || `<div>⚾ 完賽局數：第 ${summary.inning} 局</div>`);
      }
      this.el.gameoverModal.classList.remove("hidden");
    }

    _mountSprayChartPanel(container, summary, isDerby = false) {
      if (!container) return;
      const allItems = summary.sprayChart || [];
      const showTeamFilter = !isDerby && summary.mode !== "batting";
      let filterMode = "all";

      container.innerHTML = `
        <div class="spray-wrap">
          <div class="spray-left">
            <div class="spray-filters">
              <button class="spray-pill active" data-sf="all">全部 (${allItems.length})</button>
              <button class="spray-pill" data-sf="hits">安打＆轟 (${allItems.filter((x) => x.isHit).length})</button>
              ${showTeamFilter ? `<button class="spray-pill" data-sf="away">${summary.awayTeam.shortName}</button><button class="spray-pill" data-sf="home">${summary.homeTeam.shortName}</button>` : ""}
            </div>
            <canvas class="spray-canvas" width="340" height="218"></canvas>
            <div class="spray-legend">
              <span><i class="sp-dot hr"></i>全壘打</span>
              <span><i class="sp-dot xbh"></i>二／三安</span>
              <span><i class="sp-dot s1b"></i>一壘安</span>
              <span><i class="sp-dot out"></i>出局</span>
            </div>
          </div>
          <div class="spray-right">
            <div class="spray-top-title">🚀 Statcast 擊球初速 Top 3</div>
            <div class="spray-top-list"></div>
          </div>
        </div>
      `;

      const canvas = container.querySelector(".spray-canvas");
      const topList = container.querySelector(".spray-top-list");

      const redraw = () => {
        const filtered = allItems.filter((it) => {
          if (filterMode === "hits") return it.isHit;
          if (filterMode === "away") return it.side === "away";
          if (filterMode === "home") return it.side === "home";
          return true;
        });
        this._renderSprayChartCanvas(canvas, filtered);

        const top3 = [...filtered]
          .sort((a, b) => (b.exitVeloKmh || 0) - (a.exitVeloKmh || 0))
          .slice(0, 3);
        if (top3.length === 0) {
          topList.innerHTML = `<div class="spray-empty">本篩選尚無場內擊球紀錄</div>`;
        } else {
          topList.innerHTML = top3.map((it, idx) => {
            const badgeCls = it.isHR ? "hr" : (it.outcome === "2B" || it.outcome === "3B") ? "xbh" : it.isHit ? "s1b" : "out";
            return `
              <div class="spray-top-row">
                <span class="spray-rank">#${idx + 1}</span>
                <div class="spray-top-info">
                  <div class="spray-top-name">#${it.batterNumber} ${it.batterName} <span class="spray-tag ${badgeCls}">${it.outcome}</span></div>
                  <div class="spray-top-meta">仰角 ${it.launchAngleDeg}° ・ 距離 ${it.carryDistance} m</div>
                </div>
                <div class="spray-top-ev"><strong>${it.exitVeloKmh}</strong><span>km/h</span></div>
              </div>
            `;
          }).join("");
        }
      };

      container.querySelectorAll(".spray-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          filterMode = btn.dataset.sf;
          container.querySelectorAll(".spray-pill").forEach((b) => b.classList.toggle("active", b === btn));
          this.audio.playUiClick(680);
          redraw();
        });
      });

      redraw();
    }

    _renderSprayChartCanvas(canvas, items) {
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const { getFenceDistanceAtAngle } = global.CPBLPhysics;
      const originX = w * 0.5;
      const originY = h - 16;
      const scale = 1.44; // px per meter (122m CF => ~176px vertical, entire diamond visible without scrolling)

      const toXY = (wx, wz) => ({
        x: originX + wx * scale,
        y: originY + wz * scale
      });

      // 1. Outfield grass sector following real stadium fence distances!
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      const segs = 40;
      for (let i = 0; i <= segs; i++) {
        const ang = -Math.PI / 4 + (i / segs) * (Math.PI / 2);
        const r = getFenceDistanceAtAngle(ang) * scale;
        ctx.lineTo(originX + Math.sin(ang) * r, originY - Math.cos(ang) * r);
      }
      ctx.closePath();
      const grad = ctx.createRadialGradient(originX, originY, 18, originX, originY, 128 * scale);
      grad.addColorStop(0, "#14532d");
      grad.addColorStop(0.6, "#166534");
      grad.addColorStop(1, "#0f3d21");
      ctx.fillStyle = grad;
      ctx.fill();

      // Subtle concentric distance arcs (60m / 90m)
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      [60, 90].forEach((dm) => {
        ctx.beginPath();
        ctx.arc(originX, originY, dm * scale, -Math.PI * 0.75, -Math.PI * 0.25);
        ctx.stroke();
      });
      ctx.restore();

      // 2. Yellow padded outfield fence arc
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const ang = -Math.PI / 4 + (i / segs) * (Math.PI / 2);
        const r = getFenceDistanceAtAngle(ang) * scale;
        const px = originX + Math.sin(ang) * r;
        const py = originY - Math.cos(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.restore();

      // 3. Infield dirt fan + inner grass diamond
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.arc(originX, originY, 41 * scale, -Math.PI * 0.75, -Math.PI * 0.25);
      ctx.closePath();
      ctx.fillStyle = "rgba(180, 118, 68, 0.45)";
      ctx.fill();

      const bDist = 27.43;
      const b1 = toXY(bDist * Math.SQRT1_2, -bDist * Math.SQRT1_2);
      const b2 = toXY(0, -bDist * Math.SQRT2);
      const b3 = toXY(-bDist * Math.SQRT1_2, -bDist * Math.SQRT1_2);
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.lineTo(b1.x, b1.y);
      ctx.lineTo(b2.x, b2.y);
      ctx.lineTo(b3.x, b3.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(22, 101, 52, 0.85)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Foul chalk lines
      const lfR = getFenceDistanceAtAngle(-Math.PI / 4) * scale;
      const rfR = getFenceDistanceAtAngle(Math.PI / 4) * scale;
      ctx.strokeStyle = "rgba(255,255,255,0.55)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.lineTo(originX - Math.SQRT1_2 * lfR, originY - Math.SQRT1_2 * lfR);
      ctx.moveTo(originX, originY);
      ctx.lineTo(originX + Math.SQRT1_2 * rfR, originY - Math.SQRT1_2 * rfR);
      ctx.stroke();

      // Bases & mound
      ctx.fillStyle = "#ffffff";
      [b1, b2, b3, { x: originX, y: originY }].forEach((pt) => {
        ctx.fillRect(pt.x - 2.6, pt.y - 2.6, 5.2, 5.2);
      });
      const mound = toXY(0, -18.44);
      ctx.beginPath();
      ctx.arc(mound.x, mound.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(217, 165, 114, 0.9)";
      ctx.fill();

      // Distance labels
      ctx.fillStyle = "rgba(250, 204, 21, 0.82)";
      ctx.font = "700 9.5px 'Bahnschrift', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("122m", originX, originY - getFenceDistanceAtAngle(0) * scale - 6);
      ctx.fillText("99m", originX - Math.SQRT1_2 * lfR - 10, originY - Math.SQRT1_2 * lfR - 2);
      ctx.fillText("99m", originX + Math.SQRT1_2 * rfR + 10, originY - Math.SQRT1_2 * rfR - 2);
      ctx.restore();

      // 4. Plot batted ball arcs & landing dots (outs first, hits/HR on top!)
      const sorted = [...items].sort((a, b) => (a.isHR ? 2 : a.isHit ? 1 : 0) - (b.isHR ? 2 : b.isHit ? 1 : 0));
      sorted.forEach((it) => {
        const pt = toXY(it.landingX, it.landingZ);
        const cx = Math.max(8, Math.min(w - 8, pt.x));
        const cy = Math.max(10, Math.min(h - 10, pt.y));
        const color = it.isHR
          ? "#fbbf24"
          : (it.outcome === "2B" || it.outcome === "3B")
            ? "#34d399"
            : it.isHit
              ? "#60a5fa"
              : "rgba(148, 163, 184, 0.58)";

        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = it.isHR ? 0.82 : it.isHit ? 0.52 : 0.25;
        ctx.lineWidth = it.isHR ? 2.1 : it.isHit ? 1.4 : 1.0;
        if (!it.isHit) ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(originX, originY);
        const midX = (originX + cx) * 0.5;
        const midY = (originY + cy) * 0.5 - (it.isHR ? 16 : 8);
        ctx.quadraticCurveTo(midX, midY, cx, cy);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 1.2;
        if (it.isHR) {
          ctx.shadowColor = "#fbbf24";
          ctx.shadowBlur = 10;
        }
        ctx.beginPath();
        ctx.arc(cx, cy, it.isHR ? 5.2 : it.isHit ? 4.0 : 3.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      });

      if (items.length === 0) {
        ctx.fillStyle = "rgba(148, 163, 184, 0.72)";
        ctx.font = "700 12px 'Noto Sans TC', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("尚無場內擊球紀錄", originX, originY - 86);
      }
    }

    /* ================= Roster & JSON Studio Modal ================= */
    _bindRosterModalEvents() {
      this.el.btnOpenRoster.addEventListener("click", () => {
        this.audio.playUiClick(640);
        this.draftRosters = this._clone(this.rosters);
        this._renderRosterEditor();
        this.el.rosterModal.classList.remove("hidden");
      });

      this.el.btnCloseRoster.addEventListener("click", () => {
        this.el.rosterModal.classList.add("hidden");
      });

      // Tabs: Visual vs Raw JSON
      this.el.rosterModal.querySelectorAll(".tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tab = btn.dataset.tab;
          this.el.rosterModal.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
          this.el.tabVisual.classList.toggle("hidden", tab !== "visual");
          this.el.tabJson.classList.toggle("hidden", tab !== "json");
          if (tab === "json") {
            this.el.jsonTextarea.value = JSON.stringify(this.draftRosters, null, 2);
            this._validateJsonDraft();
          } else {
            this._renderRosterEditor();
          }
        });
      });

      this.el.jsonTextarea.addEventListener("input", () => this._validateJsonDraft());

      // Import external JSON file
      this.el.inputImportJson.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const parsed = JSON.parse(String(reader.result));
            if (!parsed.teams || !Array.isArray(parsed.teams) || parsed.teams.length < 2) {
              throw new Error("JSON 必須包含至少 2 支球隊的 teams 陣列");
            }
            this.draftRosters = parsed;
            this.rosterEditorTeamIdx = 0;
            this.el.jsonTextarea.value = JSON.stringify(parsed, null, 2);
            this._renderRosterEditor();
            this._setJsonStatus("成功匯入 JSON 檔案！點擊「套用並儲存名單」即可生效。", false);
          } catch (err) {
            this._setJsonStatus(`匯入失敗：${err.message}`, true);
          }
        };
        reader.readAsText(file, "utf-8");
        e.target.value = "";
      });

      // Export current rosters to cpbl_rosters.json
      this.el.btnExportJson.addEventListener("click", () => {
        const blob = new Blob([JSON.stringify(this.draftRosters, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "cpbl_rosters.json";
        a.click();
        URL.revokeObjectURL(url);
        this.audio.playUiClick(780);
      });

      // Reset to built-in default CPBL 6-team roster
      this.el.btnResetRoster.addEventListener("click", () => {
        this.draftRosters = this._clone(global.CPBL_DEFAULT_ROSTERS);
        this.rosterEditorTeamIdx = 0;
        this.el.jsonTextarea.value = JSON.stringify(this.draftRosters, null, 2);
        this._renderRosterEditor();
        this._setJsonStatus("已還原為預設中職六隊名單，請點擊「套用並儲存名單」。", false);
      });

      // Save & apply
      this.el.btnSaveRoster.addEventListener("click", () => {
        if (!this.el.tabJson.classList.contains("hidden")) {
          if (!this._validateJsonDraft()) return;
        }
        const saved = this._clone(this.draftRosters);
        saved.userEdited = true;
        this._saveRosters(saved);
        this.audio.playUiClick(880);
        this.el.rosterModal.classList.add("hidden");
      });
    }

    _setJsonStatus(msg, isError) {
      this.el.jsonStatus.textContent = msg;
      this.el.jsonStatus.classList.toggle("error", !!isError);
    }

    _validateJsonDraft() {
      try {
        const parsed = JSON.parse(this.el.jsonTextarea.value);
        if (!parsed.teams || !Array.isArray(parsed.teams) || parsed.teams.length < 2) {
          throw new Error("需要包含 teams 陣列（至少 2 支球隊）");
        }
        this.draftRosters = parsed;
        this._setJsonStatus(`狀態：JSON 格式正確（共 ${parsed.teams.length} 支球隊）`, false);
        return true;
      } catch (err) {
        this._setJsonStatus(`格式錯誤：${err.message}`, true);
        return false;
      }
    }

    _renderRosterEditor() {
      const bar = this.el.rosterTeamBar;
      bar.innerHTML = "";
      this.draftRosters.teams.forEach((t, idx) => {
        const btn = document.createElement("button");
        btn.className = "env-pill" + (idx === this.rosterEditorTeamIdx ? " active" : "");
        btn.textContent = t.name;
        btn.addEventListener("click", () => {
          this.rosterEditorTeamIdx = idx;
          this._renderRosterEditor();
        });
        bar.appendChild(btn);
      });

      const team = this.draftRosters.teams[this.rosterEditorTeamIdx] || this.draftRosters.teams[0];
      if (!team) return;

      // Pitchers quick edit list
      this.el.rosterPitchersList.innerHTML = "";
      team.pitchers.forEach((p) => {
        const row = document.createElement("div");
        row.className = "roster-item";
        row.innerHTML = `
          <div class="roster-item-top">
            <span style="color:#38bdf8">${p.role}</span>
            <span>${p.throws === "L" ? "左投" : "右投"}</span>
            <span style="margin-left:auto;color:#fbbf24">OVR ${p.ovr}</span>
          </div>
          <div class="roster-inputs">
            <label>姓名<input class="name-input" data-k="name" value="${p.name}"></label>
            <label>背號<input type="number" data-k="number" value="${p.number}"></label>
            <label>球速<input type="number" data-k="velocity" value="${p.velocity}"></label>
            <label>控球<input type="number" data-k="control" value="${p.control}"></label>
            <label>變化<input type="number" data-k="movement" value="${p.movement}"></label>
          </div>
        `;
        row.querySelectorAll("input").forEach((inp) => {
          inp.addEventListener("change", () => {
            const k = inp.dataset.k;
            p[k] = k === "name" ? inp.value.trim() || p.name : Number(inp.value) || p[k];
            p.ovr = Math.round((p.control + p.movement + Math.min(99, (p.velocity - 115) * 2.2)) / 3);
          });
        });
        this.el.rosterPitchersList.appendChild(row);
      });

      // Batters quick edit list
      this.el.rosterBattersList.innerHTML = "";
      team.batters.forEach((b, i) => {
        const row = document.createElement("div");
        row.className = "roster-item";
        row.innerHTML = `
          <div class="roster-item-top">
            <span style="color:#fbbf24">第 ${i + 1} 棒 (${b.pos})</span>
            <span>${b.bats === "L" ? "左打" : "右打"}</span>
            <span style="margin-left:auto;color:#fbbf24">OVR ${b.ovr}</span>
          </div>
          <div class="roster-inputs">
            <label>姓名<input class="name-input" data-k="name" value="${b.name}"></label>
            <label>背號<input type="number" data-k="number" value="${b.number}"></label>
            <label>巧打<input type="number" data-k="contact" value="${b.contact}"></label>
            <label>力量<input type="number" data-k="power" value="${b.power}"></label>
            <label>速度<input type="number" data-k="speed" value="${b.speed}"></label>
          </div>
        `;
        row.querySelectorAll("input").forEach((inp) => {
          inp.addEventListener("change", () => {
            const k = inp.dataset.k;
            b[k] = k === "name" ? inp.value.trim() || b.name : Number(inp.value) || b[k];
            b.ovr = Math.round((b.contact + b.power + b.eye + b.speed) / 4);
          });
        });
        this.el.rosterBattersList.appendChild(row);
      });
    }
  }

  global.CPBLUIController = UIController;
})(window);
