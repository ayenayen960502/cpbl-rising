// Player Card Gacha, Inventory, Training/Limit-Break & Custom "MY TEAM" Lineup/Position Manager
(function (global) {
  const PROFILE_KEY = "cpbl_rising_card_profile_v1";

  const FIELD_POSITIONS = ["C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];

  const BATTER_SKILLS = [
    { id: "slugger", name: "重砲威壓", desc: "力量 +5", bonus: { power: 5 } },
    { id: "contact_king", name: "安打製造機", desc: "巧打 +5", bonus: { contact: 5 } },
    { id: "hawk_eye", name: "鷹眼選球", desc: "選球 +5", bonus: { eye: 5 } },
    { id: "speedster", name: "疾風快腿", desc: "速度 +5", bonus: { speed: 5 } },
    { id: "clutch", name: "台灣隊長氣場", desc: "巧打 +3・力量 +3", bonus: { contact: 3, power: 3 } },
    { id: "all_around", name: "五拍子球星", desc: "全打擊能力 +2", bonus: { contact: 2, power: 2, eye: 2, speed: 2 } }
  ];

  const PITCHER_SKILLS = [
    { id: "flamethrower", name: "火球連發", desc: "球速 +3 km/h", bonus: { velocity: 3 } },
    { id: "k_machine", name: "三振機器", desc: "變化 +5", bonus: { movement: 5 } },
    { id: "pinpoint", name: "精密控球", desc: "控球 +5", bonus: { control: 5 } },
    { id: "iron_arm", name: "鐵腕續航", desc: "體力 +10・控球 +2", bonus: { stamina: 10, control: 2 } },
    { id: "ace_aura", name: "王牌壓制", desc: "球速 +2・變化 +3", bonus: { velocity: 2, movement: 3 } }
  ];

  const GACHA_BANNERS = [
    {
      id: "legends",
      name: "👑 中職傳奇 OB 殿堂卡池",
      sub: "彭政閔、陳金鋒、張泰山、林智勝、潘威倫、郭泓志限時登場！10連必出 SIGNATURE+",
      filter: "legends",
      rates: { LEGEND: 0.14, SIGNATURE: 0.22, IMPACT: 0.34, LIVE: 0.3 },
      cost1: 100,
      cost10: 900
    },
    {
      id: "allstar",
      name: "🌟 CPBL 全明星精選卡池",
      sub: "依台灣棒球維基館 2026 六隊現役陣容全收錄・10連必出 IMPACT+",
      filter: "all",
      rates: { LEGEND: 0.03, SIGNATURE: 0.12, IMPACT: 0.32, LIVE: 0.53 },
      cost1: 100,
      cost10: 900
    },
    {
      id: "sluggers",
      name: "🔥 強打巨砲限定卡池",
      sub: "100% 必出野手／指定打擊・含 OB 傳奇強打與各隊主力打線",
      filter: "batter",
      rates: { LEGEND: 0.05, SIGNATURE: 0.14, IMPACT: 0.35, LIVE: 0.46 },
      cost1: 100,
      cost10: 900
    },
    {
      id: "aces",
      name: "⚡ 王牌火球投手卡池",
      sub: "100% 必出先發／終結者投手・含郭泓志、潘威倫、羅戈、勝騎士、威能帝、鋼龍",
      filter: "pitcher",
      rates: { LEGEND: 0.05, SIGNATURE: 0.16, IMPACT: 0.36, LIVE: 0.43 },
      cost1: 100,
      cost10: 900
    }
  ];

  const MY_TEAM_COLOR_PRESETS = [
    { name: "台灣藍金", primary: "#1D4ED8", secondary: "#0A162E", accent: "#FBBF24", textOnPrimary: "#FFFFFF" },
    { name: "象牙榮耀黃", primary: "#F2C200", secondary: "#0A2240", accent: "#FFE45E", textOnPrimary: "#0A1B33" },
    { name: "猛獅橘", primary: "#F37021", secondary: "#151922", accent: "#FFA952", textOnPrimary: "#FFFFFF" },
    { name: "狂龍紅", primary: "#C8102E", secondary: "#16181E", accent: "#FF4D6A", textOnPrimary: "#FFFFFF" },
    { name: "雄鷹翡翠綠", primary: "#006847", secondary: "#10241D", accent: "#D4AF37", textOnPrimary: "#FFFFFF" },
    { name: "桃猿酒紅", primary: "#991B2E", secondary: "#1A1D24", accent: "#E63950", textOnPrimary: "#FFFFFF" }
  ];

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  class CardSystem {
    constructor(getRostersFn) {
      this.getRosters = getRostersFn;
      this.profile = this._loadOrInitProfile();
      this._syncOwnedCardsWithRosters();
    }

    // Seamlessly sync existing saved backpack cards (team transfer, updated jersey #, name change)
    // whenever roster database updates to latest Taiwan Baseball Wiki data without losing upgrades!
    _syncOwnedCardsWithRosters() {
      if (!this.profile || !Array.isArray(this.profile.cards)) return;
      const catalog = this._buildCatalog();
      const byName = new Map();
      const byId = new Map();
      catalog.all.forEach((tpl) => {
        byName.set(tpl.name, tpl);
        byId.set(tpl.id, tpl);
      });
      const renamedMap = { "李宗賢": "李力飛", "何恆佑": "何權桀" };
      let changed = false;

      this.profile.cards.forEach((card) => {
        const mappedName = renamedMap[card.name] || card.name;
        const match = byName.get(mappedName) || byId.get(card.baseId);
        if (match && match.cardKind === card.cardKind) {
          if (
            card.name !== match.name ||
            card.number !== match.number ||
            card.teamId !== match.teamId ||
            card.teamName !== match.teamName
          ) {
            card.name = match.name;
            card.number = match.number;
            card.teamId = match.teamId;
            card.teamName = match.teamName;
            card.teamShort = match.teamShort;
            card.teamColor = match.teamColor;
            card.teamText = match.teamText;
            changed = true;
          }
        }
      });

      if (changed) this.save();
    }

    _buildCatalog() {
      const rosters = this.getRosters();
      const batters = [];
      const pitchers = [];
      rosters.teams.forEach((team) => {
        team.batters.forEach((b) => {
          batters.push({
            ...clone(b),
            cardKind: "batter",
            teamId: team.id,
            teamName: team.name,
            teamShort: team.shortName,
            teamColor: team.colors.primary,
            teamText: team.colors.textOnPrimary || "#fff"
          });
        });
        team.pitchers.forEach((p) => {
          pitchers.push({
            ...clone(p),
            cardKind: "pitcher",
            teamId: team.id,
            teamName: team.name,
            teamShort: team.shortName,
            teamColor: team.colors.primary,
            teamText: team.colors.textOnPrimary || "#fff"
          });
        });
      });
      return { batters, pitchers, all: [...batters, ...pitchers] };
    }

    _makeCardInstance(baseTemplate, customRarity = null) {
      const rarity = customRarity || baseTemplate.rarity || "LIVE";
      return {
        uid: "c_" + baseTemplate.id + "_" + rarity,
        baseId: baseTemplate.id,
        cardKind: baseTemplate.cardKind,
        name: baseTemplate.name,
        number: baseTemplate.number,
        teamId: baseTemplate.teamId,
        teamName: baseTemplate.teamName,
        teamShort: baseTemplate.teamShort,
        teamColor: baseTemplate.teamColor,
        teamText: baseTemplate.teamText,
        rarity,
        liveDelta: baseTemplate.liveDelta || 0,
        level: 1,
        limitBreak: 0, // 0..5
        shards: 0,     // duplicate shards for limit break
        skillId: null,
        // Base stats snapshot
        pos: baseTemplate.pos || null,
        bats: baseTemplate.bats || null,
        role: baseTemplate.role || null,
        throws: baseTemplate.throws || null,
        baseStats: baseTemplate.cardKind === "batter"
          ? {
              contact: baseTemplate.contact,
              power: baseTemplate.power,
              eye: baseTemplate.eye,
              speed: baseTemplate.speed
            }
          : {
              velocity: baseTemplate.velocity,
              control: baseTemplate.control,
              movement: baseTemplate.movement,
              stamina: baseTemplate.stamina
            },
        pitches: baseTemplate.pitches ? clone(baseTemplate.pitches) : null
      };
    }

    _loadOrInitProfile() {
      try {
        const raw = localStorage.getItem(PROFILE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.cards) && parsed.cards.length >= 12 && parsed.lineup && parsed.pitchingStaff) {
            return parsed;
          }
        }
      } catch (_) {}

      return this._createStarterProfile();
    }

    _createStarterProfile() {
      const catalog = this._buildCatalog();
      // Give starter pack: 1 starter team mix (9 distinct positions + 3 pitchers from all 6 CPBL teams so user has a real dream squad immediately!)
      const rosters = this.getRosters();
      const firstTeam = rosters.teams[0];
      const cards = [];

      // Add first team's 9 batters + 3 pitchers as starter LIVE/IMPACT deck, plus 3 extra bonus bench stars from other teams!
      firstTeam.batters.forEach((b) => {
        const tpl = catalog.batters.find((x) => x.id === b.id);
        if (tpl) cards.push(this._makeCardInstance(tpl, tpl.rarity));
      });
      firstTeam.pitchers.forEach((p) => {
        const tpl = catalog.pitchers.find((x) => x.id === p.id);
        if (tpl) cards.push(this._makeCardInstance(tpl, tpl.rarity));
      });

      // Bonus welcome stars from other CPBL teams to make immediate lineup customization fun!
      ["uni_b3", "fbg_b3", "tsg_b4", "wcd_p2"].forEach((starId) => {
        const tpl = catalog.all.find((x) => x.id === starId);
        if (tpl && !cards.some((c) => c.baseId === tpl.id)) {
          cards.push(this._makeCardInstance(tpl, tpl.rarity));
        }
      });

      const starterBatters = cards.filter((c) => c.cardKind === "batter").slice(0, 9);
      const starterPitchers = cards.filter((c) => c.cardKind === "pitcher").slice(0, 3);

      // Build initial 9-man lineup with unique assigned positions
      const usedPos = new Set();
      const lineup = starterBatters.map((c) => {
        let assigned = c.pos && !usedPos.has(c.pos) ? c.pos : FIELD_POSITIONS.find((fp) => !usedPos.has(fp));
        usedPos.add(assigned);
        return { cardUid: c.uid, assignedPos: assigned };
      });

      const profile = {
        stars: 2000,          // Enough for 2x 10-pulls right away!
        tp: 1800,             // Training points
        totalPulls: 0,
        pityCounter: 0,       // Guaranteed SIGNATURE at 30 pulls
        myTeamName: "台灣全明星夢幻隊",
        myTeamShort: "夢幻隊",
        myTeamColorIdx: 0,
        cards,
        lineup,               // Array of 9: { cardUid, assignedPos }
        pitchingStaff: starterPitchers.map((p) => p.uid) // Array of 3: [SP1, SP2, CP]
      };

      this.profile = profile;
      this.save();
      return profile;
    }

    save() {
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(this.profile));
      } catch (_) {}
    }

    resetProfile() {
      this.profile = this._createStarterProfile();
      return this.profile;
    }

    getBanners() {
      return GACHA_BANNERS;
    }

    getColorPresets() {
      return MY_TEAM_COLOR_PRESETS;
    }

    getSkillInfo(card) {
      if (!card || !card.skillId) return null;
      const list = card.cardKind === "batter" ? BATTER_SKILLS : PITCHER_SKILLS;
      return list.find((s) => s.id === card.skillId) || null;
    }

    getMaxLevel(card) {
      return 10 + (card.limitBreak || 0) * 2; // Lv.10 base, up to Lv.20 at ★5!
    }

    getTrainCost(card) {
      return 120 + (card.level - 1) * 45;
    }

    getLimitBreakCost(card) {
      // Either 1 duplicate shard OR 500 TP wildcard breakthrough!
      return { shards: 1, wildcardTp: 450 + card.limitBreak * 150 };
    }

    // Compute live effective stats incorporating rarity bonus, level, limit break, and awakened skill!
    computeEffectiveCard(card, assignedPos = null) {
      const lvlGain = Math.floor((card.level - 1) * 0.8);
      const lbGain = (card.limitBreak || 0) * 2;
      const rarityBonus = card.rarity === "LEGEND" ? 4 : card.rarity === "SIGNATURE" ? 3 : card.rarity === "IMPACT" ? 1 : 0;
      const skill = this.getSkillInfo(card);
      const sb = skill ? skill.bonus : {};

      if (card.cardKind === "batter") {
        // Slight out-of-position penalty if assigned to non-primary field pos (DH never penalized!)
        const posFit = this.getPositionFit(card, assignedPos || card.pos);
        const fitPenalty = posFit === "out" ? -2 : 0;

        const contact = Math.min(99, card.baseStats.contact + lvlGain + lbGain + rarityBonus + (sb.contact || 0) + fitPenalty);
        const power = Math.min(99, card.baseStats.power + lvlGain + lbGain + rarityBonus + (sb.power || 0));
        const eye = Math.min(99, card.baseStats.eye + Math.floor(lvlGain * 0.7) + lbGain + rarityBonus + (sb.eye || 0));
        const speed = Math.min(99, card.baseStats.speed + Math.floor(lvlGain * 0.6) + lbGain + (sb.speed || 0));
        const ovr = Math.min(99, Math.round((contact + power + eye + speed) / 4));
        return {
          ...card,
          pos: assignedPos || card.pos,
          primaryPos: card.pos,
          posFit,
          contact,
          power,
          eye,
          speed,
          ovr,
          skill
        };
      } else {
        const velocity = Math.min(163, card.baseStats.velocity + Math.floor((card.level - 1) * 0.25) + Math.floor((card.limitBreak || 0) * 0.8) + (sb.velocity || 0));
        const control = Math.min(99, card.baseStats.control + lvlGain + lbGain + rarityBonus + (sb.control || 0));
        const movement = Math.min(99, card.baseStats.movement + lvlGain + lbGain + rarityBonus + (sb.movement || 0));
        const stamina = Math.min(99, card.baseStats.stamina + Math.floor(lvlGain * 0.7) + lbGain + (sb.stamina || 0));
        const ovr = Math.min(99, Math.round((control + movement + Math.min(99, (velocity - 115) * 2.25)) / 3));
        return {
          ...card,
          velocity,
          control,
          movement,
          stamina,
          ovr,
          skill
        };
      }
    }

    // Evaluate defensive position fit: "primary" (◎), "flex" (○), "out" (△)
    getPositionFit(card, assignedPos) {
      if (!assignedPos || assignedPos === card.pos || assignedPos === "DH") return "primary";
      const outfield = ["LF", "CF", "RF"];
      const infield = ["1B", "2B", "3B", "SS"];
      if (outfield.includes(card.pos) && outfield.includes(assignedPos)) return "flex";
      if (infield.includes(card.pos) && infield.includes(assignedPos)) return "flex";
      return "out";
    }

    getCardByUid(uid) {
      return this.profile.cards.find((c) => c.uid === uid) || null;
    }

    // Build a full playable Team object directly consumable by BaseballGameEngine!
    buildMyTeamObject() {
      const preset = MY_TEAM_COLOR_PRESETS[this.profile.myTeamColorIdx] || MY_TEAM_COLOR_PRESETS[0];

      const batters = this.profile.lineup.map((slot, idx) => {
        const raw = this.getCardByUid(slot.cardUid);
        const eff = raw ? this.computeEffectiveCard(raw, slot.assignedPos) : null;
        if (!eff) {
          return {
            id: `my_b_${idx}`, name: `夢幻打者${idx + 1}`, number: idx + 1, pos: slot.assignedPos,
            bats: "R", rarity: "LIVE", ovr: 78, liveDelta: 1, contact: 78, power: 78, eye: 78, speed: 78
          };
        }
        return {
          id: eff.uid,
          name: eff.name,
          number: eff.number,
          pos: slot.assignedPos,
          bats: eff.bats,
          rarity: eff.rarity,
          ovr: eff.ovr,
          liveDelta: eff.liveDelta,
          contact: eff.contact,
          power: eff.power,
          eye: eff.eye,
          speed: eff.speed,
          level: eff.level,
          limitBreak: eff.limitBreak,
          skillName: eff.skill ? eff.skill.name : null
        };
      });

      // Append up to 5 top non-starting batter cards from bag as Pinch-Hit / Pinch-Run Bench stars!
      const starterUidSet = new Set(this.profile.lineup.map((s) => s.cardUid));
      const benchBatters = (this.profile.cards || [])
        .filter((c) => c && c.cardKind === "batter" && !starterUidSet.has(c.uid))
        .map((c) => this.computeEffectiveCard(c))
        .filter(Boolean)
        .sort((a, b) => b.ovr - a.ovr)
        .slice(0, 5)
        .map((eff) => ({
          id: eff.uid,
          name: eff.name,
          number: eff.number,
          pos: eff.pos,
          bats: eff.bats,
          rarity: eff.rarity,
          ovr: eff.ovr,
          liveDelta: eff.liveDelta,
          contact: eff.contact,
          power: eff.power,
          eye: eff.eye,
          speed: eff.speed,
          level: eff.level,
          limitBreak: eff.limitBreak,
          skillName: eff.skill ? eff.skill.name : null
        }));
      const fullBatters = [...batters, ...benchBatters];

      const roles = ["SP", "RP", "CP"];
      const pitchers = this.profile.pitchingStaff.map((uid, idx) => {
        const raw = this.getCardByUid(uid);
        const eff = raw ? this.computeEffectiveCard(raw) : null;
        if (!eff) {
          return {
            id: `my_p_${idx}`, name: `夢幻投手${idx + 1}`, number: 18 + idx, role: roles[idx], throws: "R",
            rarity: "LIVE", ovr: 80, liveDelta: 1, velocity: 148, control: 80, movement: 80, stamina: 85,
            pitches: [{ type: "4SFB", name: "四縫線速球", grade: "A", speedOffset: 0, breakX: 0.04, breakY: 0.08 }]
          };
        }
        return {
          id: eff.uid,
          name: eff.name,
          number: eff.number,
          role: roles[idx] || eff.role,
          throws: eff.throws,
          rarity: eff.rarity,
          ovr: eff.ovr,
          liveDelta: eff.liveDelta,
          velocity: eff.velocity,
          control: eff.control,
          movement: eff.movement,
          stamina: eff.stamina,
          pitches: clone(eff.pitches),
          level: eff.level,
          limitBreak: eff.limitBreak,
          skillName: eff.skill ? eff.skill.name : null
        };
      });

      const avgOvr = Math.round(
        ([...batters, ...pitchers].reduce((sum, x) => sum + x.ovr, 0)) / Math.max(1, batters.length + pitchers.length)
      );

      return {
        id: "my_team",
        isMyTeam: true,
        name: this.profile.myTeamName || "台灣全明星夢幻隊",
        shortName: this.profile.myTeamShort || "夢幻隊",
        enName: "CPBL DREAM TEAM",
        stadium: "臺北大巨蛋",
        avgOvr,
        colors: {
          primary: preset.primary,
          secondary: preset.secondary,
          accent: preset.accent,
          textOnPrimary: preset.textOnPrimary
        },
        pitchers,
        batters: fullBatters
      };
    }

    // ==================== GACHA PULL LOGIC ====================
    pullGacha(bannerId, count = 1) {
      const banner = GACHA_BANNERS.find((b) => b.id === bannerId) || GACHA_BANNERS[0];
      const cost = count === 10 ? banner.cost10 : banner.cost1 * count;
      if (this.profile.stars < cost) {
        return { ok: false, error: `星鑽不足！需要 ${cost} 星鑽（目前 ${this.profile.stars}）` };
      }

      this.profile.stars -= cost;
      const catalog = this._buildCatalog();
      const legendsPool = catalog.all.filter((p) => p.rarity === "LEGEND" || p.teamId === "legends");
      const activePool = catalog.all.filter((p) => p.teamId !== "legends");
      const pool =
        banner.filter === "batter"
          ? catalog.batters
          : banner.filter === "pitcher"
            ? catalog.pitchers
            : catalog.all;

      const results = [];
      let hasHighRarity = false;

      for (let i = 0; i < count; i++) {
        this.profile.totalPulls++;
        this.profile.pityCounter++;

        const legRate = banner.rates.LEGEND || 0;
        const sigRate = banner.rates.SIGNATURE || 0.1;
        const impRate = banner.rates.IMPACT || 0.3;

        let rolledRarity;
        if (this.profile.pityCounter >= 30) {
          rolledRarity = banner.filter === "legends" ? "LEGEND" : "SIGNATURE";
          this.profile.pityCounter = 0;
        } else if (count === 10 && i === 9 && !hasHighRarity) {
          if (banner.filter === "legends") {
            rolledRarity = Math.random() < 0.42 ? "LEGEND" : "SIGNATURE";
          } else {
            rolledRarity = Math.random() < 0.3 ? "SIGNATURE" : "IMPACT";
          }
        } else {
          const r = Math.random();
          if (r < legRate) {
            rolledRarity = "LEGEND";
            this.profile.pityCounter = 0;
          } else if (r < legRate + sigRate) {
            rolledRarity = "SIGNATURE";
            if (banner.filter !== "legends") this.profile.pityCounter = 0;
          } else if (r < legRate + sigRate + impRate) {
            rolledRarity = "IMPACT";
          } else {
            rolledRarity = "LIVE";
          }
        }

        if (rolledRarity === "LEGEND" || rolledRarity === "SIGNATURE" || (banner.filter !== "legends" && rolledRarity === "IMPACT")) {
          hasHighRarity = true;
        }

        // Pick appropriate player template: LEGEND always draws from CPBL OB Legends!
        let pickSource;
        if (rolledRarity === "LEGEND") {
          const matchingLegends = pool.filter((p) => p.rarity === "LEGEND" || p.teamId === "legends");
          pickSource = matchingLegends.length > 0 ? matchingLegends : legendsPool;
        } else {
          const nonLegends = pool.filter((p) => p.teamId !== "legends");
          const naturalPool = nonLegends.filter((p) => p.rarity === rolledRarity);
          pickSource = naturalPool.length > 0 && Math.random() < 0.78 ? naturalPool : (nonLegends.length > 0 ? nonLegends : activePool);
        }
        const tpl = pickSource[Math.floor(Math.random() * pickSource.length)];

        const freshCard = this._makeCardInstance(tpl, rolledRarity);
        const existing = this.profile.cards.find((c) => c.uid === freshCard.uid);

        let isNew = false;
        let bonusTp = 0;
        if (existing) {
          existing.shards = (existing.shards || 0) + 1;
          bonusTp = rolledRarity === "LEGEND" ? 420 : rolledRarity === "SIGNATURE" ? 260 : rolledRarity === "IMPACT" ? 140 : 75;
          this.profile.tp += bonusTp;
        } else {
          isNew = true;
          this.profile.cards.push(freshCard);
        }

        results.push({
          card: this.computeEffectiveCard(existing || freshCard),
          isNew,
          bonusTp
        });
      }

      this.save();
      const topRarity = results.some((r) => r.card.rarity === "LEGEND")
        ? "LEGEND"
        : results.some((r) => r.card.rarity === "SIGNATURE")
          ? "SIGNATURE"
          : results.some((r) => r.card.rarity === "IMPACT")
            ? "IMPACT"
            : "LIVE";

      return { ok: true, results, topRarity, starsLeft: this.profile.stars, tpLeft: this.profile.tp };
    }

    // ==================== TRAINING, LIMIT BREAK & SKILL AWAKENING ====================
    trainCard(uid) {
      const card = this.getCardByUid(uid);
      if (!card) return { ok: false, error: "找不到球員卡" };
      const maxLvl = this.getMaxLevel(card);
      if (card.level >= maxLvl) {
        return { ok: false, error: `已達目前等級上限 Lv.${maxLvl}，請先進行限界突破！` };
      }
      const cost = this.getTrainCost(card);
      if (this.profile.tp < cost) {
        return { ok: false, error: `訓練點數不足（需要 ${cost} TP）` };
      }
      this.profile.tp -= cost;
      card.level++;
      this.save();
      return { ok: true, card: this.computeEffectiveCard(card), cost };
    }

    limitBreakCard(uid, useWildcard = false) {
      const card = this.getCardByUid(uid);
      if (!card) return { ok: false, error: "找不到球員卡" };
      if (card.limitBreak >= 5) {
        return { ok: false, error: "已達最高限界突破 ★5！" };
      }
      const cost = this.getLimitBreakCost(card);
      if (!useWildcard && (card.shards || 0) >= cost.shards) {
        card.shards -= cost.shards;
      } else if (this.profile.tp >= cost.wildcardTp) {
        this.profile.tp -= cost.wildcardTp;
      } else {
        return { ok: false, error: `突破碎片不足，或需要 ${cost.wildcardTp} TP 進行萬能突破！` };
      }
      card.limitBreak++;
      this.save();
      return { ok: true, card: this.computeEffectiveCard(card) };
    }

    rollCardSkill(uid) {
      const card = this.getCardByUid(uid);
      if (!card) return { ok: false, error: "找不到球員卡" };
      const cost = 180;
      if (this.profile.tp < cost) {
        return { ok: false, error: `訓練點數不足（覺醒特能需要 ${cost} TP）` };
      }
      this.profile.tp -= cost;
      const list = card.cardKind === "batter" ? BATTER_SKILLS : PITCHER_SKILLS;
      const candidates = list.filter((s) => s.id !== card.skillId);
      const picked = candidates[Math.floor(Math.random() * candidates.length)] || list[0];
      card.skillId = picked.id;
      this.save();
      return { ok: true, skill: picked, card: this.computeEffectiveCard(card) };
    }

    claimDailySupply() {
      this.profile.stars += 1000;
      this.profile.tp += 800;
      this.save();
      return { stars: 1000, tp: 800 };
    }

    awardMatchRewards(summary) {
      let stars = 120;
      let tp = 220;
      if (summary.mode === "derby") {
        stars = 80 + summary.derbyHR * 35;
        tp = 150 + summary.derbyHR * 45;
      } else {
        const pSide = summary.playerSide || "away";
        const pScore = pSide === "home" ? summary.homeScore : summary.awayScore;
        const cScore = pSide === "home" ? summary.awayScore : summary.homeScore;
        const pHits = pSide === "home" ? summary.teamStats.homeHits : summary.teamStats.awayHits;
        const pHR = pSide === "home" ? summary.teamStats.homeHR : summary.teamStats.awayHR;
        const won = pScore > cScore;
        const walkOffBonus = !!(summary.walkOff && summary.walkOff.playerWalkOff);
        stars = (won ? 280 : 120) + pHR * 40 + pHits * 15 + (walkOffBonus ? 120 : 0);
        tp = (won ? 420 : 220) + pHits * 25 + pHR * 60 + (walkOffBonus ? 180 : 0);
      }
      this.profile.stars += stars;
      this.profile.tp += tp;
      this.save();
      return { stars, tp };
    }

    // ==================== CUSTOM LINEUP & FIELDING POSITIONS ====================
    moveBattingOrder(fromIdx, toIdx) {
      if (fromIdx < 0 || fromIdx >= 9 || toIdx < 0 || toIdx >= 9 || fromIdx === toIdx) return;
      const arr = this.profile.lineup;
      const tmp = arr[fromIdx];
      arr[fromIdx] = arr[toIdx];
      arr[toIdx] = tmp;
      this.save();
    }

    setLineupSlotPosition(slotIdx, newPos) {
      if (!FIELD_POSITIONS.includes(newPos) || slotIdx < 0 || slotIdx >= 9) return;
      const arr = this.profile.lineup;
      const currentPos = arr[slotIdx].assignedPos;
      if (currentPos === newPos) return;
      // Swap position with whichever slot currently holds newPos so all 9 positions stay unique!
      const otherIdx = arr.findIndex((s, i) => i !== slotIdx && s.assignedPos === newPos);
      if (otherIdx !== -1) {
        arr[otherIdx].assignedPos = currentPos;
      }
      arr[slotIdx].assignedPos = newPos;
      this.save();
    }

    assignBatterToSlot(slotIdx, cardUid) {
      if (slotIdx < 0 || slotIdx >= 9) return;
      const card = this.getCardByUid(cardUid);
      if (!card || card.cardKind !== "batter") return;

      const arr = this.profile.lineup;
      // Check if same player (same baseId) is already in another slot -> swap them cleanly!
      const dupIdx = arr.findIndex((s, i) => {
        if (i === slotIdx) return false;
        const c = this.getCardByUid(s.cardUid);
        return s.cardUid === cardUid || (c && c.baseId === card.baseId);
      });
      if (dupIdx !== -1) {
        const oldUid = arr[slotIdx].cardUid;
        arr[slotIdx].cardUid = cardUid;
        arr[dupIdx].cardUid = oldUid;
      } else {
        arr[slotIdx].cardUid = cardUid;
      }
      this.save();
    }

    assignPitcherToStaff(staffIdx, cardUid) {
      if (staffIdx < 0 || staffIdx >= 3) return;
      const card = this.getCardByUid(cardUid);
      if (!card || card.cardKind !== "pitcher") return;

      const staff = this.profile.pitchingStaff;
      const dupIdx = staff.findIndex((uid, i) => {
        if (i === staffIdx) return false;
        const c = this.getCardByUid(uid);
        return uid === cardUid || (c && c.baseId === card.baseId);
      });
      if (dupIdx !== -1) {
        const oldUid = staff[staffIdx];
        staff[staffIdx] = cardUid;
        staff[dupIdx] = oldUid;
      } else {
        staff[staffIdx] = cardUid;
      }
      this.save();
    }

    updateMyTeamIdentity(name, shortName, colorIdx) {
      if (name && name.trim()) this.profile.myTeamName = name.trim().slice(0, 14);
      if (shortName && shortName.trim()) this.profile.myTeamShort = shortName.trim().slice(0, 4);
      if (typeof colorIdx === "number" && colorIdx >= 0 && colorIdx < MY_TEAM_COLOR_PRESETS.length) {
        this.profile.myTeamColorIdx = colorIdx;
      }
      this.save();
    }

    // One-click Auto-Optimize best 9 batters + optimal fielding positions + top 3 pitchers!
    autoOptimizeLineup() {
      // Pick highest-OVR unique baseId batters
      const bestByBase = new Map();
      this.profile.cards
        .filter((c) => c.cardKind === "batter")
        .forEach((c) => {
          const eff = this.computeEffectiveCard(c);
          const prev = bestByBase.get(c.baseId);
          if (!prev || eff.ovr > prev.ovr) bestByBase.set(c.baseId, eff);
        });

      const top9 = [...bestByBase.values()].sort((a, b) => b.ovr - a.ovr).slice(0, 9);
      // Order batting lineup like real baseball: 1-2 high speed/contact, 3-5 highest power/OVR, 6-9 rest
      const remaining = [...top9];
      const pickBest = (scoreFn) => {
        let bi = 0;
        let bs = -Infinity;
        remaining.forEach((p, idx) => {
          const s = scoreFn(p);
          if (s > bs) { bs = s; bi = idx; }
        });
        return remaining.splice(bi, 1)[0];
      };
      const ordered = [];
      if (remaining.length >= 9) {
        const b1 = pickBest((p) => p.speed * 1.1 + p.contact * 0.9);
        const b4 = pickBest((p) => p.power * 1.35 + p.ovr * 0.5);
        const b3 = pickBest((p) => p.contact * 1.0 + p.power * 1.0);
        const b2 = pickBest((p) => p.contact * 1.1 + p.speed * 0.6);
        const b5 = pickBest((p) => p.power * 1.1 + p.ovr * 0.6);
        remaining.sort((a, b) => b.ovr - a.ovr);
        ordered.push(b1, b2, b3, b4, b5, ...remaining);
      } else {
        ordered.push(...remaining);
      }

      // Assign best non-overlapping fielding positions
      const taken = new Set();
      const newLineup = ordered.map((p) => ({ cardUid: p.uid, assignedPos: null, primaryPos: p.primaryPos }));
      // First pass: exact primary match
      newLineup.forEach((slot) => {
        if (slot.primaryPos && slot.primaryPos !== "DH" && !taken.has(slot.primaryPos)) {
          slot.assignedPos = slot.primaryPos;
          taken.add(slot.primaryPos);
        }
      });
      // Second pass: flex or remaining position
      newLineup.forEach((slot) => {
        if (!slot.assignedPos) {
          const open = FIELD_POSITIONS.find((fp) => !taken.has(fp)) || "DH";
          slot.assignedPos = open;
          taken.add(open);
        }
      });
      this.profile.lineup = newLineup.map((s) => ({ cardUid: s.cardUid, assignedPos: s.assignedPos }));

      // Best 3 unique pitchers
      const bestPitchByBase = new Map();
      this.profile.cards
        .filter((c) => c.cardKind === "pitcher")
        .forEach((c) => {
          const eff = this.computeEffectiveCard(c);
          const prev = bestPitchByBase.get(c.baseId);
          if (!prev || eff.ovr > prev.ovr) bestPitchByBase.set(c.baseId, eff);
        });
      const top3P = [...bestPitchByBase.values()].sort((a, b) => b.ovr - a.ovr).slice(0, 3);
      if (top3P.length >= 3) {
        this.profile.pitchingStaff = top3P.map((p) => p.uid);
      }
      this.save();
    }
  }

  global.CPBLCardSystem = {
    CardSystem,
    FIELD_POSITIONS,
    BATTER_SKILLS,
    PITCHER_SKILLS,
    GACHA_BANNERS,
    MY_TEAM_COLOR_PRESETS
  };
})(window);
