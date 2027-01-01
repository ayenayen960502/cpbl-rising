// Three.js 3D Stadium, Articulated CPBL Players, Broadcast Cameras & Fireworks
(function (global) {
  const { getFenceDistanceAtAngle, clampInsideOutfieldWall, DEFENSE_SHIFT_PRESETS, getBatterStyleInfo, getPitcherStyleInfo, clamp } = global.CPBLPhysics;

  class Stadium3D {
    constructor(container) {
      this.container = container;
      this.atmosphere = "night"; // "night" | "day" | "dome"
      this.cameraMode = "lobby"; // "lobby" | "batting" | "pitching" | "follow" | "homerun"
      this.camPosTarget = new THREE.Vector3(0, 14, 34);
      this.camLookTarget = new THREE.Vector3(0, 2, -26);
      this.camLookCurrent = new THREE.Vector3(0, 2, -26);

      this.time = 0;
      this.crowdExcitement = 0;
      this.fireworks = [];
      this.dirtPuffs = [];
      this.waterDrops = [];
      this.wallImpactEffects = [];
      this.walkOffAnim = null;
      this.trailPoints = [];

      // Player animation states & signature style profiles
      this.pitcherStyle = { delivery: "overhand", deliveryLabel: "高壓正投" };
      this.batterStyle = { stance: "classic", stanceLabel: "標準立姿", batFinish: "maple" };
      this.pitchAnim = { active: false, t: 0, duration: 0.72, throws: "R", delivery: "overhand" };
      this.strikeoutAnim = { active: false, t: 0, duration: 1.95, throws: "R", style: "fist_pump", isClutch: false, ringFired: false };
      this.kReplayCamInfo = { throws: "R", bats: "R" };
      this.hrReplayCamInfo = { throws: "R", bats: "R" };
      this.stealReplayCamInfo = { targetBaseKey: "2B", isSafe: true, isStealHome: false };
      this.webGemReplayCamInfo = { targetBaseKey: "HOME", isWallPlay: false, isDive: false };
      this.defenseShift = "normal";
      this.defenseShiftAnim = null;
      this.swingAnim = { active: false, t: 0, duration: 0.42, bats: "R", power: false, hrCelebrate: false, bunt: false };
      this.batterBuntMode = false;
      this.fielderThrowAnim = { active: false, rig: null, t: 0, duration: 0.42 };
      this.unassistedRunAnim = { active: false, rig: null, startPos: null, endPos: null, t: 0, duration: 0.5 };
      this.coverRunAnim = { active: false, rig: null, startPos: null, endPos: null, facePos: null, t: 0, duration: 0.4 };
      this.fieldingScoopAnim = { active: false, rig: null, style: "routine", t: 0, duration: 0.3, faceBallYaw: 0, faceTargetYaw: 0, diveSign: 1, basePos: null, endPos: null, ballStart: null, jumpHeight: 0 };
      this.infieldDiveMissAnim = { active: false, rig: null, startPos: null, endPos: null, faceYaw: 0, diveSign: 1, t: 0, duration: 0.62 };
      this.baseRunStates = []; // Active animated runners on the basepaths
      this.ballActive = false;
      this.ballPosition = new THREE.Vector3(0, 1.85, -17.2);
      this.fielderTarget = null;
      this.activeFielderIdx = -1;
      this.activeFielderRole = null; // 0..6 OR "C" (catcher chasing foul pop-up / short bunt!)
      this.fielderRunSpeed = 15.5;
      this.fielderGroundMode = false;
      this.fielderPlayStyle = null;
      this.fielderDirtTimer = 0;
      this.preCoverPitcher1B = false;
      this.secondaryFielderTargets = []; // Backup outfielders + proactive cut-off relay & base-cover infielders
      this.fielderRosterInfo = []; // Active defensive roster metadata indexed 0..6 (1B..RF)
      this.flyLandingRingState = { active: false, totalTime: 1.5, elapsed: 0, isWebGem: false };
      // Reusable GPU jersey material & texture caches (prevents WebGL texture memory leaks across innings!)
      this.jerseyMaterialCache = new Map();
      this.jerseySideMatCache = new Map();

      this._initRenderer();
      this._initLights();
      this._buildField();
      this._buildStadiumStructure();
      this._buildScoreboard();
      this._buildDomeRoof();
      this._buildCharacters();
      this._buildBallAndTrail();
      this._buildStrikeZone3D();
      this.setAtmosphere("night");
    }

    _initRenderer() {
      this.scene = new THREE.Scene();
      this.scene.fog = new THREE.FogExp2(0x0b162a, 0.0028);

      const rect = this.container.getBoundingClientRect();
      this.camera = new THREE.PerspectiveCamera(40, Math.max(1, rect.width) / Math.max(1, rect.height), 0.2, 520);
      this.camera.position.copy(this.camPosTarget);

      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.15;

      this.container.innerHTML = "";
      this.container.appendChild(this.renderer.domElement);
    }

    resize() {
      const rect = this.container.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    }

    _initLights() {
      this.hemiLight = new THREE.HemisphereLight(0xa5d8ff, 0x1e3a28, 0.72);
      this.scene.add(this.hemiLight);

      this.mainLight = new THREE.DirectionalLight(0xfff5e4, 1.35);
      this.mainLight.position.set(28, 52, 22);
      this.mainLight.castShadow = true;
      this.mainLight.shadow.mapSize.width = 2048;
      this.mainLight.shadow.mapSize.height = 2048;
      this.mainLight.shadow.camera.near = 5;
      this.mainLight.shadow.camera.far = 160;
      const d = 48;
      this.mainLight.shadow.camera.left = -d;
      this.mainLight.shadow.camera.right = d;
      this.mainLight.shadow.camera.top = d;
      this.mainLight.shadow.camera.bottom = -d;
      this.mainLight.shadow.bias = -0.0005;
      this.scene.add(this.mainLight);

      this.rimLight = new THREE.DirectionalLight(0x60a5fa, 0.55);
      this.rimLight.position.set(-34, 34, -40);
      this.scene.add(this.rimLight);
    }

    _createGrassTexture() {
      const c = document.createElement("canvas");
      c.width = 1024;
      c.height = 1024;
      const ctx = c.getContext("2d");

      // Mowed baseball outfield stripes
      const stripes = 24;
      const stripeW = c.width / stripes;
      for (let i = 0; i < stripes; i++) {
        ctx.fillStyle = i % 2 === 0 ? "#1f6e38" : "#267f41";
        ctx.fillRect(i * stripeW, 0, stripeW, c.height);
      }
      // Cross-mow subtle bands
      ctx.globalAlpha = 0.14;
      for (let j = 0; j < stripes; j++) {
        ctx.fillStyle = j % 2 === 0 ? "#14532d" : "#4ade80";
        ctx.fillRect(0, j * stripeW, c.width, stripeW);
      }
      ctx.globalAlpha = 1;

      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(3, 3);
      return tex;
    }

    _createDirtTexture() {
      const c = document.createElement("canvas");
      c.width = 512;
      c.height = 512;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#a36841";
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 6000; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? "rgba(196,138,94,0.22)" : "rgba(92,53,30,0.22)";
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 3);
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(4, 4);
      return tex;
    }

    _createBleacherTexture() {
      const c = document.createElement("canvas");
      c.width = 512;
      c.height = 128;
      const ctx = c.getContext("2d");
      // Concrete deck base
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(0, 0, 512, 128);
      // Riser shadow strip
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, 512, 26);
      // Individual molded stadium seats along the bench row
      const seatCount = 16;
      const sw = 512 / seatCount;
      for (let i = 0; i < seatCount; i++) {
        const sx = i * sw + 3;
        ctx.fillStyle = i % 2 === 0 ? "#1d4ed8" : "#1e40af";
        ctx.fillRect(sx, 34, sw - 6, 62);
        // Seat backrest highlight
        ctx.fillStyle = "rgba(147, 197, 253, 0.25)";
        ctx.fillRect(sx + 2, 36, sw - 10, 12);
        // Armrest divider
        ctx.fillStyle = "#0b1324";
        ctx.fillRect(i * sw, 32, 3, 66);
      }
      // Front walkway safety edge line
      ctx.fillStyle = "rgba(251, 191, 36, 0.35)";
      ctx.fillRect(0, 118, 512, 10);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(6, 1);
      return tex;
    }

    _createBackstopNetTexture() {
      const c = document.createElement("canvas");
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext("2d");
      ctx.clearRect(0, 0, 128, 128);
      ctx.strokeStyle = "rgba(203, 213, 225, 0.42)";
      ctx.lineWidth = 2;
      for (let i = 0; i <= 128; i += 16) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 128); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(128, i); ctx.stroke();
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(22, 6);
      return tex;
    }

    _buildField() {
      const grassTex = this._createGrassTexture();
      const dirtTex = this._createDirtTexture();

      // Outfield turf
      const fieldGeo = new THREE.CircleGeometry(155, 72);
      const fieldMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.92, metalness: 0.02 });
      const fieldMesh = new THREE.Mesh(fieldGeo, fieldMat);
      fieldMesh.rotation.x = -Math.PI / 2;
      fieldMesh.position.set(0, 0, -45);
      fieldMesh.receiveShadow = true;
      this.scene.add(fieldMesh);

      // Warning track brown dirt band along outfield fence
      const wtPoints = [];
      for (let i = 0; i <= 40; i++) {
        const angle = -Math.PI / 4 + (Math.PI / 2) * (i / 40);
        const r = getFenceDistanceAtAngle(angle);
        wtPoints.push({ angle, r });
      }
      const wtShape = new THREE.Shape();
      wtPoints.forEach((pt, idx) => {
        const x = Math.sin(pt.angle) * (pt.r + 2);
        const y = Math.cos(pt.angle) * (pt.r + 2);
        if (idx === 0) wtShape.moveTo(x, y);
        else wtShape.lineTo(x, y);
      });
      for (let i = wtPoints.length - 1; i >= 0; i--) {
        const pt = wtPoints[i];
        wtShape.lineTo(Math.sin(pt.angle) * (pt.r - 5.2), Math.cos(pt.angle) * (pt.r - 5.2));
      }
      wtShape.closePath();
      const wtGeo = new THREE.ShapeGeometry(wtShape);
      const dirtMat = new THREE.MeshStandardMaterial({ map: dirtTex, roughness: 0.95 });
      const wtMesh = new THREE.Mesh(wtGeo, dirtMat);
      wtMesh.rotation.x = -Math.PI / 2;
      wtMesh.position.y = 0.012;
      wtMesh.receiveShadow = true;
      this.scene.add(wtMesh);

      // Infield dirt arc
      const infieldDirtGeo = new THREE.CircleGeometry(29.5, 48);
      const infieldDirt = new THREE.Mesh(infieldDirtGeo, dirtMat);
      infieldDirt.rotation.x = -Math.PI / 2;
      infieldDirt.position.set(0, 0.016, -19.2);
      infieldDirt.receiveShadow = true;
      this.scene.add(infieldDirt);

      // Inner infield diamond grass cutout
      const innerDiamond = new THREE.Mesh(new THREE.PlaneGeometry(23.2, 23.2), fieldMat);
      innerDiamond.rotation.x = -Math.PI / 2;
      innerDiamond.rotation.z = Math.PI / 4;
      innerDiamond.position.set(0, 0.022, -19.4);
      innerDiamond.receiveShadow = true;
      this.scene.add(innerDiamond);

      // Home plate dirt circle
      const homeDirt = new THREE.Mesh(new THREE.CircleGeometry(4.4, 32), dirtMat);
      homeDirt.rotation.x = -Math.PI / 2;
      homeDirt.position.set(0, 0.026, 0.2);
      homeDirt.receiveShadow = true;
      this.scene.add(homeDirt);

      // Pitcher's mound
      const moundGeo = new THREE.CylinderGeometry(1.1, 2.75, 0.28, 32);
      const mound = new THREE.Mesh(moundGeo, dirtMat);
      mound.position.set(0, 0.14, -18.44);
      mound.receiveShadow = true;
      this.scene.add(mound);

      // Pitching rubber
      const rubber = new THREE.Mesh(new THREE.BoxGeometry(0.61, 0.04, 0.15), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
      rubber.position.set(0, 0.29, -18.44);
      this.scene.add(rubber);

      // Crisp chalk foul lines
      const chalkMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
      [-1, 1].forEach((side) => {
        const len = 102;
        const line = new THREE.Mesh(new THREE.PlaneGeometry(0.14, len), chalkMat);
        line.rotation.x = -Math.PI / 2;
        line.rotation.z = -side * (Math.PI / 4);
        line.position.set(side * (len / 2) * Math.SQRT1_2, 0.032, -(len / 2) * Math.SQRT1_2);
        this.scene.add(line);
      });

      // Home plate pentagon + batter's boxes
      const plateShape = new THREE.Shape();
      plateShape.moveTo(-0.216, 0.216);
      plateShape.lineTo(0.216, 0.216);
      plateShape.lineTo(0.216, 0);
      plateShape.lineTo(0, -0.216);
      plateShape.lineTo(-0.216, 0);
      plateShape.closePath();
      const homePlate = new THREE.Mesh(new THREE.ShapeGeometry(plateShape), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }));
      homePlate.rotation.x = -Math.PI / 2;
      homePlate.position.set(0, 0.035, 0);
      this.scene.add(homePlate);

      // Batter boxes
      [-0.85, 0.85].forEach((bx) => {
        const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.15, 0.01, 1.85));
        const boxLine = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xf8fafc }));
        boxLine.position.set(bx, 0.038, 0.05);
        this.scene.add(boxLine);
      });

      // 1B, 2B, 3B white bases
      const baseGeo = new THREE.BoxGeometry(0.45, 0.08, 0.45);
      const baseMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
      const baseCoords = [
        { x: 19.4, z: -19.4 },
        { x: 0, z: -38.79 },
        { x: -19.4, z: -19.4 }
      ];
      baseCoords.forEach((b) => {
        const mesh = new THREE.Mesh(baseGeo, baseMat);
        mesh.rotation.y = Math.PI / 4;
        mesh.position.set(b.x, 0.05, b.z);
        mesh.castShadow = true;
        this.scene.add(mesh);
      });
    }

    _buildStadiumStructure() {
      // Outfield padded wall segments with seamless panoramic multi-panel billboard (LF -> CF -> RF)
      this.wallBannerCanvas = document.createElement("canvas");
      this.wallBannerCanvas.width = 2048;
      this.wallBannerCanvas.height = 192;
      this.wallBannerTex = new THREE.CanvasTexture(this.wallBannerCanvas);
      this.wallBannerTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

      const wallBodyMat = new THREE.MeshStandardMaterial({ color: 0x0b1628, roughness: 0.78 });
      const wallFaceMat = new THREE.MeshStandardMaterial({ map: this.wallBannerTex, roughness: 0.58 });
      const topRailMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

      const segs = 36;
      for (let i = 0; i < segs; i++) {
        const a0 = -Math.PI / 4 + (Math.PI / 2) * (i / segs);
        const a1 = -Math.PI / 4 + (Math.PI / 2) * ((i + 1) / segs);
        const r0 = getFenceDistanceAtAngle(a0);
        const r1 = getFenceDistanceAtAngle(a1);
        const x0 = Math.sin(a0) * r0;
        const z0 = -Math.cos(a0) * r0;
        const x1 = Math.sin(a1) * r1;
        const z1 = -Math.cos(a1) * r1;

        const dx = x1 - x0;
        const dz = z1 - z0;
        const segLen = Math.hypot(dx, dz) + 0.14;
        const rotY = -Math.atan2(dz, dx);
        const mx = (x0 + x1) / 2;
        const mz = (z0 + z1) / 2;

        const wall = new THREE.Mesh(new THREE.BoxGeometry(segLen, 3.2, 0.55), wallBodyMat);
        wall.position.set(mx, 1.6, mz);
        wall.rotation.y = rotY;
        wall.receiveShadow = true;
        this.scene.add(wall);

        // Front padded billboard plane mapped cleanly to its continuous panoramic UV slice (zero squishing!)
        const faceGeo = new THREE.PlaneGeometry(segLen, 3.08);
        const uv = faceGeo.attributes.uv;
        const u0 = i / segs;
        const u1 = (i + 1) / segs;
        uv.setXY(0, u0, 1);
        uv.setXY(1, u1, 1);
        uv.setXY(2, u0, 0);
        uv.setXY(3, u1, 0);
        const face = new THREE.Mesh(faceGeo, wallFaceMat);
        const nx = Math.sin(rotY);
        const nz = Math.cos(rotY);
        face.position.set(mx + nx * 0.29, 1.6, mz + nz * 0.29);
        face.rotation.y = rotY;
        face.receiveShadow = true;
        this.scene.add(face);

        const rail = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.22, 0.66), topRailMat);
        rail.position.set(mx, 3.25, mz);
        rail.rotation.y = rotY;
        this.scene.add(rail);
      }

      // Towering Yellow Foul Poles
      const poleMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0x713f12, emissiveIntensity: 0.25, roughness: 0.35 });
      [-1, 1].forEach((side) => {
        const r = getFenceDistanceAtAngle(side * (Math.PI / 4));
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 15, 12), poleMat);
        pole.position.set(side * Math.sin(Math.PI / 4) * r, 7.5, -Math.cos(Math.PI / 4) * r);
        this.scene.add(pole);
      });

      // ==================== REALISTIC STEPPED STADIUM GRANDSTANDS (OUTFIELD + 1B/3B + HOME PLATE!) ====================
      const seatTex = this._createBleacherTexture();
      const seatDeckMat = new THREE.MeshStandardMaterial({ map: seatTex, roughness: 0.78 });
      const concreteMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.88 });
      const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, metalness: 0.45 });
      const aisleMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.82 });
      const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.6, roughness: 0.35 });
      const roofMat = new THREE.MeshStandardMaterial({ color: 0x162236, roughness: 0.72, metalness: 0.25 });

      const fanSeats = []; // Collect real seated positions { x, y, z, rotY, phase } across all grandstands!

      // --- 1. Outfield Stepped Bleachers (Lower Left/Right Decks flanking Batter's Eye + Upper Deck) ---
      const addOutfieldTierBand = (rStart, yStart, rows, rStep, yStep, aMin, aMax, aisleEveryRad, fanDensity) => {
        const arcLen = aMax - aMin;
        // Solid concrete front fascia wall supporting the deck
        const fasciaH = Math.max(2.6, yStart);
        const fascia = new THREE.Mesh(
          new THREE.CylinderGeometry(rStart - 0.6, rStart - 0.6, fasciaH, 32, 1, true, Math.PI + aMin, arcLen),
          concreteMat
        );
        fascia.material.side = THREE.DoubleSide;
        fascia.position.set(0, fasciaH * 0.5, -10);
        this.scene.add(fascia);

        // Front metallic safety rail
        const topRail = new THREE.Mesh(
          new THREE.CylinderGeometry(rStart - 0.55, rStart - 0.55, 0.22, 32, 1, true, Math.PI + aMin, arcLen),
          railMat
        );
        topRail.material.side = THREE.DoubleSide;
        topRail.position.set(0, yStart + 0.75, -10);
        this.scene.add(topRail);

        for (let r = 0; r < rows; r++) {
          const rad = rStart + r * rStep;
          const y = yStart + r * yStep;
          // Stepped concrete riser + molded seat terrace
          const stepCyl = new THREE.Mesh(
            new THREE.CylinderGeometry(rad + rStep * 0.55, rad - rStep * 0.45, yStep + 0.12, 32, 1, true, Math.PI + aMin, arcLen),
            seatDeckMat
          );
          stepCyl.material.side = THREE.DoubleSide;
          stepCyl.position.set(0, y, -10);
          this.scene.add(stepCyl);

          // Place real seated fans cleanly ON this step (skipping vertical stairway aisles!)
          const stepsAround = Math.max(10, Math.floor((arcLen * rad) / 2.35));
          for (let s = 0; s < stepsAround; s++) {
            const ang = aMin + ((s + 0.5) / stepsAround) * arcLen;
            const aisleMod = Math.abs(((ang - aMin) % aisleEveryRad) - aisleEveryRad * 0.5);
            if (aisleMod < 0.016) continue; // Keep stairway aisle visibly clear!
            if (Math.random() > fanDensity) continue;
            const jitter = (Math.random() - 0.5) * 0.004;
            const fx = Math.sin(ang + jitter) * rad;
            const fz = -Math.cos(ang + jitter) * rad - 10;
            fanSeats.push({ x: fx, y: y + 0.48, z: fz, rotY: -(ang + jitter), phase: Math.random() * Math.PI * 2 });
          }
        }

        // Back retaining wall behind top row
        const backRad = rStart + rows * rStep + 0.4;
        const backH = yStart + rows * yStep + 2.2;
        const backWall = new THREE.Mesh(
          new THREE.CylinderGeometry(backRad, backRad, backH, 32, 1, true, Math.PI + aMin, arcLen),
          darkSteelMat
        );
        backWall.material.side = THREE.DoubleSide;
        backWall.position.set(0, backH * 0.5, -10);
        this.scene.add(backWall);
      };

      // Left-Field & Right-Field Lower Outfield Bleachers (cleanly framing Center Field Batter's Eye!)
      addOutfieldTierBand(114.2, 3.6, 7, 1.38, 0.96, -Math.PI * 0.43, -0.115, 0.21, 0.72);
      addOutfieldTierBand(114.2, 3.6, 7, 1.38, 0.96, 0.115, Math.PI * 0.43, 0.21, 0.72);
      // Left-Field & Right-Field Upper Outfield Deck (cleanly flanking the giant Jumbotron!)
      addOutfieldTierBand(123.6, 13.0, 5, 1.48, 0.96, -Math.PI * 0.43, -0.185, 0.22, 0.62);
      addOutfieldTierBand(123.6, 13.0, 5, 1.48, 0.96, 0.185, Math.PI * 0.43, 0.22, 0.62);

      // --- 2. 1B & 3B Stepped Infield Side Grandstands + Recessed Team Dugouts (No more grey blocks!) ---
      [-1, 1].forEach((side) => {
        const g = new THREE.Group();
        g.position.set(side * 44, 0, -33);
        g.rotation.y = -side * (Math.PI / 4);
        this.scene.add(g);

        const standLen = 78;
        // Low sideline padded wall & yellow safety rail
        const lowWall = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.5, standLen), darkSteelMat);
        lowWall.position.set(0, 0.75, 0);
        g.add(lowWall);
        const lowRail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, standLen), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
        lowRail.position.set(0, 1.58, 0);
        g.add(lowRail);

        // Recessed Team Dugout (1B & 3B benches near Home Plate!)
        const dugoutRoof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.25, 18), roofMat);
        dugoutRoof.position.set(side * 1.4, 2.35, 18);
        g.add(dugoutRoof);
        const dugoutBack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.3, 18), darkSteelMat);
        dugoutBack.position.set(side * 2.8, 1.15, 18);
        g.add(dugoutBack);

        // 10 real 3D stepped seating rows climbing outward from the foul line!
        const sideRows = 10;
        const aisleZs = [-28, -14, 0, 14, 28];
        for (let r = 0; r < sideRows; r++) {
          const lx = side * (2.6 + r * 1.38);
          const ly = 1.65 + r * 0.78;
          const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.82, standLen), seatDeckMat);
          stepMesh.position.set(lx, ly - 0.38, 0);
          g.add(stepMesh);

          // Seated fans along this infield step (transform local coords to world!)
          for (let lz = -36; lz <= 36; lz += 1.65) {
            if (aisleZs.some((az) => Math.abs(lz - az) < 1.35)) continue;
            if (Math.random() > 0.74) continue;
            const worldPt = new THREE.Vector3(lx, ly + 0.38, lz + (Math.random() - 0.5) * 0.35);
            g.updateMatrixWorld(true);
            worldPt.applyMatrix4(g.matrixWorld);
            fanSeats.push({
              x: worldPt.x,
              y: worldPt.y,
              z: worldPt.z,
              rotY: g.rotation.y - side * (Math.PI / 2),
              phase: Math.random() * Math.PI * 2
            });
          }
        }

        // Illuminated concrete stairway aisles running up the infield stands
        aisleZs.forEach((az) => {
          const stair = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.45, 1.85), aisleMat);
          stair.position.set(side * 8.8, 5.2, az);
          stair.rotation.z = side * 0.52;
          g.add(stair);
        });

        // Back concourse wall + Overhead Infield Grandstand Canopy Roof
        const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.9, 13.5, standLen + 2), concreteMat);
        backWall.position.set(side * 16.4, 6.75, 0);
        g.add(backWall);

        const canopy = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.55, standLen + 2), roofMat);
        canopy.position.set(side * 11.4, 13.4, 0);
        canopy.rotation.z = side * 0.08;
        g.add(canopy);
      });

      // --- 3. Behind-Home-Plate Grandstand Complex (VIP Backstop LED + Safety Net + Stepped Seating + Press Box!) ---
      // Placed at z >= 16.2 so ALL infield cameras stay 100% unobstructed while filling the Pitching view beautifully!
      this.backstopLedCanvas = document.createElement("canvas");
      this.backstopLedCanvas.width = 1024;
      this.backstopLedCanvas.height = 128;
      this.backstopLedTex = new THREE.CanvasTexture(this.backstopLedCanvas);
      this.backstopLedTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

      const hpWall = new THREE.Mesh(new THREE.BoxGeometry(40, 1.85, 0.9), darkSteelMat);
      hpWall.position.set(0, 0.92, 16.2);
      this.scene.add(hpWall);

      // Front-facing LED Sponsor Strip behind Home Plate (faces -Z toward Pitching camera!)
      const hpLedFace = new THREE.Mesh(
        new THREE.PlaneGeometry(38.5, 1.55),
        new THREE.MeshBasicMaterial({ map: this.backstopLedTex })
      );
      hpLedFace.position.set(0, 0.96, 15.72);
      hpLedFace.rotation.y = Math.PI;
      this.scene.add(hpLedFace);

      // Translucent Protective Backstop Safety Net + Slender Support Poles
      const netMat = new THREE.MeshBasicMaterial({
        map: this._createBackstopNetTexture(),
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const backstopNet = new THREE.Mesh(new THREE.PlaneGeometry(39, 9.2), netMat);
      backstopNet.position.set(0, 6.4, 16.0);
      this.scene.add(backstopNet);
      [-19, -9.5, 0, 9.5, 19].forEach((px) => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 10.8, 8), darkSteelMat);
        post.position.set(px, 5.4, 16.05);
        this.scene.add(post);
      });

      // 10 Stepped Behind-Home-Plate Lower-Bowl VIP Rows (visible right behind the batter & umpire!)
      const hpAisles = [-16, -8, 0, 8, 16];
      for (let r = 0; r < 10; r++) {
        const rz = 17.3 + r * 1.25;
        const ry = 2.0 + r * 0.76;
        const rowW = 40 + r * 1.6;
        const rowMesh = new THREE.Mesh(new THREE.BoxGeometry(rowW, 0.8, 1.32), seatDeckMat);
        rowMesh.position.set(0, ry - 0.36, rz);
        this.scene.add(rowMesh);

        // Seated VIP cheering fans right behind Home Plate!
        const halfW = rowW * 0.47;
        for (let fx = -halfW; fx <= halfW; fx += 1.45) {
          if (hpAisles.some((ax) => Math.abs(fx - ax) < 1.15)) continue;
          if (Math.random() > 0.78) continue;
          fanSeats.push({
            x: fx + (Math.random() - 0.5) * 0.25,
            y: ry + 0.38,
            z: rz,
            rotY: Math.PI, // Facing -Z (toward Home Plate & Pitcher!)
            phase: Math.random() * Math.PI * 2
          });
        }
      }

      // Concrete Stairway Aisles up the Behind-Home-Plate Grandstands
      hpAisles.forEach((ax) => {
        const stair = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.45, 13.8), aisleMat);
        stair.position.set(ax, 5.65, 23.0);
        stair.rotation.x = -0.55;
        this.scene.add(stair);
      });

      // Upper VIP Deck + Illuminated Glass Broadcast Press Box & Luxury Suites behind Home Plate!
      const hpFascia = new THREE.Mesh(new THREE.BoxGeometry(58, 1.5, 1.2), concreteMat);
      hpFascia.position.set(0, 10.6, 28.8);
      this.scene.add(hpFascia);
      const hpFasciaLed = new THREE.Mesh(new THREE.BoxGeometry(56, 0.32, 0.2), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
      hpFasciaLed.position.set(0, 10.6, 28.15);
      this.scene.add(hpFasciaLed);

      for (let ur = 0; ur < 4; ur++) {
        const uz = 29.8 + ur * 1.3;
        const uy = 11.4 + ur * 0.8;
        const uRow = new THREE.Mesh(new THREE.BoxGeometry(58 + ur * 1.2, 0.82, 1.35), seatDeckMat);
        uRow.position.set(0, uy - 0.36, uz);
        this.scene.add(uRow);
        for (let fx = -26; fx <= 26; fx += 1.75) {
          if (hpAisles.some((ax) => Math.abs(fx - ax) < 1.15)) continue;
          if (Math.random() > 0.65) continue;
          fanSeats.push({ x: fx, y: uy + 0.38, z: uz, rotY: Math.PI, phase: Math.random() * Math.PI * 2 });
        }
      }

      // Broadcast Press Box & VIP Glass Suites glowing warmly above Home Plate
      const pressBox = new THREE.Mesh(new THREE.BoxGeometry(34, 3.2, 4.5), darkSteelMat);
      pressBox.position.set(0, 16.4, 35.8);
      this.scene.add(pressBox);
      const pressGlass = new THREE.Mesh(
        new THREE.PlaneGeometry(31.5, 2.0),
        new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true, opacity: 0.72 })
      );
      pressGlass.position.set(0, 16.4, 33.5);
      pressGlass.rotation.y = Math.PI;
      this.scene.add(pressGlass);

      // Grandstand Roof Canopy overhanging Home Plate upper deck
      const hpRoof = new THREE.Mesh(new THREE.BoxGeometry(66, 0.65, 14), roofMat);
      hpRoof.position.set(0, 18.6, 31.2);
      hpRoof.rotation.x = 0.08;
      this.scene.add(hpRoof);

      // --- 4. Instanced Seated Human-Silhouette Cheering Fans (Rounded Jersey Torsos + Heads — ZERO floating cubes!) ---
      this.crowdBaseData = fanSeats;
      this.crowdCount = fanSeats.length;

      const torsoGeo = new THREE.CylinderGeometry(0.24, 0.30, 0.68, 7);
      const headGeo = new THREE.SphereGeometry(0.18, 7, 6);
      const torsoMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      const headMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

      this.crowdMesh = new THREE.InstancedMesh(torsoGeo, torsoMat, this.crowdCount);
      this.crowdHeadMesh = new THREE.InstancedMesh(headGeo, headMat, this.crowdCount);

      const dummy = new THREE.Object3D();
      const headDummy = new THREE.Object3D();
      const color = new THREE.Color();
      const headColor = new THREE.Color();
      const palette = [0xf2c200, 0xf37021, 0x38bdf8, 0xf8fafc, 0xef4444, 0x10b981, 0x94a3b8];
      const skinAndCapPalette = [0xf1c29b, 0xe5b288, 0x1e293b, 0xf8fafc, 0xf1c29b, 0x0f172a];

      for (let i = 0; i < this.crowdCount; i++) {
        const seat = fanSeats[i];
        dummy.position.set(seat.x, seat.y, seat.z);
        dummy.rotation.set(0, seat.rotY, 0);
        dummy.updateMatrix();
        this.crowdMesh.setMatrixAt(i, dummy.matrix);
        color.setHex(palette[i % palette.length]);
        this.crowdMesh.setColorAt(i, color);

        headDummy.position.set(seat.x, seat.y + 0.48, seat.z);
        headDummy.rotation.set(0, seat.rotY, 0);
        headDummy.updateMatrix();
        this.crowdHeadMesh.setMatrixAt(i, headDummy.matrix);
        headColor.setHex(skinAndCapPalette[i % skinAndCapPalette.length]);
        this.crowdHeadMesh.setColorAt(i, headColor);
      }
      this.crowdMesh.instanceMatrix.needsUpdate = true;
      this.crowdHeadMesh.instanceMatrix.needsUpdate = true;
      if (this.crowdMesh.instanceColor) this.crowdMesh.instanceColor.needsUpdate = true;
      if (this.crowdHeadMesh.instanceColor) this.crowdHeadMesh.instanceColor.needsUpdate = true;
      this.scene.add(this.crowdMesh);
      this.scene.add(this.crowdHeadMesh);

      // 6 Stadium Light Towers (visible in Night & Day modes)
      this.lightTowerGroup = new THREE.Group();
      const towerPositions = [
        [-64, -22], [64, -22],
        [-88, -76], [88, -76],
        [-42, -124], [42, -124]
      ];
      const poleGrey = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.5, roughness: 0.4 });
      this.lightBankMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });

      towerPositions.forEach(([tx, tz]) => {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 1.1, 38, 10), poleGrey);
        mast.position.set(tx, 19, tz);
        this.lightTowerGroup.add(mast);

        const bank = new THREE.Mesh(new THREE.BoxGeometry(11, 5.2, 1.4), this.lightBankMat);
        bank.position.set(tx, 38.5, tz);
        bank.lookAt(0, 2, -25);
        this.lightTowerGroup.add(bank);
      });
      this.scene.add(this.lightTowerGroup);
    }

    _buildScoreboard() {
      const steelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.48, metalness: 0.55 });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.6 });
      const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

      // 1. Center-Field Batter's Eye (dark non-reflective wall right behind pitcher so white baseball pops crisply!)
      const battersEye = new THREE.Mesh(
        new THREE.BoxGeometry(28, 10.2, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x091612, roughness: 0.96, metalness: 0.02 })
      );
      battersEye.position.set(0, 5.1, -123.6);
      this.scene.add(battersEye);
      const beTrim = new THREE.Mesh(new THREE.BoxGeometry(28.4, 0.35, 1.55), trimMat);
      beTrim.position.set(0, 10.25, -123.6);
      this.scene.add(beTrim);

      // 2. Twin Steel Truss Support Towers grounding the giant Jumbotron cleanly into the outfield structure
      [-17.5, 17.5].forEach((px) => {
        const col = new THREE.Mesh(new THREE.BoxGeometry(1.9, 28, 2.2), steelMat);
        col.position.set(px, 14, -131.6);
        this.scene.add(col);
      });
      const lowerBeam = new THREE.Mesh(new THREE.BoxGeometry(44, 1.3, 2.3), trimMat);
      lowerBeam.position.set(0, 13.8, -131.1);
      this.scene.add(lowerBeam);

      // 3. Main Wide HD Center-Field Jumbotron Frame + Glowing Neon Rim Strips
      const mainFrame = new THREE.Mesh(new THREE.BoxGeometry(44.6, 19.2, 2.4), steelMat);
      mainFrame.position.set(0, 23.8, -131.2);
      this.scene.add(mainFrame);

      this.sbAccentMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const topLedEdge = new THREE.Mesh(new THREE.BoxGeometry(44.8, 0.36, 2.55), this.sbAccentMat);
      topLedEdge.position.set(0, 33.45, -131.0);
      this.scene.add(topLedEdge);
      const botLedEdge = new THREE.Mesh(new THREE.BoxGeometry(44.8, 0.32, 2.55), this.sbAccentMat);
      botLedEdge.position.set(0, 14.2, -131.0);
      this.scene.add(botLedEdge);

      this.sbCanvas = document.createElement("canvas");
      this.sbCanvas.width = 1280;
      this.sbCanvas.height = 520;
      this.sbTex = new THREE.CanvasTexture(this.sbCanvas);
      this.sbTex.anisotropy = maxAniso;
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(42.4, 17.2),
        new THREE.MeshBasicMaterial({ map: this.sbTex })
      );
      screen.position.set(0, 23.8, -129.92);
      this.scene.add(screen);

      // 4. Illuminated Stadium Crown Nameplate Arch atop the Jumbotron
      const crownFrame = new THREE.Mesh(new THREE.BoxGeometry(34, 3.6, 1.8), steelMat);
      crownFrame.position.set(0, 35.4, -131.0);
      this.scene.add(crownFrame);

      this.crownCanvas = document.createElement("canvas");
      this.crownCanvas.width = 1024;
      this.crownCanvas.height = 128;
      this.crownTex = new THREE.CanvasTexture(this.crownCanvas);
      this.crownTex.anisotropy = maxAniso;
      const crownFace = new THREE.Mesh(
        new THREE.PlaneGeometry(32.6, 3.0),
        new THREE.MeshBasicMaterial({ map: this.crownTex })
      );
      crownFace.position.set(0, 35.4, -130.05);
      this.scene.add(crownFace);

      // 5. Left Flanking Wing LED Board (Live Pitch Speed Radar + K-Meter!)
      const leftWingGroup = new THREE.Group();
      leftWingGroup.position.set(-33.8, 21.8, -125.6);
      leftWingGroup.rotation.y = 0.25;
      const lwFrame = new THREE.Mesh(new THREE.BoxGeometry(17.6, 11.4, 1.8), steelMat);
      leftWingGroup.add(lwFrame);
      const lwCol = new THREE.Mesh(new THREE.BoxGeometry(1.4, 16, 1.6), steelMat);
      lwCol.position.set(0, -11, -0.3);
      leftWingGroup.add(lwCol);
      const lwTrim = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.28, 1.95), this.sbAccentMat);
      lwTrim.position.set(0, 5.75, 0);
      leftWingGroup.add(lwTrim);

      this.leftWingCanvas = document.createElement("canvas");
      this.leftWingCanvas.width = 512;
      this.leftWingCanvas.height = 330;
      this.leftWingTex = new THREE.CanvasTexture(this.leftWingCanvas);
      this.leftWingTex.anisotropy = maxAniso;
      const lwScreen = new THREE.Mesh(
        new THREE.PlaneGeometry(16.4, 10.2),
        new THREE.MeshBasicMaterial({ map: this.leftWingTex })
      );
      lwScreen.position.set(0, 0, 0.96);
      leftWingGroup.add(lwScreen);
      this.scene.add(leftWingGroup);

      // 6. Right Flanking Wing LED Board (Home Team Cheering Spirit & Stadium Partner!)
      const rightWingGroup = new THREE.Group();
      rightWingGroup.position.set(33.8, 21.8, -125.6);
      rightWingGroup.rotation.y = -0.25;
      const rwFrame = new THREE.Mesh(new THREE.BoxGeometry(17.6, 11.4, 1.8), steelMat);
      rightWingGroup.add(rwFrame);
      const rwCol = new THREE.Mesh(new THREE.BoxGeometry(1.4, 16, 1.6), steelMat);
      rwCol.position.set(0, -11, -0.3);
      rightWingGroup.add(rwCol);
      const rwTrim = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.28, 1.95), this.sbAccentMat);
      rwTrim.position.set(0, 5.75, 0);
      rightWingGroup.add(rwTrim);

      this.rightWingCanvas = document.createElement("canvas");
      this.rightWingCanvas.width = 512;
      this.rightWingCanvas.height = 330;
      this.rightWingTex = new THREE.CanvasTexture(this.rightWingCanvas);
      this.rightWingTex.anisotropy = maxAniso;
      const rwScreen = new THREE.Mesh(
        new THREE.PlaneGeometry(16.4, 10.2),
        new THREE.MeshBasicMaterial({ map: this.rightWingTex })
      );
      rwScreen.position.set(0, 0, 0.96);
      rightWingGroup.add(rwScreen);
      this.scene.add(rightWingGroup);

      // 7. Curved Scrolling Outfield Upper-Deck LED Ribbon Marquee!
      this.ribbonCanvas = document.createElement("canvas");
      this.ribbonCanvas.width = 1024;
      this.ribbonCanvas.height = 96;
      this.ribbonTex = new THREE.CanvasTexture(this.ribbonCanvas);
      this.ribbonTex.wrapS = THREE.RepeatWrapping;
      this.ribbonTex.repeat.set(-4, 1); // Flip U on BackSide so scrolling text reads cleanly left-to-right!
      const ribbonMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(121.0, 121.0, 1.65, 48, 1, true, Math.PI - Math.PI * 0.42, Math.PI * 0.84),
        new THREE.MeshBasicMaterial({ map: this.ribbonTex, side: THREE.BackSide })
      );
      ribbonMesh.position.set(0, 12.1, -10);
      this.scene.add(ribbonMesh);
    }

    _buildDomeRoof() {
      // Iconic Taipei Dome-inspired curved metallic roof shell (toggled in "dome" mode)
      this.domeGroup = new THREE.Group();
      const roofGeo = new THREE.SphereGeometry(148, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.42);
      const roofMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        metalness: 0.35,
        roughness: 0.65,
        side: THREE.BackSide
      });
      const domeShell = new THREE.Mesh(roofGeo, roofMat);
      domeShell.position.set(0, -10, -48);
      this.domeGroup.add(domeShell);

      // Glowing inner dome roof truss ribs & LED ring
      const wireGeo = new THREE.SphereGeometry(146.5, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.4);
      const wireMat = new THREE.MeshBasicMaterial({ color: 0x334155, wireframe: true, transparent: true, opacity: 0.42 });
      const domeTruss = new THREE.Mesh(wireGeo, wireMat);
      domeTruss.position.set(0, -10, -48);
      this.domeGroup.add(domeTruss);

      const ledRing = new THREE.Mesh(
        new THREE.TorusGeometry(68, 0.75, 10, 48),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
      );
      ledRing.rotation.x = Math.PI / 2;
      ledRing.position.set(0, 56, -46);
      this.domeGroup.add(ledRing);

      this.domeGroup.visible = false;
      this.scene.add(this.domeGroup);
    }

    updateStadiumBranding(homeTeam, awayTeam) {
      const pri = homeTeam.colors.primary || "#f2c200";
      const sec = homeTeam.colors.secondary || "#0f172a";
      const textOnPri = homeTeam.colors.textOnPrimary || "#ffffff";
      const stadiumLabel = this.atmosphere === "dome" ? "TAIPEI DOME 臺北大巨蛋" : homeTeam.stadium;

      // Update glowing LED accent trim around jumbotron & wings to match Home Team!
      if (this.sbAccentMat) {
        this.sbAccentMat.color.set(pri);
      }

      // 1. Redraw high-res 2048x192 multi-panel CPBL Outfield Padded Wall + Official Distance Markers!
      const ctx = this.wallBannerCanvas.getContext("2d");
      ctx.fillStyle = "#081224";
      ctx.fillRect(0, 0, 2048, 192);

      const panels = [
        { bg: sec, accent: pri, title: homeTeam.name, sub: homeTeam.enName, fg: "#ffffff" },
        { bg: "#0c2340", accent: "#fbbf24", title: "CPBL RISING 2026", sub: "中華職棒 37 年熱血開打", fg: "#fef08a" },
        { bg: "#063b5c", accent: "#38bdf8", title: "ABS HAWK-EYE", sub: "電子好球帶即時鷹眼判定", fg: "#e0f2fe" },
        { bg: "#0a1c16", accent: "#22c55e", title: stadiumLabel, sub: "CENTER FIELD 122M", fg: "#f8fafc" },
        { bg: "#0a1c16", accent: "#22c55e", title: stadiumLabel, sub: "400 FT ・ BATTER'S EYE", fg: "#f8fafc" },
        { bg: "#1e1b4b", accent: "#f43f5e", title: "TEAM TAIWAN", sub: "全場應援 ・ 強攻猛打!!", fg: "#fff1f2" },
        { bg: pri, accent: sec, title: `${homeTeam.shortName}主場應援`, sub: "OFFICIAL BALLPARK PARTNER", fg: textOnPri },
        { bg: sec, accent: pri, title: homeTeam.name, sub: stadiumLabel, fg: "#ffffff" }
      ];
      const pw = 2048 / panels.length;
      panels.forEach((p, idx) => {
        const x = idx * pw;
        ctx.fillStyle = p.bg;
        ctx.fillRect(x, 0, pw, 192);
        // Top & bottom stadium bumper stripes
        ctx.fillStyle = p.accent;
        ctx.fillRect(x, 0, pw, 16);
        ctx.fillRect(x, 176, pw, 16);
        // Vertical wall pad seam
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(x, 0, 4, 192);

        ctx.fillStyle = p.fg;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "900 34px 'Noto Sans TC', sans-serif";
        ctx.fillText(p.title, x + pw / 2, 78, pw - 22);
        ctx.globalAlpha = 0.85;
        ctx.font = "700 20px 'Noto Sans TC', sans-serif";
        ctx.fillText(p.sub, x + pw / 2, 128, pw - 22);
        ctx.globalAlpha = 1;
      });

      // Official yellow/black Outfield Distance Plates (LF 100M, LCF 115M, CF 122M, RCF 115M, RF 100M)
      const distMarkers = [
        { x: 46, m: "100M" },
        { x: 512, m: "115M" },
        { x: 1024, m: "122M" },
        { x: 1536, m: "115M" },
        { x: 2002, m: "100M" }
      ];
      distMarkers.forEach((dm) => {
        ctx.fillStyle = "#09111f";
        ctx.fillRect(dm.x - 42, 18, 84, 34);
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 3;
        ctx.strokeRect(dm.x - 42, 18, 84, 34);
        ctx.fillStyle = "#fef08a";
        ctx.font = "900 23px 'Bahnschrift', monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(dm.m, dm.x, 36);
      });
      this.wallBannerTex.needsUpdate = true;

      // 2. Redraw Illuminated Stadium Crown Nameplate atop Main Jumbotron
      if (this.crownCanvas) {
        const cctx = this.crownCanvas.getContext("2d");
        const cg = cctx.createLinearGradient(0, 0, 1024, 0);
        cg.addColorStop(0, sec);
        cg.addColorStop(0.5, "#0f172a");
        cg.addColorStop(1, sec);
        cctx.fillStyle = cg;
        cctx.fillRect(0, 0, 1024, 128);
        cctx.fillStyle = pri;
        cctx.fillRect(0, 0, 1024, 10);
        cctx.fillRect(0, 118, 1024, 10);
        cctx.fillStyle = "#fef08a";
        cctx.font = "900 44px 'Noto Sans TC', sans-serif";
        cctx.textAlign = "center";
        cctx.textBaseline = "middle";
        cctx.fillText(`★  ${stadiumLabel}  ・  CPBL 2026  ★`, 512, 66);
        this.crownTex.needsUpdate = true;
      }

      // 3. Redraw Right Flanking Wing Board (Home Team Spirit & Matchup Header)
      if (this.rightWingCanvas) {
        const rctx = this.rightWingCanvas.getContext("2d");
        const rg = rctx.createLinearGradient(0, 0, 512, 330);
        rg.addColorStop(0, sec);
        rg.addColorStop(1, "#050b18");
        rctx.fillStyle = rg;
        rctx.fillRect(0, 0, 512, 330);
        rctx.fillStyle = pri;
        rctx.fillRect(0, 0, 512, 22);
        rctx.fillRect(0, 308, 512, 22);

        rctx.fillStyle = "rgba(255,255,255,0.08)";
        rctx.fillRect(28, 44, 456, 134);
        rctx.fillStyle = "#fde047";
        rctx.font = "900 22px 'Bahnschrift', sans-serif";
        rctx.textAlign = "center";
        rctx.textBaseline = "middle";
        rctx.fillText("HOME BALLPARK SPIRIT", 256, 74);
        rctx.fillStyle = "#ffffff";
        rctx.font = "900 50px 'Noto Sans TC', sans-serif";
        rctx.fillText(homeTeam.name, 256, 132, 430);

        rctx.fillStyle = "#38bdf8";
        rctx.font = "800 26px 'Noto Sans TC', sans-serif";
        rctx.fillText(`VS  ${awayTeam ? awayTeam.name : "全明星聯隊"}`, 256, 222, 440);
        rctx.fillStyle = "#cbd5e1";
        rctx.font = "700 21px 'Noto Sans TC', sans-serif";
        rctx.fillText("CPBL RISING ・ 全場熱血應援!!", 256, 272);
        this.rightWingTex.needsUpdate = true;
      }

      // 4. Redraw Curved Scrolling Outfield Upper-Deck LED Ribbon
      if (this.ribbonCanvas) {
        const bctx = this.ribbonCanvas.getContext("2d");
        bctx.fillStyle = sec;
        bctx.fillRect(0, 0, 1024, 96);
        bctx.fillStyle = pri;
        bctx.fillRect(0, 0, 1024, 12);
        bctx.fillRect(0, 84, 1024, 12);
        bctx.fillStyle = "#ffffff";
        bctx.font = "900 40px 'Noto Sans TC', sans-serif";
        bctx.textAlign = "center";
        bctx.textBaseline = "middle";
        bctx.fillText(`★ ${homeTeam.name} GO! GO! ★  CPBL RISING 2026  ★  ${stadiumLabel}  `, 512, 48);
        this.ribbonTex.needsUpdate = true;
      }

      // 4b. Redraw Behind-Home-Plate VIP Backstop LED Sponsor Strip (visible while pitching!)
      if (this.backstopLedCanvas) {
        const hctx = this.backstopLedCanvas.getContext("2d");
        hctx.fillStyle = sec;
        hctx.fillRect(0, 0, 1024, 128);
        hctx.fillStyle = pri;
        hctx.fillRect(0, 0, 1024, 14);
        hctx.fillRect(0, 114, 1024, 14);
        hctx.fillStyle = "#ffffff";
        hctx.font = "900 40px 'Noto Sans TC', sans-serif";
        hctx.textAlign = "center";
        hctx.textBaseline = "middle";
        hctx.fillText(`★ ${homeTeam.name} ★  ${stadiumLabel}  ・  CPBL RISING 2026`, 512, 65, 970);
        this.backstopLedTex.needsUpdate = true;
      }

      // 5. Initialize Left Wing Radar Board cleanly
      this._drawLeftWingRadar({
        speedKmh: 0,
        pitchName: "READY",
        pitcherK: 0,
        pitcherName: homeTeam.pitchers && homeTeam.pitchers[0] ? homeTeam.pitchers[0].name : "先發投手",
        accentHex: pri
      });

      // Recolor some crowd jerseys to match Home & Away teams!
      if (this.crowdMesh && this.crowdMesh.instanceColor) {
        const c1 = new THREE.Color(homeTeam.colors.primary);
        const c2 = new THREE.Color(awayTeam.colors.primary);
        const neutral = new THREE.Color(0xe2e8f0);
        const dark = new THREE.Color(0x475569);
        for (let i = 0; i < this.crowdCount; i++) {
          const r = i % 10;
          const pick = r < 5 ? c1 : r < 8 ? c2 : r === 8 ? neutral : dark;
          this.crowdMesh.setColorAt(i, pick);
        }
        this.crowdMesh.instanceColor.needsUpdate = true;
      }
    }

    _drawLeftWingRadar({ speedKmh = 0, pitchName = "LIVE", pitcherK = 0, pitcherName = "", accentHex = "#38bdf8" }) {
      if (!this.leftWingCanvas) return;
      const ctx = this.leftWingCanvas.getContext("2d");
      const grad = ctx.createLinearGradient(0, 0, 0, 330);
      grad.addColorStop(0, "#0b1930");
      grad.addColorStop(1, "#040812");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 330);

      ctx.fillStyle = accentHex;
      ctx.fillRect(0, 0, 512, 16);
      ctx.fillRect(0, 314, 512, 16);

      ctx.fillStyle = "#38bdf8";
      ctx.font = "900 22px 'Bahnschrift', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("LIVE PITCH RADAR", 256, 48);

      // Speed box
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fillRect(32, 74, 448, 128);
      ctx.strokeStyle = "rgba(56,189,248,0.45)";
      ctx.lineWidth = 3;
      ctx.strokeRect(32, 74, 448, 128);

      ctx.fillStyle = speedKmh >= 150 ? "#fb7185" : "#fde047";
      ctx.font = "900 90px 'Bahnschrift', monospace";
      ctx.fillText(speedKmh > 0 ? String(speedKmh) : "---", 205, 142);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "900 28px 'Bahnschrift', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("KM/H", 336, 124);
      ctx.fillStyle = "#7dd3fc";
      ctx.font = "800 24px 'Noto Sans TC', sans-serif";
      ctx.fillText(pitchName || "球速測速", 336, 166, 132);

      // Strikeout K-meter footer
      ctx.textAlign = "left";
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "800 24px 'Noto Sans TC', sans-serif";
      ctx.fillText(pitcherName ? `投手 ${pitcherName}` : "CPBL TRACKMAN", 36, 258, 280);

      ctx.textAlign = "right";
      ctx.fillStyle = "#fbbf24";
      ctx.font = "900 44px 'Bahnschrift', monospace";
      ctx.fillText(`${pitcherK} K`, 476, 258);

      this.leftWingTex.needsUpdate = true;
    }

    updateScoreboardCanvas({
      awayTeam,
      homeTeam,
      awayScore,
      homeScore,
      inning,
      isTop,
      batterName,
      bannerText = "",
      bannerSub = "",
      balls = 0,
      strikes = 0,
      outs = 0,
      bases = null,
      awayHits = 0,
      homeHits = 0,
      awayHR = 0,
      homeHR = 0,
      pitchSpeedKmh = 0,
      pitchName = "",
      pitcherName = "",
      pitcherK = 0,
      batterMeta = ""
    }) {
      const ctx = this.sbCanvas.getContext("2d");
      const W = 1280;
      const H = 520;

      // Update Left Wing Live Radar Board synchronously!
      this._drawLeftWingRadar({
        speedKmh: pitchSpeedKmh,
        pitchName: pitchName || "測速雷達",
        pitcherK,
        pitcherName,
        accentHex: bannerText ? "#fbbf24" : (homeTeam.colors.primary || "#38bdf8")
      });

      // Dramatic full-screen broadcast stadium LED takeover for Peak Moments (HR, K, Steal Home, DP!)
      if (bannerText) {
        const isK = bannerText.includes("STRIKE") || bannerText.includes("K");
        const isHR = bannerText.includes("HOME RUN") || bannerText.includes("STEAL");
        const bgGrad = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, 720);
        if (isHR) {
          bgGrad.addColorStop(0, "#f59e0b");
          bgGrad.addColorStop(0.55, "#b45309");
          bgGrad.addColorStop(1, "#1e1b4b");
        } else if (isK) {
          bgGrad.addColorStop(0, "#0284c7");
          bgGrad.addColorStop(0.55, "#1e3a8a");
          bgGrad.addColorStop(1, "#090d1f");
        } else {
          bgGrad.addColorStop(0, "#059669");
          bgGrad.addColorStop(0.6, "#064e3b");
          bgGrad.addColorStop(1, "#07111f");
        }
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, W, H);

        // Starburst speed-lines
        ctx.save();
        ctx.translate(W / 2, H / 2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.11)";
        for (let r = 0; r < 16; r++) {
          ctx.rotate((Math.PI * 2) / 16);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(780, -34);
          ctx.lineTo(780, 34);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Glowing stadium inner frame
        ctx.strokeStyle = isHR ? "#fef08a" : isK ? "#7dd3fc" : "#6ee7b7";
        ctx.lineWidth = 10;
        ctx.strokeRect(20, 20, W - 40, H - 40);

        // Giant extruded headline
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "900 132px 'Bahnschrift', 'Noto Sans TC', sans-serif";
        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        ctx.fillText(bannerText, W / 2 + 6, 226);
        ctx.fillStyle = isHR ? "#fef08a" : "#ffffff";
        ctx.fillText(bannerText, W / 2, 218);

        // Subtitle ribbon
        const subLine = bannerSub || batterName || "";
        if (subLine) {
          ctx.fillStyle = "rgba(5, 11, 24, 0.72)";
          ctx.fillRect(180, 336, W - 360, 86);
          ctx.strokeStyle = "rgba(255,255,255,0.35)";
          ctx.lineWidth = 3;
          ctx.strokeRect(180, 336, W - 360, 86);
          ctx.fillStyle = "#ffffff";
          ctx.font = "900 44px 'Noto Sans TC', sans-serif";
          ctx.fillText(subLine, W / 2, 380, W - 400);
        }

        this.sbTex.needsUpdate = true;
        return;
      }

      // Standard Live Pro Stadium LED Dashboard
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, "#0b162c");
      grad.addColorStop(1, "#040812");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Subtle LED scanline grid sheen
      ctx.fillStyle = "rgba(255,255,255,0.025)";
      for (let y = 0; y < H; y += 8) ctx.fillRect(0, y, W, 2);

      // Top Header Bar
      ctx.fillStyle = "#132340";
      ctx.fillRect(0, 0, W, 76);
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(42, 38, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fbbf24";
      ctx.font = "900 32px 'Bahnschrift', 'Noto Sans TC', sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("LIVE  CPBL RISING", 66, 39);

      const stadiumTitle = this.atmosphere === "dome" ? "臺北大巨蛋" : homeTeam.stadium;
      ctx.fillStyle = "#e2e8f0";
      ctx.textAlign = "center";
      ctx.font = "800 30px 'Noto Sans TC', sans-serif";
      ctx.fillText(`${stadiumTitle}  ｜  第 ${inning} 局${isTop ? "上 ▲" : "下 ▼"}`, W / 2 + 40, 39);

      ctx.fillStyle = "#38bdf8";
      ctx.textAlign = "right";
      ctx.font = "900 30px 'Bahnschrift', monospace";
      ctx.fillText(pitchSpeedKmh > 0 ? `⚡ ${pitchSpeedKmh} KM/H` : "CPBL 2026", W - 36, 39);

      // Left Panel: Pro R / H / HR Scoreboard Table
      const tblX = 34;
      const tblY = 98;
      const tblW = 736;
      ctx.fillStyle = "rgba(255,255,255,0.04)";
      ctx.fillRect(tblX, tblY, tblW, 250);
      ctx.strokeStyle = "rgba(56,189,248,0.28)";
      ctx.lineWidth = 2;
      ctx.strokeRect(tblX, tblY, tblW, 250);

      // Column headers
      ctx.fillStyle = "#94a3b8";
      ctx.font = "900 24px 'Bahnschrift', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("R", tblX + 495, tblY + 28);
      ctx.fillText("H", tblX + 592, tblY + 28);
      ctx.fillText("HR", tblX + 682, tblY + 28);
      ctx.fillStyle = "rgba(255,255,255,0.1)";
      ctx.fillRect(tblX, tblY + 48, tblW, 2);

      const drawTeamRow = (y, team, score, hits, hr, isBattingNow, scoreColor) => {
        if (isBattingNow) {
          ctx.fillStyle = "rgba(251,191,36,0.1)";
          ctx.fillRect(tblX + 2, y, tblW - 4, 96);
        }
        ctx.fillStyle = team.colors.primary;
        ctx.fillRect(tblX + 14, y + 14, 16, 68);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.font = "900 44px 'Noto Sans TC', sans-serif";
        ctx.fillText(team.name, tblX + 44, y + 50, 385);

        ctx.textAlign = "center";
        ctx.fillStyle = scoreColor;
        ctx.font = "900 72px 'Bahnschrift', monospace";
        ctx.fillText(String(score), tblX + 495, y + 52);

        ctx.fillStyle = "#e2e8f0";
        ctx.font = "800 44px 'Bahnschrift', monospace";
        ctx.fillText(String(hits), tblX + 592, y + 52);
        ctx.fillStyle = "#fbbf24";
        ctx.fillText(String(hr), tblX + 682, y + 52);
      };
      drawTeamRow(tblY + 52, awayTeam, awayScore, awayHits, awayHR, isTop, "#fde047");
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.fillRect(tblX, tblY + 150, tblW, 2);
      drawTeamRow(tblY + 152, homeTeam, homeScore, homeHits, homeHR, !isTop, "#38bdf8");

      // Right Panel: Live BSO LED Lamps + Glowing Mini Bases Diamond!
      const rtX = 796;
      const rtY = 98;
      const rtW = 450;
      ctx.fillStyle = "rgba(255,255,255,0.04)";
      ctx.fillRect(rtX, rtY, rtW, 250);
      ctx.strokeStyle = "rgba(251,191,36,0.32)";
      ctx.lineWidth = 2;
      ctx.strokeRect(rtX, rtY, rtW, 250);

      // B / S / O illuminated lamps
      const drawBsoRow = (label, count, max, y, onCol) => {
        ctx.textAlign = "left";
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "900 34px 'Bahnschrift', sans-serif";
        ctx.fillText(label, rtX + 26, y);
        for (let i = 0; i < max; i++) {
          ctx.beginPath();
          ctx.arc(rtX + 92 + i * 44, y - 2, 15, 0, Math.PI * 2);
          ctx.fillStyle = i < count ? onCol : "rgba(255,255,255,0.12)";
          ctx.fill();
        }
      };
      drawBsoRow("B", balls, 3, rtY + 64, "#22c55e");
      drawBsoRow("S", strikes, 2, rtY + 128, "#facc15");
      drawBsoRow("O", outs, 2, rtY + 192, "#ef4444");

      // Mini glowing 3-base diamond on right side of BSO box
      const dCx = rtX + 345;
      const dCy = rtY + 132;
      const drawBaseDiamond = (bx, by, occupied) => {
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = occupied ? "#fbbf24" : "rgba(255,255,255,0.14)";
        ctx.strokeStyle = occupied ? "#fef08a" : "rgba(255,255,255,0.38)";
        ctx.lineWidth = 3;
        ctx.fillRect(-19, -19, 38, 38);
        ctx.strokeRect(-19, -19, 38, 38);
        ctx.restore();
      };
      drawBaseDiamond(dCx, dCy - 46, !!(bases && bases[1])); // 2B
      drawBaseDiamond(dCx + 46, dCy, !!(bases && bases[0])); // 1B
      drawBaseDiamond(dCx - 46, dCy, !!(bases && bases[2])); // 3B

      // Bottom Now Batting / Matchup Spotlight Strip
      ctx.fillStyle = "rgba(15, 29, 54, 0.92)";
      ctx.fillRect(34, 370, W - 68, 122);
      ctx.strokeStyle = "rgba(56,189,248,0.4)";
      ctx.lineWidth = 2;
      ctx.strokeRect(34, 370, W - 68, 122);

      ctx.fillStyle = "#38bdf8";
      ctx.textAlign = "left";
      ctx.font = "900 24px 'Bahnschrift', sans-serif";
      ctx.fillText("NOW BATTING", 64, 405);

      ctx.fillStyle = "#ffffff";
      ctx.font = "900 54px 'Noto Sans TC', sans-serif";
      ctx.fillText(batterName || "中華職棒全明星", 64, 458, 660);

      if (batterMeta) {
        ctx.textAlign = "right";
        ctx.fillStyle = "#fde047";
        ctx.font = "800 32px 'Noto Sans TC', sans-serif";
        ctx.fillText(batterMeta, W - 64, 434, 480);
      }

      this.sbTex.needsUpdate = true;
    }

    setAtmosphere(mode) {
      this.atmosphere = mode;
      if (mode === "day") {
        this.scene.background = new THREE.Color(0x5fa8f5);
        this.scene.fog = new THREE.FogExp2(0x8ec5fc, 0.0016);
        this.hemiLight.color.setHex(0xffffff);
        this.hemiLight.groundColor.setHex(0x2f5e39);
        this.hemiLight.intensity = 1.05;
        this.mainLight.color.setHex(0xfffbeb);
        this.mainLight.intensity = 1.6;
        this.lightTowerGroup.visible = true;
        this.lightBankMat.color.setHex(0xcbd5e1);
        this.domeGroup.visible = false;
      } else if (mode === "dome") {
        this.scene.background = new THREE.Color(0x0d1628);
        this.scene.fog = new THREE.FogExp2(0x0f1a2e, 0.0022);
        this.hemiLight.color.setHex(0xe0f2fe);
        this.hemiLight.groundColor.setHex(0x1f4d36);
        this.hemiLight.intensity = 0.95;
        this.mainLight.color.setHex(0xf8fafc);
        this.mainLight.intensity = 1.35;
        this.lightTowerGroup.visible = false;
        this.domeGroup.visible = true;
      } else {
        // Night stadium lights
        this.scene.background = new THREE.Color(0x081326);
        this.scene.fog = new THREE.FogExp2(0x0a172e, 0.0026);
        this.hemiLight.color.setHex(0x93c5fd);
        this.hemiLight.groundColor.setHex(0x143322);
        this.hemiLight.intensity = 0.72;
        this.mainLight.color.setHex(0xfff4d6);
        this.mainLight.intensity = 1.4;
        this.lightTowerGroup.visible = true;
        this.lightBankMat.color.setHex(0xfffbeb);
        this.domeGroup.visible = false;
      }
    }

    // Compute crisp high-contrast jersey ink & outline colors (e.g. dark navy numbers on bright yellow Brothers jersey!)
    _resolveJerseyInkColors(primaryHex, secondaryHex, textOnPrimary) {
      const hex = String(primaryHex || "#1e293b").replace("#", "");
      let lum = 90;
      if (hex.length === 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        lum = 0.299 * r + 0.587 * g + 0.114 * b;
      }
      const isLightJersey = lum > 168;
      const fill = textOnPrimary || (isLightJersey ? (secondaryHex || "#0a1b33") : "#ffffff");
      // Check luminance of chosen fill to pick an unmistakable contrasting stroke
      const fHex = String(fill).replace("#", "");
      let fillLum = isLightJersey ? 30 : 255;
      if (fHex.length === 6) {
        fillLum = 0.299 * parseInt(fHex.slice(0, 2), 16) + 0.587 * parseInt(fHex.slice(2, 4), 16) + 0.114 * parseInt(fHex.slice(4, 6), 16);
      }
      const stroke = fillLum < 120 ? "rgba(255,255,255,0.88)" : "rgba(8,14,26,0.78)";
      const trim = secondaryHex || (isLightJersey ? "#0a2240" : "#f8fafc");
      return { fill, stroke, trim, isLightJersey };
    }

    // Cached 6-face pro baseball jersey material array: [+X side, -X side, +Y top, -Y bottom, +Z front, -Z back]
    // Eliminates per-pitch CanvasTexture allocation leaks AND separates authentic front placket from bold back number!
    _makeJerseyMaterial(colorHex, numberStr, secondaryHex = "#0f172a", textOnPrimary = null, role = "player") {
      const pri = colorHex || "#1e293b";
      const sec = secondaryHex || "#0f172a";
      const numText = String(numberStr != null ? numberStr : "");
      const key = `${pri}|${sec}|${textOnPrimary || ""}|${numText}|${role}`;
      if (this.jerseyMaterialCache && this.jerseyMaterialCache.has(key)) {
        return this.jerseyMaterialCache.get(key);
      }

      // Shared solid side material per primary jersey color
      let sideMat = this.jerseySideMatCache ? this.jerseySideMatCache.get(pri) : null;
      if (!sideMat) {
        sideMat = new THREE.MeshStandardMaterial({ color: pri, roughness: 0.62 });
        if (this.jerseySideMatCache) this.jerseySideMatCache.set(pri, sideMat);
      }

      const ink = this._resolveJerseyInkColors(pri, sec, textOnPrimary);
      const maxAniso = this.renderer ? Math.min(4, this.renderer.capabilities.getMaxAnisotropy()) : 2;

      // --- Front Face (+Z): Authentic CPBL button-down placket, shoulder piping & compact left-chest number ---
      const fc = document.createElement("canvas");
      fc.width = 256;
      fc.height = 256;
      const fctx = fc.getContext("2d");
      fctx.fillStyle = pri;
      fctx.fillRect(0, 0, 256, 256);

      // Subtle vertical baseball pinstripe sheen
      fctx.fillStyle = ink.isLightJersey ? "rgba(10,27,51,0.06)" : "rgba(255,255,255,0.06)";
      for (let sx = 16; sx < 256; sx += 28) fctx.fillRect(sx, 0, 3, 256);

      // Collar V-neck & shoulder accent trim
      fctx.fillStyle = ink.trim;
      fctx.fillRect(0, 0, 256, 16);
      fctx.beginPath();
      fctx.moveTo(92, 0);
      fctx.lineTo(128, 42);
      fctx.lineTo(164, 0);
      fctx.closePath();
      fctx.fill();

      // Center button placket piping
      fctx.fillStyle = ink.trim;
      fctx.fillRect(121, 36, 14, 220);
      fctx.fillStyle = pri;
      fctx.fillRect(124, 38, 8, 218);

      // Jersey buttons down the placket
      fctx.fillStyle = ink.fill;
      [68, 118, 168, 216].forEach((by) => {
        fctx.beginPath();
        fctx.arc(128, by, 4, 0, Math.PI * 2);
        fctx.fill();
      });

      if (role === "umpire") {
        // Umpire chest badge
        fctx.fillStyle = "#38bdf8";
        fctx.fillRect(166, 76, 46, 28);
        fctx.fillStyle = "#0f172a";
        fctx.font = "900 18px 'Bahnschrift', sans-serif";
        fctx.textAlign = "center";
        fctx.textBaseline = "middle";
        fctx.fillText("CPBL", 189, 91);
      } else {
        // Crisp chest stripe band + compact left-chest jersey number (player's left chest = right side of front texture)
        fctx.fillStyle = ink.trim;
        fctx.fillRect(18, 86, 94, 14);
        fctx.fillStyle = ink.fill;
        fctx.fillRect(18, 102, 74, 5);

        fctx.font = "900 66px 'Bahnschrift', sans-serif";
        fctx.textAlign = "center";
        fctx.textBaseline = "middle";
        fctx.lineWidth = 7;
        fctx.strokeStyle = ink.stroke;
        fctx.strokeText(numText, 186, 118);
        fctx.fillStyle = ink.fill;
        fctx.fillText(numText, 186, 118);
      }

      const frontTex = new THREE.CanvasTexture(fc);
      frontTex.anisotropy = maxAniso;
      const frontMat = new THREE.MeshStandardMaterial({ map: frontTex, roughness: 0.58 });

      // --- Back Face (-Z): Official broadcast bold back jersey number with high-contrast outline ---
      const bc = document.createElement("canvas");
      bc.width = 256;
      bc.height = 256;
      const bctx = bc.getContext("2d");
      bctx.fillStyle = pri;
      bctx.fillRect(0, 0, 256, 256);

      // Subtle jersey pinstripe & back collar trim
      bctx.fillStyle = ink.isLightJersey ? "rgba(10,27,51,0.06)" : "rgba(255,255,255,0.06)";
      for (let sx = 16; sx < 256; sx += 28) bctx.fillRect(sx, 0, 3, 256);
      bctx.fillStyle = ink.trim;
      bctx.fillRect(0, 0, 256, 18);

      // Subtle pro nameplate bar above the back number
      bctx.fillStyle = ink.isLightJersey ? "rgba(10,27,51,0.22)" : "rgba(255,255,255,0.24)";
      bctx.fillRect(58, 34, 140, 14);

      // Large unmistakable broadcast back number
      bctx.font = numText.length >= 3 ? "900 108px 'Bahnschrift', sans-serif" : "900 132px 'Bahnschrift', sans-serif";
      bctx.textAlign = "center";
      bctx.textBaseline = "middle";
      bctx.lineJoin = "round";
      bctx.lineWidth = 11;
      bctx.strokeStyle = ink.stroke;
      bctx.strokeText(numText, 128, 148);
      bctx.fillStyle = ink.fill;
      bctx.fillText(numText, 128, 148);

      const backTex = new THREE.CanvasTexture(bc);
      backTex.anisotropy = maxAniso;
      const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.58 });

      const matArray = [sideMat, sideMat, sideMat, sideMat, frontMat, backMat];
      if (this.jerseyMaterialCache) this.jerseyMaterialCache.set(key, matArray);
      return matArray;
    }

    // Dynamically attach a player's leather glove to their non-throwing hand (Right hand for LHP/L-throw, Left hand for RHP/R-throw)!
    _setRigGloveHand(rig, throwsHand = "R") {
      if (!rig) return;
      const t = throwsHand === "L" ? "L" : "R";
      rig.throws = t;
      if (rig.glove) {
        const targetPivot = t === "L" ? rig.rightArmPivot : rig.leftArmPivot;
        if (rig.glove.parent !== targetPivot) {
          targetPivot.add(rig.glove);
        }
      }
    }

    _createPlayerRig(primaryHex, secondaryHex, numberStr, role, textOnPrimary = null) {
      const root = new THREE.Group();
      if (!this._sharedSkinMat) {
        this._sharedSkinMat = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.68 });
        this._sharedPantsMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.74 });
        this._sharedGloveMat = new THREE.MeshStandardMaterial({ color: 0x8b451c, roughness: 0.8 });
        this._sharedGloveTrimMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.88 });
        this._sharedCleatMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55 });
        this._sharedSoleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.65 });
        this._sharedMetalMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.35, metalness: 0.72 });
        this._sharedBuckleMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.82 });
        this._sharedPadMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.62 });
        this._sharedGripMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.88 });
        this._sharedTapeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75 });
        this._sharedGoldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.3, metalness: 0.65 });
        this._sharedWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
      }
      const accentMat = new THREE.MeshStandardMaterial({ color: primaryHex, roughness: 0.52 });
      const darkMat = new THREE.MeshStandardMaterial({ color: secondaryHex || 0x111827, roughness: 0.58 });
      const helmetMat = role === "batter"
        ? new THREE.MeshStandardMaterial({ color: secondaryHex || primaryHex, roughness: 0.22, metalness: 0.18 })
        : (role === "catcher"
          ? new THREE.MeshStandardMaterial({ color: secondaryHex || 0x0f172a, roughness: 0.32, metalness: 0.2 })
          : accentMat);
      const jerseyMat = this._makeJerseyMaterial(primaryHex, numberStr, secondaryHex, textOnPrimary, role);

      // Legs with pro stirrup socks & sculpted baseball cleats (facing +Z: right = -X, left = +X)
      const makeProLeg = (xPos) => {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.09, 0.84, 10), this._sharedPantsMat);
        leg.position.set(xPos, 0.44, 0);
        leg.castShadow = true;

        // Team-colored high stirrup sock band on lower calf
        const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.096, 0.09, 0.24, 10), accentMat);
        sock.position.y = -0.22;
        leg.add(sock);

        // Pro cleat shoe + crisp white outsole stripe
        const cleat = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.105, 0.27), this._sharedCleatMat);
        cleat.position.set(0, -0.385, 0.045);
        const sole = new THREE.Mesh(new THREE.BoxGeometry(0.162, 0.028, 0.28), this._sharedSoleMat);
        sole.position.set(0, -0.435, 0.045);
        leg.add(cleat, sole);

        // Catcher armored knee caps & hinged shin guards!
        if (role === "catcher") {
          const shinPlate = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.44, 0.075), darkMat);
          shinPlate.position.set(0, -0.14, 0.095);
          const kneeCap = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.15, 0.09), accentMat);
          kneeCap.position.set(0, 0.11, 0.105);
          const shinStrap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.036, 0.18), this._sharedMetalMat);
          shinStrap.position.set(0, -0.12, 0.02);
          leg.add(shinPlate, kneeCap, shinStrap);
        }
        return leg;
      };
      const rightLeg = makeProLeg(-0.15);
      const leftLeg = makeProLeg(0.15);
      root.add(leftLeg, rightLeg);

      // Upper body pivot
      const upper = new THREE.Group();
      upper.position.set(0, 0.9, 0);
      root.add(upper);

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.66, 0.3), jerseyMat);
      torso.position.y = 0.33;
      torso.castShadow = true;
      upper.add(torso);

      // Pro belt + metallic buckle + undershirt neck collar
      const belt = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.068, 0.322), darkMat);
      belt.position.y = 0.035;
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.074, 0.336), this._sharedBuckleMat);
      buckle.position.y = 0.035;
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.135, 0.065, 12), darkMat);
      collar.position.y = 0.675;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.092, 0.09, 10), this._sharedSkinMat);
      neck.position.y = 0.725;
      upper.add(belt, buckle, collar, neck);

      // Catcher sculpted chest protector with rib cushions & shoulder wings!
      if (role === "catcher") {
        const chestPad = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.54, 0.11), darkMat);
        chestPad.position.set(0, 0.34, 0.185);
        upper.add(chestPad);
        [-0.14, 0.0, 0.14].forEach((ry) => {
          const rib = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.085, 0.035), accentMat);
          rib.position.set(0, 0.34 + ry, 0.245);
          upper.add(rib);
        });
        [-0.3, 0.3].forEach((sx) => {
          const wing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.18), accentMat);
          wing.position.set(sx, 0.62, 0.08);
          upper.add(wing);
        });
      } else if (role === "umpire") {
        const umpChest = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.5, 0.09), this._sharedPadMat);
        umpChest.position.set(0, 0.35, 0.17);
        const ballBag = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.19, 0.15), this._sharedPadMat);
        ballBag.position.set(-0.31, 0.06, 0.04);
        upper.add(umpChest, ballBag);
      }

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.168, 14, 14), this._sharedSkinMat);
      head.position.y = 0.85;
      head.castShadow = true;
      upper.add(head);

      // Cap / Glossy Batting Helmet / Catcher Hockey Mask / Umpire Mask
      const helmet = new THREE.Mesh(
        new THREE.SphereGeometry(0.19, 14, 10, 0, Math.PI * 2, 0, role === "catcher" ? Math.PI * 0.72 : Math.PI * 0.58),
        helmetMat
      );
      helmet.position.y = 0.87;
      upper.add(helmet);

      const brim = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.028, role === "batter" ? 0.15 : 0.165),
        role === "batter" ? helmetMat : darkMat
      );
      brim.position.set(0, 0.875, 0.165);
      brim.rotation.x = 0.08;
      upper.add(brim);

      // Subtle front emblem badge on cap/helmet
      const emblem = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.052, 0.02), role === "batter" ? accentMat : this._sharedWhiteMat);
      emblem.position.set(0, 0.945, 0.184);
      upper.add(emblem);

      let earFlapGroup = null;
      if (role === "batter") {
        // Pro Single Ear Flap + C-Flap Cheek/Jaw Guard (dynamically flips sides for LHB vs RHB!)
        earFlapGroup = new THREE.Group();
        earFlapGroup.position.set(0, 0.85, 0);
        const earFlap = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.15, 0.14), helmetMat);
        earFlap.position.set(0.18, -0.02, -0.01);
        const cFlap = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.095, 0.14), helmetMat);
        cFlap.position.set(0.168, -0.075, 0.09);
        cFlap.rotation.y = -0.34;
        const cTrim = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.02, 0.13), accentMat);
        cTrim.position.set(0.168, -0.032, 0.09);
        cTrim.rotation.y = -0.34;
        earFlapGroup.add(earFlap, cFlap, cTrim);
        upper.add(earFlapGroup);
      } else if (role === "catcher" || role === "umpire") {
        // Metallic wire facemask cage + catcher throat guard!
        const cage = new THREE.Group();
        cage.position.set(0, 0.84, 0.185);
        [-0.075, -0.025, 0.025, 0.075].forEach((by) => {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.016, 0.018), this._sharedMetalMat);
          bar.position.y = by;
          cage.add(bar);
        });
        [-0.085, 0, 0.085].forEach((bx) => {
          const vbar = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.19, 0.018), this._sharedMetalMat);
          vbar.position.x = bx;
          cage.add(vbar);
        });
        if (role === "catcher") {
          const throat = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.085, 0.026), accentMat);
          throat.position.set(0, -0.145, 0.01);
          throat.rotation.x = 0.2;
          cage.add(throat);
        }
        upper.add(cage);
      }

      // Articulated Arms with rounded shoulders, two-tone sleeves & hands/batting gloves
      const makeProArm = (xPos) => {
        const pivot = new THREE.Group();
        pivot.position.set(xPos, 0.59, 0);
        const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.088, 10, 8), accentMat);
        const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.068, 0.3, 10), accentMat);
        upperArm.position.y = -0.14;
        const foreArm = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.056, 0.31, 10), darkMat);
        foreArm.position.y = -0.41;
        const handMat = role === "batter" ? this._sharedWhiteMat : this._sharedSkinMat;
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), handMat);
        hand.position.y = -0.575;
        pivot.add(shoulder, upperArm, foreArm, hand);
        return pivot;
      };
      const rightArmPivot = makeProArm(-0.335);
      const leftArmPivot = makeProArm(0.335);
      upper.add(leftArmPivot, rightArmPivot);

      let batGroup = null;
      let batBarrelMat = null;
      let batTipMat = null;
      let elbowGuard = null;
      let shinGuard = null;
      let glove = null;

      if (role === "batter") {
        // Pro Multi-Part Baseball Bat (pommel knob, taped handle, tapered barrel, gold collar, cupped tip)
        batGroup = new THREE.Group();
        batBarrelMat = new THREE.MeshStandardMaterial({ color: 0xdeb072, roughness: 0.34, metalness: 0.05 });
        batTipMat = new THREE.MeshStandardMaterial({ color: 0xb97f3b, roughness: 0.36 });

        const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.029, 0.035, 10), this._sharedGripMat);
        knob.position.y = -0.185;
        const batHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.34, 10), this._sharedGripMat);
        // Spiral white grip-tape contrast bands
        const tape1 = new THREE.Mesh(new THREE.CylinderGeometry(0.0255, 0.0255, 0.032, 10), this._sharedTapeMat);
        tape1.position.y = -0.09;
        const tape2 = new THREE.Mesh(new THREE.CylinderGeometry(0.0245, 0.0245, 0.032, 10), this._sharedTapeMat);
        tape2.position.y = 0.02;
        const collarRing = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.026, 0.045, 12), this._sharedGoldMat);
        collarRing.position.y = 0.24;
        const batBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.024, 0.62, 12), batBarrelMat);
        batBarrel.position.y = 0.47;
        const barrelTip = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.041, 0.05, 12), batTipMat);
        barrelTip.position.y = 0.795;

        batGroup.add(knob, batHandle, tape1, tape2, collarRing, batBarrel, barrelTip);
        batGroup.position.set(0.18, 0.44, 0.25);
        batGroup.rotation.set(0.2, 0, -0.55);
        upper.add(batGroup);

        // Molded Lead-Arm Elbow Guard (dynamically moves to left/right arm based on LHB/RHB!)
        elbowGuard = new THREE.Group();
        const egShell = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.078, 0.19, 10), accentMat);
        const egStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.086, 0.034, 10), this._sharedWhiteMat);
        egStrap.position.y = 0.035;
        elbowGuard.add(egShell, egStrap);
        elbowGuard.position.set(0, -0.31, 0);
        leftArmPivot.add(elbowGuard);

        // Molded Lead-Leg Shin & Ankle Guard (dynamically moves to left/right leg based on LHB/RHB!)
        shinGuard = new THREE.Group();
        const sgPlate = new THREE.Mesh(new THREE.BoxGeometry(0.155, 0.34, 0.068), accentMat);
        sgPlate.position.set(0, -0.18, 0.082);
        const sgFoot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.12), darkMat);
        sgFoot.position.set(0, -0.36, 0.105);
        const sgStrap = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.03, 0.16), this._sharedWhiteMat);
        sgStrap.position.set(0, -0.16, 0.01);
        shinGuard.add(sgPlate, sgFoot, sgStrap);
        leftLeg.add(shinGuard);
      } else if (role !== "runner" && role !== "umpire") {
        // Sculpted Pro Leather Glove / Oversized Catcher's Mitt (swapped via _setRigGloveHand!)
        glove = new THREE.Group();
        const isMitt = role === "catcher";
        const palmR = isMitt ? 0.165 : 0.128;
        const palm = new THREE.Mesh(new THREE.SphereGeometry(palmR, 12, 10), this._sharedGloveMat);
        palm.scale.set(1.05, 1.15, 0.72);
        const webPocket = new THREE.Mesh(new THREE.SphereGeometry(palmR * 0.74, 10, 8), this._sharedGloveTrimMat);
        webPocket.position.set(0, -0.02, 0.055);
        webPocket.scale.set(0.95, 1.05, 0.5);
        const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, palmR * 1.1, 8), this._sharedGloveMat);
        thumb.position.set(-palmR * 0.72, -0.01, 0.04);
        thumb.rotation.z = 0.42;
        glove.add(palm, webPocket, thumb);
        glove.position.y = -0.57;
        leftArmPivot.add(glove);
      }

      return {
        root, upper, torso, leftLeg, rightLeg, leftArmPivot, rightArmPivot,
        glove, throws: "R", batGroup, batBarrelMat, batTipMat,
        earFlapGroup, elbowGuard, shinGuard,
        helmet, helmetMat, accentMat, darkMat
      };
    }

    // Mirror batter's single ear flap + C-Flap, elbow guard & shin guard onto the pitcher-facing lead side!
    _setBatterGearSide(bats = "R") {
      const rig = this.batterRig;
      if (!rig) return;
      const isLeft = bats === "L";
      // RHB faces +X -> pitcher (-Z) is on batter's LEFT (+X) side!
      // LHB faces -X -> pitcher (-Z) is on batter's RIGHT (-X) side!
      if (rig.earFlapGroup) {
        rig.earFlapGroup.scale.x = isLeft ? -1 : 1;
      }
      if (rig.elbowGuard) {
        const targetArm = isLeft ? rig.rightArmPivot : rig.leftArmPivot;
        if (rig.elbowGuard.parent !== targetArm) targetArm.add(rig.elbowGuard);
      }
      if (rig.shinGuard) {
        const targetLeg = isLeft ? rig.rightLeg : rig.leftLeg;
        if (rig.shinGuard.parent !== targetLeg) targetLeg.add(rig.shinGuard);
      }
    }

    _applyBatFinish(finishKey = "maple") {
      const rig = this.batterRig;
      if (!rig || !rig.batBarrelMat || !rig.batTipMat) return;
      const palettes = {
        maple:     { barrel: 0xdeb072, tip: 0xb97f3b },
        flame:     { barrel: 0x9c5a2c, tip: 0x3b2214 },
        pro_black: { barrel: 0x1e2530, tip: 0x0f172a },
        two_tone:  { barrel: 0x8a2436, tip: 0xe2b87b }
      };
      const pal = palettes[finishKey] || palettes.maple;
      rig.batBarrelMat.color.setHex(pal.barrel);
      rig.batTipMat.color.setHex(pal.tip);
    }

    _buildCharacters() {
      this.playersGroup = new THREE.Group();
      this.scene.add(this.playersGroup);

      // Default rigs (recolored when match starts)
      this.pitcherRig = this._createPlayerRig("#F2C200", "#0A2240", "33", "pitcher");
      this.pitcherRig.root.position.set(0, 0.28, -18.44);
      this.playersGroup.add(this.pitcherRig.root);

      this.batterRig = this._createPlayerRig("#F37021", "#151922", "24", "batter");
      this.batterRig.root.position.set(0.86, 0, 0.14);
      this.playersGroup.add(this.batterRig.root);

      // Catcher & Umpire
      this.catcherRig = this._createPlayerRig("#F2C200", "#0A2240", "65", "catcher");
      this.catcherRig.root.position.set(0, -0.25, 1.42);
      this.catcherRig.root.rotation.y = Math.PI;
      this.catcherRig.root.scale.set(1, 0.72, 1);
      this.playersGroup.add(this.catcherRig.root);

      this.umpireRig = this._createPlayerRig("#1e293b", "#0f172a", "CP", "umpire");
      this.umpireRig.root.position.set(0.22, 0, 2.38);
      this.umpireRig.root.rotation.y = Math.PI;
      this.playersGroup.add(this.umpireRig.root);

      // 7 Defensive Fielders (1B, 2B, SS, 3B, LF, CF, RF)
      this.fielderHomePos = [
        { pos: "1B", x: 18.2, z: -23.5 },
        { pos: "2B", x: 9.2, z: -34.2 },
        { pos: "SS", x: -9.5, z: -34.2 },
        { pos: "3B", x: -18.2, z: -23.5 },
        { pos: "LF", x: -34, z: -74 },
        { pos: "CF", x: 0, z: -88 },
        { pos: "RF", x: 34, z: -74 }
      ];
      this.fielders = [];
      this.fielderHomePos.forEach((f, idx) => {
        const rig = this._createPlayerRig("#F2C200", "#0A2240", String(idx + 2), "fielder");
        rig.root.position.set(f.x, 0, f.z);
        rig.home = new THREE.Vector3(f.x, 0, f.z);
        this.playersGroup.add(rig.root);
        this.fielders.push(rig);
      });

      // Diamond waypoints: 0=Home, 1=1B, 2=2B, 3=3B, 4=Home(Score)
      this.diamondWaypoints = [
        new THREE.Vector3(0.4, 0, 0.2),
        new THREE.Vector3(19.4, 0, -19.4),
        new THREE.Vector3(0, 0, -38.79),
        new THREE.Vector3(-19.4, 0, -19.4),
        new THREE.Vector3(0, 0, 0.1)
      ];

      // 3 Idle Lead-Off Runners (shown on occupied bases 1, 2, 3 before ball in play)
      this.runnerCoords = [
        new THREE.Vector3(17.7, 0, -21.1),  // 1B lead-off toward 2B
        new THREE.Vector3(-2.1, 0, -36.9),  // 2B lead-off toward 3B
        new THREE.Vector3(-17.8, 0, -17.5)  // 3B lead-off toward Home
      ];
      this.runners = this.runnerCoords.map((pos, idx) => {
        const rig = this._createPlayerRig("#F37021", "#151922", "R", "runner");
        rig.root.position.copy(pos);
        rig.root.rotation.y = idx === 0 ? -Math.PI * 0.75 : idx === 1 ? -Math.PI * 0.15 : Math.PI * 0.25;
        rig.root.visible = false;
        this.playersGroup.add(rig.root);
        return rig;
      });

      // 4 Dedicated Animated Base-Running Rigs (batter + up to 3 runners sprinting simultaneously)
      this.runningPool = [0, 1, 2, 3].map(() => {
        const rig = this._createPlayerRig("#F37021", "#151922", "0", "runner");
        rig.root.visible = false;
        this.playersGroup.add(rig.root);
        return rig;
      });

      // Subtle glowing ground ring beneath the batter-runner so he stands out clearly while sprinting!
      this.batterRunnerRing = new THREE.Mesh(
        new THREE.RingGeometry(0.55, 0.85, 24),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      this.batterRunnerRing.rotation.x = -Math.PI / 2;
      this.batterRunnerRing.position.y = 0.05;
      this.batterRunnerRing.visible = false;
      this.scene.add(this.batterRunnerRing);

      // Glowing Home Plate score shockwave ring triggered when a runner slides/stomps across Home Plate!
      this.homePlateScoreRing = new THREE.Mesh(
        new THREE.RingGeometry(0.45, 0.9, 32),
        new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide, transparent: true, opacity: 0 })
      );
      this.homePlateScoreRing.rotation.x = -Math.PI / 2;
      this.homePlateScoreRing.position.set(0, 0.06, 0);
      this.homePlateScoreRing.visible = false;
      this.homePlateRingLife = 0;
      this.onRunnerScoredAtHome = null;
      this.scene.add(this.homePlateScoreRing);

      // Glowing Pitcher's Mound Strikeout shockwave ring triggered when pitcher pumps his fist on a K!
      this.moundKRing = new THREE.Mesh(
        new THREE.RingGeometry(0.45, 0.92, 32),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0 })
      );
      this.moundKRing.rotation.x = -Math.PI / 2;
      this.moundKRing.position.set(0, 0.305, -18.44);
      this.moundKRing.visible = false;
      this.moundKRingLife = 0;
      this.scene.add(this.moundKRing);
    }

    syncMatchupVisuals({ battingTeam, pitchingTeam, batter, pitcher, bases }) {
      this.stopBaseRunning();
      this.stopWalkOffCelebration();
      const batColor = battingTeam.colors.primary;
      const batSec = battingTeam.colors.secondary;
      const batText = battingTeam.colors.textOnPrimary || null;
      const pitColor = pitchingTeam.colors.primary;
      const pitSec = pitchingTeam.colors.secondary;
      const pitText = pitchingTeam.colors.textOnPrimary || null;

      // Update Pitcher jersey, sleeves, cap, number, delivery style & throwing/glove hand (LHP wears glove on Right hand!)
      this.pitcherRig.torso.material = this._makeJerseyMaterial(pitColor, pitcher.number, pitSec, pitText, "pitcher");
      this.pitcherRig.accentMat.color.set(pitColor);
      this.pitcherRig.darkMat.color.set(pitSec);
      this._setRigGloveHand(this.pitcherRig, pitcher.throws);
      this.pitcherStyle = getPitcherStyleInfo(pitcher);
      this.pitchAnim.throws = pitcher.throws;
      this.pitchAnim.delivery = this.pitcherStyle.delivery;

      // Update Batter jersey, sleeves, glossy helmet, gear side, bat finish & signature batting stance!
      this.batterRig.root.visible = true;
      this.batterRig.torso.material = this._makeJerseyMaterial(batColor, batter.number, batSec, batText, "batter");
      this.batterRig.accentMat.color.set(batColor);
      this.batterRig.darkMat.color.set(batSec);
      if (this.batterRig.helmetMat) this.batterRig.helmetMat.color.set(batSec || batColor);
      this.batterStyle = getBatterStyleInfo(batter);
      this.swingAnim.bats = batter.bats;
      this._resetBatterStance();

      // Catcher & Fielders wear pitching team's jersey with their REAL starting roster jersey numbers!
      const posOrder = ["1B", "2B", "SS", "3B", "LF", "CF", "RF"];
      const lineupPool = (pitchingTeam && Array.isArray(pitchingTeam.batters)) ? pitchingTeam.batters.slice(0, 9) : [];
      const pickPlayerByPos = (pos, usedSet) => {
        let found = lineupPool.find((b) => b && b.pos === pos && !usedSet.has(b));
        if (!found) found = lineupPool.find((b) => b && b.pos !== "DH" && !usedSet.has(b));
        if (!found) found = lineupPool.find((b) => b && !usedSet.has(b));
        if (found) usedSet.add(found);
        return found || null;
      };
      const usedRoster = new Set();
      const catcherPlayer = pickPlayerByPos("C", usedRoster);
      this.catcherPlayerInfo = catcherPlayer;
      this.catcherRig.torso.material = this._makeJerseyMaterial(
        pitColor,
        catcherPlayer && catcherPlayer.number != null ? String(catcherPlayer.number) : "C",
        pitSec,
        pitText,
        "catcher"
      );
      this.catcherRig.accentMat.color.set(pitColor);
      this.catcherRig.darkMat.color.set(pitSec);
      if (this.catcherRig.helmetMat) this.catcherRig.helmetMat.color.set(pitSec || pitColor);
      this._setRigGloveHand(this.catcherRig, "R");

      this.fielderRosterInfo = [];
      this.fielders.forEach((f, idx) => {
        const assignedPlayer = pickPlayerByPos(posOrder[idx], usedRoster);
        this.fielderRosterInfo[idx] = assignedPlayer;
        const numStr = assignedPlayer && assignedPlayer.number != null ? String(assignedPlayer.number) : String(idx + 3);
        f.torso.material = this._makeJerseyMaterial(pitColor, numStr, pitSec, pitText, "fielder");
        f.accentMat.color.set(pitColor);
        f.darkMat.color.set(pitSec);
        this._setRigGloveHand(f, (assignedPlayer && assignedPlayer.throws) || "R");
        this._resetRigLimbs(f);
      });

      // Idle Lead-Off Runners wear batting team's jersey
      this.runners.forEach((r, idx) => {
        r.root.visible = !!(bases && bases[idx]);
        r.torso.material = this._makeJerseyMaterial(batColor, (bases && bases[idx]) ? bases[idx].number : "R", batSec, batText, "runner");
        r.accentMat.color.set(batColor);
        r.darkMat.color.set(batSec);
        r.root.position.copy(this.runnerCoords[idx]);
        this._resetRigLimbs(r);
      });
    }

    _resetRigLimbs(rig) {
      rig.root.position.y = 0;
      rig.root.rotation.x = 0;
      rig.root.rotation.z = 0;
      rig.upper.position.y = 0.9;
      rig.upper.rotation.set(0, 0, 0);
      rig.leftLeg.position.y = 0.44;
      rig.rightLeg.position.y = 0.44;
      rig.leftLeg.rotation.set(0, 0, 0);
      rig.rightLeg.rotation.set(0, 0, 0);
      rig.leftArmPivot.rotation.set(0, 0, 0);
      rig.rightArmPivot.rotation.set(0, 0, 0);
    }

    _lerpAngle(a, b, t) {
      let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (diff < -Math.PI) diff += Math.PI * 2;
      return a + diff * t;
    }

    // Launch synchronized 3D base-running animations for batter + all advancing runners!
    startBaseRunning(plans, battingTeam) {
      this.stopBaseRunning();
      if (!plans || plans.length === 0) return;

      const batColor = battingTeam.colors.primary;
      const batSec = battingTeam.colors.secondary;
      const batText = battingTeam.colors.textOnPrimary || null;

      // Hide static lead-off runners that are now actively running
      plans.forEach((pl) => {
        if (pl.startBase >= 1 && pl.startBase <= 3 && this.runners[pl.startBase - 1]) {
          this.runners[pl.startBase - 1].root.visible = false;
        }
      });

      this.baseRunStates = plans.slice(0, 4).map((pl, idx) => {
        const rig = this.runningPool[idx];
        rig.torso.material = this._makeJerseyMaterial(batColor, pl.number != null ? pl.number : "R", batSec, batText, "runner");
        rig.accentMat.color.set(batColor);
        rig.darkMat.color.set(batSec);
        this._resetRigLimbs(rig);

        // Batter-runner launches right from the actual left/right batter's box position!
        const startPt = pl.startBase === 0 && this.batterRig
          ? this.batterRig.root.position.clone()
          : this._pointOnBasepath(pl.startBase, false);
        rig.root.position.copy(startPt);
        rig.root.visible = (pl.delay || 0) <= 0;
        if (pl.startBase === 0 && (pl.delay || 0) <= 0 && this.batterRig) {
          this.batterRig.root.visible = false;
        }

        // Authentic visual pacing so runners round bases briskly and naturally in sync with outfield throws!
        const speedMult = pl.speed ? clamp(0.88 + (pl.speed - 75) * 0.007, 0.86, 1.18) : 1.0;
        let basesPerSec = 0.54 * speedMult; // Brisk athletic sprint (~1.85s per base)
        if (pl.style === "homerun") basesPerSec = 0.92; // Full 4-base HR lap finishes crisply (~4.3s) so Home Plate stomp is ALWAYS shown!
        else if (pl.style === "jog") basesPerSec = 0.48; // Crisp walk jog
        else if (pl.style === "steal") basesPerSec = (pl.overrideRate || 0.72);

        return {
          rig,
          isBatter: pl.startBase === 0,
          highlightRing: pl.startBase === 0 || !!pl.highlightRing,
          startBoxPos: pl.startBase === 0 ? startPt.clone() : null,
          startBase: pl.startBase,
          endBase: pl.endBase,
          progress: pl.startBase,
          style: pl.style || "sprint",
          delay: pl.delay || 0,
          elapsed: 0,
          dustTimer: 0,
          basesPerSec,
          finished: false,
          homeTouchActive: false,
          homeTouchTimer: 0
        };
      });
    }

    getScoringRunnerState() {
      // Prioritize a SAFE runner heading home (endBase === 4); ignore runners tagged/forced out before the plate!
      const scorers = this.baseRunStates.filter((rs) => rs.endBase >= 4 && !rs.isTaggedOut && !rs.isTaggedOutAtHome);
      if (scorers.length === 0) return null;
      scorers.sort((a, b) => b.progress - a.progress);
      return scorers[0];
    }

    triggerHomePlateScoreRing() {
      if (!this.homePlateScoreRing) return;
      this.homePlateScoreRing.visible = true;
      this.homePlateScoreRing.scale.setScalar(1);
      this.homePlateScoreRing.material.opacity = 0.95;
      this.homePlateRingLife = 0.85;
    }

    // Trigger catcher pop-up throwdown to 2B (2-6), 3B (2-5), OR Home Plate tag play (2U) against Steal of Home!
    startCatcherThrowdown(targetBaseKey, instantCover = false) {
      if (targetBaseKey === "HOME") {
        // Play at Home Plate! Catcher stands up & lunges toward 3rd-base line to apply the tag!
        const platePos = new THREE.Vector3(0.15, 1.15, -0.2);
        if (this.catcherRig) {
          this.catcherRig.root.visible = true;
          this.catcherRig.root.position.set(0.35, 0, -0.25);
          this.catcherRig.root.scale.set(1, 0.94, 1);
          this.catcherRig.root.rotation.y = -Math.PI * 0.65; // Face 3rd-base line!
          this.catcherRig.leftArmPivot.rotation.x = -1.55;
          this.fielderThrowAnim = { active: true, rig: this.catcherRig, t: 0, duration: 0.45 };
        }
        return {
          startPos: new THREE.Vector3(0.3, 1.15, 0.35),
          endPos: platePos,
          coverRole: "C",
          scoreCode: "2U"
        };
      }

      const dest = this.getBaseWorldPos(targetBaseKey);
      const startPos = new THREE.Vector3(0, 1.48, 1.1);
      const coverRole = targetBaseKey === "3B" ? 3 : 2; // 3B (#5) covers 3rd; SS (#6) covers 2nd!
      const scoreCode = targetBaseKey === "3B" ? "2-5" : "2-6";

      if (this.catcherRig) {
        this.catcherRig.root.visible = true;
        this.catcherRig.root.position.set(0, 0, 1.15);
        this.catcherRig.root.scale.set(1, 0.92, 1);
        this.catcherRig.root.rotation.y = Math.atan2(dest.x - startPos.x, dest.z - startPos.z);
        this.fielderThrowAnim = { active: true, rig: this.catcherRig, t: 0, duration: 0.36 };
      }

      const coverRig = this.getRigByRoleIdx(coverRole);
      if (coverRig) {
        const destGround = new THREE.Vector3(dest.x, 0, dest.z);
        const coverDist = Math.hypot(destGround.x - coverRig.root.position.x, destGround.z - coverRig.root.position.z);
        if (!instantCover && coverDist > 0.65) {
          this.coverRunAnim = {
            active: true,
            rig: coverRig,
            startPos: coverRig.root.position.clone(),
            endPos: destGround,
            facePos: new THREE.Vector3(startPos.x, 0, startPos.z),
            t: 0,
            duration: 0.34
          };
        } else {
          coverRig.root.position.copy(destGround);
          this._resetRigLimbs(coverRig);
          coverRig.root.rotation.y = Math.atan2(startPos.x - dest.x, startPos.z - dest.z);
          coverRig.leftArmPivot.rotation.x = -1.4;
        }
      }

      return { startPos, endPos: dest, coverRole, scoreCode };
    }

    // Trigger pitcher spin-and-snap pickoff throw to 1B (1-3), 2B (1-4), or 3B (1-5)!
    startPitcherPickoff(targetBaseKey) {
      const dest = this.getBaseWorldPos(targetBaseKey);
      const startPos = new THREE.Vector3(0, 1.65, -18.44);
      const coverRole = targetBaseKey === "3B" ? 3 : targetBaseKey === "2B" ? 1 : 0; // 3B(#5), 2B(#4), or 1B(#3)
      const scoreCode = targetBaseKey === "3B" ? "1-5" : targetBaseKey === "2B" ? "1-4" : "1-3";

      if (this.pitcherRig) {
        this.pitcherRig.root.rotation.y = Math.atan2(dest.x - startPos.x, dest.z - startPos.z);
        this.fielderThrowAnim = { active: true, rig: this.pitcherRig, t: 0, duration: 0.36 };
      }

      const coverRig = this.getRigByRoleIdx(coverRole);
      if (coverRig) {
        const destGround = new THREE.Vector3(dest.x, 0, dest.z);
        const coverDist = Math.hypot(destGround.x - coverRig.root.position.x, destGround.z - coverRig.root.position.z);
        if (coverDist > 0.65) {
          this.coverRunAnim = {
            active: true,
            rig: coverRig,
            startPos: coverRig.root.position.clone(),
            endPos: destGround,
            facePos: new THREE.Vector3(startPos.x, 0, startPos.z),
            t: 0,
            duration: 0.28
          };
        } else {
          coverRig.root.position.copy(destGround);
          this._resetRigLimbs(coverRig);
          coverRig.root.rotation.y = Math.atan2(startPos.x - dest.x, startPos.z - dest.z);
          coverRig.leftArmPivot.rotation.x = -1.4;
        }
      }

      // Snap the lead-off runner scrambling back onto the base bag with a dirt dive puff!
      const rIdx = targetBaseKey === "3B" ? 2 : targetBaseKey === "2B" ? 1 : 0;
      if (this.runners[rIdx] && this.runners[rIdx].root.visible) {
        this.runners[rIdx].root.position.set(dest.x, 0, dest.z);
        this._spawnDirtPuff(dest, 1.3);
      }

      return { startPos, endPos: dest, coverRole, scoreCode };
    }

    startWalkOffCelebration(winningTeam, heroNumber = "24") {
      this.stopBaseRunning();
      this.stopWalkOffCelebration();
      this.hideBall();
      if (this.runners) this.runners.forEach((r) => { r.root.visible = false; });
      if (this.umpireRig) this.umpireRig.root.visible = false;
      if (this.catcherRig) this.catcherRig.root.visible = false;

      const pri = winningTeam.colors.primary;
      const sec = winningTeam.colors.secondary;
      const txt = winningTeam.colors.textOnPrimary || null;

      // Position the Walk-Off Hero right on Home Plate!
      if (this.batterRig) {
        this.batterRig.root.visible = true;
        this.batterRig.torso.material = this._makeJerseyMaterial(pri, heroNumber, sec, txt, "batter");
        this.batterRig.accentMat.color.set(pri);
        this.batterRig.darkMat.color.set(sec);
        if (this.batterRig.helmetMat) this.batterRig.helmetMat.color.set(sec || pri);
        this._resetRigLimbs(this.batterRig);
        this.batterRig.root.position.set(0, 0, 0.15);
        this.batterRig.root.rotation.y = Math.PI;
        if (this.batterRig.batGroup) this.batterRig.batGroup.visible = false;
      }

      // Launch 4 teammates sprinting from the 1B / 3B dugout flanks to mob Home Plate!
      const dugoutStarts = [
        new THREE.Vector3(7.5, 0, -4.5),
        new THREE.Vector3(8.8, 0, -2.0),
        new THREE.Vector3(-7.5, 0, -4.2),
        new THREE.Vector3(-8.4, 0, -1.6)
      ];
      const mobTargets = [
        new THREE.Vector3(1.18, 0, -0.45),
        new THREE.Vector3(1.05, 0, 0.92),
        new THREE.Vector3(-1.18, 0, -0.38),
        new THREE.Vector3(-0.98, 0, 0.96)
      ];
      const sampleNums = (winningTeam.batters || []).slice(0, 4).map((b, i) => (b && b.number != null ? String(b.number) : String(10 + i)));

      const mates = this.runningPool.map((rig, idx) => {
        rig.torso.material = this._makeJerseyMaterial(pri, sampleNums[idx] || String(idx + 7), sec, txt, "runner");
        rig.accentMat.color.set(pri);
        rig.darkMat.color.set(sec);
        this._resetRigLimbs(rig);
        rig.root.position.copy(dugoutStarts[idx]);
        rig.root.visible = true;
        return {
          rig,
          start: dugoutStarts[idx].clone(),
          target: mobTargets[idx].clone(),
          phase: idx * 1.4,
          arrived: false
        };
      });

      this.walkOffAnim = {
        active: true,
        t: 0,
        splashFired1: false,
        splashFired2: false,
        fwWave2: false,
        mates
      };
      this.crowdExcitement = 1.65;
      this.triggerHomePlateScoreRing();
      this.launchFireworks();
      this.setCameraMode("walkoff_celeb", { w: 0 });
    }

    stopWalkOffCelebration() {
      if (this.walkOffAnim) {
        this.walkOffAnim.mates.forEach((m) => {
          m.rig.root.visible = false;
          this._resetRigLimbs(m.rig);
        });
        this.walkOffAnim = null;
      }
      if (this.batterRig && this.batterRig.batGroup) {
        this.batterRig.batGroup.visible = true;
      }
    }

    spawnWaterCoolerSplash(origin = new THREE.Vector3(0, 1.35, 0.15)) {
      const dropGeo = new THREE.SphereGeometry(0.065, 6, 6);
      const colors = [0x7dd3fc, 0xe0f2fe, 0x38bdf8, 0xfef08a, 0xffffff];
      for (let i = 0; i < 48; i++) {
        const isConfetti = i % 5 === 0;
        const mat = new THREE.MeshBasicMaterial({
          color: colors[i % colors.length],
          transparent: true,
          opacity: isConfetti ? 0.95 : 0.85
        });
        const mesh = new THREE.Mesh(dropGeo, mat);
        mesh.position.set(
          origin.x + (Math.random() - 0.5) * 0.7,
          origin.y + Math.random() * 0.5,
          origin.z + (Math.random() - 0.5) * 0.7
        );
        if (isConfetti) mesh.scale.set(1.4, 0.5, 1.4);
        this.scene.add(mesh);
        const ang = Math.random() * Math.PI * 2;
        const spd = 1.6 + Math.random() * 3.8;
        this.waterDrops.push({
          mesh,
          vel: new THREE.Vector3(Math.cos(ang) * spd, 3.2 + Math.random() * 4.4, Math.sin(ang) * spd),
          life: 1.15 + Math.random() * 0.55,
          maxLife: 1.65
        });
      }
    }

    resetPitcherAndCatcherPose() {
      this.stopWalkOffCelebration();
      this.strikeoutAnim.active = false;
      this.preCoverPitcher1B = false;
      if (this.pitcherRig) {
        this.pitcherRig.root.rotation.y = 0;
        this._resetRigLimbs(this.pitcherRig);
        this.pitcherRig.root.position.set(0, 0.28, -18.44);
      }
      if (this.catcherRig) {
        this.catcherRig.root.position.set(0, -0.25, 1.42);
        this.catcherRig.root.scale.set(1, 0.72, 1);
        this.catcherRig.root.rotation.y = Math.PI;
        this._resetRigLimbs(this.catcherRig);
      }
      if (this.umpireRig) {
        this.umpireRig.root.rotation.y = Math.PI;
        this._resetRigLimbs(this.umpireRig);
      }
      if (this.batterRig) {
        this._resetBatterStance();
      }
    }

    // Prepare all character poses cleanly for the 3D slow-motion Strikeout Replay!
    prepareSlowMoStrikeoutReplay({ throws = "R", bats = "R" } = {}) {
      this.strikeoutAnim.active = false;
      this.swingAnim.active = false;
      this.kReplayCamInfo = { throws, bats };
      if (this.pitcherRig) {
        this.pitcherRig.root.rotation.y = 0;
        this._resetRigLimbs(this.pitcherRig);
        this.pitcherRig.root.position.set(0, 0.28, -18.44);
        this._setRigGloveHand(this.pitcherRig, throws);
      }
      if (this.batterRig) {
        this.batterRig.root.visible = true;
        this.swingAnim.bats = bats;
        this._resetBatterStance();
      }
      if (this.catcherRig) {
        this.catcherRig.root.visible = true;
        this.catcherRig.root.position.set(0, -0.25, 1.42);
        this.catcherRig.root.scale.set(1, 0.72, 1);
        this.catcherRig.root.rotation.y = Math.PI;
        this._resetRigLimbs(this.catcherRig);
        this.catcherRig.leftArmPivot.rotation.x = -1.35; // Target glove raised!
      }
      if (this.umpireRig) {
        this.umpireRig.root.visible = true;
        this.umpireRig.root.rotation.y = Math.PI;
        this._resetRigLimbs(this.umpireRig);
      }
      // Slow-motion pitching delivery matching the pitcher's real arm slot!
      this.pitchAnim = { active: true, t: 0.34, duration: 1.25, throws, delivery: this.pitcherStyle ? this.pitcherStyle.delivery : "overhand" };
    }

    // Prepare clean character poses for Home Run Multi-Angle Slow-Motion Replay!
    prepareSlowMoHrReplay({ throws = "R", bats = "R", admiring = false } = {}) {
      this.strikeoutAnim.active = false;
      this.swingAnim.active = false;
      this.stopBaseRunning();
      this.hrReplayCamInfo = { throws, bats };
      if (this.runners) this.runners.forEach((r) => { r.root.visible = false; });

      if (this.pitcherRig) {
        this.pitcherRig.root.rotation.y = 0;
        this._resetRigLimbs(this.pitcherRig);
        this.pitcherRig.root.position.set(0, 0.28, -18.44);
        this._setRigGloveHand(this.pitcherRig, throws);
      }
      if (this.batterRig) {
        this.batterRig.root.visible = true;
        this.swingAnim.bats = bats;
        this._resetBatterStance();
        if (admiring) {
          // Hold triumphant HR follow-through pose watching the moonshot sail out!
          const dir = bats === "L" ? -1 : 1;
          this.batterRig.upper.rotation.y = dir * 1.45;
          if (this.batterRig.batGroup) {
            this.batterRig.batGroup.rotation.z = dir * -1.35;
            this.batterRig.batGroup.rotation.x = 1.25;
          }
        }
      }
      if (this.catcherRig) {
        this.catcherRig.root.visible = true;
        this.catcherRig.root.position.set(0, -0.25, 1.42);
        this.catcherRig.root.scale.set(1, 0.72, 1);
        this.catcherRig.root.rotation.y = Math.PI;
        this._resetRigLimbs(this.catcherRig);
      }
      if (this.umpireRig) {
        this.umpireRig.root.visible = true;
        this.umpireRig.root.rotation.y = Math.PI;
        this._resetRigLimbs(this.umpireRig);
      }
      if (!admiring) {
        this.pitchAnim = { active: true, t: 0.45, duration: 1.35, throws };
      }
    }

    // Angle 3 of HR Replay: launch the HR slugger rounding 3B and stomping Home Plate in front of home_plate_cam!
    startHrHomeTouchReplay({ batter, battingTeam }) {
      this.stopBaseRunning();
      if (this.runners) this.runners.forEach((r) => { r.root.visible = false; });
      if (this.batterRig) this.batterRig.root.visible = false;
      this.startBaseRunning([
        {
          startBase: 3.16,
          endBase: 4,
          number: batter.number,
          speed: batter.speed || 82,
          style: "homerun",
          highlightRing: true,
          delay: 0
        }
      ], battingTeam);
      this.crowdExcitement = 1.0;
    }

    // Prepare synchronized 3D poses & runner approach for each stage of the 3-Angle Steal Replay!
    prepareSlowMoStealReplay({ stage, steal, throwData, battingTeam, stageDur }) {
      this.strikeoutAnim.active = false;
      this.swingAnim.active = false;
      this.stopBaseRunning();
      this.resetFielders();
      this.resetPitcherAndCatcherPose();
      if (this.runners) this.runners.forEach((r) => { r.root.visible = false; });

      const targetBaseKey = throwData.targetBaseKey;
      const isSafe = !!throwData.isSafe;
      const isStealHome = !!throwData.isStealHome;
      this.stealReplayCamInfo = { targetBaseKey, isSafe, isStealHome };

      // Position catcher & covering infielder cleanly for the steal tag play
      this.startCatcherThrowdown(targetBaseKey, stage !== "steal_catcher");

      const leadTo = steal.leadToBase;
      if (stage === "steal_catcher") {
        // Angle 1: Full slow-motion throwdown & steal sprint!
        const plans = steal.runners.map((item) => {
          const startProg = item.fromBase + 0.14;
          const isLead = item.fromBase === steal.leadFromBase;
          const stopProg = (!isSafe && isLead) ? (item.toBase - 0.12) : item.toBase;
          const rate = Math.max(0.18, (stopProg - startProg) / (stageDur * (isSafe ? 0.74 : 0.94)));
          return {
            startBase: startProg,
            endBase: item.toBase,
            number: item.runner.number,
            speed: item.runner.speed || 85,
            style: "steal",
            overrideRate: rate,
            highlightRing: isLead,
            delay: 0
          };
        });
        this.startBaseRunning(plans, battingTeam);
        if (!isSafe) {
          this.baseRunStates.forEach((rs) => {
            if (rs.endBase === leadTo) {
              rs.isTaggedOut = true;
              if (isStealHome) rs.isTaggedOutAtHome = true;
            }
          });
        }
      } else if (stage === "steal_tag") {
        // Angle 2: Ultra slow-motion (0.30x) dirt-level slide & tag close-up right at the bag/plate!
        const leadItem = steal.runners.find((it) => it.fromBase === steal.leadFromBase) || steal.runners[steal.runners.length - 1];
        const startProg = Math.max(leadItem.fromBase, leadItem.toBase - 0.44);
        const stopProg = isSafe ? leadItem.toBase : (leadItem.toBase - 0.12);
        const arriveFrac = isSafe ? 0.64 : 0.76;
        const rate = Math.max(0.12, (stopProg - startProg) / (stageDur * arriveFrac));
        this.startBaseRunning([
          {
            startBase: startProg,
            endBase: leadItem.toBase,
            number: leadItem.runner.number,
            speed: leadItem.runner.speed || 85,
            style: "steal",
            overrideRate: rate,
            highlightRing: true,
            delay: 0
          }
        ], battingTeam);
        if (!isSafe && this.baseRunStates[0]) {
          this.baseRunStates[0].isTaggedOut = true;
          if (isStealHome) this.baseRunStates[0].isTaggedOutAtHome = true;
        }
      } else {
        // Angle 3: Verdict Close-Up!
        const leadItem = steal.runners.find((it) => it.fromBase === steal.leadFromBase) || steal.runners[steal.runners.length - 1];
        if (isSafe && isStealHome) {
          // Stomp Home Plate celebration!
          this.startBaseRunning([
            {
              startBase: 3.62,
              endBase: 4,
              number: leadItem.runner.number,
              speed: leadItem.runner.speed || 88,
              style: "steal",
              overrideRate: 0.72,
              highlightRing: true,
              delay: 0
            }
          ], battingTeam);
          this.crowdExcitement = 1.0;
        } else {
          // Static verdict tableau on/in front of the bag!
          const finalProg = isSafe ? leadItem.toBase : (leadItem.toBase - 0.12);
          this.startBaseRunning([
            {
              startBase: finalProg,
              endBase: leadItem.toBase,
              number: leadItem.runner.number,
              speed: leadItem.runner.speed || 85,
              style: "sprint",
              overrideRate: 0.5,
              highlightRing: isSafe,
              delay: 0
            }
          ], battingTeam);
          if (this.baseRunStates[0]) {
            const rs = this.baseRunStates[0];
            rs.finished = true;
            this._resetRigLimbs(rs.rig);
            if (isSafe) {
              rs.rig.root.rotation.y = leadItem.toBase === 2 ? 0 : Math.PI * 0.75;
              rs.rig.rightArmPivot.rotation.x = -2.45; // Fist-pump SAFE celebration!
              this.crowdExcitement = 0.72;
            } else {
              rs.isTaggedOut = true;
              rs.rig.upper.rotation.x = 0.3; // Slumped tagged-out pose!
              if (this.batterRunnerRing) this.batterRunnerRing.visible = false;
              const coverRole = targetBaseKey === "HOME" ? "C" : targetBaseKey === "3B" ? 3 : 2;
              const coverRig = this.getRigByRoleIdx(coverRole);
              if (coverRig) coverRig.rightArmPivot.rotation.x = -2.35; // Defender holds ball up triumphantly!
            }
          }
        }
      }
    }

    // Apply tactical defensive alignment ("in" | "normal" | "deep") with optional smooth jog animation!
    setDefenseShift(shift = "normal", animate = false) {
      const preset = (DEFENSE_SHIFT_PRESETS && DEFENSE_SHIFT_PRESETS[shift]) || (DEFENSE_SHIFT_PRESETS && DEFENSE_SHIFT_PRESETS.normal);
      if (!preset || !this.fielders || this.fielders.length < 7) return;
      this.defenseShift = shift;
      const starts = [];
      const ends = [];
      this.fielders.forEach((f, idx) => {
        const pt = preset[idx];
        if (!pt) return;
        f.home.set(pt.x, 0, pt.z);
        starts.push(f.root.position.clone());
        ends.push(new THREE.Vector3(pt.x, 0, pt.z));
      });
      if (animate && !this.fielderTarget && !this.fieldingScoopAnim.active) {
        this.defenseShiftAnim = { active: true, t: 0, duration: 0.48, starts, ends };
      } else {
        this.defenseShiftAnim = null;
        if (!this.fielderTarget && !this.fieldingScoopAnim.active) {
          this.fielders.forEach((f) => {
            f.root.position.copy(f.home);
            f.root.rotation.y = Math.atan2(-f.home.x, -f.home.z);
            this._resetRigLimbs(f);
          });
        }
      }
    }

    // Prepare synchronized 3D slow-motion poses for the 3-Angle Web Gem / Outfield Assist Replay!
    prepareSlowMoWebGemReplay({ stage, wg, stageDur }) {
      this.strikeoutAnim.active = false;
      this.swingAnim.active = false;
      this.defenseShiftAnim = null;
      this.stopBaseRunning();
      this.resetFielders();
      this.resetPitcherAndCatcherPose();
      if (this.runners) this.runners.forEach((r) => { r.root.visible = false; });

      const fIdx = wg.fielderIdx;
      const fRig = this.getRigByRoleIdx(fIdx);
      const ic = wg.interceptPos || { x: 0, y: 1.5, z: -85 };
      const isWall = wg.playStyle === "wall_rob_hr" || wg.playStyle === "wall_jump";
      const isDive = wg.playStyle === "of_dive";
      this.webGemReplayCamInfo = {
        targetBaseKey: wg.targetBaseKey || "HOME",
        isWallPlay: isWall,
        isDive,
        fielderPos: new THREE.Vector3(ic.x, 0, ic.z)
      };

      if (wg.kind === "catch") {
        // Angle 1..3 for Diving Catch / Wall-Jump / HR Robbery!
        const startHome = wg.fielderStartPos ? new THREE.Vector3(wg.fielderStartPos.x, 0, wg.fielderStartPos.z) : (fRig ? fRig.home.clone() : new THREE.Vector3(0, 0, -82));
        const catchGround = new THREE.Vector3(ic.x, 0, ic.z);
        const dirFromHome = new THREE.Vector3().subVectors(catchGround, startHome);
        const dLen = dirFromHome.length();
        const runStart = dLen > 0.5
          ? catchGround.clone().addScaledVector(dirFromHome.normalize(), -Math.min(7.5, Math.max(3.6, dLen * 0.65)))
          : catchGround.clone().add(new THREE.Vector3(0, 0, 5.2));
        const safeRunStart = clampInsideOutfieldWall(runStart.x, runStart.z, 1.35);

        if (stage === "wg_approach" && fRig) {
          fRig.root.position.set(safeRunStart.x, 0, safeRunStart.z);
          this._resetRigLimbs(fRig);
          this.activeFielderIdx = typeof fIdx === "number" ? fIdx : -1;
          this.activeFielderRole = fIdx;
          this.fielderTarget = catchGround.clone();
          this.fielderGroundMode = false;
          this.fielderPlayStyle = wg.outfieldPlay || null;
          const runDist = fRig.root.position.distanceTo(catchGround);
          this.fielderRunSpeed = clamp(runDist / Math.max(0.5, stageDur * 0.92), 2.4, 8.5);
          this.showFlyLandingRing(catchGround, stageDur * 0.92, true, false);
        } else if (stage === "wg_catch" && fRig) {
          this.hideFlyLandingRing();
          fRig.root.position.copy(catchGround);
          this._resetRigLimbs(fRig);
          this.startFieldingScoop({
            roleIdx: fIdx,
            style: wg.playStyle || "of_dive",
            ballPos: ic,
            targetPos: this.getBaseWorldPos("2B"),
            duration: Math.max(0.95, stageDur * 0.92)
          });
          this.crowdExcitement = 1.0;
        } else if (fRig) {
          // Angle 3: Hero celebration orbit around the outfielder proudly raising his glove!
          this.hideFlyLandingRing();
          const finalSpot = this.fieldingScoopAnim && this.fieldingScoopAnim.endPos ? this.fieldingScoopAnim.endPos.clone() : catchGround;
          const safeHero = clampInsideOutfieldWall(finalSpot.x, finalSpot.z, 1.35);
          fRig.root.position.set(safeHero.x, 0, safeHero.z);
          this._resetRigLimbs(fRig);
          fRig.root.rotation.y = Math.atan2(-safeHero.x, -safeHero.z);
          const gloveArm = fRig.throws === "L" ? fRig.rightArmPivot : fRig.leftArmPivot;
          gloveArm.rotation.x = -2.55; // Hold the leather glove skyward!
          this.webGemReplayCamInfo.fielderPos.set(safeHero.x, 0, safeHero.z);
          this.crowdExcitement = 1.0;
        }
      } else {
        // Angle 1..3 for Outfield Laser Cannon Assist (OUT AT HOME / 3B / 2B)!
        const targetKey = wg.targetBaseKey || "HOME";
        const basePos = this.getBaseWorldPos(targetKey);
        const throwStart = wg.throwStartPos ? new THREE.Vector3(wg.throwStartPos.x, 0, wg.throwStartPos.z) : new THREE.Vector3(ic.x, 0, ic.z);
        const safeThrowStart = clampInsideOutfieldWall(throwStart.x, throwStart.z, 1.3);
        const recvRole = targetKey === "HOME" ? "C" : targetKey === "3B" ? 3 : 2;
        const recvRig = this.getRigByRoleIdx(recvRole);

        if (stage === "wg_throw" && fRig) {
          fRig.root.position.set(safeThrowStart.x, 0, safeThrowStart.z);
          this._resetRigLimbs(fRig);
          fRig.root.rotation.y = Math.atan2(basePos.x - safeThrowStart.x, basePos.z - safeThrowStart.z);
          this.fielderThrowAnim = { active: true, rig: fRig, t: 0, duration: Math.max(0.75, stageDur * 0.55) };
          if (recvRig && recvRole !== "C") {
            recvRig.root.position.set(basePos.x, 0, basePos.z);
            this._resetRigLimbs(recvRig);
            recvRig.root.rotation.y = Math.atan2(safeThrowStart.x - basePos.x, safeThrowStart.z - basePos.z);
            recvRig.leftArmPivot.rotation.x = -1.45;
          } else if (this.catcherRig && recvRole === "C") {
            this.catcherRig.root.visible = true;
            this.catcherRig.root.position.set(0.35, 0, -0.25);
            this.catcherRig.root.scale.set(1, 0.94, 1);
            this.catcherRig.root.rotation.y = -Math.PI * 0.65;
            this.catcherRig.leftArmPivot.rotation.x = -1.55;
          }
        } else if (stage === "wg_tag") {
          // Ultra slow-motion dirt-level tag play at HOME / 3B / 2B!
          if (recvRole === "C" && this.catcherRig) {
            this.catcherRig.root.visible = true;
            this.catcherRig.root.position.set(0.35, 0, -0.25);
            this.catcherRig.root.scale.set(1, 0.94, 1);
            this.catcherRig.root.rotation.y = -Math.PI * 0.65;
            this.catcherRig.leftArmPivot.rotation.x = -1.58;
          } else if (recvRig) {
            recvRig.root.position.set(basePos.x, 0, basePos.z);
            this._resetRigLimbs(recvRig);
            recvRig.root.rotation.y = Math.atan2(safeThrowStart.x - basePos.x, safeThrowStart.z - basePos.z);
            recvRig.leftArmPivot.rotation.x = -1.45;
          }
          const endBaseNum = wg.targetNum || (targetKey === "HOME" ? 4 : targetKey === "3B" ? 3 : 2);
          const startProg = Math.max(0, endBaseNum - 0.44);
          const stopProg = endBaseNum - 0.12;
          const rate = Math.max(0.12, (stopProg - startProg) / (stageDur * 0.78));
          this.startBaseRunning([
            {
              startBase: startProg,
              endBase: endBaseNum,
              number: wg.runnerNumber != null ? wg.runnerNumber : 0,
              speed: 82,
              style: "sprint",
              overrideRate: rate,
              highlightRing: true,
              delay: 0
            }
          ], wg.battingTeam);
          if (this.baseRunStates[0]) {
            this.baseRunStates[0].isTaggedOut = true;
            if (targetKey === "HOME") this.baseRunStates[0].isTaggedOutAtHome = true;
          }
        } else if (fRig) {
          // Angle 3: Hero orbit saluting the cannon-armed outfielder!
          fRig.root.position.set(safeThrowStart.x, 0, safeThrowStart.z);
          this._resetRigLimbs(fRig);
          fRig.root.rotation.y = Math.atan2(-safeThrowStart.x, -safeThrowStart.z);
          const throwArm = fRig.throws === "L" ? fRig.leftArmPivot : fRig.rightArmPivot;
          throwArm.rotation.x = -2.45;
          this.webGemReplayCamInfo.fielderPos.set(safeThrowStart.x, 0, safeThrowStart.z);
          this.crowdExcitement = 1.0;
        }
      }
    }

    snapCatcherGloveOnReplay() {
      if (this.catcherRig) {
        this.catcherRig.leftArmPivot.rotation.x = -1.78;
      }
      if (this.umpireRig) {
        this.umpireRig.rightArmPivot.rotation.x = -2.45;
      }
    }

    // Trigger broadcast 3D Pitcher Strikeout Celebration (fist pump, clutch double-fist roar hop, or ice-cold strut!)
    startStrikeoutCelebration({ throws = "R", style = "fist_pump", isClutch = false } = {}) {
      this.pitchAnim.active = false;
      this.swingAnim.active = false;
      this.strikeoutAnim = {
        active: true,
        t: 0,
        duration: isClutch ? 2.25 : 1.95,
        throws,
        style,
        isClutch,
        ringFired: false
      };
      this.crowdExcitement = Math.max(this.crowdExcitement, isClutch ? 0.96 : 0.65);

      // Stand catcher up briefly in celebration & make umpire visible for the Strike 3 punch-out!
      if (this.catcherRig) {
        this.catcherRig.root.visible = true;
        this.catcherRig.root.position.set(0, 0, 1.38);
        this.catcherRig.root.scale.set(1, 0.92, 1);
        this.catcherRig.rightArmPivot.rotation.x = -2.35;
      }
      if (this.umpireRig) {
        this.umpireRig.root.visible = true;
        this._resetRigLimbs(this.umpireRig);
      }
    }

    triggerMoundKRing(isClutch = false) {
      if (!this.moundKRing) return;
      this.moundKRing.material.color.setHex(isClutch ? 0xfbbf24 : 0x38bdf8);
      this.moundKRing.visible = true;
      this.moundKRing.scale.setScalar(1);
      this.moundKRing.material.opacity = 0.95;
      this.moundKRingLife = 0.9;
    }

    // Authentic ABS "Tap Cap / Tap Helmet" gesture animation when challenging a call!
    startAbsTapMotion(isPitcherSide = false) {
      const rig = isPitcherSide ? this.pitcherRig : this.batterRig;
      if (!rig) return;
      rig.rightArmPivot.rotation.x = -2.45;
      setTimeout(() => {
        if (rig && rig.rightArmPivot) rig.rightArmPivot.rotation.x = 0;
      }, 450);
    }

    getBatterRunnerState() {
      return this.baseRunStates.find((rs) => rs.isBatter) || null;
    }

    stopBaseRunning() {
      this.baseRunStates = [];
      if (this.runningPool) {
        this.runningPool.forEach((rig) => {
          rig.root.visible = false;
          this._resetRigLimbs(rig);
        });
      }
      if (this.batterRunnerRing) {
        this.batterRunnerRing.visible = false;
      }
      if (this.batterRig) {
        this.batterRig.root.visible = true;
      }
    }

    restoreLeadOffRunners(bases) {
      this.stopBaseRunning();
      if (!this.runners) return;
      this.runners.forEach((r, idx) => {
        r.root.visible = !!(bases && bases[idx]);
        r.root.position.copy(this.runnerCoords[idx]);
        this._resetRigLimbs(r);
      });
    }

    stopTaggedOutStealerAtHome() {
      this.stopTaggedOutRunners();
    }

    stopTaggedOutRunners() {
      this.baseRunStates.forEach((rs) => {
        if (rs.isTaggedOut || rs.isTaggedOutAtHome) {
          rs.finished = true;
          rs.homeTouchActive = false;
          this._resetRigLimbs(rs.rig);
          rs.rig.upper.rotation.x = 0.28;
          this._spawnDirtPuff(rs.rig.root.position, 1.8);
          if (rs.highlightRing && this.batterRunnerRing) this.batterRunnerRing.visible = false;
        }
      });
    }

    // Smoothly map continuous base progress [0..4] to 3D diamond position with authentic rounded corners
    _pointOnBasepath(prog, curveCorners = true) {
      const p = clamp(prog, 0, 4);
      const seg = Math.min(3, Math.floor(p));
      const f = p - seg;
      const a = this.diamondWaypoints[seg];
      const b = this.diamondWaypoints[seg + 1];
      const out = new THREE.Vector3().lerpVectors(a, b, f);

      // Subtle authentic banana-curve rounding around bases when running multiple bases
      if (curveCorners && seg >= 0 && seg <= 3) {
        const arc = Math.sin(f * Math.PI) * 0.75;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz) || 1;
        // Outward normal away from diamond center (0, -19.4)
        const nx = -dz / len;
        const nz = dx / len;
        out.x += nx * arc;
        out.z += nz * arc;
      }
      return out;
    }

    _spawnDirtPuff(pos, scale = 1.0) {
      const geo = new THREE.SphereGeometry(0.22 * scale, 7, 7);
      const mat = new THREE.MeshBasicMaterial({ color: 0xc89b72, transparent: true, opacity: 0.65 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos.x + (Math.random() - 0.5) * 0.35, 0.16, pos.z + (Math.random() - 0.5) * 0.35);
      this.scene.add(mesh);
      this.dirtPuffs.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 1.4, 1.2 + Math.random() * 1.1, (Math.random() - 0.5) * 1.4),
        life: 0.45,
        maxLife: 0.45
      });
    }

    setBatterBuntStance(flag) {
      this.batterBuntMode = !!flag;
      if (!this.swingAnim.active && this.batterRig) {
        this._resetBatterStance();
      }
    }

    _getBatterStancePose(bats = "R", stance = "classic") {
      const isLeft = bats === "L";
      const dir = isLeft ? -1 : 1;
      const presets = {
        classic: {
          rootY: 0,
          rootYaw: dir * Math.PI * 0.52,
          upperX: 0.05,
          upperY: -dir * 0.05,
          leadLegX: -0.05,
          backLegX: 0.05,
          batPos: { x: -dir * 0.21, y: 0.49, z: 0.22 },
          batRotX: 0.22,
          batRotZ: dir * 0.48,
          waggleAmp: 0.08,
          waggleSpeed: 4.5
        },
        open_slugger: {
          rootY: 0.01,
          rootYaw: dir * Math.PI * 0.43, // Visibly opened toward pitcher!
          upperX: -0.04,
          upperY: -dir * 0.14,
          leadLegX: -0.14,
          backLegX: 0.08,
          batPos: { x: -dir * 0.24, y: 0.62, z: 0.18 }, // High intimidating slugger hands
          batRotX: 0.16,
          batRotZ: dir * 0.24,
          waggleAmp: 0.11,
          waggleSpeed: 5.2
        },
        crouch: {
          rootY: -0.11, // Deep compact crouched athletic stance!
          rootYaw: dir * Math.PI * 0.51,
          upperX: 0.21,
          upperY: -dir * 0.04,
          leadLegX: -0.18,
          backLegX: 0.15,
          batPos: { x: -dir * 0.19, y: 0.40, z: 0.25 },
          batRotX: 0.28,
          batRotZ: dir * 0.66,
          waggleAmp: 0.055,
          waggleSpeed: 3.8
        },
        high_leg_kick: {
          rootY: 0.01,
          rootYaw: dir * Math.PI * 0.53,
          upperX: 0.03,
          upperY: -dir * 0.17,
          leadLegX: -0.06,
          backLegX: 0.07,
          batPos: { x: -dir * 0.23, y: 0.58, z: 0.19 },
          batRotX: 0.18,
          batRotZ: dir * 0.34,
          waggleAmp: 0.09,
          waggleSpeed: 4.8
        },
        closed_whip: {
          rootY: 0.0,
          rootYaw: dir * Math.PI * 0.57, // Slightly closed shoulder + tall vertical "神主牌" bat!
          upperX: 0.04,
          upperY: -dir * 0.19,
          leadLegX: 0.05,
          backLegX: -0.04,
          batPos: { x: -dir * 0.22, y: 0.60, z: 0.20 },
          batRotX: 0.10,
          batRotZ: dir * 0.09,
          waggleAmp: 0.12,
          waggleSpeed: 5.6
        }
      };
      return presets[stance] || presets.classic;
    }

    _resetBatterStance() {
      const bats = this.swingAnim.bats || "R";
      const isLeft = bats === "L";
      const dir = isLeft ? -1 : 1;
      const stance = (this.batterStyle && this.batterStyle.stance) || "classic";
      const batFinish = (this.batterStyle && this.batterStyle.batFinish) || "maple";

      this._setBatterGearSide(bats);
      this._applyBatFinish(batFinish);

      // LHB stands on +X (first base side) facing -X; RHB stands on -X (third base side) facing +X
      this.batterRig.leftLeg.position.y = 0.44;
      this.batterRig.rightLeg.position.y = 0.44;

      if (this.batterBuntMode) {
        // Authentic Square-Around Bunt Stance: face pitcher (-Z) and hold bat horizontally across chest!
        this.batterRig.root.position.set(isLeft ? 0.88 : -0.88, -0.05, 0.14);
        this.batterRig.root.rotation.y = Math.PI;
        this.batterRig.upper.rotation.set(0.18, 0, 0);
        this.batterRig.leftLeg.rotation.set(-0.1, 0, 0);
        this.batterRig.rightLeg.rotation.set(0.1, 0, 0);
        this.batterRig.leftArmPivot.rotation.set(-1.12, 0, -0.22);
        this.batterRig.rightArmPivot.rotation.set(-1.12, 0, 0.22);
        if (this.batterRig.batGroup) {
          this.batterRig.batGroup.position.set(isLeft ? 0.16 : -0.16, 0.36, 0.34);
          this.batterRig.batGroup.rotation.set(0.08, 0, isLeft ? 1.52 : -1.52);
        }
        return;
      }

      const pose = this._getBatterStancePose(bats, stance);
      this.batterRig.root.position.set(isLeft ? 0.88 : -0.88, pose.rootY, 0.14);
      this.batterRig.root.rotation.y = pose.rootYaw;
      this.batterRig.upper.rotation.set(pose.upperX, pose.upperY, 0);

      const leadLeg = isLeft ? this.batterRig.rightLeg : this.batterRig.leftLeg;
      const backLeg = isLeft ? this.batterRig.leftLeg : this.batterRig.rightLeg;
      leadLeg.rotation.set(pose.leadLegX, 0, 0);
      backLeg.rotation.set(pose.backLegX, 0, 0);

      // Raise both arms naturally to grip the bat handle over the back shoulder!
      const leadArm = isLeft ? this.batterRig.rightArmPivot : this.batterRig.leftArmPivot;
      const backArm = isLeft ? this.batterRig.leftArmPivot : this.batterRig.rightArmPivot;
      const highHandsBoost = stance === "open_slugger" || stance === "closed_whip" ? -0.24 : stance === "crouch" ? 0.12 : 0;
      leadArm.rotation.set(-1.08 + highHandsBoost, 0, -dir * 0.48);
      backArm.rotation.set(-1.26 + highHandsBoost, 0, -dir * 0.16);

      if (this.batterRig.batGroup) {
        this.batterRig.batGroup.position.set(pose.batPos.x, pose.batPos.y, pose.batPos.z);
        this.batterRig.batGroup.rotation.set(pose.batRotX, 0, pose.batRotZ);
      }
    }

    _buildBallAndTrail() {
      // Baseball with red seam accent
      const c = document.createElement("canvas");
      c.width = 128;
      c.height = 128;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(20, 64, 42, -1.2, 1.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(108, 64, 42, Math.PI - 1.2, Math.PI + 1.2);
      ctx.stroke();

      const ballGeo = new THREE.SphereGeometry(0.044, 16, 16); // realistic baseball proportions at home plate
      const ballMat = new THREE.MeshStandardMaterial({
        map: new THREE.CanvasTexture(c),
        emissive: 0xffffff,
        emissiveIntensity: 0.34,
        roughness: 0.3
      });
      this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
      this.ballMesh.castShadow = true;
      this.ballMesh.visible = false;
      this.scene.add(this.ballMesh);

      // Ground shadow under ball for effortless depth perception
      this.ballShadow = new THREE.Mesh(
        new THREE.CircleGeometry(0.13, 16),
        new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45 })
      );
      this.ballShadow.rotation.x = -Math.PI / 2;
      this.ballShadow.position.y = 0.04;
      this.ballShadow.visible = false;
      this.scene.add(this.ballShadow);

      // Dynamic glowing trail (24 points)
      this.trailMax = 26;
      const positions = new Float32Array(this.trailMax * 3);
      this.trailGeo = new THREE.BufferGeometry();
      this.trailGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      this.trailMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, linewidth: 2 });
      this.trailLine = new THREE.Line(this.trailGeo, this.trailMat);
      this.trailLine.frustumCulled = false;
      this.trailLine.visible = false;
      this.scene.add(this.trailLine);

      // Container for 3D Multi-Pitch Tunneling Overlay Trajectories shown during K REPLAY!
      this.atBatTrailsGroup = new THREE.Group();
      this.scene.add(this.atBatTrailsGroup);

      // Pro Broadcast 3D Fly-Ball Landing Target Ring (shows exact landing spot & shrinks as ball descends!)
      this.flyLandingRingGroup = new THREE.Group();
      this.flyLandingRingOuter = new THREE.Mesh(
        new THREE.RingGeometry(1.42, 1.72, 32),
        new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide, transparent: true, opacity: 0.62, depthWrite: false })
      );
      this.flyLandingRingOuter.rotation.x = -Math.PI / 2;
      this.flyLandingRingInner = new THREE.Mesh(
        new THREE.RingGeometry(0.18, 1.4, 32),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.28, depthWrite: false })
      );
      this.flyLandingRingInner.rotation.x = -Math.PI / 2;
      this.flyLandingRingInner.position.y = 0.004;
      this.flyLandingRingGroup.add(this.flyLandingRingOuter, this.flyLandingRingInner);
      this.flyLandingRingGroup.position.set(0, 0.058, -80);
      this.flyLandingRingGroup.visible = false;
      this.scene.add(this.flyLandingRingGroup);
    }

    showFlyLandingRing(pos, totalTime = 1.6, isWebGem = false, isHitDrop = false) {
      if (!this.flyLandingRingGroup || !pos) return;
      const safe = clampInsideOutfieldWall(pos.x, pos.z, 0.8);
      this.flyLandingRingGroup.position.set(safe.x, 0.058, safe.z);
      this.flyLandingRingGroup.visible = true;
      const outerCol = isWebGem ? 0xfbbf24 : isHitDrop ? 0xfb7185 : 0xf8fafc;
      const innerCol = isWebGem ? 0xfef08a : isHitDrop ? 0xf43f5e : 0x38bdf8;
      this.flyLandingRingOuter.material.color.setHex(outerCol);
      this.flyLandingRingInner.material.color.setHex(innerCol);
      this.flyLandingRingInner.scale.setScalar(1.0);
      this.flyLandingRingState = {
        active: true,
        totalTime: Math.max(0.35, totalTime || 1.5),
        elapsed: 0,
        isWebGem: !!isWebGem
      };
    }

    hideFlyLandingRing() {
      this.flyLandingRingState.active = false;
      if (this.flyLandingRingGroup) this.flyLandingRingGroup.visible = false;
    }

    // Visual shockwave & padded wall spark burst when a deep drive bangs off the outfield fence!
    triggerWallImpact(pos) {
      if (!pos) return;
      const ringGeo = new THREE.RingGeometry(0.28, 0.52, 24);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      const inwardAngle = Math.atan2(-pos.x, -pos.z);
      ring.position.set(pos.x, clamp(pos.y || 1.8, 0.5, 3.1), pos.z);
      ring.rotation.y = inwardAngle;
      this.scene.add(ring);
      this.wallImpactEffects.push({ mesh: ring, life: 0.55, maxLife: 0.55 });
      this._spawnDirtPuff(new THREE.Vector3(pos.x, 0.25, pos.z), 1.65);
    }

    _spawnTurfSpray(pos, scale = 1.0, isDirt = false) {
      const col = isDirt ? 0xb88055 : 0x2f8548;
      const count = 3;
      for (let i = 0; i < count; i++) {
        const geo = new THREE.SphereGeometry((0.14 + Math.random() * 0.08) * scale, 6, 6);
        const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.72 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(pos.x + (Math.random() - 0.5) * 0.45, 0.14, pos.z + (Math.random() - 0.5) * 0.45);
        this.scene.add(mesh);
        this.dirtPuffs.push({
          mesh,
          vel: new THREE.Vector3((Math.random() - 0.5) * 2.4, 1.3 + Math.random() * 1.4, (Math.random() - 0.5) * 2.4),
          life: 0.42,
          maxLife: 0.42
        });
      }
    }

    _sampleAtBatPitchPoint(item, u) {
      const st = item.start || { x: -0.42, y: 1.88, z: -17.2 };
      const pl = item.plate || { x: 0, y: 0.85, z: 0 };
      const bx = item.breakX || 0;
      const by = item.breakY || 0;
      const preEndX = pl.x - bx;
      const preEndY = pl.y - by;
      const lateBreak = Math.pow(Math.max(0, u), 2.25);
      const arcBoost = Math.sin(clamp(u, 0, 1) * Math.PI) * (item.pitchType === "CB" ? 0.32 : 0.08);
      return new THREE.Vector3(
        st.x + (preEndX - st.x) * u + bx * lateBreak,
        Math.max(0.06, st.y + (preEndY - st.y) * u + by * lateBreak + arcBoost),
        st.z + (0 - st.z) * u
      );
    }

    _makePitchNumSprite(num, colorHex, isFinal) {
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext("2d");
      const cssCol = "#" + (colorHex >>> 0).toString(16).padStart(6, "0");

      if (isFinal) {
        ctx.strokeStyle = "#fef08a";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(32, 32, 27, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = cssCol;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(32, 32, 21, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.font = "900 28px 'Bahnschrift', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(num), 32, 34);

      const tex = new THREE.CanvasTexture(c);
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.setScalar(isFinal ? 0.24 : 0.19);
      return sprite;
    }

    clearAtBatPitchTrails() {
      if (!this.atBatTrailsGroup) return;
      while (this.atBatTrailsGroup.children.length > 0) {
        const child = this.atBatTrailsGroup.children[0];
        this.atBatTrailsGroup.remove(child);
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          if (child.material.map) child.material.map.dispose();
          child.material.dispose();
        }
      }
    }

    // Render glowing 3D Pitch-Tunneling Overlay Tubes for EVERY pitch thrown during this at-bat!
    showAtBatPitchTrails(atBatPitches) {
      this.clearAtBatPitchTrails();
      if (!atBatPitches || atBatPitches.length === 0) return;

      // Subtle 3D Electronic Strike Zone reference frame at Home Plate (z = 0) so pitch break is unmistakable!
      const sz = global.CPBLPhysics.STRIKE_ZONE;
      const szEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sz.halfWidth * 2, sz.halfHeight * 2, 0.015));
      const szFrame = new THREE.LineSegments(
        szEdges,
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42 })
      );
      szFrame.position.set(0, sz.centerY, 0);
      this.atBatTrailsGroup.add(szFrame);

      atBatPitches.forEach((item, idx) => {
        const isFinal = idx === atBatPitches.length - 1;
        const pts = [];
        const segs = 26;
        for (let i = 0; i <= segs; i++) {
          pts.push(this._sampleAtBatPitchPoint(item, i / segs));
        }

        const curve = new THREE.CatmullRomCurve3(pts);
        const tubeGeo = new THREE.TubeGeometry(curve, 32, isFinal ? 0.026 : 0.019, 6, false);
        const tubeMat = new THREE.MeshBasicMaterial({
          color: item.color || 0x38bdf8,
          transparent: true,
          opacity: isFinal ? 0.38 : 0.62
        });
        const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
        this.atBatTrailsGroup.add(tubeMesh);

        // Translucent pitch crossing sphere + numbered badge right at Home Plate (z = 0)!
        const endPt = pts[pts.length - 1];
        const dotGeo = new THREE.SphereGeometry(isFinal ? 0.044 : 0.036, 10, 10);
        const dotMat = new THREE.MeshBasicMaterial({
          color: item.color || 0x38bdf8,
          transparent: true,
          opacity: isFinal ? 0.85 : 0.72
        });
        const dotMesh = new THREE.Mesh(dotGeo, dotMat);
        dotMesh.position.copy(endPt);
        this.atBatTrailsGroup.add(dotMesh);

        const numSprite = this._makePitchNumSprite(item.pitchNum, item.color || 0x38bdf8, isFinal);
        numSprite.position.set(endPt.x, endPt.y + (isFinal ? 0.14 : 0.11), endPt.z + 0.04);
        this.atBatTrailsGroup.add(numSprite);
      });
    }

    _buildStrikeZone3D() {
      const sz = global.CPBLPhysics.STRIKE_ZONE;
      const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sz.halfWidth * 2, sz.halfHeight * 2, 0.02));
      this.sz3D = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32 }));
      this.sz3D.position.set(0, sz.centerY, 0);
      this.sz3D.visible = false; // Keep batting view clean with zero overlapping 3D pre-aim wireframe
      this.scene.add(this.sz3D);
    }

    setCameraMode(mode, focusVec = null) {
      const prevMode = this.cameraMode;
      this.cameraMode = mode;

      // Hide umpire & catcher during behind-the-plate batting camera (just like Pro Yakyu Rising / Prospi)
      // so the strike zone and pitcher view are 100% unobstructed; show them in pitching/follow/lobby views!
      const hideBehindPlate = mode === "batting";
      if (this.umpireRig) this.umpireRig.root.visible = !hideBehindPlate;
      if (this.catcherRig) this.catcherRig.root.visible = !hideBehindPlate;

      if (mode === "lobby") {
        this.camPosTarget.set(22, 16, 26);
        this.camLookTarget.set(0, 4, -36);
      } else if (mode === "batting") {
        // Classic Pro Yakyu Rising low broadcast batting perspective aligned cleanly with 3D Strike Zone at z = 0
        this.camPosTarget.set(0, 1.02, 3.92);
        this.camLookTarget.set(0, 0.90, -16.5);
      } else if (mode === "pitching") {
        // Over-the-shoulder mound camera
        const side = this.pitchAnim.throws === "L" ? 0.95 : -0.95;
        this.camPosTarget.set(side, 2.08, -21.8);
        this.camLookTarget.set(0, 1.06, 0);
      } else if (mode === "follow" && focusVec) {
        this.camPosTarget.set(clamp(focusVec.x * 0.25, -18, 18), 7.5, 11.5);
        this.camLookTarget.copy(focusVec);
      } else if (mode === "grounder_field" && focusVec) {
        // Dedicated broadcast infield/outfield groundball camera: clearly frames BOTH the rolling ball AND the charging/scooping fielder!
        const bp = focusVec.ballPos || focusVec;
        const fp = focusVec.fielderPos || bp;
        const scooping = !!focusVec.scooping;
        const wF = scooping ? 0.82 : 0.48;
        const lx = fp.x * wF + bp.x * (1 - wF);
        const lz = fp.z * wF + bp.z * (1 - wF);
        const isOutfield = lz <= -44;
        const backZ = isOutfield ? (scooping ? 19.5 : 26.0) : (scooping ? 15.2 : 21.2);
        const camY = isOutfield ? (scooping ? 6.6 : 8.4) : (scooping ? 5.1 : 6.5);
        this.camPosTarget.set(
          clamp(lx * (isOutfield ? 0.58 : 0.62), isOutfield ? -28 : -20, isOutfield ? 28 : 20),
          camY,
          clamp(lz + backZ, isOutfield ? -58 : -18, 12.5)
        );
        this.camLookTarget.set(lx, scooping ? 0.85 : 0.95, lz);
      } else if (mode === "outfield_track" && focusVec) {
        // Dynamic TV outfield broadcast camera: smoothly tracks the soaring baseball, sprinting outfielder & landing ring together!
        const bp = focusVec.ballPos || focusVec;
        const fp = focusVec.fielderPos || bp;
        const lp = focusVec.landingPos || fp;
        const progress = clamp(focusVec.progress || 0.35, 0, 1);
        const lookX = bp.x * (0.58 - progress * 0.24) + fp.x * (0.28 + progress * 0.22) + lp.x * 0.14;
        const lookZ = bp.z * (0.54 - progress * 0.2) + fp.z * (0.3 + progress * 0.22) + lp.z * 0.16;
        const lookY = clamp(bp.y * (0.68 - progress * 0.28) + 1.0, 1.1, 22);
        // Push camera smoothly from upper infield out toward mid-outfield so the outfielder is large, crisp, and dramatic!
        const camDistBack = THREE.MathUtils.lerp(56, 31, progress);
        const camX = clamp(lookX * (0.48 + progress * 0.26) + (lookX >= 0 ? -4.5 : 4.5), -44, 44);
        const camY = THREE.MathUtils.lerp(13.5, 8.8, progress) + clamp(bp.y * 0.16, 0, 5.5);
        const camZ = clamp(lookZ + camDistBack, -68, 12.5);
        this.camPosTarget.set(camX, camY, camZ);
        this.camLookTarget.set(lookX, lookY, lookZ);
      } else if (mode === "outfield_catch" && focusVec) {
        // Telephoto hero close-up framing the outfielder's diving catch, wall-leaping HR robbery, or crow-hop gather!
        const fp = focusVec.fielderPos || focusVec;
        const bp = focusVec.ballPos || fp;
        const isWall = !!focusVec.isWallPlay;
        const isDive = !!focusVec.isDive;
        const lx = fp.x * 0.78 + bp.x * 0.22;
        const lz = fp.z * 0.78 + bp.z * 0.22;
        const ly = isWall ? clamp(Math.max(1.85, (bp.y || 2.2) * 0.72), 1.6, 3.2) : (isDive ? 0.78 : 1.35);
        // Frame from the infield-angled side so the outfielder, leather glove, grass/warning-track & yellow fence rail pop crisply!
        const sideOffset = lx >= 0 ? -5.6 : 5.6;
        const backOffset = isWall ? 22.5 : isDive ? 16.5 : 18.8;
        const camY = isWall ? 5.2 : isDive ? 3.5 : 4.4;
        this.camPosTarget.set(
          clamp(lx + sideOffset, -54, 54),
          camY,
          clamp(lz + backOffset, -98, 4)
        );
        this.camLookTarget.set(lx, ly, lz);
      } else if (mode === "homerun" && focusVec) {
        this.camPosTarget.set(clamp(focusVec.x * 0.12, -10, 10), 3.4, 7.2);
        this.camLookTarget.copy(focusVec);
      } else if (mode === "diamond") {
        // Elevated infield broadcast angle showcasing runners rounding the bases!
        this.camPosTarget.set(0, 12.5, 15.5);
        this.camLookTarget.set(0, 1.2, -19.5);
      } else if (mode === "runner_chase") {
        // Dynamic close-up broadcast camera tracking the sprinting batter-runner directly!
        const br = this.getBatterRunnerState();
        if (br && br.rig.root.visible) {
          const p = br.rig.root.position;
          // Stay slightly toward home-plate/infield side so runner is always framed crisply against the dirt & grass
          const offsetX = p.x >= 0 ? -7.5 : 7.5;
          const offsetZ = 10.5;
          this.camPosTarget.set(clamp(p.x + offsetX, -28, 28), 5.6, clamp(p.z + offsetZ, -26, 14));
          this.camLookTarget.set(p.x, 1.15, p.z);
        } else {
          this.camPosTarget.set(0, 11.5, 14.5);
          this.camLookTarget.set(8, 1.2, -16);
        }
      } else if (mode === "throw_follow" && focusVec) {
        // Dynamic broadcast throw angle: pushes closer for outfield laser/relay throws, stays wide on infield DPs!
        const isDeepOutfield = focusVec.z < -42;
        if (isDeepOutfield) {
          this.camPosTarget.set(
            clamp(focusVec.x * 0.56 + (focusVec.x >= 0 ? -6 : 6), -36, 36),
            8.4,
            clamp(focusVec.z + 30, -64, 12.5)
          );
          this.camLookTarget.set(focusVec.x * 0.88, Math.max(1.3, focusVec.y * 0.72), focusVec.z * 0.92);
        } else {
          this.camPosTarget.set(clamp(focusVec.x * 0.35, -16, 16), 9.2, 13.5);
          this.camLookTarget.set(focusVec.x * 0.75, Math.max(1.2, focusVec.y * 0.65), focusVec.z * 0.85);
        }
      } else if (mode === "steal_cam" && focusVec) {
        // Tight dramatic low-angle infield camera focused on the base-stealing tag play!
        this.camPosTarget.set(clamp(focusVec.x * 0.45 + 6, -18, 18), 5.4, clamp(focusVec.z + 18, -12, 14));
        this.camLookTarget.set(focusVec.x, 1.15, focusVec.z);
      } else if (mode === "home_plate_cam") {
        // Classic TV low-angle Home Plate camera framing the 3rd-base line, Catcher & Home Plate pentagon!
        this.camPosTarget.set(4.8, 3.2, 7.6);
        this.camLookTarget.set(-1.4, 0.9, -2.2);
      } else if (mode === "strikeout_cam") {
        // Dramatic low-angle hero close-up in front of the mound capturing the pitcher's strikeout fist-pump & roar!
        const side = this.strikeoutAnim.throws === "L" ? -1 : 1;
        this.camPosTarget.set(side * 2.55, 1.52, -13.0);
        this.camLookTarget.set(0, 1.38, -18.2);
      } else if (mode === "k_replay_behind_pitcher" && focusVec) {
        // Angle 1: Directly behind the pitcher's throwing shoulder watching the slow-mo break down the tunnel!
        const side = this.kReplayCamInfo.throws === "L" ? 1 : -1;
        const progress = clamp((focusVec.z + 17.2) / 17.2, 0, 1);
        this.camPosTarget.set(side * (1.38 - progress * 0.22), 1.98 - progress * 0.14, -22.2 + progress * 1.85);
        this.camLookTarget.set(focusVec.x * 0.45, clamp(focusVec.y * 0.55 + 0.45, 0.85, 1.65), clamp(focusVec.z * 0.35, -7.5, 1.2));
      } else if (mode === "k_replay_side" && focusVec) {
        // Angle 2: Dramatic side-profile TV telephoto camera (open-front side of batter!) tracking break & whiff!
        const batSide = this.kReplayCamInfo.bats === "L" ? -1 : 1;
        const progress = clamp((focusVec.z + 17.2) / 17.2, 0, 1);
        const camX = batSide * (8.4 - progress * 4.2);
        const camY = 1.44 - progress * 0.26;
        const camZ = -6.2 + progress * 8.1;
        this.camPosTarget.set(camX, camY, camZ);
        this.camLookTarget.set(focusVec.x * 0.35, clamp(focusVec.y * 0.65 + 0.35, 0.82, 1.45), clamp(focusVec.z * 0.72, -13.5, 0.5));
      } else if (mode === "hr_replay_impact" && focusVec) {
        // HR Angle 1: Dramatic low-angle side telephoto right on the batter's open-front side capturing barrel impact!
        const batSide = this.hrReplayCamInfo.bats === "L" ? -1 : 1;
        const p = clamp(focusVec.w || 0, 0, 1);
        this.camPosTarget.set(batSide * (3.65 - p * 0.65), 1.06 + p * 0.14, 2.38 - p * 0.62);
        this.camLookTarget.set(clamp(focusVec.x * 0.45, -1.5, 1.5), clamp(focusVec.y * 0.6 + 0.45, 0.85, 1.9), clamp(focusVec.z * 0.3, -4.0, 0.5));
      } else if (mode === "hr_replay_flight" && focusVec) {
        // HR Angle 2: Hero low-angle behind Home Plate gazing past the admiring slugger up at the towering golden moonshot!
        const batSide = this.hrReplayCamInfo.bats === "L" ? -1 : 1;
        this.camPosTarget.set(-batSide * 2.2 + clamp(focusVec.x * 0.08, -4, 4), 1.68, 5.55);
        this.camLookTarget.set(focusVec.x * 0.92, Math.max(1.8, focusVec.y), focusVec.z * 0.95);
      } else if (mode === "steal_replay_catcher" && focusVec) {
        // Steal Angle 1: Behind catcher's right shoulder watching the laser throwdown (or 3B coach angle on Steal Home!)
        if (this.stealReplayCamInfo.isStealHome) {
          this.camPosTarget.set(-15.2, 1.95, -13.2);
          this.camLookTarget.set(-4.5, 0.95, -4.5);
        } else {
          this.camPosTarget.set(0.95, 1.92, 3.85);
          this.camLookTarget.set(focusVec.x * 0.85, Math.max(1.05, focusVec.y * 0.7), focusVec.z * 0.9);
        }
      } else if (mode === "steal_replay_tag" && focusVec) {
        // Steal Angle 2: Dirt-level telephoto close-up right next to the target bag/plate capturing the slide-vs-tag!
        const p = clamp(focusVec.w || 0, 0, 1);
        const key = this.stealReplayCamInfo.targetBaseKey;
        if (key === "HOME") {
          this.camPosTarget.set(3.85 - p * 0.75, 1.15, 3.35 - p * 0.55);
          this.camLookTarget.set(-0.75, 0.58, -0.75);
        } else if (key === "3B") {
          this.camPosTarget.set(-14.6 - p * 0.8, 1.24, -14.4 - p * 0.75);
          this.camLookTarget.set(-19.2, 0.58, -19.4);
        } else {
          // 2B bag at (0, 0, -38.79)
          this.camPosTarget.set(4.5 - p * 0.8, 1.24, -33.8 - p * 0.75);
          this.camLookTarget.set(0.25, 0.58, -38.7);
        }
      } else if (mode === "steal_replay_verdict" && focusVec) {
        // Steal Angle 3: Slow hero orbit around the bag showing SAFE fist-pump or OUT caught-stealing!
        const p = clamp(focusVec.w || 0, 0, 1);
        const key = this.stealReplayCamInfo.targetBaseKey;
        const basePos = this.getBaseWorldPos(key);
        const ang = 0.55 + p * 0.52;
        const dist = key === "HOME" ? 5.6 : 6.2;
        this.camPosTarget.set(basePos.x + Math.sin(ang) * dist, 2.05, basePos.z + Math.cos(ang) * dist);
        this.camLookTarget.set(basePos.x, 1.05, basePos.z);
      } else if (mode === "webgem_replay_approach" && focusVec) {
        // Web Gem Angle 1: Elevated outfield telephoto framing the descending ball & sprinting outfielder!
        const fp = focusVec.fielderPos || focusVec;
        const bp = focusVec.ballPos || fp;
        const lx = fp.x * 0.65 + bp.x * 0.35;
        const lz = fp.z * 0.65 + bp.z * 0.35;
        const side = lx >= 0 ? -7.5 : 7.5;
        this.camPosTarget.set(clamp(lx + side, -56, 56), 7.8, clamp(lz + 24, -92, 6));
        this.camLookTarget.set(lx, clamp(bp.y * 0.45 + 1.0, 1.1, 6.5), lz);
      } else if (mode === "webgem_replay_catch" && focusVec) {
        // Web Gem Angle 2: Dramatic dirt/wall-level ultra slow-mo close-up on the diving layout or wall-leaping robbery!
        const fp = focusVec.fielderPos || focusVec;
        const p = clamp(focusVec.w || 0, 0, 1);
        const isWall = !!this.webGemReplayCamInfo.isWallPlay;
        const sideSign = fp.x >= 0 ? -1 : 1;
        const camX = clamp(fp.x + sideSign * (isWall ? 6.8 - p * 1.4 : 5.4 - p * 1.0), -58, 58);
        const camY = isWall ? 2.85 + p * 0.65 : 1.35 + p * 0.35;
        const camZ = clamp(fp.z + (isWall ? 9.8 : 7.6) - p * 1.2, -108, 4);
        this.camPosTarget.set(camX, camY, camZ);
        this.camLookTarget.set(fp.x, isWall ? 2.35 : 0.72, fp.z);
      } else if (mode === "webgem_replay_throw" && focusVec) {
        // Assist Angle 1: Over the cannon-armed outfielder's throwing shoulder tracking the laser beam into the infield!
        const sp = focusVec.startPos || this.webGemReplayCamInfo.fielderPos;
        const bp = focusVec.ballPos || sp;
        const dx = bp.x - sp.x;
        const dz = bp.z - sp.z;
        const len = Math.max(1, Math.hypot(dx, dz));
        const backX = sp.x - (dx / len) * 6.8;
        const backZ = sp.z - (dz / len) * 6.8;
        const safeCam = clampInsideOutfieldWall(backX, backZ, 0.5);
        this.camPosTarget.set(safeCam.x, 3.1, safeCam.z);
        this.camLookTarget.set(bp.x * 0.85, Math.max(1.3, bp.y * 0.85), bp.z * 0.85);
      } else if (mode === "webgem_replay_tag" && focusVec) {
        // Assist Angle 2: Dirt-level telephoto close-up on Home Plate / 3B / 2B capturing the laser throw beating the slide!
        const p = clamp(focusVec.w || 0, 0, 1);
        const key = this.webGemReplayCamInfo.targetBaseKey || "HOME";
        if (key === "HOME") {
          this.camPosTarget.set(4.1 - p * 0.8, 1.22, 3.55 - p * 0.6);
          this.camLookTarget.set(-0.6, 0.62, -0.65);
        } else if (key === "3B") {
          this.camPosTarget.set(-14.2 - p * 0.85, 1.28, -14.2 - p * 0.75);
          this.camLookTarget.set(-19.1, 0.62, -19.3);
        } else {
          this.camPosTarget.set(4.6 - p * 0.85, 1.28, -33.6 - p * 0.75);
          this.camLookTarget.set(0.15, 0.62, -38.6);
        }
      } else if (mode === "webgem_replay_hero" && focusVec) {
        // Web Gem / Assist Angle 3: Cinematic slow orbit saluting the hero outfielder!
        const p = clamp(focusVec.w || 0, 0, 1);
        const fp = this.webGemReplayCamInfo.fielderPos || new THREE.Vector3(0, 0, -82);
        const ang = -0.55 + p * 1.1;
        const dist = 5.4;
        const cx = fp.x + Math.sin(ang) * dist;
        const cz = fp.z + Math.cos(ang) * dist;
        const safeC = cz < -18 ? clampInsideOutfieldWall(cx, cz, 0.6) : { x: cx, z: cz };
        this.camPosTarget.set(safeC.x, 2.05, safeC.z);
        this.camLookTarget.set(fp.x, 1.32, fp.z);
      } else if (mode === "walkoff_celeb") {
        // Grand Walk-Off Victory Hero Orbit around Home Plate dogpile & water-cooler splash!
        const p = clamp((focusVec && focusVec.w) || 0, 0, 1);
        const ang = -0.75 + p * 1.9;
        const dist = 6.2 - Math.sin(p * Math.PI) * 1.2;
        this.camPosTarget.set(Math.sin(ang) * dist, 2.15 + Math.sin(p * Math.PI) * 0.45, 0.15 + Math.cos(ang) * dist);
        this.camLookTarget.set(0, 1.22, 0.15);
      }

      // Authentic TV broadcast hard-cut when switching between Multi-Angle K / HR / Steal / Web Gem Replay cameras!
      const replayModes = [
        "k_replay_behind_pitcher",
        "k_replay_side",
        "hr_replay_impact",
        "hr_replay_flight",
        "steal_replay_catcher",
        "steal_replay_tag",
        "steal_replay_verdict",
        "webgem_replay_approach",
        "webgem_replay_catch",
        "webgem_replay_throw",
        "webgem_replay_tag",
        "webgem_replay_hero"
      ];
      const isReplayMode = replayModes.includes(mode);
      const wasReplayMode = replayModes.includes(prevMode);
      const isReplayCut =
        prevMode !== mode &&
        (isReplayMode || ((mode === "strikeout_cam" || mode === "home_plate_cam") && wasReplayMode));
      if (isReplayCut) {
        this.camera.position.copy(this.camPosTarget);
        this.camLookCurrent.copy(this.camLookTarget);
        this.camera.lookAt(this.camLookCurrent);
      }
    }

    // Project the EXACT 3D Home Plate Strike Zone (x ∈ [-halfWidth, +halfWidth], y ∈ [minY, maxY], z = 0)
    // onto 2D stage pixel coordinates so the batter's on-screen box matches the 3D baseball & ABS zone 100%!
    getProjectedStrikeZoneRect() {
      const sz = global.CPBLPhysics.STRIKE_ZONE;
      const rect = this.container.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;

      // Reuse cached batting projection camera (zero per-frame allocations!)
      if (!this._projBatCam) {
        this._projBatCam = new THREE.PerspectiveCamera(40, rect.width / rect.height, 0.2, 520);
        this._projBatCam.position.set(0, 1.02, 3.92);
        this._projBatCam.lookAt(0, 0.90, -16.5);
        this._projBatCam.updateMatrixWorld(true);
      }
      const aspect = rect.width / rect.height;
      if (Math.abs(this._projBatCam.aspect - aspect) > 0.0005) {
        this._projBatCam.aspect = aspect;
        this._projBatCam.updateProjectionMatrix();
      }

      const tl = new THREE.Vector3(-sz.halfWidth, sz.maxY, 0).project(this._projBatCam);
      const br = new THREE.Vector3(sz.halfWidth, sz.minY, 0).project(this._projBatCam);

      const left = ((tl.x + 1) * 0.5) * rect.width;
      const right = ((br.x + 1) * 0.5) * rect.width;
      const top = ((1 - tl.y) * 0.5) * rect.height;
      const bottom = ((1 - br.y) * 0.5) * rect.height;
      return {
        left,
        top,
        width: Math.max(40, right - left),
        height: Math.max(48, bottom - top)
      };
    }

    startPitchMotion(throws = "R", duration = 0.68, delivery = null) {
      this._setRigGloveHand(this.pitcherRig, throws);
      const del = delivery || (this.pitcherStyle && this.pitcherStyle.delivery) || "overhand";
      this.pitchAnim = { active: true, t: 0, duration, throws, delivery: del };
    }

    startSwingMotion(bats = "R", isPower = false, isHR = false, customDuration = null, isBunt = false) {
      const stance = (this.batterStyle && this.batterStyle.stance) || "classic";
      this.swingAnim = { active: true, t: 0, duration: customDuration || (isBunt ? 0.34 : isHR ? 0.92 : 0.46), bats, power: isPower, hrCelebrate: isHR, bunt: !!isBunt, stance };
    }

    setBallPosition(pos, trailColorHex = null, resetTrail = false) {
      this.ballActive = true;
      this.ballMesh.visible = true;
      this.ballShadow.visible = true;
      this.ballMesh.position.set(pos.x, Math.max(0.05, pos.y), pos.z);
      this.ballMesh.rotation.x += 0.48;
      this.ballMesh.rotation.z += 0.22;

      // Distance-adaptive visibility: realistic compact baseball near home plate, clear readability from mound & deep outfield
      const distToCam = this.camera.position.distanceTo(this.ballMesh.position);
      const visScale = clamp(0.88 + distToCam * 0.024, 0.92, 2.85);
      this.ballMesh.scale.setScalar(visScale);

      this.ballShadow.position.set(pos.x, 0.045, pos.z);
      const shadowScale = clamp(1.3 - pos.y * 0.04, 0.35, 1.4);
      this.ballShadow.scale.setScalar(shadowScale);

      if (trailColorHex !== null) this.trailMat.color.setHex(trailColorHex);
      if (resetTrail) {
        this.trailPoints = [];
      }
      this.trailPoints.push(new THREE.Vector3(pos.x, Math.max(0.08, pos.y), pos.z));
      if (this.trailPoints.length > this.trailMax) this.trailPoints.shift();

      const arr = this.trailGeo.attributes.position.array;
      for (let i = 0; i < this.trailMax; i++) {
        const pt = this.trailPoints[Math.min(i, this.trailPoints.length - 1)] || this.ballMesh.position;
        arr[i * 3] = pt.x;
        arr[i * 3 + 1] = pt.y;
        arr[i * 3 + 2] = pt.z;
      }
      this.trailGeo.attributes.position.needsUpdate = true;
      this.trailLine.visible = this.trailPoints.length > 1;
    }

    hideBall() {
      this.ballActive = false;
      this.ballMesh.visible = false;
      this.ballShadow.visible = false;
      this.trailLine.visible = false;
      this.trailPoints = [];
      this.hideFlyLandingRing();
    }

    // Official CPBL/MLB scoring metadata + active roster player info for our 7 fielders (0..6) & Catcher ("C")
    getFielderMeta(idx) {
      if (idx === "C") {
        const cp = this.catcherPlayerInfo || null;
        return {
          idx: "C",
          pos: "C",
          scoreNum: 2,
          label: "捕手",
          player: cp,
          playerName: cp ? cp.name : "",
          playerNumber: cp && cp.number != null ? cp.number : 2,
          fullLabel: cp ? `捕手 ${cp.name}` : "捕手"
        };
      }
      const table = [
        { idx: 0, pos: "1B", scoreNum: 3, label: "一壘手" },
        { idx: 1, pos: "2B", scoreNum: 4, label: "二壘手" },
        { idx: 2, pos: "SS", scoreNum: 6, label: "游擊手" },
        { idx: 3, pos: "3B", scoreNum: 5, label: "三壘手" },
        { idx: 4, pos: "LF", scoreNum: 7, label: "左外野手" },
        { idx: 5, pos: "CF", scoreNum: 8, label: "中外野手" },
        { idx: 6, pos: "RF", scoreNum: 9, label: "右外野手" }
      ];
      const base = table[idx] || table[2];
      const player = this.fielderRosterInfo && this.fielderRosterInfo[base.idx] ? this.fielderRosterInfo[base.idx] : null;
      return {
        ...base,
        player,
        playerName: player ? player.name : "",
        playerNumber: player && player.number != null ? player.number : base.scoreNum,
        fullLabel: player ? `${base.label} ${player.name}` : base.label
      };
    }

    getDefensiveRosterMap() {
      const map = {};
      for (let i = 0; i < 7; i++) {
        if (this.fielderRosterInfo && this.fielderRosterInfo[i]) {
          map[i] = this.fielderRosterInfo[i];
        }
      }
      return map;
    }

    getBaseWorldPos(key) {
      const map = {
        "1B": new THREE.Vector3(19.0, 1.35, -19.2),
        "2B": new THREE.Vector3(0.0, 1.35, -38.5),
        "3B": new THREE.Vector3(-19.0, 1.35, -19.2),
        "HOME": new THREE.Vector3(0.0, 1.2, 0.45),
        "MOUND": new THREE.Vector3(0.0, 1.5, -18.44)
      };
      return (map[key] || map["1B"]).clone();
    }

    getRigByRoleIdx(roleIdx) {
      if (roleIdx === "C") return this.catcherRig;
      if (roleIdx === "P") return this.pitcherRig;
      return this.fielders[roleIdx] || this.fielders[0];
    }

    getClosestFielderInfo(pos, preferActive = false) {
      if (preferActive && this.activeFielderRole === "C" && this.catcherRig) {
        return { ...this.getFielderMeta("C"), rig: this.catcherRig };
      }
      if (preferActive && this.activeFielderIdx >= 0 && this.fielders[this.activeFielderIdx]) {
        return { ...this.getFielderMeta(this.activeFielderIdx), rig: this.fielders[this.activeFielderIdx] };
      }
      const icVec = new THREE.Vector3(pos.x, 0, pos.z);
      // Prefer infielders on shallow infield balls (< 42m), outfielders on deeper balls (>= 44m)
      const distFromHome = Math.hypot(pos.x, pos.z);
      let bestIdx = 2;
      let bestScore = Infinity;
      this.fielders.forEach((f, idx) => {
        const isOF = idx >= 4;
        let d = f.root.position.distanceTo(icVec);
        if (distFromHome < 42 && isOF) d += 22;
        if (distFromHome >= 44 && !isOF) d += 24;
        if (d < bestScore) {
          bestScore = d;
          bestIdx = idx;
        }
      });
      return { ...this.getFielderMeta(bestIdx), rig: this.fielders[bestIdx] };
    }

    sendFielderToward(landingPos, interceptTime = 0.95, allowPitcherPreCover = false, isGroundBall = false, opts = {}) {
      if (!landingPos) {
        this.fielderTarget = null;
        this.activeFielderIdx = -1;
        this.activeFielderRole = null;
        this.fielderGroundMode = false;
        this.fielderPlayStyle = null;
        this.preCoverPitcher1B = false;
        this.secondaryFielderTargets = [];
        return;
      }
      const clampedTarget = landingPos.z < -18 ? clampInsideOutfieldWall(landingPos.x, landingPos.z, 1.25) : { x: landingPos.x, z: landingPos.z };
      this.fielderTarget = new THREE.Vector3(clampedTarget.x, 0, clampedTarget.z);
      this.fielderGroundMode = !!isGroundBall;
      this.fielderPlayStyle = opts.playType || null;
      this.fielderDirtTimer = 0;
      this.secondaryFielderTargets = [];

      if (opts.forcedIdx === "C" && this.catcherRig) {
        // Catcher pops up out of crouch to chase foul pop-ups behind Home Plate or short bunts in front of plate!
        this.activeFielderIdx = -1;
        this.activeFielderRole = "C";
        this.catcherRig.root.visible = true;
        this.catcherRig.root.scale.set(1, 1, 1);
        this.catcherRig.root.position.y = 0;
        const cDist = Math.hypot(clampedTarget.x - this.catcherRig.root.position.x, clampedTarget.z - this.catcherRig.root.position.z);
        this.fielderRunSpeed = clamp(cDist / Math.max(0.28, (interceptTime || 0.95) * 0.9), 7.5, 16.5);
        this.preCoverPitcher1B = false;
        return;
      }

      const forcedIdx = typeof opts.forcedIdx === "number" && this.fielders[opts.forcedIdx] ? opts.forcedIdx : -1;
      const best = forcedIdx >= 0
        ? { ...this.getFielderMeta(forcedIdx), rig: this.fielders[forcedIdx] }
        : this.getClosestFielderInfo(clampedTarget, false);
      this.activeFielderIdx = best.idx;
      this.activeFielderRole = best.idx;
      const dist = best.rig.root.position.distanceTo(this.fielderTarget);
      const isOF = best.idx >= 4;
      const arrivalLead = opts.playType === "diving_catch" ? 0.98 : opts.playType === "wall_jump" || opts.playType === "wall_rob_hr" ? 0.96 : 0.92;
      const minSpd = isOF ? 7.6 : 9.2;
      const maxSpd = isOF ? 16.8 : 22.0;
      this.fielderRunSpeed = clamp(dist / Math.max(0.28, (interceptTime || 0.95) * arrivalLead), minSpd, maxSpd);

      // ==================== PRO MULTI-FIELDER OUTFIELD TEAMWORK (BACKUP + PROACTIVE CUT-OFF RELAY!) ====================
      if (isOF) {
        const tx = clampedTarget.x;
        const tz = clampedTarget.z;
        const targetDistFromHome = Math.hypot(tx, tz);

        // 1. Adjacent Outfielder Backup: CF backs up LF/RF; LF/RF backs up CF on deep drives!
        let backupIdx = -1;
        if (best.idx === 4 || best.idx === 6) backupIdx = 5; // CF backs up LF or RF
        else if (best.idx === 5) backupIdx = tx <= 0 ? 4 : 6; // LF or RF backs up CF

        if (backupIdx >= 0 && this.fielders[backupIdx]) {
          const bRig = this.fielders[backupIdx];
          const bHome = bRig.home;
          // Angle behind the primary fielder along the ball's path to prevent extra bases on a bobble!
          const dirLen = Math.max(1, targetDistFromHome);
          const behindX = tx + (tx / dirLen) * 5.2;
          const behindZ = tz + (tz / dirLen) * 5.2;
          const bx = THREE.MathUtils.lerp(bHome.x, behindX, 0.58);
          const bz = THREE.MathUtils.lerp(bHome.z, behindZ, 0.58);
          const safeB = clampInsideOutfieldWall(bx, bz, 1.8);
          this.secondaryFielderTargets.push({
            idx: backupIdx,
            target: new THREE.Vector3(safeB.x, 0, safeB.z),
            speed: 8.6,
            role: "backup",
            facePos: new THREE.Vector3(tx, 0, tz),
            arrived: false
          });
        }

        // 2. Proactive Cut-Off / Relay Man (SS for LF/CF, 2B for RF) + Middle-Infield Base Coverage!
        const relayIdx = best.idx === 6 ? 1 : 2; // RF -> 2B(#4) cuts; LF/CF -> SS(#6) cuts!
        const cover2BIdx = relayIdx === 1 ? 2 : 1;
        const cutBaseKey = opts.cutOffTargetBase || (opts.isSacFly ? "HOME" : opts.isHit ? "HOME" : "2B");
        const baseDest = this.getBaseWorldPos(cutBaseKey);

        if (opts.isHit || opts.isSacFly || targetDistFromHome >= 66) {
          const cutLerp = (opts.isHit || opts.isSacFly) ? 0.5 : 0.35;
          const rx = THREE.MathUtils.lerp(baseDest.x, tx, cutLerp);
          const rz = THREE.MathUtils.lerp(baseDest.z, tz, cutLerp);
          this.secondaryFielderTargets.push({
            idx: relayIdx,
            target: new THREE.Vector3(clamp(rx, -36, 36), 0, clamp(rz, -64, -18)),
            speed: 9.2,
            role: (opts.isHit || opts.isSacFly) ? "cutoff" : "base_cover",
            facePos: new THREE.Vector3(tx, 0, tz),
            arrived: false
          });
          // Partner middle infielder covers 2B bag!
          this.secondaryFielderTargets.push({
            idx: cover2BIdx,
            target: new THREE.Vector3(0, 0, -38.5),
            speed: 8.8,
            role: "base_cover",
            facePos: new THREE.Vector3(tx, 0, tz),
            arrived: false
          });
          // 3B & 1B step onto their respective bags when runners may advance!
          if (opts.isHit) {
            this.secondaryFielderTargets.push({
              idx: 3,
              target: new THREE.Vector3(-19.0, 0, -19.2),
              speed: 7.4,
              role: "base_cover",
              facePos: new THREE.Vector3(tx, 0, tz),
              arrived: false
            });
            this.secondaryFielderTargets.push({
              idx: 0,
              target: new THREE.Vector3(19.0, 0, -19.2),
              speed: 7.4,
              role: "base_cover",
              facePos: new THREE.Vector3(tx, 0, tz),
              arrived: false
            });
          }
        }
      }

      // Pro baseball detail: when a grounder pulls 1B far off the bag, Pitcher immediately breaks off the mound toward 1B!
      const distFrom1B = Math.hypot(clampedTarget.x - 19.0, clampedTarget.z + 19.2);
      this.preCoverPitcher1B = !!(allowPitcherPreCover && best.idx === 0 && distFrom1B >= 9.5);
    }

    // Trigger authentic glove scoop, infield dive, outfield fly-catch, running catch, diving layout, wall-jump HR robbery, or crow-hop gather!
    startFieldingScoop({ roleIdx, style = "routine", ballPos, targetPos, duration = 0.3 }) {
      this.fielderTarget = null;
      this.fielderGroundMode = false;
      this.hideFlyLandingRing();
      const rig = this.getRigByRoleIdx(roleIdx);
      if (!rig) return;

      const curPos = rig.root.position.clone();
      curPos.y = 0;
      const bp = ballPos ? new THREE.Vector3(ballPos.x, Math.max(0.08, ballPos.y || 0.12), ballPos.z) : curPos.clone();
      const faceBallYaw = Math.atan2(-curPos.x, -curPos.z); // Square up toward Home Plate / incoming ball!
      const faceTargetYaw = targetPos
        ? Math.atan2(targetPos.x - curPos.x, targetPos.z - curPos.z)
        : faceBallYaw;

      // Determine lateral dive / slide direction relative to facing Home Plate (left = +1, right = -1)
      const homePos = rig.home || curPos;
      const moveX = curPos.x - homePos.x;
      const moveZ = curPos.z - homePos.z;
      const moveDist = Math.hypot(moveX, moveZ);
      const rightX = Math.cos(faceBallYaw);
      const rightZ = -Math.sin(faceBallYaw);
      const lateralDot = moveX * rightX + moveZ * rightZ;
      const diveSign = lateralDot >= 0 ? 1 : -1;

      // Compute momentum carry / crow-hop slide endpoint safely inside the outfield wall!
      let endPos = curPos.clone();
      if (style === "of_dive" || style === "of_running_catch") {
        const slideLen = style === "of_dive" ? 2.65 : 2.15;
        const dirX = moveDist > 0.3 ? (moveX / moveDist) : Math.sin(faceBallYaw + diveSign * Math.PI * 0.5);
        const dirZ = moveDist > 0.3 ? (moveZ / moveDist) : Math.cos(faceBallYaw + diveSign * Math.PI * 0.5);
        const clamped = clampInsideOutfieldWall(curPos.x + dirX * slideLen, curPos.z + dirZ * slideLen, 1.35);
        endPos.set(clamped.x, 0, clamped.z);
      } else if (style === "of_crow_hop" && targetPos) {
        const tdx = targetPos.x - curPos.x;
        const tdz = targetPos.z - curPos.z;
        const td = Math.hypot(tdx, tdz);
        if (td > 1.5) {
          const hopLen = Math.min(2.1, td * 0.25);
          const clamped = clampInsideOutfieldWall(curPos.x + (tdx / td) * hopLen, curPos.z + (tdz / td) * hopLen, 1.35);
          endPos.set(clamped.x, 0, clamped.z);
        }
      }

      const wallYaw = Math.atan2(curPos.x, curPos.z); // Facing toward the outfield wall for leaping catches
      const jumpHeight = style === "wall_rob_hr" ? 1.24 : style === "wall_jump" ? 0.92 : 0;

      this._resetRigLimbs(rig);
      this.fieldingScoopAnim = {
        active: true,
        rig,
        style,
        t: 0,
        duration: Math.max(0.18, duration),
        faceBallYaw,
        faceTargetYaw,
        wallYaw,
        diveSign,
        basePos: curPos.clone(),
        endPos,
        ballStart: bp,
        jumpHeight,
        burstDone: false
      };

      // Burst of infield dirt / outfield turf spray on glove scoop, diving layout, or wall leap!
      const isWarningTrack = Math.hypot(curPos.x, curPos.z) >= (getFenceDistanceAtAngle(Math.atan2(curPos.x, -curPos.z)) - 6.0);
      if (style === "dive") {
        this._spawnDirtPuff(curPos, 2.2);
      } else if (style === "of_dive") {
        this._spawnTurfSpray(curPos, 1.75, isWarningTrack);
        this.crowdExcitement = Math.max(this.crowdExcitement, 0.92);
      } else if (style === "wall_jump" || style === "wall_rob_hr") {
        this._spawnDirtPuff(curPos, 1.8);
        this.crowdExcitement = 1.0;
      } else if (style === "of_crow_hop" || style === "of_running_catch") {
        this._spawnTurfSpray(curPos, 1.2, isWarningTrack);
      } else if (style === "backhand" || style === "routine") {
        this._spawnDirtPuff(curPos, 1.35);
      }
    }

    // Live 3D position of the baseball tucked inside the catching/scooping glove, rising smoothly to throwing hand!
    getFieldingBallWorldPos() {
      const fs = this.fieldingScoopAnim;
      if (!fs || !fs.active || !fs.rig) return null;
      const p = clamp(fs.t / fs.duration, 0, 1);
      const pos = fs.rig.root.position;
      const yaw = fs.rig.root.rotation.y;
      const fwdX = Math.sin(yaw);
      const fwdZ = Math.cos(yaw);
      if (fs.style === "wall_jump" || fs.style === "wall_rob_hr") {
        const apexY = fs.style === "wall_rob_hr" ? 3.35 : 2.82;
        const y = p < 0.38
          ? THREE.MathUtils.lerp(apexY - 0.15, apexY, p / 0.38)
          : THREE.MathUtils.lerp(apexY, 1.52, (p - 0.38) / 0.62);
        return { x: pos.x + fwdX * 0.32, y: Math.max(0.8, y), z: pos.z + fwdZ * 0.32 };
      }
      if (fs.style === "of_dive") {
        const liftT = clamp((p - 0.42) / 0.58, 0, 1);
        const y = THREE.MathUtils.lerp(0.36, 1.55, liftT * liftT * (3 - 2 * liftT));
        const reach = THREE.MathUtils.lerp(0.95, 0.34, liftT);
        return { x: pos.x + fwdX * reach, y, z: pos.z + fwdZ * reach };
      }
      if (fs.style === "of_running_catch") {
        const y = THREE.MathUtils.lerp(1.75, 1.48, p);
        return { x: pos.x + fwdX * 0.46, y, z: pos.z + fwdZ * 0.46 };
      }
      if (fs.style === "fly_catch") {
        const y = THREE.MathUtils.lerp(2.02, 1.48, p);
        return { x: pos.x + fwdX * 0.42, y, z: pos.z + fwdZ * 0.42 };
      }
      if (fs.style === "of_crow_hop") {
        const liftT = clamp((p - 0.28) / 0.72, 0, 1);
        const y = THREE.MathUtils.lerp(0.24, 1.62, liftT * liftT * (3 - 2 * liftT)) + Math.max(0, pos.y);
        const reach = THREE.MathUtils.lerp(0.55, 0.32, liftT);
        return { x: pos.x + fwdX * reach, y, z: pos.z + fwdZ * reach };
      }
      const startY = fs.style === "dive" ? 0.16 : 0.24;
      const liftT = clamp((p - 0.32) / 0.68, 0, 1);
      const y = THREE.MathUtils.lerp(startY, 1.42, liftT * liftT * (3 - 2 * liftT));
      const reach = fs.style === "dive" ? THREE.MathUtils.lerp(0.85, 0.32, liftT) : THREE.MathUtils.lerp(0.55, 0.28, liftT);
      return { x: pos.x + fwdX * reach, y, z: pos.z + fwdZ * reach };
    }

    // Dramatic outfielder lunge/dive miss when a sinking liner just tips past their outstretched glove!
    triggerOutfieldDiveMiss(fielderIdx, ballPos) {
      if (fielderIdx == null || fielderIdx < 4 || fielderIdx > 6) return;
      const rig = this.fielders[fielderIdx];
      if (!rig || !ballPos) return;
      const startPos = rig.root.position.clone();
      startPos.y = 0;
      const dx = ballPos.x - startPos.x;
      const dz = ballPos.z - startPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.4 || dist > 9.0) return;

      const lungeDist = Math.min(2.8, dist * 0.68);
      const clamped = clampInsideOutfieldWall(
        startPos.x + (dx / dist) * lungeDist,
        startPos.z + (dz / dist) * lungeDist,
        1.4
      );
      const endPos = new THREE.Vector3(clamped.x, 0, clamped.z);
      const faceYaw = Math.atan2(-startPos.x, -startPos.z);
      const rightX = Math.cos(faceYaw);
      const rightZ = -Math.sin(faceYaw);
      const diveSign = (dx * rightX + dz * rightZ) >= 0 ? 1 : -1;

      this._resetRigLimbs(rig);
      this.infieldDiveMissAnim = {
        active: true,
        rig,
        startPos,
        endPos,
        faceYaw,
        diveSign,
        t: 0,
        duration: 0.52
      };
      this._spawnTurfSpray(endPos, 1.45, false);
    }

    // Dramatic infielder lunge/dive attempt as a sharp groundball shoots through the infield hole for a base hit!
    triggerInfieldDiveAttempt(infielderIdx, ballPos) {
      if (infielderIdx == null || infielderIdx < 0 || infielderIdx > 3) return;
      if (infielderIdx === this.activeFielderIdx) return; // Don't interrupt the active fielding player
      const rig = this.fielders[infielderIdx];
      if (!rig || !ballPos) return;

      const startPos = rig.root.position.clone();
      startPos.y = 0;
      const dx = ballPos.x - startPos.x;
      const dz = ballPos.z - startPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.5 || dist > 11.5) return;

      const lungeDist = Math.min(3.4, dist * 0.65);
      const endPos = new THREE.Vector3(
        startPos.x + (dx / dist) * lungeDist,
        0,
        startPos.z + (dz / dist) * lungeDist
      );
      const faceYaw = Math.atan2(-startPos.x, -startPos.z);
      const rightX = Math.cos(faceYaw);
      const rightZ = -Math.sin(faceYaw);
      const diveSign = (dx * rightX + dz * rightZ) >= 0 ? 1 : -1;

      this._resetRigLimbs(rig);
      this.infieldDiveMissAnim = {
        active: true,
        rig,
        startPos,
        endPos,
        faceYaw,
        diveSign,
        t: 0,
        duration: 0.62
      };
      this._spawnDirtPuff(endPos, 1.55);
    }

    // Execute one stage of a pro multi-stage defensive play (direct throw, cut-off relay, double-play pivot, or unassisted bag touch)
    executeDefenseStep(step) {
      this.fielderTarget = null;
      this.fielderGroundMode = false;
      this.fieldingScoopAnim.active = false;
      this.hideFlyLandingRing();
      const wasPreCovering = this.preCoverPitcher1B;
      this.preCoverPitcher1B = false;
      this.unassistedRunAnim.active = false;
      this.coverRunAnim.active = false;
      // Clear secondary target for whichever fielder is actively throwing or receiving this step
      this.secondaryFielderTargets = this.secondaryFielderTargets.filter(
        (st) => st.idx !== step.fromRole && st.idx !== step.toRole
      );
      if (step.toRole === "P" || step.fromRole === "P") {
        this.pitchAnim.active = false;
      } else if (wasPreCovering && this.pitcherRig) {
        this._resetRigLimbs(this.pitcherRig);
        const moundDist = Math.hypot(this.pitcherRig.root.position.x, this.pitcherRig.root.position.z + 18.44);
        this.pitcherRig.root.position.y = clamp(1 - moundDist / 3.2, 0, 1) * 0.28;
      }
      const fromRig = this.getRigByRoleIdx(step.fromRole);
      const toRig = step.toRole != null ? this.getRigByRoleIdx(step.toRole) : null;

      if (step.kind === "unassisted") {
        // e.g. 3U: First baseman scoops the ball and sprints directly onto the 1B bag himself (no teleport!)
        if (fromRig) {
          const curStart = fromRig.root.position.clone();
          curStart.y = 0;
          const endVec = new THREE.Vector3(step.endPos.x, 0, step.endPos.z);
          this._resetRigLimbs(fromRig);
          this.unassistedRunAnim = {
            active: true,
            rig: fromRig,
            startPos: curStart,
            endPos: endVec,
            t: 0,
            duration: step.duration
          };
        }
        return;
      }

      // Position thrower cleanly at pickup/pivot point (avoiding jarring teleport; launch ball right from fielder's real position!)
      if (fromRig) {
        if (step.fromRole !== "C" && step.fromRole !== "P") {
          const curDist = Math.hypot(fromRig.root.position.x - step.startPos.x, fromRig.root.position.z - step.startPos.z);
          if (curDist > 5.5) {
            const safeFrom = step.startPos.z < -18 ? clampInsideOutfieldWall(step.startPos.x, step.startPos.z, 1.25) : step.startPos;
            fromRig.root.position.set(safeFrom.x, 0, safeFrom.z);
          } else {
            step.startPos.x = fromRig.root.position.x;
            step.startPos.z = fromRig.root.position.z;
          }
        }
        this._resetRigLimbs(fromRig);
        const dx = step.endPos.x - fromRig.root.position.x;
        const dz = step.endPos.z - fromRig.root.position.z;
        fromRig.root.rotation.y = Math.atan2(dx, dz);
        this.fielderThrowAnim = { active: true, rig: fromRig, t: 0, duration: 0.44 };
      }

      // Covering defender / cut-off relay man SPRINTS smoothly to the bag/spot (never teleports, and never overwrites thrower!)
      if (toRig && toRig !== fromRig) {
        const isMoundDest = step.toRole === "P" && Math.hypot(step.endPos.x, step.endPos.z + 18.44) < 2;
        const destVec = new THREE.Vector3(step.endPos.x, isMoundDest ? 0.28 : 0, step.endPos.z);
        const startVec = toRig.root.position.clone();
        const coverDist = Math.hypot(destVec.x - startVec.x, destVec.z - startVec.z);

        if (step.toRole !== "C" && coverDist > 0.65) {
          this.coverRunAnim = {
            active: true,
            rig: toRig,
            startPos: startVec,
            endPos: destVec,
            facePos: new THREE.Vector3(step.startPos.x, 0, step.startPos.z),
            t: 0,
            duration: clamp(step.duration * 0.82, 0.24, 0.68)
          };
        } else {
          this._resetRigLimbs(toRig);
          if (step.toRole === "P" && destVec.y > 0) toRig.root.position.y = 0.28;
          const cx = step.startPos.x - toRig.root.position.x;
          const cz = step.startPos.z - toRig.root.position.z;
          toRig.root.rotation.y = Math.atan2(cx, cz);
          const toGloveArm = toRig.throws === "L" ? toRig.rightArmPivot : toRig.leftArmPivot;
          toGloveArm.rotation.x = -1.38;
        }
      }
    }

    resetFielders() {
      this.fielderTarget = null;
      this.activeFielderIdx = -1;
      this.activeFielderRole = null;
      this.fielderRunSpeed = 15.5;
      this.fielderGroundMode = false;
      this.fielderPlayStyle = null;
      this.fielderDirtTimer = 0;
      this.preCoverPitcher1B = false;
      this.secondaryFielderTargets = [];
      this.hideFlyLandingRing();
      this.fielderThrowAnim = { active: false, rig: null, t: 0, duration: 0.42 };
      this.unassistedRunAnim = { active: false, rig: null, startPos: null, endPos: null, t: 0, duration: 0.5 };
      this.coverRunAnim = { active: false, rig: null, startPos: null, endPos: null, facePos: null, t: 0, duration: 0.4 };
      this.fieldingScoopAnim = { active: false, rig: null, style: "routine", t: 0, duration: 0.3, faceBallYaw: 0, faceTargetYaw: 0, diveSign: 1, basePos: null, endPos: null, ballStart: null, jumpHeight: 0 };
      this.infieldDiveMissAnim = { active: false, rig: null, startPos: null, endPos: null, faceYaw: 0, diveSign: 1, t: 0, duration: 0.62 };
      this.fielders.forEach((f) => {
        f.root.position.copy(f.home);
        f.root.rotation.y = 0;
        this._resetRigLimbs(f);
      });
      if (this.catcherRig) {
        this.catcherRig.root.rotation.y = Math.PI;
        this.catcherRig.leftArmPivot.rotation.x = 0;
      }
    }

    launchFireworks() {
      this.crowdExcitement = 1.0;
      const colors = [0xfbbf24, 0x38bdf8, 0xf43f5e, 0x34d399, 0xffffff];
      for (let burst = 0; burst < 4; burst++) {
        const origin = new THREE.Vector3((burst - 1.5) * 26, 32 + Math.random() * 14, -126);
        const count = 42;
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array(count * 3);
        const vels = [];
        for (let i = 0; i < count; i++) {
          pos[i * 3] = origin.x;
          pos[i * 3 + 1] = origin.y;
          pos[i * 3 + 2] = origin.z;
          const theta = Math.random() * Math.PI * 2;
          const phi = Math.acos(2 * Math.random() - 1);
          const spd = 8 + Math.random() * 16;
          vels.push(new THREE.Vector3(
            Math.sin(phi) * Math.cos(theta) * spd,
            Math.cos(phi) * spd + 4,
            Math.sin(phi) * Math.sin(theta) * spd
          ));
        }
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        const mat = new THREE.PointsMaterial({ color: colors[burst % colors.length], size: 1.8, transparent: true, opacity: 1 });
        const pts = new THREE.Points(geo, mat);
        this.scene.add(pts);
        this.fireworks.push({ pts, vels, life: 1.8, maxLife: 1.8 });
      }
    }

    update(dt) {
      this.time += dt;

      // Gently scroll the curved outfield upper-deck LED ribbon marquee!
      if (this.ribbonTex) {
        this.ribbonTex.offset.x = (this.ribbonTex.offset.x + dt * 0.045) % 1;
      }

      // Lobby gentle cinematic pan
      if (this.cameraMode === "lobby") {
        const orbit = this.time * 0.14;
        this.camPosTarget.set(Math.sin(orbit) * 30, 15 + Math.sin(orbit * 0.7) * 2, 24 + Math.cos(orbit) * 8);
        this.camLookTarget.set(0, 4, -36);
      } else if (this.cameraMode === "runner_chase") {
        // If a scoring runner is heading down the 3rd-base line toward Home Plate, auto-frame Home Plate!
        const scorer = this.getScoringRunnerState();
        if (scorer && (scorer.progress >= 3.15 || scorer.homeTouchActive)) {
          this.camPosTarget.set(4.8, 3.2, 7.6);
          this.camLookTarget.set(-1.4, 0.9, -2.2);
        } else {
          // Otherwise follow the lead scoring runner or batter-runner around the diamond!
          const targetRunner = (scorer && scorer.rig.root.visible) ? scorer : this.getBatterRunnerState();
          if (targetRunner && targetRunner.rig.root.visible) {
            const p = targetRunner.rig.root.position;
            const offsetX = p.x >= 0 ? -7.5 : 7.5;
            this.camPosTarget.set(clamp(p.x + offsetX, -28, 28), 5.6, clamp(p.z + 10.5, -26, 14));
            this.camLookTarget.set(p.x, 1.15, p.z);
          }
        }
      } else if (this.cameraMode === "strikeout_cam" && this.strikeoutAnim.active) {
        // Smooth cinematic push-in & subtle orbit around the celebrating pitcher on the mound!
        const sp = clamp(this.strikeoutAnim.t / this.strikeoutAnim.duration, 0, 1);
        const side = this.strikeoutAnim.throws === "L" ? -1 : 1;
        this.camPosTarget.set(side * (2.55 - sp * 1.15), 1.5 + sp * 0.24, -13.0 - sp * 1.05);
        this.camLookTarget.set(0, 1.36 + (this.pitcherRig.root.position.y - 0.28) * 0.4, this.pitcherRig.root.position.z);
      }

      // Smooth damped broadcast camera interpolation
      const camSpeed =
        this.cameraMode === "k_replay_behind_pitcher" ||
        this.cameraMode === "k_replay_side" ||
        this.cameraMode === "hr_replay_impact" ||
        this.cameraMode === "hr_replay_flight" ||
        this.cameraMode === "steal_replay_catcher" ||
        this.cameraMode === "steal_replay_tag" ||
        this.cameraMode === "steal_replay_verdict" ||
        this.cameraMode === "webgem_replay_approach" ||
        this.cameraMode === "webgem_replay_catch" ||
        this.cameraMode === "webgem_replay_throw" ||
        this.cameraMode === "webgem_replay_tag" ||
        this.cameraMode === "webgem_replay_hero"
          ? 9.2
          : this.cameraMode === "outfield_catch"
            ? 8.2
            : this.cameraMode === "strikeout_cam" || this.cameraMode === "grounder_field"
              ? 7.6
              : this.cameraMode === "outfield_track"
                ? 6.8
                : (this.cameraMode === "follow" || this.cameraMode === "homerun" ? 6.5 : 5.2);
      const camLerp = 1 - Math.exp(-dt * camSpeed);
      this.camera.position.lerp(this.camPosTarget, camLerp);
      this.camLookCurrent.lerp(this.camLookTarget, camLerp);
      this.camera.lookAt(this.camLookCurrent);

      // Pitcher animation (pitch windup vs strikeout celebration!)
      if (this.strikeoutAnim.active) {
        const sa = this.strikeoutAnim;
        sa.t += dt;
        const p = clamp(sa.t / sa.duration, 0, 1);
        const side = sa.throws === "L" ? -1 : 1;
        const throwArm = side > 0 ? this.pitcherRig.rightArmPivot : this.pitcherRig.leftArmPivot;
        const gloveArm = side > 0 ? this.pitcherRig.leftArmPivot : this.pitcherRig.rightArmPivot;
        const baseY = 0.28;

        if (sa.style === "roar_hop") {
          // CLUTCH K: Coil -> Explosive leap off mound -> Both fists skyward -> Power double fist-pump roar!
          if (p < 0.22) {
            const k = p / 0.22;
            this.pitcherRig.root.position.set(0, baseY - k * 0.08, -18.44 + k * 0.35);
            this.pitcherRig.upper.rotation.x = k * 0.26;
            throwArm.rotation.x = -k * 0.9;
            gloveArm.rotation.x = -k * 0.9;
          } else if (p < 0.56) {
            const k = (p - 0.22) / 0.34;
            const hop = Math.sin(k * Math.PI) * 0.44;
            this.pitcherRig.root.position.set(0, baseY + hop, -18.09 + k * 0.32);
            this.pitcherRig.root.rotation.y = side * Math.sin(k * Math.PI * 0.5) * 0.34;
            this.pitcherRig.upper.rotation.x = -0.24 * Math.sin(k * Math.PI);
            this.pitcherRig.upper.rotation.y = side * Math.sin(k * Math.PI) * 0.45;
            // Throw both arms high then yank down hard!
            const armArc = k < 0.5 ? -0.9 - (k / 0.5) * 1.85 : -2.75 + ((k - 0.5) / 0.5) * 1.65;
            throwArm.rotation.x = armArc;
            gloveArm.rotation.x = armArc;
            this.pitcherRig.leftLeg.rotation.x = Math.sin(k * Math.PI) * 0.45;
            this.pitcherRig.rightLeg.rotation.x = -Math.sin(k * Math.PI) * 0.35;
            if (!sa.ringFired && k >= 0.48) {
              sa.ringFired = true;
              this.triggerMoundKRing(true);
              this._spawnDirtPuff(new THREE.Vector3(0, baseY, -17.9), 1.75);
            }
          } else {
            const k = (p - 0.56) / 0.44;
            const pump = Math.sin(k * Math.PI * 3) * 0.28 * (1 - k * 0.5);
            this.pitcherRig.root.position.set(0, baseY + Math.max(0, pump) * 0.12, -17.77 - k * 0.3);
            this.pitcherRig.root.rotation.y = side * (0.34 - k * 0.16);
            this.pitcherRig.upper.rotation.x = -0.14 + pump * 0.3;
            this.pitcherRig.upper.rotation.y = side * (0.28 + pump * 0.4);
            throwArm.rotation.x = -1.25 - pump * 1.1;
            gloveArm.rotation.x = -1.15 - pump * 0.9;
            this.pitcherRig.leftLeg.rotation.x = 0;
            this.pitcherRig.rightLeg.rotation.x = 0;
          }
        } else if (sa.style === "ice_cold") {
          // LOOKING K: Cold stare -> Sharp side fist-pull -> Confident mound swagger strut!
          if (p < 0.32) {
            const k = p / 0.32;
            this.pitcherRig.root.position.set(0, baseY, -18.44 + k * 0.4);
            this.pitcherRig.upper.rotation.y = -side * 0.15;
            throwArm.rotation.x = -k * 1.55;
            gloveArm.rotation.x = -0.4;
          } else if (p < 0.56) {
            const k = (p - 0.32) / 0.24;
            this.pitcherRig.root.position.set(0, baseY + Math.sin(k * Math.PI) * 0.12, -18.04);
            this.pitcherRig.root.rotation.y = side * k * 0.42;
            this.pitcherRig.upper.rotation.y = side * k * 0.52;
            this.pitcherRig.upper.rotation.x = -k * 0.14;
            throwArm.rotation.x = -1.55 + k * 1.15; // Crisp fist-pull snap!
            gloveArm.rotation.x = -0.85;
            if (!sa.ringFired && k >= 0.4) {
              sa.ringFired = true;
              this.triggerMoundKRing(false);
              this._spawnDirtPuff(new THREE.Vector3(0, baseY, -18.05), 1.35);
            }
          } else {
            const k = (p - 0.56) / 0.44;
            const stride = Math.sin(k * Math.PI * 2.5);
            this.pitcherRig.root.position.set(side * k * 0.45, baseY + Math.abs(stride) * 0.05, -18.04 - k * 0.45);
            this.pitcherRig.root.rotation.y = side * (0.42 + k * 0.35);
            this.pitcherRig.upper.rotation.x = -0.06;
            this.pitcherRig.upper.rotation.y = side * 0.22;
            this.pitcherRig.leftLeg.rotation.x = stride * 0.35;
            this.pitcherRig.rightLeg.rotation.x = -stride * 0.35;
            throwArm.rotation.x = -0.65;
            gloveArm.rotation.x = -0.75;
          }
        } else {
          // STANDARD K ("fist_pump"): Iconic CPBL/NPB ガッツポーズ (Raise fist high -> Pull down roar -> Double pump!)
          if (p < 0.26) {
            const k = p / 0.26;
            this.pitcherRig.root.position.set(0, baseY, -18.44 + k * 0.42);
            this.pitcherRig.root.rotation.y = side * k * 0.24;
            this.pitcherRig.upper.rotation.x = -k * 0.12;
            throwArm.rotation.x = -k * 2.65;
            gloveArm.rotation.x = -k * 0.7;
          } else if (p < 0.54) {
            const k = (p - 0.26) / 0.28;
            const hop = Math.sin(k * Math.PI) * 0.22;
            this.pitcherRig.root.position.set(0, baseY + hop, -18.02 + k * 0.15);
            this.pitcherRig.root.rotation.y = side * (0.24 + k * 0.14);
            this.pitcherRig.upper.rotation.y = side * k * 0.58;
            this.pitcherRig.upper.rotation.x = -0.18 * Math.sin(k * Math.PI * 0.5);
            throwArm.rotation.x = -2.65 + k * 1.8; // Explosive downward fist-pump pull!
            gloveArm.rotation.x = -0.7 - k * 0.55;
            if (!sa.ringFired && k >= 0.45) {
              sa.ringFired = true;
              this.triggerMoundKRing(sa.isClutch);
              this._spawnDirtPuff(new THREE.Vector3(0, baseY, -17.95), 1.5);
            }
          } else {
            const k = (p - 0.54) / 0.46;
            const secondPump = Math.sin(k * Math.PI * 2) * 0.35 * (1 - k * 0.45);
            this.pitcherRig.root.position.set(0, baseY + Math.max(0, secondPump) * 0.1, -17.87 - k * 0.22);
            this.pitcherRig.root.rotation.y = side * (0.38 - k * 0.18);
            this.pitcherRig.upper.rotation.y = side * (0.48 - k * 0.25);
            this.pitcherRig.upper.rotation.x = -0.12 + secondPump * 0.2;
            throwArm.rotation.x = -0.95 - secondPump * 1.15;
            gloveArm.rotation.x = -1.1;
          }
        }

        // Synchronized Home Plate Umpire Strike-3 Punch-Out Gesture!
        if (this.umpireRig) {
          if (p < 0.35) {
            const uk = p / 0.35;
            this.umpireRig.rightArmPivot.rotation.x = -uk * 2.75;
            this.umpireRig.upper.rotation.y = -uk * 0.45;
          } else {
            const uk = Math.min(1, (p - 0.35) / 0.25);
            this.umpireRig.rightArmPivot.rotation.x = -2.75 + uk * 2.05; // Sharp punch-out call!
            this.umpireRig.upper.rotation.y = -0.45 + uk * 1.1;
            this.umpireRig.upper.rotation.x = uk * 0.22;
          }
        }

        // Dejected struck-out batter slumps shoulders & drops bat!
        if (this.batterRig && this.batterRig.root.visible) {
          const slump = Math.min(1, p * 2.2);
          this.batterRig.upper.rotation.x = slump * 0.32;
          if (this.batterRig.batGroup) {
            this.batterRig.batGroup.rotation.x = 0.25 + slump * 1.25;
          }
        }

        if (p >= 1) {
          sa.active = false;
        }
      } else if (this.pitchAnim.active) {
        this.pitchAnim.t += dt;
        const p = clamp(this.pitchAnim.t / this.pitchAnim.duration, 0, 1);
        const side = this.pitchAnim.throws === "L" ? -1 : 1;
        const delivery = this.pitchAnim.delivery || "overhand";
        const arm = side > 0 ? this.pitcherRig.rightArmPivot : this.pitcherRig.leftArmPivot;
        const gloveArm = side > 0 ? this.pitcherRig.leftArmPivot : this.pitcherRig.rightArmPivot;
        const kickLeg = side > 0 ? this.pitcherRig.leftLeg : this.pitcherRig.rightLeg;
        const plantLeg = side > 0 ? this.pitcherRig.rightLeg : this.pitcherRig.leftLeg;

        // Distinct 4-Delivery Pitching Mechanics (Overhand / Three-Quarter / Sidearm / Power-Drop!)
        const kickPeak = delivery === "power_drop" ? 0.54 : delivery === "overhand" ? 0.47 : delivery === "sidearm" ? 0.28 : 0.38;
        const armSlotZ = delivery === "sidearm" ? 1.34 : delivery === "three_quarter" ? 0.58 : delivery === "power_drop" ? 0.34 : 0.08;
        const strideLen = delivery === "power_drop" ? 1.32 : delivery === "sidearm" ? 1.24 : 1.15;

        if (p < 0.44) {
          const k = p / 0.44;
          const lift = Math.sin(k * Math.PI);
          kickLeg.position.y = 0.44 + lift * kickPeak;
          kickLeg.rotation.x = -lift * (delivery === "power_drop" ? 0.95 : 0.65);
          plantLeg.rotation.x = 0;
          const dip = delivery === "power_drop" ? lift * 0.07 : delivery === "sidearm" ? k * 0.1 : 0;
          this.pitcherRig.root.position.set(0, 0.28 - dip, -18.44);
          this.pitcherRig.upper.rotation.y = -side * k * (delivery === "sidearm" ? 0.95 : 0.68);
          this.pitcherRig.upper.rotation.x = delivery === "overhand" ? -k * 0.14 : delivery === "sidearm" ? k * 0.18 : 0;
          this.pitcherRig.upper.rotation.z = delivery === "sidearm" ? side * k * 0.22 : 0;

          arm.rotation.x = -k * (delivery === "sidearm" ? 1.45 : delivery === "overhand" ? 2.45 : 2.15);
          arm.rotation.z = -side * k * armSlotZ;
          gloveArm.rotation.x = -k * 1.15;
          gloveArm.rotation.z = side * k * 0.25;
        } else {
          const s = (p - 0.44) / 0.56;
          const whip = 1 - Math.pow(1 - Math.min(1, s * 1.55), 3);
          kickLeg.position.y = 0.44;
          kickLeg.rotation.x = -0.25 * (1 - s);
          plantLeg.rotation.x = Math.sin(s * Math.PI) * (delivery === "power_drop" ? 0.68 : 0.45);
          const dropY = delivery === "sidearm" ? 0.14 : delivery === "power_drop" ? 0.11 : 0.04;
          this.pitcherRig.root.position.set(0, 0.28 - Math.sin(s * Math.PI * 0.7) * dropY, -18.44 + Math.sin(s * Math.PI * 0.5) * strideLen);
          this.pitcherRig.upper.rotation.y = -side * (1 - whip) * 0.72 + side * whip * (delivery === "sidearm" ? 1.05 : 0.85);
          this.pitcherRig.upper.rotation.x = whip * (delivery === "power_drop" ? 0.34 : delivery === "sidearm" ? 0.36 : 0.22);
          this.pitcherRig.upper.rotation.z = delivery === "sidearm" ? side * (0.22 + whip * 0.14) : delivery === "overhand" ? -side * whip * 0.08 : 0;

          if (delivery === "sidearm") {
            // Sweeping horizontal sidearm slingshot release!
            arm.rotation.x = -1.45 + whip * 3.15;
            arm.rotation.z = -side * (armSlotZ * (1 - whip * 0.42));
          } else {
            const startX = delivery === "overhand" ? -2.45 : -2.15;
            arm.rotation.x = startX + whip * (delivery === "overhand" ? 4.35 : 3.95);
            arm.rotation.z = -side * (armSlotZ * (1 - whip * 0.65));
          }
          // Glove arm tucks sharply into chest at release!
          gloveArm.rotation.x = -1.15 + whip * 0.55;
          gloveArm.rotation.z = side * (0.25 - whip * 0.45);
        }

        if (p >= 1) {
          this.pitchAnim.active = false;
          this.pitcherRig.root.position.set(0, 0.28, -18.44);
          this.pitcherRig.upper.rotation.set(0, 0, 0);
          this.pitcherRig.rightArmPivot.rotation.set(0, 0, 0);
          this.pitcherRig.leftArmPivot.rotation.set(0, 0, 0);
          this.pitcherRig.leftLeg.position.y = 0.44;
          this.pitcherRig.rightLeg.position.y = 0.44;
          this.pitcherRig.leftLeg.rotation.set(0, 0, 0);
          this.pitcherRig.rightLeg.rotation.set(0, 0, 0);
        }
      } else {
        // Subtle idle set breathing on mound (with subtle glove-up ready posture!)
        this.pitcherRig.upper.position.y = 0.9 + Math.sin(this.time * 2.4) * 0.018;
      }

      // Batter animation (stance-specific full swing vs soft push bunt!)
      if (this.swingAnim.active) {
        this.swingAnim.t += dt;
        const p = clamp(this.swingAnim.t / this.swingAnim.duration, 0, 1);
        const isLeft = this.swingAnim.bats === "L";
        const dir = isLeft ? -1 : 1;
        if (this.swingAnim.bunt) {
          // Soft cushion-push bunt tap across the strike zone!
          const tap = Math.sin(p * Math.PI);
          this.batterRig.root.rotation.y = Math.PI;
          this.batterRig.upper.rotation.set(0.18 + tap * 0.14, 0, 0);
          if (this.batterRig.batGroup) {
            this.batterRig.batGroup.position.set(isLeft ? 0.16 : -0.16, 0.36, 0.34 + tap * 0.18);
            this.batterRig.batGroup.rotation.set(0.08 + tap * 0.1, 0, isLeft ? 1.52 : -1.52);
          }
        } else {
          const stance = this.swingAnim.stance || (this.batterStyle && this.batterStyle.stance) || "classic";
          const pose = this._getBatterStancePose(this.swingAnim.bats, stance);
          const leadLeg = isLeft ? this.batterRig.rightLeg : this.batterRig.leftLeg;
          const leadArm = isLeft ? this.batterRig.rightArmPivot : this.batterRig.leftArmPivot;
          const backArm = isLeft ? this.batterRig.leftArmPivot : this.batterRig.rightArmPivot;

          // Distinct stance load & stride before explosive hip rotation!
          if (stance === "high_leg_kick" && p < 0.26) {
            const lk = Math.sin((p / 0.26) * Math.PI);
            leadLeg.position.y = 0.44 + lk * 0.34;
            leadLeg.rotation.x = -lk * 0.62;
          } else {
            leadLeg.position.y = 0.44;
            leadLeg.rotation.x = pose.leadLegX;
          }

          // Open-stance sluggers stride slightly closed into the swing
          if (stance === "open_slugger") {
            const strideClose = Math.min(1, p * 3.2);
            this.batterRig.root.rotation.y = pose.rootYaw + dir * strideClose * 0.24;
          }

          const swingCurve = 1 - Math.pow(1 - Math.min(1, p * 2.35), 3);
          const upperLift = this.swingAnim.hrCelebrate ? -0.16 * swingCurve : (stance === "crouch" ? 0.14 : 0.02);
          this.batterRig.upper.rotation.set(pose.upperX * (1 - swingCurve) + upperLift, pose.upperY + dir * swingCurve * 2.15, 0);

          // Both arms sweep naturally through the strike zone with the bat!
          leadArm.rotation.set(-1.1 - swingCurve * 0.42, 0, dir * (-0.45 + swingCurve * 0.85));
          backArm.rotation.set(-1.25 - swingCurve * 0.52, 0, dir * (-0.16 + swingCurve * 0.72));

          if (this.batterRig.batGroup) {
            this.batterRig.batGroup.rotation.z = pose.batRotZ - dir * swingCurve * (this.swingAnim.power || this.swingAnim.hrCelebrate ? 2.15 : 1.9);
            this.batterRig.batGroup.rotation.x = pose.batRotX + swingCurve * (this.swingAnim.hrCelebrate ? 1.38 : 1.15);
          }
        }
        if (p >= 1) {
          this.swingAnim.active = false;
          this._resetBatterStance();
        }
      } else {
        // Stance-specific idle bat waggle & breathing (or steady bunt hover) waiting for pitch
        if (this.batterRig.batGroup) {
          if (this.batterBuntMode) {
            this.batterRig.batGroup.position.y = 0.36 + Math.sin(this.time * 3.8) * 0.015;
          } else {
            const bats = this.swingAnim.bats || "R";
            const dir = bats === "L" ? -1 : 1;
            const stance = (this.batterStyle && this.batterStyle.stance) || "classic";
            const pose = this._getBatterStancePose(bats, stance);
            const wave = Math.sin(this.time * pose.waggleSpeed);
            this.batterRig.batGroup.rotation.z = pose.batRotZ + dir * wave * pose.waggleAmp;
            this.batterRig.batGroup.position.y = pose.batPos.y + Math.sin(this.time * 2.6) * 0.014;
            if (stance === "closed_whip") {
              this.batterRig.batGroup.rotation.x = pose.batRotX + Math.cos(this.time * pose.waggleSpeed) * 0.09;
            }
          }
        }
      }

      // Smooth tactical defensive shift jog animation (when switching between In / Normal / Deep alignments!)
      if (this.defenseShiftAnim && this.defenseShiftAnim.active) {
        const ds = this.defenseShiftAnim;
        ds.t += dt;
        const p = clamp(ds.t / ds.duration, 0, 1);
        const ease = 1 - Math.pow(1 - p, 2);
        this.fielders.forEach((f, idx) => {
          const st = ds.starts[idx];
          const en = ds.ends[idx];
          if (!st || !en) return;
          f.root.position.lerpVectors(st, en, ease);
          const dx = en.x - st.x;
          const dz = en.z - st.z;
          if (Math.hypot(dx, dz) > 0.25 && p < 0.92) {
            f.root.rotation.y = Math.atan2(dx, dz);
            const ph = ds.t * 13.5 + idx * 0.7;
            f.leftLeg.rotation.x = Math.sin(ph) * 0.58;
            f.rightLeg.rotation.x = -Math.sin(ph) * 0.58;
            f.leftArmPivot.rotation.x = -Math.sin(ph) * 0.45;
            f.rightArmPivot.rotation.x = Math.sin(ph) * 0.45;
            f.root.position.y = Math.abs(Math.sin(ph)) * 0.06;
          } else {
            this._resetRigLimbs(f);
            f.root.rotation.y = Math.atan2(-en.x, -en.z);
          }
        });
        if (p >= 1) {
          this.defenseShiftAnim.active = false;
          this.fielders.forEach((f) => {
            f.root.position.copy(f.home);
            this._resetRigLimbs(f);
            f.root.rotation.y = Math.atan2(-f.home.x, -f.home.z);
          });
        }
      }

      // Unassisted bag-touch sprint animation (e.g. 3U: 1B fields ball and touches 1B bag himself)
      if (this.unassistedRunAnim.active && this.unassistedRunAnim.rig) {
        const ua = this.unassistedRunAnim;
        ua.t += dt;
        const p = clamp(ua.t / ua.duration, 0, 1);
        ua.rig.root.position.lerpVectors(ua.startPos, ua.endPos, p);
        const dx = ua.endPos.x - ua.startPos.x;
        const dz = ua.endPos.z - ua.startPos.z;
        if (Math.hypot(dx, dz) > 0.05) ua.rig.root.rotation.y = Math.atan2(dx, dz);
        const ph = ua.t * 15;
        ua.rig.leftLeg.rotation.x = Math.sin(ph) * 0.78;
        ua.rig.rightLeg.rotation.x = -Math.sin(ph) * 0.78;
        ua.rig.leftArmPivot.rotation.x = -Math.sin(ph) * 0.7;
        ua.rig.rightArmPivot.rotation.x = Math.sin(ph) * 0.7;
        ua.rig.root.position.y = Math.abs(Math.sin(ph)) * 0.1;
        if (p >= 1) {
          ua.active = false;
          this._resetRigLimbs(ua.rig);
          this._spawnDirtPuff(ua.rig.root.position, 1.1);
        }
      }

      // Smooth covering-fielder sprint onto the receiving bag (1B covering 1B, Pitcher covering 1B on 3-1, SS/2B covering 2B!)
      if (this.coverRunAnim.active && this.coverRunAnim.rig) {
        const cr = this.coverRunAnim;
        cr.t += dt;
        const p = clamp(cr.t / cr.duration, 0, 1);
        cr.rig.root.position.lerpVectors(cr.startPos, cr.endPos, p);
        const dx = cr.endPos.x - cr.startPos.x;
        const dz = cr.endPos.z - cr.startPos.z;
        if (Math.hypot(dx, dz) > 0.05) cr.rig.root.rotation.y = Math.atan2(dx, dz);
        const ph = cr.t * 15.5;
        cr.rig.leftLeg.rotation.x = Math.sin(ph) * 0.78;
        cr.rig.rightLeg.rotation.x = -Math.sin(ph) * 0.78;
        cr.rig.leftArmPivot.rotation.x = -Math.sin(ph) * 0.7;
        cr.rig.rightArmPivot.rotation.x = Math.sin(ph) * 0.7;
        const baseY = THREE.MathUtils.lerp(cr.startPos.y, cr.endPos.y, p);
        cr.rig.root.position.y = baseY + Math.abs(Math.sin(ph)) * 0.1;
        if (p >= 1) {
          cr.active = false;
          this._resetRigLimbs(cr.rig);
          cr.rig.root.position.copy(cr.endPos);
          if (cr.facePos) {
            cr.rig.root.rotation.y = Math.atan2(cr.facePos.x - cr.endPos.x, cr.facePos.z - cr.endPos.z);
          }
          const crGloveArm = cr.rig.throws === "L" ? cr.rig.rightArmPivot : cr.rig.leftArmPivot;
          crGloveArm.rotation.x = -1.38; // Glove raised ready to catch!
        }
      }

      // Fielder / Pitcher throwing arm whip animation (respects left-handed & right-handed throwers!)
      if (this.fielderThrowAnim.active && this.fielderThrowAnim.rig) {
        this.fielderThrowAnim.t += dt;
        const p = clamp(this.fielderThrowAnim.t / this.fielderThrowAnim.duration, 0, 1);
        const rig = this.fielderThrowAnim.rig;
        const isLefty = rig.throws === "L";
        const throwArm = isLefty ? rig.leftArmPivot : rig.rightArmPivot;
        const yawSign = isLefty ? -1 : 1;
        if (p < 0.35) {
          const k = p / 0.35;
          throwArm.rotation.x = -k * 2.5;
          rig.upper.rotation.y = -yawSign * k * 0.65;
        } else {
          const s = (p - 0.35) / 0.65;
          throwArm.rotation.x = -2.5 + s * 4.2;
          rig.upper.rotation.y = yawSign * (-0.65 + s * 1.45);
          rig.upper.rotation.x = s * 0.22;
        }
        if (p >= 1) {
          this.fielderThrowAnim.active = false;
          this._resetRigLimbs(rig);
        }
      }

      // Groundball scoop, infield dive, AND Pro Outfield catches (diving layout, wall-jump HR robbery, running catch, crow-hop)!
      if (this.fieldingScoopAnim.active && this.fieldingScoopAnim.rig) {
        const fs = this.fieldingScoopAnim;
        fs.t += dt;
        const p = clamp(fs.t / fs.duration, 0, 1);
        const rig = fs.rig;

        if (fs.style === "of_dive") {
          // HEROIC OUTFIELD DIVING CATCH: Full horizontal layout across the grass -> turf spray -> scramble up holding glove high!
          if (p < 0.48) {
            const k = Math.sin((p / 0.48) * Math.PI * 0.5);
            if (fs.basePos && fs.endPos) rig.root.position.lerpVectors(fs.basePos, fs.endPos, k);
            rig.root.rotation.y = fs.faceBallYaw;
            rig.root.rotation.z = -fs.diveSign * 1.38 * k;
            rig.root.position.y = Math.sin((p / 0.48) * Math.PI) * 0.24 - 0.58 * k;
            rig.upper.rotation.x = 0.22 * k;
            rig.leftArmPivot.rotation.x = -2.68 * k; // Full Superman glove extension!
            rig.leftArmPivot.rotation.z = -0.22 * k;
            rig.rightArmPivot.rotation.x = -0.45 * k;
            rig.leftLeg.rotation.x = 0.52 * k;
            rig.rightLeg.rotation.x = 0.28 * k;
            if (!fs.burstDone && p >= 0.28) {
              fs.burstDone = true;
              this._spawnTurfSpray(rig.root.position, 1.85, false);
            }
          } else {
            const r = (p - 0.48) / 0.52;
            const e = 1 - Math.pow(1 - r, 2);
            if (fs.endPos) {
              rig.root.position.x = fs.endPos.x;
              rig.root.position.z = fs.endPos.z;
            }
            rig.root.rotation.z = -fs.diveSign * 1.38 * (1 - e);
            rig.root.position.y = -0.58 * (1 - e);
            rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, e);
            rig.upper.rotation.x = 0.22 * (1 - e) - 0.08 * e;
            // Hold glove skyward to show the umpire & crowd the clean Web Gem catch!
            rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-2.68, -2.18, e);
            rig.leftArmPivot.rotation.z = -0.22 * (1 - e);
            rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.45, -1.05, e);
            rig.leftLeg.rotation.x = 0.52 * (1 - e);
            rig.rightLeg.rotation.x = 0.28 * (1 - e);
          }
        } else if (fs.style === "wall_jump" || fs.style === "wall_rob_hr") {
          // WALL-LEAPING CATCH / HOME RUN ROBBERY: Meets ball right at leap apex -> hangs briefly showing glove -> cushioned warning-track landing!
          const maxH = fs.jumpHeight || 0.95;
          if (p < 0.48) {
            // Catch occurs near top of leap (starts already airborne at 0.72*maxH -> peaks at 1.0*maxH -> descends cleanly!)
            const k = p / 0.48;
            const leapArc = Math.sin((0.28 + k * 0.72) * Math.PI);
            rig.root.position.y = Math.max(0, leapArc * maxH);
            rig.root.rotation.y = this._lerpAngle(fs.wallYaw, fs.faceBallYaw, k * 0.45);
            rig.upper.rotation.x = -0.26 * leapArc;
            rig.leftArmPivot.rotation.x = -2.88; // Glove reaches high over the yellow HR rail!
            rig.rightArmPivot.rotation.x = -0.75 * leapArc;
            rig.leftLeg.rotation.x = -0.42 * leapArc;
            rig.rightLeg.rotation.x = 0.48 * leapArc;
            if (!fs.burstDone && k >= 0.88) {
              fs.burstDone = true;
              this._spawnDirtPuff(rig.root.position, 1.9);
            }
          } else {
            const r = (p - 0.48) / 0.52;
            const cushion = Math.sin(Math.min(1, r * 2.2) * Math.PI) * -0.22;
            rig.root.position.y = cushion;
            rig.root.rotation.y = this._lerpAngle(fs.wallYaw, fs.faceTargetYaw, r);
            rig.upper.rotation.x = THREE.MathUtils.lerp(0.24, -0.08, r);
            rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-2.82, -2.25, r); // Proudly show off the robbed baseball!
            rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.5, -1.1, r);
            rig.leftLeg.rotation.x = 0;
            rig.rightLeg.rotation.x = 0;
          }
        } else if (fs.style === "of_running_catch") {
          // FULL-STRIDE RUNNING CATCH: Momentum glide deceleration with outstretched glove -> quick pivot to throw!
          if (fs.basePos && fs.endPos) {
            const glide = 1 - Math.pow(1 - Math.min(1, p * 1.35), 2);
            rig.root.position.lerpVectors(fs.basePos, fs.endPos, glide);
          }
          const ph = p * 9.5;
          const damp = clamp(1 - p * 1.15, 0, 1);
          rig.root.position.y = Math.abs(Math.sin(ph)) * 0.09 * damp;
          rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, clamp((p - 0.28) / 0.72, 0, 1));
          rig.upper.rotation.x = 0.2 * damp;
          rig.leftLeg.rotation.x = Math.sin(ph) * 0.65 * damp;
          rig.rightLeg.rotation.x = -Math.sin(ph) * 0.65 * damp;
          rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-2.35, -1.22, p);
          rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.35, -1.18, p);
        } else if (fs.style === "of_crow_hop") {
          // PRO OUTFIELD BASE-HIT PICKUP + EXPLOSIVE CROW-HOP GATHER INTO LASER THROW!
          if (p < 0.44) {
            const k = Math.sin((p / 0.44) * Math.PI * 0.5);
            rig.root.rotation.y = fs.faceBallYaw;
            rig.root.position.y = -0.38 * k;
            rig.upper.rotation.x = 0.84 * k;
            rig.leftLeg.rotation.z = 0.26 * k;
            rig.rightLeg.rotation.z = -0.26 * k;
            rig.leftLeg.rotation.x = -0.35 * k;
            rig.rightLeg.rotation.x = 0.35 * k;
            rig.leftArmPivot.rotation.x = -1.08 * k;
            rig.leftArmPivot.rotation.z = -0.28 * k;
            rig.rightArmPivot.rotation.x = -0.92 * k;
          } else {
            const r = (p - 0.44) / 0.56;
            const hop = Math.sin(r * Math.PI) * 0.3; // Authentic pro Crow-Hop leap forward!
            if (fs.basePos && fs.endPos) {
              rig.root.position.lerpVectors(fs.basePos, fs.endPos, r);
            }
            rig.root.position.y = -0.38 * (1 - Math.min(1, r * 2.4)) + hop;
            rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, Math.min(1, r * 1.4));
            rig.upper.rotation.x = THREE.MathUtils.lerp(0.84, 0.08, r);
            rig.upper.rotation.y = -0.52 * Math.sin(r * Math.PI * 0.85); // Coil torso back to unleash laser arm!
            rig.leftLeg.rotation.z = 0.26 * (1 - r);
            rig.rightLeg.rotation.z = -0.26 * (1 - r);
            rig.leftLeg.rotation.x = -0.45 * Math.sin(r * Math.PI);
            rig.rightLeg.rotation.x = 0.5 * Math.sin(r * Math.PI);
            rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-1.08, -1.55, r);
            rig.leftArmPivot.rotation.z = -0.28 * (1 - r);
            rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.92, -2.35, r); // Draw throwing arm back!
          }
        } else if (fs.style === "dive") {
          // Horizontal diving web-gem stop -> scramble back up onto cleats -> turn to throw!
          if (p < 0.42) {
            const k = Math.sin((p / 0.42) * Math.PI * 0.5);
            rig.root.rotation.y = fs.faceBallYaw;
            rig.root.rotation.z = -fs.diveSign * 1.24 * k;
            rig.root.position.y = -0.56 * k;
            rig.upper.rotation.x = 0.28 * k;
            rig.leftArmPivot.rotation.x = -2.42 * k;
            rig.leftArmPivot.rotation.z = -0.18 * k;
            rig.rightArmPivot.rotation.x = -0.65 * k;
            rig.leftLeg.rotation.x = 0.42 * k;
            rig.rightLeg.rotation.x = 0.2 * k;
          } else {
            const r = (p - 0.42) / 0.58;
            const e = 1 - Math.pow(1 - r, 2);
            rig.root.rotation.z = -fs.diveSign * 1.24 * (1 - e);
            rig.root.position.y = -0.56 * (1 - e);
            rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, e);
            rig.upper.rotation.x = 0.28 * (1 - e) + 0.12 * e;
            rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-2.42, -1.25, e);
            rig.leftArmPivot.rotation.z = -0.18 * (1 - e);
            rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.65, -1.15, e);
            rig.leftLeg.rotation.x = 0.42 * (1 - e);
            rig.rightLeg.rotation.x = 0.2 * (1 - e);
          }
        } else if (fs.style === "backhand") {
          // Low lateral lunge & wide glove stab -> plant foot & gather into throwing stance!
          if (p < 0.46) {
            const k = Math.sin((p / 0.46) * Math.PI * 0.5);
            rig.root.rotation.y = fs.faceBallYaw;
            rig.root.position.y = -0.36 * k;
            rig.upper.rotation.x = 0.78 * k;
            rig.upper.rotation.z = -fs.diveSign * 0.34 * k;
            rig.leftLeg.rotation.z = 0.34 * k;
            rig.rightLeg.rotation.z = -0.34 * k;
            rig.leftLeg.rotation.x = -0.35 * k;
            rig.rightLeg.rotation.x = 0.35 * k;
            rig.leftArmPivot.rotation.x = -1.08 * k;
            rig.leftArmPivot.rotation.z = -0.42 * k;
            rig.rightArmPivot.rotation.x = -0.62 * k;
          } else {
            const r = (p - 0.46) / 0.54;
            const hop = Math.sin(r * Math.PI) * 0.08;
            rig.root.position.y = -0.36 * (1 - r) + hop;
            rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, r);
            rig.upper.rotation.x = THREE.MathUtils.lerp(0.78, 0.14, r);
            rig.upper.rotation.z = -fs.diveSign * 0.34 * (1 - r);
            rig.leftLeg.rotation.z = 0.34 * (1 - r);
            rig.rightLeg.rotation.z = -0.34 * (1 - r);
            rig.leftLeg.rotation.x = -0.35 * (1 - r);
            rig.rightLeg.rotation.x = 0.35 * (1 - r);
            rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-1.08, -1.22, r);
            rig.leftArmPivot.rotation.z = -0.42 * (1 - r);
            rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.62, -1.18, r);
          }
        } else if (fs.style === "fly_catch") {
          // High leather glove snag -> bring ball down to chest & pivot toward relay/infield!
          rig.root.position.y = Math.sin(p * Math.PI) * 0.1;
          rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, clamp((p - 0.25) / 0.75, 0, 1));
          rig.upper.rotation.x = THREE.MathUtils.lerp(-0.14, 0.06, p);
          rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-2.36, -1.2, p);
          rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-0.45, -1.18, p);
        } else {
          // Classic pro two-hand alligator dirt scoop -> smooth crow-hop transfer into throw!
          if (p < 0.44) {
            const k = Math.sin((p / 0.44) * Math.PI * 0.5);
            rig.root.rotation.y = fs.faceBallYaw;
            rig.root.position.y = -0.38 * k;
            rig.upper.rotation.x = 0.86 * k;
            rig.leftLeg.rotation.z = 0.28 * k;
            rig.rightLeg.rotation.z = -0.28 * k;
            rig.leftLeg.rotation.x = -0.36 * k;
            rig.rightLeg.rotation.x = 0.36 * k;
            rig.leftArmPivot.rotation.x = -1.06 * k;
            rig.leftArmPivot.rotation.z = -0.32 * k;
            rig.rightArmPivot.rotation.x = -1.02 * k;
            rig.rightArmPivot.rotation.z = 0.32 * k;
          } else {
            const r = (p - 0.44) / 0.56;
            const hop = Math.sin(r * Math.PI) * 0.09;
            rig.root.position.y = -0.38 * (1 - r) + hop;
            rig.root.rotation.y = this._lerpAngle(fs.faceBallYaw, fs.faceTargetYaw, r);
            rig.upper.rotation.x = THREE.MathUtils.lerp(0.86, 0.12, r);
            rig.leftLeg.rotation.z = 0.28 * (1 - r);
            rig.rightLeg.rotation.z = -0.28 * (1 - r);
            rig.leftLeg.rotation.x = -0.36 * (1 - r);
            rig.rightLeg.rotation.x = 0.36 * (1 - r);
            rig.leftArmPivot.rotation.x = THREE.MathUtils.lerp(-1.06, -1.24, r);
            rig.leftArmPivot.rotation.z = -0.32 * (1 - r);
            rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(-1.02, -1.18, r);
            rig.rightArmPivot.rotation.z = 0.32 * (1 - r);
          }
        }

        if (p >= 1) {
          fs.active = false;
          this._resetRigLimbs(rig);
          rig.root.rotation.y = fs.faceTargetYaw;
        }
      }

      // Dramatic infielder/outfielder lunge/dive attempt when a sharp hit barely tips past their glove!
      if (this.infieldDiveMissAnim.active && this.infieldDiveMissAnim.rig) {
        const dm = this.infieldDiveMissAnim;
        dm.t += dt;
        const p = clamp(dm.t / dm.duration, 0, 1);
        const rig = dm.rig;
        if (p < 0.45) {
          const k = 1 - Math.pow(1 - p / 0.45, 2);
          rig.root.position.lerpVectors(dm.startPos, dm.endPos, k);
          rig.root.rotation.y = dm.faceYaw;
          rig.root.rotation.z = -dm.diveSign * 1.18 * k;
          rig.root.position.y = -0.52 * k;
          rig.leftArmPivot.rotation.x = -2.25 * k;
        } else {
          const r = (p - 0.45) / 0.55;
          rig.root.position.x = dm.endPos.x;
          rig.root.position.z = dm.endPos.z;
          rig.root.rotation.z = -dm.diveSign * 1.18 * (1 - r);
          rig.root.position.y = -0.52 * (1 - r);
          rig.leftArmPivot.rotation.x = -2.25 * (1 - r);
        }
        if (p >= 1) {
          dm.active = false;
          this._resetRigLimbs(rig);
        }
      }

      // Primary fielder pursuit during ball in play (supports 7 fielders 0..6 AND Catcher "C" chasing foul pop-ups / short bunts!)
      if (this.fielderTarget) {
        const closest = this.activeFielderRole === "C"
          ? this.catcherRig
          : (this.activeFielderIdx >= 0 ? this.fielders[this.activeFielderIdx] : null);
        const isDivingMissRig = this.infieldDiveMissAnim.active && this.infieldDiveMissAnim.rig === closest;
        const minD = closest ? Math.hypot(this.fielderTarget.x - closest.root.position.x, this.fielderTarget.z - closest.root.position.z) : Infinity;
        const faceHomeYaw = closest ? Math.atan2(-closest.root.position.x, -closest.root.position.z) : 0;

        if (closest && !isDivingMissRig && minD > 0.28) {
          const dx = this.fielderTarget.x - closest.root.position.x;
          const dz = this.fielderTarget.z - closest.root.position.z;
          const stepLen = Math.min(minD, dt * this.fielderRunSpeed);
          let nextX = closest.root.position.x + (dx / minD) * stepLen;
          let nextZ = closest.root.position.z + (dz / minD) * stepLen;
          if (this.activeFielderIdx >= 4 && nextZ < -20) {
            const safeNext = clampInsideOutfieldWall(nextX, nextZ, 1.2);
            nextX = safeNext.x;
            nextZ = safeNext.z;
          }
          closest.root.position.x = nextX;
          closest.root.position.z = nextZ;
          const runYaw = Math.atan2(dx, dz);
          const fPhase = this.time * 15.5;

          // Subtle dirt puffs under cleats on infield dirt OR the outfield Warning Track!
          this.fielderDirtTimer += dt;
          const rDist = Math.hypot(nextX, nextZ);
          const isInfieldDirt = rDist < 44;
          const isWarningTrack = this.activeFielderIdx >= 4 && nextZ < -30 && rDist >= (getFenceDistanceAtAngle(Math.atan2(nextX, -nextZ)) - 5.6);
          if (this.fielderDirtTimer >= 0.18 && (isInfieldDirt || isWarningTrack)) {
            this.fielderDirtTimer = 0;
            this._spawnDirtPuff(closest.root.position, isWarningTrack ? 0.85 : 0.65);
          }

          if (this.fielderGroundMode && minD < 3.4) {
            // Pro approach breakdown: decelerate into low wide athletic crouch, square up to ball, drop brown leather glove to dirt/grass!
            const bd = clamp(1 - minD / 3.4, 0, 1);
            closest.root.rotation.y = this._lerpAngle(runYaw, faceHomeYaw, bd * 0.85);
            const strideAmp = 1 - bd * 0.55;
            closest.leftLeg.rotation.x = Math.sin(fPhase) * 0.72 * strideAmp - bd * 0.26;
            closest.rightLeg.rotation.x = -Math.sin(fPhase) * 0.72 * strideAmp + bd * 0.26;
            closest.leftLeg.rotation.z = bd * 0.24;
            closest.rightLeg.rotation.z = -bd * 0.24;
            closest.upper.rotation.x = 0.22 + bd * 0.56;
            closest.upper.rotation.y = 0;
            closest.leftArmPivot.rotation.x = -Math.sin(fPhase) * 0.65 * (1 - bd) - bd * 0.96;
            closest.leftArmPivot.rotation.z = -bd * 0.26;
            closest.rightArmPivot.rotation.x = Math.sin(fPhase) * 0.65 * (1 - bd) - bd * 0.84;
            closest.rightArmPivot.rotation.z = bd * 0.26;
            closest.root.position.y = Math.abs(Math.sin(fPhase)) * 0.1 * (1 - bd) - bd * 0.3;
          } else if (!this.fielderGroundMode && minD < 4.2 && this.fielderPlayStyle !== "diving_catch") {
            // Flyball approach: settle under ball, square up to Home Plate, and raise leather glove skyward!
            const bd = clamp(1 - minD / 4.2, 0, 1);
            const isWallPlay = this.fielderPlayStyle === "wall_jump" || this.fielderPlayStyle === "wall_rob_hr";
            closest.root.rotation.y = this._lerpAngle(runYaw, faceHomeYaw, bd * (isWallPlay ? 0.45 : 0.85));
            closest.leftLeg.rotation.x = Math.sin(fPhase) * 0.72 * (1 - bd * 0.72);
            closest.rightLeg.rotation.x = -Math.sin(fPhase) * 0.72 * (1 - bd * 0.72);
            closest.leftLeg.rotation.z = 0;
            closest.rightLeg.rotation.z = 0;
            closest.upper.rotation.x = 0.18 * (1 - bd) - bd * 0.2;
            closest.upper.rotation.y = 0;
            closest.leftArmPivot.rotation.x = -Math.sin(fPhase) * 0.65 * (1 - bd) - bd * 2.25;
            closest.leftArmPivot.rotation.z = 0;
            closest.rightArmPivot.rotation.x = Math.sin(fPhase) * 0.65 * (1 - bd) - bd * 0.25;
            closest.rightArmPivot.rotation.z = 0;
            closest.root.position.y = Math.abs(Math.sin(fPhase)) * 0.1 * (1 - bd) + (isWallPlay && bd > 0.55 ? ((bd - 0.55) / 0.45) * 0.65 : 0);
          } else {
            // Full sprint! Outfielders retreating toward the wall glance back over their shoulder tracking the flyball!
            const retreatingFly = this.activeFielderIdx >= 4 && !this.fielderGroundMode && dz < -0.6;
            closest.root.rotation.y = runYaw;
            closest.leftLeg.rotation.x = Math.sin(fPhase) * 0.85;
            closest.rightLeg.rotation.x = -Math.sin(fPhase) * 0.85;
            closest.leftLeg.rotation.z = 0;
            closest.rightLeg.rotation.z = 0;
            closest.leftArmPivot.rotation.x = -Math.sin(fPhase) * 0.78;
            closest.leftArmPivot.rotation.z = 0;
            closest.rightArmPivot.rotation.x = Math.sin(fPhase) * 0.78;
            closest.rightArmPivot.rotation.z = 0;
            closest.upper.rotation.x = retreatingFly ? 0.16 : 0.25;
            closest.upper.rotation.y = retreatingFly ? (dx >= 0 ? -0.42 : 0.42) : 0;
            closest.root.position.y = Math.abs(Math.sin(fPhase)) * 0.12;
          }
        } else if (closest && !isDivingMissRig) {
          // Arrived at intercept spot just ahead of the ball: hold crisp ready fielding crouch (glove down for grounders, glove up for flies)!
          closest.root.rotation.y = this._lerpAngle(closest.root.rotation.y, faceHomeYaw, Math.min(1, dt * 14));
          closest.upper.rotation.y = 0;
          if (this.fielderGroundMode) {
            closest.root.position.y = -0.34;
            closest.upper.rotation.x = 0.82;
            closest.leftLeg.rotation.set(-0.32, 0, 0.26);
            closest.rightLeg.rotation.set(0.32, 0, -0.26);
            closest.leftArmPivot.rotation.set(-1.02, 0, -0.28);
            closest.rightArmPivot.rotation.set(-0.92, 0, 0.28);
          } else {
            closest.root.position.y = 0;
            closest.upper.rotation.x = -0.18;
            closest.leftLeg.rotation.set(0, 0, 0.12);
            closest.rightLeg.rotation.set(0, 0, -0.12);
            closest.leftArmPivot.rotation.set(-2.28, 0, 0);
            closest.rightArmPivot.rotation.set(-0.35, 0, 0);
          }
        }
      }

      // Secondary fielders simultaneous teamwork movement (Backup Outfielders + Proactive Cut-Off Relay Man + Base Coverage!)
      if (this.secondaryFielderTargets && this.secondaryFielderTargets.length > 0) {
        this.secondaryFielderTargets.forEach((st) => {
          const rig = this.fielders[st.idx];
          if (!rig) return;
          if (this.fielderThrowAnim.active && this.fielderThrowAnim.rig === rig) return;
          if (this.coverRunAnim.active && this.coverRunAnim.rig === rig) return;
          if (this.fieldingScoopAnim.active && this.fieldingScoopAnim.rig === rig) return;

          const dx = st.target.x - rig.root.position.x;
          const dz = st.target.z - rig.root.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.35) {
            const stepLen = Math.min(dist, dt * st.speed);
            rig.root.position.x += (dx / dist) * stepLen;
            rig.root.position.z += (dz / dist) * stepLen;
            rig.root.rotation.y = Math.atan2(dx, dz);
            const ph = this.time * 14.2 + st.idx * 1.1;
            rig.leftLeg.rotation.x = Math.sin(ph) * 0.72;
            rig.rightLeg.rotation.x = -Math.sin(ph) * 0.72;
            rig.leftArmPivot.rotation.x = -Math.sin(ph) * 0.65;
            rig.rightArmPivot.rotation.x = Math.sin(ph) * 0.65;
            rig.upper.rotation.x = 0.2;
            rig.root.position.y = Math.abs(Math.sin(ph)) * 0.09;
          } else {
            // Arrived at backup / cut-off / base-cover position!
            const faceTarget = st.facePos || new THREE.Vector3(0, 0, -80);
            const wantYaw = Math.atan2(faceTarget.x - rig.root.position.x, faceTarget.z - rig.root.position.z);
            rig.root.rotation.y = this._lerpAngle(rig.root.rotation.y, wantYaw, Math.min(1, dt * 10));
            rig.root.position.y = 0;
            rig.leftLeg.rotation.set(0, 0, 0.1);
            rig.rightLeg.rotation.set(0, 0, -0.1);
            if (st.role === "cutoff") {
              // Authentic pro Cut-Off Man waving BOTH arms overhead calling for the relay throw!
              const wave = Math.sin(this.time * 9.0) * 0.12;
              rig.upper.rotation.x = -0.05;
              rig.leftArmPivot.rotation.set(-2.55, 0, -0.25 + wave);
              rig.rightArmPivot.rotation.set(-2.55, 0, 0.25 - wave);
            } else if (st.role === "base_cover") {
              rig.upper.rotation.x = 0.12;
              rig.leftArmPivot.rotation.set(-1.35, 0, 0);
              rig.rightArmPivot.rotation.set(-0.35, 0, 0);
            } else {
              // Outfield backup ready crouch
              rig.upper.rotation.x = 0.22;
              rig.leftArmPivot.rotation.set(-0.75, 0, 0);
              rig.rightArmPivot.rotation.set(-0.55, 0, 0);
            }
          }
        });
      }

      // Animate 3D Fly-Ball Landing Target Ring shrinking crisply as ball descends!
      if (this.flyLandingRingState.active && this.flyLandingRingGroup && this.flyLandingRingGroup.visible) {
        this.flyLandingRingState.elapsed += dt;
        const frac = clamp(this.flyLandingRingState.elapsed / this.flyLandingRingState.totalTime, 0, 1);
        const s = Math.max(0.1, 1.0 - frac * 0.88);
        this.flyLandingRingInner.scale.setScalar(s);
        this.flyLandingRingOuter.rotation.z = this.time * 1.4;
        const pulse = 0.56 + Math.sin(this.time * 10) * 0.14;
        this.flyLandingRingOuter.material.opacity = pulse;
      }

      // Pro detail: Pitcher breaks off the mound toward 1B early when 1B chases a deep grounder (stays active through FIELDING_SCOOP too!)
      if (this.preCoverPitcher1B && !this.pitchAnim.active && !this.coverRunAnim.active && this.pitcherRig) {
        const px = 19.0 - this.pitcherRig.root.position.x;
        const pz = -19.2 - this.pitcherRig.root.position.z;
        const pDist = Math.hypot(px, pz);
        if (pDist > 0.45) {
          const pStep = Math.min(pDist, dt * 10.5);
          this.pitcherRig.root.position.x += (px / pDist) * pStep;
          this.pitcherRig.root.position.z += (pz / pDist) * pStep;
          this.pitcherRig.root.rotation.y = Math.atan2(px, pz);
          const pPh = this.time * 15;
          this.pitcherRig.leftLeg.rotation.x = Math.sin(pPh) * 0.75;
          this.pitcherRig.rightLeg.rotation.x = -Math.sin(pPh) * 0.75;
          this.pitcherRig.leftArmPivot.rotation.x = -Math.sin(pPh) * 0.65;
          this.pitcherRig.rightArmPivot.rotation.x = Math.sin(pPh) * 0.65;
          const moundDist = Math.hypot(this.pitcherRig.root.position.x, this.pitcherRig.root.position.z + 18.44);
          const slopeY = clamp(1 - moundDist / 3.2, 0, 1) * 0.28;
          this.pitcherRig.root.position.y = slopeY + Math.abs(Math.sin(pPh)) * 0.1;
        }
      }

      // Idle lead-off anticipation bob for occupied base runners
      this.runners.forEach((r, idx) => {
        if (!r.root.visible) return;
        const bob = Math.sin(this.time * 3.8 + idx * 1.4);
        r.upper.rotation.x = 0.16 + bob * 0.03;
        r.root.position.y = Math.abs(bob) * 0.03;
      });

      // Active 3D Base-Running Animations!
      this.baseRunStates.forEach((rs) => {
        if (rs.delay > 0) {
          rs.delay -= dt;
          if (rs.delay <= 0) {
            rs.rig.root.visible = true;
            if (rs.isBatter && this.batterRig) {
              this.batterRig.root.visible = false;
            }
            this._spawnDirtPuff(rs.rig.root.position, 1.1);
          }
          return;
        }

        if (rs.finished) {
          if (rs.homeTouchActive) {
            // Visible Home Plate touch celebration & dugout jog (never vanish abruptly at Home Plate!)
            rs.homeTouchTimer += dt;
            if (rs.homeTouchTimer < 0.58) {
              // Celebratory stomp hop + BOTH arms raised high on Home Plate!
              const hop = Math.sin((rs.homeTouchTimer / 0.58) * Math.PI) * 0.34;
              rs.rig.root.position.set(0, hop, 0.15);
              rs.rig.root.rotation.y = Math.PI * 0.18;
              rs.rig.upper.rotation.set(0, 0, 0);
              rs.rig.leftLeg.rotation.set(0, 0, 0);
              rs.rig.rightLeg.rotation.set(0, 0, 0);
              rs.rig.leftArmPivot.rotation.x = -2.65;
              rs.rig.rightArmPivot.rotation.x = -2.65;
            } else if (rs.homeTouchTimer < 1.35) {
              // Jog triumphantly off Home Plate toward the 3rd-base dugout!
              const jp = (rs.homeTouchTimer - 0.58) / 0.77;
              rs.rig.root.position.set(-jp * 6.5, Math.abs(Math.sin(jp * 14)) * 0.09, 0.15 + jp * 2.2);
              rs.rig.root.rotation.y = -Math.PI * 0.42;
              const ph = rs.homeTouchTimer * 10;
              rs.rig.leftLeg.rotation.x = Math.sin(ph) * 0.55;
              rs.rig.rightLeg.rotation.x = -Math.sin(ph) * 0.55;
              rs.rig.leftArmPivot.rotation.x = -Math.sin(ph) * 0.55;
              rs.rig.rightArmPivot.rotation.x = -2.3;
            } else {
              rs.homeTouchActive = false;
              rs.rig.root.visible = false;
              if (rs.highlightRing && this.batterRunnerRing) this.batterRunnerRing.visible = false;
            }
          } else if (rs.endBase < 4) {
            // Subtle standing breath or celebratory fist pump on base
            rs.rig.upper.position.y = 0.9 + Math.sin(this.time * 4) * 0.015;
          }
          return;
        }

        rs.elapsed += dt;
        const prevPos = rs.rig.root.position.clone();
        rs.progress = Math.min(rs.endBase, rs.progress + rs.basesPerSec * dt);
        const multiBase = (rs.endBase - rs.startBase) > 1;
        const nextPos = this._pointOnBasepath(rs.progress, multiBase);
        // Blend smoothly out of the exact left/right batter's box for the first 0.25 of Home -> 1B
        if (rs.isBatter && rs.startBoxPos && rs.progress < 0.25) {
          const blend = rs.progress / 0.25;
          nextPos.lerpVectors(rs.startBoxPos, nextPos, blend);
        }
        rs.rig.root.position.x = nextPos.x;
        rs.rig.root.position.z = nextPos.z;

        // Track highlight ring beneath batter-runner or lead base stealer!
        if (rs.highlightRing && this.batterRunnerRing) {
          this.batterRunnerRing.visible = true;
          this.batterRunnerRing.position.set(nextPos.x, 0.055, nextPos.z);
          this.batterRunnerRing.rotation.z = this.time * 2.6;
        }

        // Turn runner smoothly along basepath direction
        const dx = nextPos.x - prevPos.x;
        const dz = nextPos.z - prevPos.z;
        if (Math.hypot(dx, dz) > 0.001) {
          rs.rig.root.rotation.y = Math.atan2(dx, dz);
        }

        // Dramatic Feet-First SLIDE into 2B, 3B, or Home Plate on sprint / steal plays!
        const isSlidingBase =
          rs.endBase >= 2 &&
          (rs.style === "sprint" || rs.style === "steal") &&
          rs.progress >= rs.endBase - 0.24;
        if (isSlidingBase) {
          rs.rig.root.position.y = -0.34;
          rs.rig.upper.rotation.x = -1.05;
          rs.rig.leftLeg.rotation.x = -1.3;
          rs.rig.rightLeg.rotation.x = -0.45;
          rs.rig.leftArmPivot.rotation.x = -1.2;
          rs.rig.rightArmPivot.rotation.x = -1.4;
          rs.dustTimer += dt;
          if (rs.dustTimer >= 0.06) {
            rs.dustTimer = 0;
            this._spawnDirtPuff(rs.rig.root.position, 1.35);
          }
        } else {
          // Athletic running stride & arm pump
          const isFastRun = rs.style === "sprint" || rs.style === "steal";
          const freq = isFastRun ? 16.5 : rs.style === "homerun" ? 11.5 : 10.0;
          const amp = isFastRun ? 0.94 : 0.62;
          const phase = rs.elapsed * freq;
          rs.rig.leftLeg.rotation.x = Math.sin(phase) * amp;
          rs.rig.rightLeg.rotation.x = -Math.sin(phase) * amp;
          rs.rig.leftArmPivot.rotation.x = -Math.sin(phase) * amp * 1.05;
          if (rs.style === "homerun" && rs.progress > 0.45) {
            // Celebratory raised right fist while rounding the bases on a Home Run!
            rs.rig.rightArmPivot.rotation.x = -2.5 + Math.sin(phase * 0.5) * 0.18;
          } else {
            rs.rig.rightArmPivot.rotation.x = Math.sin(phase) * amp * 1.05;
          }
          rs.rig.upper.rotation.x = isFastRun ? 0.27 : 0.11;
          rs.rig.root.position.y = Math.abs(Math.sin(phase)) * (isFastRun ? 0.15 : 0.08);

          // Periodic dirt puff under sprinting cleats
          rs.dustTimer += dt;
          if (isFastRun && rs.dustTimer >= 0.15) {
            rs.dustTimer = 0;
            this._spawnDirtPuff(rs.rig.root.position, 0.78);
          }
        }

        // Arrived at target base (or tagged/forced out cleanly in front of the defender's glove)!
        const taggedFlag = !!(rs.isTaggedOut || rs.isTaggedOutAtHome);
        const taggedEarly = taggedFlag && rs.progress >= rs.endBase - 0.11;
        if (taggedEarly || rs.progress >= rs.endBase - 0.001) {
          rs.finished = true;
          this._resetRigLimbs(rs.rig);
          this._spawnDirtPuff(rs.rig.root.position, 1.65);
          if (taggedFlag) {
            // Halted short of the base/plate — tagged or forced out cleanly (NEVER triggers score ring!)
            rs.rig.upper.rotation.x = 0.28;
            if (rs.highlightRing && this.batterRunnerRing) this.batterRunnerRing.visible = false;
          } else if (rs.endBase >= 4) {
            // Runner touched Home Plate safely! Launch stomp/raise-arms celebration + golden Home Plate pulse!
            rs.homeTouchActive = true;
            rs.homeTouchTimer = 0;
            this.triggerHomePlateScoreRing();
            this._spawnDirtPuff(new THREE.Vector3(0, 0, 0.1), 1.85);
            if (this.onRunnerScoredAtHome) this.onRunnerScoredAtHome(rs);
          } else {
            // Face the infield / pitcher cleanly on arrival
            rs.rig.root.rotation.y = rs.endBase === 1 ? -Math.PI * 0.75 : rs.endBase === 2 ? 0 : Math.PI * 0.75;
            if (rs.style === "sprint" && rs.endBase >= 2) {
              // Quick fist-pump celebration on 2B / 3B!
              rs.rig.rightArmPivot.rotation.x = -2.2;
            }
          }
        }
      });

      // Animate Home Plate golden score pulse ring
      if (this.homePlateRingLife > 0 && this.homePlateScoreRing) {
        this.homePlateRingLife = Math.max(0, this.homePlateRingLife - dt);
        const p = 1 - this.homePlateRingLife / 0.85;
        this.homePlateScoreRing.scale.setScalar(1 + p * 4.2);
        this.homePlateScoreRing.material.opacity = (1 - p) * 0.9;
        if (this.homePlateRingLife <= 0) this.homePlateScoreRing.visible = false;
      }

      // Animate Pitcher's Mound Strikeout shockwave ring
      if (this.moundKRingLife > 0 && this.moundKRing) {
        this.moundKRingLife = Math.max(0, this.moundKRingLife - dt);
        const p = 1 - this.moundKRingLife / 0.9;
        this.moundKRing.scale.setScalar(1 + p * 4.6);
        this.moundKRing.material.opacity = (1 - p) * 0.92;
        if (this.moundKRingLife <= 0) this.moundKRing.visible = false;
      }

      // Animate Walk-Off Home Plate Mob & Water-Cooler Splash Celebration!
      if (this.walkOffAnim && this.walkOffAnim.active) {
        const wa = this.walkOffAnim;
        wa.t += dt;
        const p = clamp(wa.t / 3.8, 0, 1);
        this.setCameraMode("walkoff_celeb", { w: p });
        this.crowdExcitement = Math.max(this.crowdExcitement, 1.25);

        // Hero jumping & pumping both arms on Home Plate!
        if (this.batterRig) {
          const hop = Math.abs(Math.sin(wa.t * 7.2)) * 0.28;
          this.batterRig.root.position.set(0, hop, 0.15);
          this.batterRig.root.rotation.y = Math.PI + Math.sin(wa.t * 2.5) * 0.35;
          this.batterRig.leftArmPivot.rotation.set(-2.55 + Math.sin(wa.t * 10) * 0.25, 0, 0.35);
          this.batterRig.rightArmPivot.rotation.set(-2.55 - Math.sin(wa.t * 10) * 0.25, 0, -0.35);
        }

        // Teammates sprint from dugouts and jump around Hero!
        wa.mates.forEach((m) => {
          const rushP = clamp(wa.t / 0.85, 0, 1);
          if (rushP < 1) {
            const ease = 1 - Math.pow(1 - rushP, 2);
            m.rig.root.position.lerpVectors(m.start, m.target, ease);
            const dx = m.target.x - m.start.x;
            const dz = m.target.z - m.start.z;
            m.rig.root.rotation.y = Math.atan2(dx, dz);
            const runPh = wa.t * 16 + m.phase;
            m.rig.leftLeg.rotation.x = Math.sin(runPh) * 0.8;
            m.rig.rightLeg.rotation.x = -Math.sin(runPh) * 0.8;
            m.rig.leftArmPivot.rotation.x = -Math.sin(runPh) * 0.7;
            m.rig.rightArmPivot.rotation.x = Math.sin(runPh) * 0.7;
            m.rig.root.position.y = Math.abs(Math.sin(runPh)) * 0.12;
          } else {
            m.rig.root.position.x = m.target.x;
            m.rig.root.position.z = m.target.z;
            m.rig.root.rotation.y = Math.atan2(-m.target.x, 0.15 - m.target.z);
            const jmp = Math.abs(Math.sin(wa.t * 8.2 + m.phase)) * 0.34;
            m.rig.root.position.y = jmp;
            m.rig.leftLeg.rotation.x = 0;
            m.rig.rightLeg.rotation.x = 0;
            m.rig.leftArmPivot.rotation.set(-2.5 + Math.sin(wa.t * 11 + m.phase) * 0.3, 0, 0.38);
            m.rig.rightArmPivot.rotation.set(-2.5 - Math.sin(wa.t * 11 + m.phase) * 0.3, 0, -0.38);
          }
        });

        // Two sparkling water-cooler dousing splashes + second fireworks wave!
        if (!wa.splashFired1 && wa.t >= 0.92) {
          wa.splashFired1 = true;
          this.spawnWaterCoolerSplash(new THREE.Vector3(0, 1.35, 0.15));
          this.triggerHomePlateScoreRing();
        }
        if (!wa.splashFired2 && wa.t >= 1.85) {
          wa.splashFired2 = true;
          this.spawnWaterCoolerSplash(new THREE.Vector3(0, 1.45, 0.15));
          this.launchFireworks();
        }
        if (!wa.fwWave2 && wa.t >= 2.75) {
          wa.fwWave2 = true;
          this.launchFireworks();
        }
      }

      // Update Walk-Off water-cooler splash & golden confetti particles!
      for (let i = this.waterDrops.length - 1; i >= 0; i--) {
        const wd = this.waterDrops[i];
        wd.life -= dt;
        if (wd.life <= 0) {
          this.scene.remove(wd.mesh);
          wd.mesh.material.dispose();
          this.waterDrops.splice(i, 1);
          continue;
        }
        wd.vel.y -= 9.8 * dt;
        wd.mesh.position.addScaledVector(wd.vel, dt);
        if (wd.mesh.position.y < 0.05) {
          wd.mesh.position.y = 0.05;
          wd.vel.y *= -0.25;
          wd.vel.x *= 0.6;
          wd.vel.z *= 0.6;
        }
        wd.mesh.material.opacity = clamp(wd.life / wd.maxLife, 0, 1) * 0.9;
      }

      // Update dirt dust puffs
      for (let i = this.dirtPuffs.length - 1; i >= 0; i--) {
        const dp = this.dirtPuffs[i];
        dp.life -= dt;
        if (dp.life <= 0) {
          this.scene.remove(dp.mesh);
          dp.mesh.geometry.dispose();
          dp.mesh.material.dispose();
          this.dirtPuffs.splice(i, 1);
          continue;
        }
        dp.mesh.position.addScaledVector(dp.vel, dt);
        dp.vel.multiplyScalar(0.92);
        const ratio = dp.life / dp.maxLife;
        dp.mesh.scale.setScalar(1 + (1 - ratio) * 1.4);
        dp.mesh.material.opacity = ratio * 0.55;
      }

      // Update outfield padded wall impact shockwaves!
      for (let i = this.wallImpactEffects.length - 1; i >= 0; i--) {
        const wi = this.wallImpactEffects[i];
        wi.life -= dt;
        if (wi.life <= 0) {
          this.scene.remove(wi.mesh);
          wi.mesh.geometry.dispose();
          wi.mesh.material.dispose();
          this.wallImpactEffects.splice(i, 1);
          continue;
        }
        const p = 1 - wi.life / wi.maxLife;
        wi.mesh.scale.setScalar(1 + p * 4.5);
        wi.mesh.material.opacity = (1 - p) * 0.9;
      }

      // Crowd excitement bounce (both jersey torsos & heads jump smoothly in unison!)
      if (this.crowdExcitement > 0.01 && this.crowdMesh) {
        this.crowdExcitement = Math.max(0, this.crowdExcitement - dt * 0.24);
        const dummy = new THREE.Object3D();
        const headDummy = new THREE.Object3D();
        for (let i = 0; i < this.crowdCount; i++) {
          const b = this.crowdBaseData[i];
          const hop = Math.abs(Math.sin(this.time * 9 + b.phase)) * 0.65 * this.crowdExcitement;
          dummy.position.set(b.x, b.y + hop, b.z);
          dummy.rotation.set(0, b.rotY || 0, 0);
          dummy.updateMatrix();
          this.crowdMesh.setMatrixAt(i, dummy.matrix);

          if (this.crowdHeadMesh) {
            headDummy.position.set(b.x, b.y + 0.48 + hop, b.z);
            headDummy.rotation.set(0, b.rotY || 0, 0);
            headDummy.updateMatrix();
            this.crowdHeadMesh.setMatrixAt(i, headDummy.matrix);
          }
        }
        this.crowdMesh.instanceMatrix.needsUpdate = true;
        if (this.crowdHeadMesh) this.crowdHeadMesh.instanceMatrix.needsUpdate = true;
      }

      // Update 3D Home Run fireworks
      for (let i = this.fireworks.length - 1; i >= 0; i--) {
        const fw = this.fireworks[i];
        fw.life -= dt;
        if (fw.life <= 0) {
          this.scene.remove(fw.pts);
          fw.pts.geometry.dispose();
          fw.pts.material.dispose();
          this.fireworks.splice(i, 1);
          continue;
        }
        const pos = fw.pts.geometry.attributes.position.array;
        for (let j = 0; j < fw.vels.length; j++) {
          fw.vels[j].y -= 9.5 * dt;
          pos[j * 3] += fw.vels[j].x * dt;
          pos[j * 3 + 1] += fw.vels[j].y * dt;
          pos[j * 3 + 2] += fw.vels[j].z * dt;
        }
        fw.pts.geometry.attributes.position.needsUpdate = true;
        fw.pts.material.opacity = clamp(fw.life / fw.maxLife, 0, 1);
      }

      this.renderer.render(this.scene, this.camera);
    }
  }

  global.CPBLStadium3D = Stadium3D;
})(window);
