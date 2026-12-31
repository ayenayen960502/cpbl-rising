// UI Controller for Gacha Scout, Card Inventory/Training Studio, and Custom Lineup & Defense Positions
(function (global) {
  const { FIELD_POSITIONS } = global.CPBLCardSystem;

  // Coordinates (% within #defense-diamond-map) for all 9 defensive positions
  const DIAMOND_COORDS = {
    CF: { x: 50, y: 15 },
    LF: { x: 20, y: 27 },
    RF: { x: 80, y: 27 },
    SS: { x: 35, y: 50 },
    "2B": { x: 65, y: 50 },
    "3B": { x: 22, y: 69 },
    "1B": { x: 78, y: 69 },
    C: { x: 50, y: 88 },
    DH: { x: 85, y: 88 }
  };

  class CardStudioUI {
    constructor({ cardSystem, audio, vfx, onProfileChanged, onLaunchMyTeam }) {
      this.cs = cardSystem;
      this.audio = audio;
      this.vfx = vfx;
      this.onProfileChanged = onProfileChanged;
      this.onLaunchMyTeam = onLaunchMyTeam;

      this.activeBannerId = "legends";
      this.bagKind = "all";
      this.bagRarity = "all";
      this.bagTeam = "all";
      this.bagSort = "ovr";
      this.bagSearch = "";
      this.pickerSearch = "";
      this.pickerRarity = "all";
      this.selectedCardUid = null;
      this.swapSelectedSlotIdx = null;
      this.pickerContext = null; // { kind: "batter"|"pitcher", slotIdx }

      this._cacheDom();
      this._bindEvents();
      this.refreshHubCounters();
    }

    _cacheDom() {
      const $ = (id) => document.getElementById(id);
      this.el = {
        hudStars: $("hud-stars"),
        hudTp: $("hud-tp"),
        hudCardCount: $("hud-card-count"),
        btnClaimSupply: $("btn-claim-supply"),
        btnOpenGacha: $("btn-open-gacha"),
        btnOpenBag: $("btn-open-bag"),
        btnOpenLineup: $("btn-open-lineup"),

        // Gacha modal
        gachaModal: $("gacha-modal"),
        btnCloseGacha: $("btn-close-gacha"),
        gachaStars: $("gacha-stars"),
        gachaTp: $("gacha-tp"),
        gachaBannerTabs: $("gacha-banner-tabs"),
        gachaRateTag: $("gacha-rate-tag"),
        gachaBannerTitle: $("gacha-banner-title"),
        gachaBannerDesc: $("gacha-banner-desc"),
        gachaPityText: $("gacha-pity-text"),
        gachaPityFill: $("gacha-pity-fill"),
        btnPull1: $("btn-pull-1"),
        btnPull10: $("btn-pull-10"),
        gachaResultsWrap: $("gacha-results-wrap"),
        gachaResultsHeadline: $("gacha-results-headline"),
        gachaResultsGrid: $("gacha-results-grid"),
        btnGachaToLineup: $("btn-gacha-to-lineup"),

        // Bag modal
        bagModal: $("bag-modal"),
        btnCloseBag: $("btn-close-bag"),
        bagTp: $("bag-tp"),
        bagKindFilters: $("bag-kind-filters"),
        bagRarityFilters: $("bag-rarity-filters"),
        bagTeamFilter: $("bag-team-filter"),
        bagSortSelect: $("bag-sort-select"),
        bagSearchInput: $("bag-search-input"),
        bagCountBadge: $("bag-count-badge"),
        bagCardGrid: $("bag-card-grid"),
        bagDetailPanel: $("bag-detail-panel"),

        // Lineup modal
        lineupModal: $("lineup-modal"),
        btnCloseLineup: $("btn-close-lineup"),
        myTeamNameInput: $("myteam-name-input"),
        myTeamShortInput: $("myteam-short-input"),
        myTeamColorSwatches: $("myteam-color-swatches"),
        myTeamAvgOvr: $("myteam-avg-ovr"),
        btnAutoLineup: $("btn-auto-lineup"),
        btnUseMyTeamPlay: $("btn-use-myteam-play"),
        lineupSlotsList: $("lineup-slots-list"),
        defenseDiamondMap: $("defense-diamond-map"),
        pitchingStaffList: $("pitching-staff-list"),

        // Picker modal
        pickerModal: $("picker-modal"),
        pickerTitle: $("picker-title"),
        pickerSearchInput: $("picker-search-input"),
        pickerRarityFilter: $("picker-rarity-filter"),
        pickerCountBadge: $("picker-count-badge"),
        pickerGrid: $("picker-grid"),
        btnClosePicker: $("btn-close-picker")
      };
    }

    _bindEvents() {
      this.el.btnClaimSupply.addEventListener("click", () => {
        const res = this.cs.claimDailySupply();
        this.audio.playLevelUpSound();
        this.vfx.triggerBurst("perfect", 0.35, 0.22);
        this.refreshHubCounters();
        this.el.btnClaimSupply.textContent = `✓ +${res.stars}⭐`;
        setTimeout(() => {
          this.el.btnClaimSupply.textContent = "🎁 +補給";
        }, 1200);
      });

      // Open / Close Modals
      this.el.btnOpenGacha.addEventListener("click", () => this.openGacha());
      this.el.btnCloseGacha.addEventListener("click", () => this.el.gachaModal.classList.add("hidden"));

      this.el.btnOpenBag.addEventListener("click", () => this.openBag());
      this.el.btnCloseBag.addEventListener("click", () => this.el.bagModal.classList.add("hidden"));

      this.el.btnOpenLineup.addEventListener("click", () => this.openLineup());
      this.el.btnCloseLineup.addEventListener("click", () => this.el.lineupModal.classList.add("hidden"));

      this.el.btnClosePicker.addEventListener("click", () => this.el.pickerModal.classList.add("hidden"));

      // Gacha pulls
      this.el.btnPull1.addEventListener("click", () => this._doGachaPull(1));
      this.el.btnPull10.addEventListener("click", () => this._doGachaPull(10));
      this.el.btnGachaToLineup.addEventListener("click", () => {
        this.el.gachaModal.classList.add("hidden");
        this.openLineup();
      });

      // Bag filters
      this.el.bagKindFilters.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        this.bagKind = btn.dataset.kind;
        this.el.bagKindFilters.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
        this.audio.playUiClick(620);
        this._renderBagGrid();
      });

      this.el.bagRarityFilters.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        this.bagRarity = btn.dataset.rarity;
        this.el.bagRarityFilters.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
        this.audio.playUiClick(620);
        this._renderBagGrid();
      });

      this.el.bagTeamFilter.addEventListener("change", () => {
        this.bagTeam = this.el.bagTeamFilter.value;
        this._renderBagGrid();
      });

      this.el.bagSortSelect.addEventListener("change", () => {
        this.bagSort = this.el.bagSortSelect.value;
        this.audio.playUiClick(620);
        this._renderBagGrid();
      });

      this.el.bagSearchInput.addEventListener("input", () => {
        this.bagSearch = this.el.bagSearchInput.value.trim().toLowerCase();
        this._renderBagGrid();
      });

      this.el.pickerSearchInput.addEventListener("input", () => {
        this.pickerSearch = this.el.pickerSearchInput.value.trim().toLowerCase();
        this._renderPickerGrid();
      });

      this.el.pickerRarityFilter.addEventListener("change", () => {
        this.pickerRarity = this.el.pickerRarityFilter.value;
        this.audio.playUiClick(620);
        this._renderPickerGrid();
      });

      // Lineup identity & auto-optimize
      this.el.myTeamNameInput.addEventListener("change", () => {
        this.cs.updateMyTeamIdentity(this.el.myTeamNameInput.value, this.el.myTeamShortInput.value, null);
        this.onProfileChanged();
      });
      this.el.myTeamShortInput.addEventListener("change", () => {
        this.cs.updateMyTeamIdentity(this.el.myTeamNameInput.value, this.el.myTeamShortInput.value, null);
        this.onProfileChanged();
      });

      this.el.btnAutoLineup.addEventListener("click", () => {
        this.cs.autoOptimizeLineup();
        this.audio.playLevelUpSound();
        this.swapSelectedSlotIdx = null;
        this._renderLineupStudio();
        this.onProfileChanged();
      });

      this.el.btnUseMyTeamPlay.addEventListener("click", () => {
        this.audio.playUiClick(840);
        this.el.lineupModal.classList.add("hidden");
        this.onLaunchMyTeam();
      });
    }

    refreshHubCounters() {
      const p = this.cs.profile;
      this.el.hudStars.textContent = p.stars.toLocaleString();
      this.el.hudTp.textContent = p.tp.toLocaleString();
      this.el.hudCardCount.textContent = p.cards.length;
      if (this.el.gachaStars) this.el.gachaStars.textContent = p.stars.toLocaleString();
      if (this.el.gachaTp) this.el.gachaTp.textContent = p.tp.toLocaleString();
      if (this.el.bagTp) this.el.bagTp.textContent = p.tp.toLocaleString();
    }

    _starsGlyph(lb) {
      const n = Math.max(0, Math.min(5, lb || 0));
      return "★".repeat(n) + "☆".repeat(5 - n);
    }

    _rarityRank(rarity) {
      return rarity === "LEGEND" ? 4 : rarity === "SIGNATURE" ? 3 : rarity === "IMPACT" ? 2 : 1;
    }

    _buildFoilCardHTML(eff, extraTagHTML = "") {
      const rarityLabel = eff.rarity === "LEGEND" ? "👑 LEGEND" : eff.rarity;
      const subPos = eff.cardKind === "batter"
        ? `${eff.pos} ・ ${eff.bats === "L" ? "左打" : "右打"}`
        : `${eff.role} ・ ${eff.throws === "L" ? "左投" : "右投"}`;
      const miniStatsHtml = eff.cardKind === "batter"
        ? `
          <div class="fc-mini-stat"><span>巧打</span><b>${eff.contact}</b></div>
          <div class="fc-mini-stat"><span>力量</span><b>${eff.power}</b></div>
          <div class="fc-mini-stat"><span>速度</span><b>${eff.speed}</b></div>
        `
        : `
          <div class="fc-mini-stat"><span>極速</span><b>${eff.velocity}</b></div>
          <div class="fc-mini-stat"><span>控球</span><b>${eff.control}</b></div>
          <div class="fc-mini-stat"><span>變化</span><b>${eff.movement}</b></div>
        `;
      const shardTag = !extraTagHTML && (eff.shards || 0) > 0
        ? `<span class="fc-tag shard">碎片×${eff.shards}</span>`
        : "";
      const footerTag = extraTagHTML || shardTag;

      return `
        <div class="fc-top">
          <span class="rarity-badge ${eff.rarity}">${rarityLabel}</span>
          <span class="fc-ovr-wrap"><span class="fc-ovr-lbl">OVR</span><span class="fc-ovr">${eff.ovr}</span></span>
        </div>
        <div class="fc-top">
          <span class="fc-team-tag" style="background:${eff.teamColor};color:${eff.teamText || "#fff"}">${eff.teamShort} #${eff.number}</span>
          <span class="fc-lvl-pill">Lv.${eff.level}</span>
        </div>
        <div class="fc-identity">
          <div class="fc-name" title="${eff.name}">${eff.name}</div>
          <div class="fc-meta"><span>${subPos}</span><span>${eff.skill ? "✨特能" : ""}</span></div>
        </div>
        <div class="fc-mini-stats">${miniStatsHtml}</div>
        <div class="fc-footer">
          <span class="fc-stars">${this._starsGlyph(eff.limitBreak)}</span>
          <span class="fc-tags-inline">${footerTag}</span>
        </div>
      `;
    }

    /* ================= GACHA SCOUT UI ================= */
    openGacha() {
      this.audio.playUiClick(680);
      this._renderGachaBanners();
      this.refreshHubCounters();
      this.el.gachaModal.classList.remove("hidden");
    }

    _renderGachaBanners() {
      const banners = this.cs.getBanners();
      const tabs = this.el.gachaBannerTabs;
      tabs.innerHTML = "";
      banners.forEach((b) => {
        const btn = document.createElement("button");
        btn.className = "tab-btn" + (b.id === this.activeBannerId ? " active" : "");
        btn.textContent = b.name;
        btn.addEventListener("click", () => {
          this.activeBannerId = b.id;
          this.audio.playUiClick(640);
          this._renderGachaBanners();
        });
        tabs.appendChild(btn);
      });

      const cur = banners.find((b) => b.id === this.activeBannerId) || banners[0];
      this.el.gachaBannerTitle.textContent = cur.name;
      this.el.gachaBannerDesc.textContent = cur.sub;
      const legPct = Math.round((cur.rates.LEGEND || 0) * 100);
      const sigPct = Math.round((cur.rates.SIGNATURE || 0) * 100);
      const impPct = Math.round((cur.rates.IMPACT || 0) * 100);
      const livPct = Math.round((cur.rates.LIVE || 0) * 100);
      this.el.gachaRateTag.textContent = `👑 LEGEND ${legPct}% ・ SIGNATURE ${sigPct}% ・ IMPACT ${impPct}% ・ LIVE ${livPct}%`;

      const pity = this.cs.profile.pityCounter || 0;
      const pityTarget = cur.filter === "legends" ? "👑 LEGEND" : "SIGNATURE";
      this.el.gachaPityText.textContent = `${pity} / 30（滿 30 必出 ${pityTarget}）`;
      this.el.gachaPityFill.style.transform = `scaleX(${Math.min(1, pity / 30).toFixed(3)})`;
    }

    _doGachaPull(count) {
      const res = this.cs.pullGacha(this.activeBannerId, count);
      if (!res.ok) {
        this.audio.playUiClick(260);
        this.el.gachaResultsWrap.classList.remove("hidden");
        this.el.gachaResultsHeadline.textContent = `⚠️ ${res.error}（可點大廳「🎁 +補給」領取星鑽）`;
        return;
      }

      // Peak-moment celebration VFX & Audio!
      this.audio.playGachaReveal(res.topRarity);
      if (res.topRarity === "LEGEND") {
        this.vfx.triggerBurst("homerun", 0.5, 0.42);
        setTimeout(() => this.vfx.triggerBurst("homerun", 0.35, 0.38), 180);
        setTimeout(() => this.vfx.triggerBurst("homerun", 0.65, 0.38), 320);
      } else if (res.topRarity === "SIGNATURE") {
        this.vfx.triggerBurst("homerun", 0.5, 0.45);
      } else if (res.topRarity === "IMPACT") {
        this.vfx.triggerBurst("perfect", 0.5, 0.45);
      } else {
        this.vfx.triggerBurst("contact", 0.5, 0.45);
      }

      this.refreshHubCounters();
      this._renderGachaBanners();
      this.onProfileChanged();

      this.el.gachaResultsWrap.classList.remove("hidden");
      const legCount = res.results.filter((r) => r.card.rarity === "LEGEND").length;
      const sigCount = res.results.filter((r) => r.card.rarity === "SIGNATURE").length;
      const impCount = res.results.filter((r) => r.card.rarity === "IMPACT").length;
      this.el.gachaResultsHeadline.textContent =
        legCount > 0
          ? `👑 震撼降臨！抽中 ${legCount} 張中職傳奇 OB【LEGEND】黑金卡！！`
          : sigCount > 0
            ? `🔥 恭喜抽中 ${sigCount} 張 SIGNATURE 簽名球星卡！！`
            : impCount > 0
              ? `⚡ 抽中 ${impCount} 張 IMPACT 強打／王牌卡！`
              : `⚾ 招募完成（共 ${count} 張球員卡）`;

      const grid = this.el.gachaResultsGrid;
      grid.innerHTML = "";
      res.results.forEach((item, idx) => {
        const cardEl = document.createElement("div");
        const sheen = item.card.rarity === "LEGEND" || item.card.rarity === "SIGNATURE" ? " ui-sheen-surface" : "";
        cardEl.className = `foil-card rarity-${item.card.rarity} gacha-reveal-anim${sheen}`;
        cardEl.style.animationDelay = `${Math.min(idx * 45, 320)}ms`;
        const tagHtml = item.isNew
          ? `<span class="fc-tag new">NEW!</span>`
          : `<span class="fc-tag dup">碎片+1 +${item.bonusTp}TP</span>`;
        cardEl.innerHTML = this._buildFoilCardHTML(item.card, tagHtml);
        cardEl.addEventListener("click", () => {
          this.el.gachaModal.classList.add("hidden");
          this.openBag(item.card.uid);
        });
        grid.appendChild(cardEl);
      });
    }

    /* ================= BACKPACK & TRAINING STUDIO UI ================= */
    openBag(focusUid = null) {
      this.audio.playUiClick(650);
      this._populateTeamFilter();
      if (focusUid) this.selectedCardUid = focusUid;
      else if (!this.selectedCardUid && this.cs.profile.cards.length > 0) {
        this.selectedCardUid = this.cs.profile.cards[0].uid;
      }
      this.refreshHubCounters();
      this._renderBagGrid();
      this._renderBagDetail();
      this.el.bagModal.classList.remove("hidden");
    }

    _populateTeamFilter() {
      const sel = this.el.bagTeamFilter;
      const prev = sel.value || "all";
      sel.innerHTML = `<option value="all">全部球隊</option>`;
      this.cs.getRosters().teams.forEach((t) => {
        const opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = t.name;
        sel.appendChild(opt);
      });
      sel.value = prev;
    }

    _isCardInMyTeam(uid) {
      return (
        this.cs.profile.lineup.some((s) => s.cardUid === uid) ||
        this.cs.profile.pitchingStaff.includes(uid)
      );
    }

    _renderBagGrid(preserveScroll = false) {
      const grid = this.el.bagCardGrid;
      const prevScroll = preserveScroll ? grid.scrollTop : 0;
      grid.innerHTML = "";
      const totalCards = this.cs.profile.cards.length;
      const q = this.bagSearch;

      const list = this.cs.profile.cards
        .map((c) => this.cs.computeEffectiveCard(c))
        .filter((c) => {
          if (this.bagKind !== "all" && c.cardKind !== this.bagKind) return false;
          if (this.bagRarity !== "all" && c.rarity !== this.bagRarity) return false;
          if (this.bagTeam !== "all" && c.teamId !== this.bagTeam) return false;
          if (q) {
            const hay = `${c.name} #${c.number} ${c.number} ${c.teamName} ${c.teamShort} ${c.pos || c.role || ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (this.bagSort === "rarity") return this._rarityRank(b.rarity) - this._rarityRank(a.rarity) || b.ovr - a.ovr;
          if (this.bagSort === "level") return b.level - a.level || b.ovr - a.ovr;
          if (this.bagSort === "speed") {
            const sa = a.cardKind === "batter" ? a.speed : a.velocity;
            const sb = b.cardKind === "batter" ? b.speed : b.velocity;
            return sb - sa || b.ovr - a.ovr;
          }
          if (this.bagSort === "shards") return (b.shards || 0) - (a.shards || 0) || b.ovr - a.ovr;
          return b.ovr - a.ovr || this._rarityRank(b.rarity) - this._rarityRank(a.rarity) || b.level - a.level;
        });

      if (this.el.bagCountBadge) {
        this.el.bagCountBadge.textContent = `顯示 ${list.length} / ${totalCards} 張`;
      }

      if (list.length === 0) {
        grid.innerHTML = `<div class="detail-empty" style="grid-column:1/-1;padding:30px">目前篩選條件沒有符合的球員卡</div>`;
        return;
      }

      list.forEach((eff) => {
        const el = document.createElement("div");
        el.dataset.uid = eff.uid;
        el.className = `foil-card rarity-${eff.rarity}` + (eff.uid === this.selectedCardUid ? " selected" : "");
        const tag = this._isCardInMyTeam(eff.uid) ? `<span class="fc-tag in-lineup">★ 先發</span>` : "";
        el.innerHTML = this._buildFoilCardHTML(eff, tag);
        el.addEventListener("click", () => {
          this.selectedCardUid = eff.uid;
          this.audio.playUiClick(680);
          grid.querySelectorAll(".foil-card.selected").forEach((n) => n.classList.remove("selected"));
          el.classList.add("selected");
          this._renderBagDetail();
        });
        grid.appendChild(el);
      });

      if (preserveScroll) {
        grid.scrollTop = prevScroll;
      }
    }

    _renderBagDetail(feedbackMsg = "", isErr = false) {
      const panel = this.el.bagDetailPanel;
      const raw = this.cs.getCardByUid(this.selectedCardUid);
      if (!raw) {
        panel.innerHTML = `<div class="detail-empty">點選左側任一張球員卡進行強化訓練與特能覺醒</div>`;
        return;
      }

      const eff = this.cs.computeEffectiveCard(raw);
      const maxLvl = this.cs.getMaxLevel(raw);
      const trainCost = this.cs.getTrainCost(raw);
      const lbCost = this.cs.getLimitBreakCost(raw);
      const hasShard = (raw.shards || 0) >= lbCost.shards;

      const statsHtml =
        eff.cardKind === "batter"
          ? `
            <div class="detail-stat-box"><span>巧打</span><strong>${eff.contact}</strong></div>
            <div class="detail-stat-box"><span>力量</span><strong>${eff.power}</strong></div>
            <div class="detail-stat-box"><span>選球</span><strong>${eff.eye}</strong></div>
            <div class="detail-stat-box"><span>速度</span><strong>${eff.speed}</strong></div>
          `
          : `
            <div class="detail-stat-box"><span>極速</span><strong>${eff.velocity}</strong></div>
            <div class="detail-stat-box"><span>控球</span><strong>${eff.control}</strong></div>
            <div class="detail-stat-box"><span>變化</span><strong>${eff.movement}</strong></div>
            <div class="detail-stat-box"><span>體力</span><strong>${eff.stamina}</strong></div>
          `;

      const skillHtml = eff.skill
        ? `<strong>✨ 覺醒特能：${eff.skill.name}</strong>（${eff.skill.desc}）`
        : `<span style="color:#94a3b8">尚未覺醒專屬特能（消耗 180 TP 可隨機獲得實戰強化特能）</span>`;

      panel.innerHTML = `
        <div class="detail-hero-card foil-card rarity-${eff.rarity}${eff.rarity === "LEGEND" || eff.rarity === "SIGNATURE" ? " ui-sheen-surface" : ""}">
          <div class="fc-top">
            <span class="rarity-badge ${eff.rarity}">${eff.rarity}</span>
            <span class="fc-team-tag" style="background:${eff.teamColor};color:${eff.teamText || "#fff"}">${eff.teamName} #${eff.number}</span>
            <span class="fc-ovr" style="font-size:26px">OVR ${eff.ovr}</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:4px">
            <strong style="font-size:22px">${eff.name}</strong>
            <span style="font-size:13px;color:#7dd3fc;font-weight:800">Lv.${raw.level} / ${maxLvl}</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;color:#cbd5e1">
            <span>${eff.cardKind === "batter" ? `主守位 ${eff.primaryPos} ・ ${eff.bats === "L" ? "左打" : "右打"}` : `${eff.role} ・ ${eff.throws === "L" ? "左投" : "右投"}`}</span>
            <span class="fc-stars" style="font-size:13px">${this._starsGlyph(raw.limitBreak)}</span>
          </div>
          <div style="font-size:11px;color:#fde047;margin-top:3px">同名突破碎片：${raw.shards || 0} 個</div>
        </div>

        <div class="detail-stats-grid">${statsHtml}</div>
        <div class="skill-box">${skillHtml}</div>

        <div class="growth-actions">
          <button id="btn-do-train" class="growth-btn primary" ${raw.level >= maxLvl ? "disabled" : ""}>
            <span>💪 強化訓練（升級至 Lv.${Math.min(maxLvl, raw.level + 1)}）</span>
            <span>${raw.level >= maxLvl ? "已達上限" : `${trainCost} TP`}</span>
          </button>
          <button id="btn-do-lb" class="growth-btn gold" ${raw.limitBreak >= 5 ? "disabled" : ""}>
            <span>🌟 限界突破（等級上限+2・全能力+2）</span>
            <span>${raw.limitBreak >= 5 ? "已滿突 ★5" : hasShard ? "消耗 1 碎片" : `${lbCost.wildcardTp} TP`}</span>
          </button>
          <button id="btn-do-skill" class="growth-btn purple">
            <span>✨ ${eff.skill ? "重新洗鍊特能" : "覺醒專屬特能"}</span>
            <span>180 TP</span>
          </button>
        </div>

        <div class="growth-feedback ${isErr ? "err" : ""}">${feedbackMsg}</div>
      `;

      panel.querySelector("#btn-do-train").addEventListener("click", () => {
        const res = this.cs.trainCard(raw.uid);
        if (res.ok) {
          this.audio.playLevelUpSound();
          this.vfx.triggerBurst("contact", 0.72, 0.45);
          this.refreshHubCounters();
          this._renderBagGrid(true);
          this._renderBagDetail(`強化成功！${res.card.name} 升至 Lv.${res.card.level}（OVR ${res.card.ovr}）`);
          this.onProfileChanged();
        } else {
          this.audio.playUiClick(280);
          this._renderBagDetail(res.error, true);
        }
      });

      panel.querySelector("#btn-do-lb").addEventListener("click", () => {
        const res = this.cs.limitBreakCard(raw.uid, false);
        if (res.ok) {
          this.audio.playGachaReveal("IMPACT");
          this.vfx.triggerBurst("perfect", 0.72, 0.45);
          this.refreshHubCounters();
          this._renderBagGrid(true);
          this._renderBagDetail(`🌟 限界突破成功！達成 ★${res.card.limitBreak}，等級上限提升至 Lv.${this.cs.getMaxLevel(raw)}！`);
          this.onProfileChanged();
        } else {
          this.audio.playUiClick(280);
          this._renderBagDetail(res.error, true);
        }
      });

      panel.querySelector("#btn-do-skill").addEventListener("click", () => {
        const res = this.cs.rollCardSkill(raw.uid);
        if (res.ok) {
          this.audio.playLevelUpSound();
          this.vfx.triggerBurst("perfect", 0.72, 0.55);
          this.refreshHubCounters();
          this._renderBagGrid(true);
          this._renderBagDetail(`✨ 特能覺醒！獲得【${res.skill.name}】(${res.skill.desc})`);
          this.onProfileChanged();
        } else {
          this.audio.playUiClick(280);
          this._renderBagDetail(res.error, true);
        }
      });
    }

    /* ================= CUSTOM MY TEAM LINEUP & DEFENSE POSITIONS UI ================= */
    openLineup() {
      this.audio.playUiClick(680);
      this.swapSelectedSlotIdx = null;
      this._renderLineupStudio();
      this.el.lineupModal.classList.remove("hidden");
    }

    _renderLineupStudio() {
      const p = this.cs.profile;
      const myTeam = this.cs.buildMyTeamObject();
      this.el.myTeamNameInput.value = p.myTeamName;
      this.el.myTeamShortInput.value = p.myTeamShort;
      this.el.myTeamAvgOvr.textContent = myTeam.avgOvr;

      // Team color swatches
      const swatches = this.el.myTeamColorSwatches;
      swatches.innerHTML = "";
      this.cs.getColorPresets().forEach((preset, idx) => {
        const sw = document.createElement("button");
        sw.className = "color-swatch" + (idx === p.myTeamColorIdx ? " active" : "");
        sw.style.background = preset.primary;
        sw.title = preset.name;
        sw.addEventListener("click", () => {
          this.cs.updateMyTeamIdentity(null, null, idx);
          this.audio.playUiClick(660);
          this._renderLineupStudio();
          this.onProfileChanged();
        });
        swatches.appendChild(sw);
      });

      // 1-9 Batting Order List
      const list = this.el.lineupSlotsList;
      list.innerHTML = "";
      p.lineup.forEach((slot, idx) => {
        const raw = this.cs.getCardByUid(slot.cardUid);
        const eff = raw ? this.cs.computeEffectiveCard(raw, slot.assignedPos) : null;
        if (!eff) return;

        const fitMeta =
          eff.posFit === "primary"
            ? { glyph: "◎", title: "主守位／指定打擊（最佳適性）" }
            : eff.posFit === "flex"
              ? { glyph: "○", title: "同區守備兼任（無懲罰）" }
              : { glyph: "△", title: "非主守位（巧打 -2）" };

        const row = document.createElement("div");
        row.className = "lineup-slot-row";

        const posOptions = FIELD_POSITIONS.map(
          (pos) => `<option value="${pos}" ${pos === slot.assignedPos ? "selected" : ""}>${pos}</option>`
        ).join("");

        row.innerHTML = `
          <div class="order-num">${idx + 1}</div>
          <div class="order-move-btns">
            <button class="mini-arrow-btn btn-up" title="往前移一棒" ${idx === 0 ? "disabled" : ""}>▲</button>
            <button class="mini-arrow-btn btn-down" title="往後移一棒" ${idx === 8 ? "disabled" : ""}>▼</button>
          </div>
          <button class="slot-player-btn" title="點擊從背包替換先發打者">
            <div class="slot-player-top">
              <span class="rarity-badge ${eff.rarity}">${eff.rarity[0]}</span>
              <span>${eff.name}</span>
              <span style="color:#fbbf24;font-family:Bahnschrift,monospace">OVR ${eff.ovr}</span>
              <span style="font-size:11px;color:#7dd3fc">Lv.${eff.level}</span>
            </div>
            <div class="slot-player-sub">
              ${eff.teamShort} #${eff.number} ・ 主守 ${eff.primaryPos} ・ 巧${eff.contact} 力${eff.power} 速${eff.speed}${eff.skill ? ` ・ ✨${eff.skill.name}` : ""}
            </div>
          </button>
          <select class="pos-select" title="切換守備位置（若已有其他球員將自動互換）">${posOptions}</select>
          <span class="fit-badge ${eff.posFit}" title="${fitMeta.title}">${fitMeta.glyph}</span>
        `;

        row.querySelector(".btn-up").addEventListener("click", () => {
          this.cs.moveBattingOrder(idx, idx - 1);
          this.audio.playUiClick(700);
          this._renderLineupStudio();
          this.onProfileChanged();
        });
        row.querySelector(".btn-down").addEventListener("click", () => {
          this.cs.moveBattingOrder(idx, idx + 1);
          this.audio.playUiClick(620);
          this._renderLineupStudio();
          this.onProfileChanged();
        });
        row.querySelector(".slot-player-btn").addEventListener("click", () => {
          this._openPlayerPicker("batter", idx, `更換第 ${idx + 1} 棒（${slot.assignedPos}）先發打者`);
        });
        row.querySelector(".pos-select").addEventListener("change", (e) => {
          this.cs.setLineupSlotPosition(idx, e.target.value);
          this.audio.playUiClick(740);
          this._renderLineupStudio();
          this.onProfileChanged();
        });

        list.appendChild(row);
      });

      // Interactive 2D Baseball Diamond Defense Map
      const mapEl = this.el.defenseDiamondMap;
      mapEl.innerHTML = `<div class="diamond-lines"></div>`;
      p.lineup.forEach((slot, idx) => {
        const raw = this.cs.getCardByUid(slot.cardUid);
        const eff = raw ? this.cs.computeEffectiveCard(raw, slot.assignedPos) : null;
        const coord = DIAMOND_COORDS[slot.assignedPos];
        if (!eff || !coord) return;

        const node = document.createElement("button");
        node.className = "field-pos-node" + (this.swapSelectedSlotIdx === idx ? " swap-selected" : "");
        node.style.left = `${coord.x}%`;
        node.style.top = `${coord.y}%`;
        node.innerHTML = `
          <div class="fp-pos">${slot.assignedPos} <span class="fit-badge ${eff.posFit}">${eff.posFit === "primary" ? "◎" : eff.posFit === "flex" ? "○" : "△"}</span></div>
          <div class="fp-name">${idx + 1}棒 ${eff.name}</div>
        `;
        node.addEventListener("click", () => {
          if (this.swapSelectedSlotIdx === null) {
            this.swapSelectedSlotIdx = idx;
            this.audio.playUiClick(660);
            this._renderLineupStudio();
          } else if (this.swapSelectedSlotIdx === idx) {
            this.swapSelectedSlotIdx = null;
            this._renderLineupStudio();
          } else {
            // Swap defensive positions between the two clicked players!
            const targetPos = p.lineup[idx].assignedPos;
            this.cs.setLineupSlotPosition(this.swapSelectedSlotIdx, targetPos);
            this.swapSelectedSlotIdx = null;
            this.audio.playUiClick(840);
            this._renderLineupStudio();
            this.onProfileChanged();
          }
        });
        mapEl.appendChild(node);
      });

      // 3-Man Pitching Staff
      const staffRoles = ["王牌先發 SP1", "牛棚中繼 RP", "守護神終結者 CP"];
      const staffEl = this.el.pitchingStaffList;
      staffEl.innerHTML = "";
      p.pitchingStaff.forEach((uid, sIdx) => {
        const raw = this.cs.getCardByUid(uid);
        const eff = raw ? this.cs.computeEffectiveCard(raw) : null;
        if (!eff) return;

        const card = document.createElement("button");
        card.className = "staff-card-btn";
        card.innerHTML = `
          <div style="font-size:10px;color:#38bdf8;font-weight:900">${staffRoles[sIdx]}</div>
          <div style="font-size:14px;font-weight:900;margin:2px 0">${eff.name} <span style="color:#fbbf24">OVR ${eff.ovr}</span></div>
          <div style="font-size:11px;color:#cbd5e1">${eff.teamShort} ・ ${eff.throws === "L" ? "左投" : "右投"} ・ ${eff.velocity}km/h</div>
          <div style="font-size:10px;color:#94a3b8;margin-top:2px">Lv.${eff.level} ${this._starsGlyph(eff.limitBreak)}</div>
        `;
        card.addEventListener("click", () => {
          this._openPlayerPicker("pitcher", sIdx, `更換【${staffRoles[sIdx]}】出賽投手`);
        });
        staffEl.appendChild(card);
      });
    }

    _openPlayerPicker(kind, slotIdx, title) {
      this.pickerContext = { kind, slotIdx };
      this.pickerSearch = "";
      this.pickerRarity = "all";
      if (this.el.pickerSearchInput) this.el.pickerSearchInput.value = "";
      if (this.el.pickerRarityFilter) this.el.pickerRarityFilter.value = "all";
      this.el.pickerTitle.textContent = title;
      this._renderPickerGrid();
      this.el.pickerModal.classList.remove("hidden");
    }

    _renderPickerGrid() {
      if (!this.pickerContext) return;
      const { kind, slotIdx } = this.pickerContext;
      const grid = this.el.pickerGrid;
      grid.innerHTML = "";
      const q = this.pickerSearch;

      const allKind = this.cs.profile.cards
        .filter((c) => c.cardKind === kind)
        .map((c) => this.cs.computeEffectiveCard(c));

      const candidates = allKind
        .filter((c) => {
          if (this.pickerRarity !== "all" && c.rarity !== this.pickerRarity) return false;
          if (q) {
            const hay = `${c.name} #${c.number} ${c.number} ${c.teamName} ${c.teamShort} ${c.pos || c.role || ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => b.ovr - a.ovr || this._rarityRank(b.rarity) - this._rarityRank(a.rarity));

      if (this.el.pickerCountBadge) {
        this.el.pickerCountBadge.textContent = `${candidates.length} / ${allKind.length} 張`;
      }

      if (candidates.length === 0) {
        grid.innerHTML = `<div class="detail-empty" style="grid-column:1/-1;padding:28px">沒有符合條件的可用球員卡</div>`;
        return;
      }

      candidates.forEach((eff) => {
        const el = document.createElement("div");
        const inTeam = this._isCardInMyTeam(eff.uid);
        el.className = `foil-card rarity-${eff.rarity}`;
        el.innerHTML = this._buildFoilCardHTML(eff, inTeam ? `<span class="fc-tag in-lineup">先發(互換)</span>` : "");
        el.addEventListener("click", () => {
          if (kind === "batter") this.cs.assignBatterToSlot(slotIdx, eff.uid);
          else this.cs.assignPitcherToStaff(slotIdx, eff.uid);
          this.audio.playUiClick(800);
          this.el.pickerModal.classList.add("hidden");
          this._renderLineupStudio();
          this.onProfileChanged();
        });
        grid.appendChild(el);
      });
    }
  }

  global.CPBLCardStudioUI = CardStudioUI;
})(window);
