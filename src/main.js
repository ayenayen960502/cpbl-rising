// Main entry bootstrap & 60fps Game Loop for CPBL RISING
(function (global) {
  function boot() {
    if (typeof THREE === "undefined") {
      document.body.innerHTML = `
        <div style="padding:32px;color:#fff;font-family:sans-serif;max-width:560px;margin:40px auto;background:#0f172a;border-radius:16px;border:1px solid #334155">
          <h2 style="color:#fbbf24;margin-bottom:10px">無法載入 Three.js 3D 引擎</h2>
          <p style="line-height:1.6;color:#cbd5e1">請確認網路連線正常（本原型透過 jsDelivr / unpkg CDN 載入 Three.js 0.149.0），重新整理頁面即可啟動。</p>
        </div>
      `;
      return;
    }

    const canvas3dContainer = document.getElementById("canvas-3d-container");
    const vfxCanvas = document.getElementById("vfx-overlay-canvas");
    const stageFrame = document.getElementById("stage-frame");

    const stadium = new global.CPBLStadium3D(canvas3dContainer);
    const vfx = new global.CPBLEffects.UIVFXLayer(vfxCanvas, stageFrame);
    const audio = global.CPBLAudio;

    const ui = new global.CPBLUIController({ stadium, vfx, audio });
    const cardSystem = new global.CPBLCardSystem.CardSystem(() => ui.rosters);
    const cardUI = new global.CPBLCardStudioUI({
      cardSystem,
      audio,
      vfx,
      onProfileChanged: () => ui._renderLobbyTeams(),
      onLaunchMyTeam: () => ui.launchWithMyTeam()
    });
    ui.attachCardSystem(cardSystem, cardUI);

    const engine = new global.CPBLGameEngine(stadium, vfx, audio, {
      onUIUpdate: () => ui.updateHUD(),
      onPitchPlanUpdate: () => ui.updatePitchPlanOverlay(),
      onTimingRingUpdate: (progress, spot, mode) => ui.updateTimingRing(progress, spot, mode),
      onSwingFeedback: (result) => ui.showSwingFeedback(result),
      onAbsStart: (rev) => ui.startAbsOverlay(rev),
      onAbsFrame: (rev) => ui.renderAbsReplayFrame(rev),
      onAbsEnd: () => ui.endAbsOverlay(),
      onAbsCountdown: (t) => ui.updateAbsCountdown(t),
      onKReplayStart: (kr) => ui.startKReplayOverlay(kr),
      onKReplayUpdate: (kr, p, flash) => ui.updateKReplayOverlay(kr, p, flash),
      onKReplayEnd: () => ui.endKReplayOverlay(),
      onHrReplayStart: (hr) => ui.startHrReplayOverlay(hr),
      onHrReplayUpdate: (hr, p, flash) => ui.updateHrReplayOverlay(hr, p, flash),
      onHrReplayEnd: () => ui.endHrReplayOverlay(),
      onStealReplayStart: (sr) => ui.startStealReplayOverlay(sr),
      onStealReplayUpdate: (sr, p, flash) => ui.updateStealReplayOverlay(sr, p, flash),
      onStealReplayEnd: () => ui.endStealReplayOverlay(),
      onWebGemReplayStart: (wg) => ui.startWebGemReplayOverlay(wg),
      onWebGemReplayUpdate: (wg, p, flash) => ui.updateWebGemReplayOverlay(wg, p, flash),
      onWebGemReplayEnd: () => ui.endWebGemReplayOverlay(),
      onSkillActivated: (side, skill) => ui.showSkillActivation(side, skill),
      flashContactPoint: (plateNorm, isBat) => ui.flashContactPoint(plateNorm, isBat),
      showTelemetry: (pName, velo, verdict, cls) => ui.showTelemetry(pName, velo, verdict, cls),
      showCallout: (sub, main, tel, cls, dur) => ui.showCallout(sub, main, tel, cls, dur),
      onGameOver: (summary) => ui.showGameOver(summary)
    });

    ui.attachEngine(engine);

    // Paint initial lobby stadium with default teams
    const defaultAway = ui.rosters.teams[0];
    const defaultHome = ui.rosters.teams[1];
    stadium.updateStadiumBranding(defaultHome, defaultAway);
    stadium.updateScoreboardCanvas({
      awayTeam: defaultAway,
      homeTeam: defaultHome,
      awayScore: 0,
      homeScore: 0,
      inning: 1,
      isTop: true,
      batterName: "CPBL 2026 開幕戰"
    });
    stadium.setCameraMode("lobby");

    // Responsive resize observer
    window.addEventListener("resize", () => {
      stadium.resize();
      vfx.resize();
      ui.updatePitchPlanOverlay();
    });

    // Main animation loop with Hit-Stop support
    let lastTime = performance.now();
    function tick(now) {
      requestAnimationFrame(tick);
      const rawDt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      // Hit-Stop micro freeze on PERFECT / HOME RUN contact!
      let simDt = rawDt;
      if (vfx.hitStopTimer > 0) {
        vfx.hitStopTimer = Math.max(0, vfx.hitStopTimer - rawDt);
        simDt = rawDt * 0.12;
      }

      try {
        ui.updatePerFrame(rawDt);
        if (!ui.isModalPaused()) {
          engine.update(simDt);
        }
        stadium.update(simDt);
        vfx.update(rawDt, now / 1000);
      } catch (err) {
        console.error("[CPBL RISING] Frame error:", err);
      }
    }

    requestAnimationFrame(tick);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})(window);
