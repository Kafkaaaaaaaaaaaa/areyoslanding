// areyos 3-floor indoor wayfinding demo — visitor app controller

import { AdminEditor } from "./editor.js";
import { LOGO_LOCKUP_COLOR } from "./logo.js";
import { findRoute } from "./router.js";
import { Scene3D } from "./scene3d.js";
import { getFloorImage, loadState, resetVenue, saveState } from "./storage.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

class AreyosApp {
  constructor() {
    this.state = loadState();
    this.venueId = null;
    this.floorId = null;
    this.startNodeId = null;
    this.destNodeId = null;
    this.stepFree = false;
    this.route = null;
    this.activeLegIndex = 0;
    this.activeStepIdx = 0;
    this.viewDim = "3d"; // "3d" | "2d"
    this.explode3d = true;
    this.mode = "picker"; // picker | visitor | admin
    this.modalPurpose = "dest"; // start | dest
    this.inlineCat = "all";
    this.modalCat = "all";
    this.floorImgCache = new Map();
    this.toastTimer = null;

    this.bindElements();
    this.brandLogo.src = LOGO_LOCKUP_COLOR;

    this.scene3d = new Scene3D(this.scene3dCanvas, {
      onPickNode: (nodeId) => this.handle3dPickNode(nodeId),
    });

    this.editor = new AdminEditor({
      getState: () => this.state,
      getInitialVenueId: () => this.venueId,
      showToast: (msg) => this.toast(msg),
      onStateChange: (nextState, opts = {}) => {
        if (opts.resetVenueId) {
          this.state = resetVenue(this.state, opts.resetVenueId);
        } else if (nextState) {
          this.state = nextState;
          saveState(this.state);
        }
        // Re-validate active route if editing the current venue
        if (this.venueId && this.startNodeId && this.destNodeId) {
          this.computeRoute({ keepFloor: true });
        }
        this.renderVenuePicker();
      },
    });

    this.bindEvents();
    this.initFromUrl();
  }

  bindElements() {
    this.brandLogo = document.getElementById("brandLogo");
    this.homeBtn = document.getElementById("homeBtn");
    this.headerMeta = document.getElementById("headerMeta");
    this.headerVenueName = document.getElementById("headerVenueName");
    this.headerFloorName = document.getElementById("headerFloorName");
    this.toggleAdminBtn = document.getElementById("toggleAdminBtn");

    this.venuePickerView = document.getElementById("venuePickerView");
    this.visitorView = document.getElementById("visitorView");
    this.adminView = document.getElementById("adminView");

    this.urlNotice = document.getElementById("urlNotice");
    this.venueCards = document.getElementById("venueCards");
    this.sampleQrLinks = document.getElementById("sampleQrLinks");

    this.pickStartBtn = document.getElementById("pickStartBtn");
    this.pickDestBtn = document.getElementById("pickDestBtn");
    this.startLabel = document.getElementById("startLabel");
    this.destLabel = document.getElementById("destLabel");
    this.stepFreeToggle = document.getElementById("stepFreeToggle");
    this.emergencyBtn = document.getElementById("emergencyBtn");
    this.clearRouteBtn = document.getElementById("clearRouteBtn");
    this.floorTabs = document.getElementById("floorTabs");

    this.visitorSvg = document.getElementById("visitorSvg");
    this.visitorMapFrame = document.getElementById("visitorMapFrame");
    this.stage3dWrap = document.getElementById("stage3dWrap");
    this.scene3dCanvas = document.getElementById("scene3dCanvas");
    this.stageFloorPills = document.getElementById("stageFloorPills");
    this.toggleViewDimBtn = document.getElementById("toggleViewDimBtn");
    this.spreadFloorsBtn = document.getElementById("spreadFloorsBtn");
    this.reset3dBtn = document.getElementById("reset3dBtn");
    this.prevStepBtn = document.getElementById("prevStepBtn");
    this.nextStepBtn = document.getElementById("nextStepBtn");
    this.bgLayer = document.getElementById("visitorBgLayer");
    this.routeLayer = document.getElementById("visitorRouteLayer");
    this.nodeLayer = document.getElementById("visitorNodeLayer");

    this.visitorBanner = document.getElementById("visitorBanner");
    this.floorSwitchCard = document.getElementById("floorSwitchCard");
    this.floorSwitchText = document.getElementById("floorSwitchText");
    this.reachedFloorBtn = document.getElementById("reachedFloorBtn");

    this.directionsCard = document.getElementById("directionsCard");
    this.directionsTitle = document.getElementById("directionsTitle");
    this.directionsMeta = document.getElementById("directionsMeta");
    this.legBadge = document.getElementById("legBadge");
    this.stepsList = document.getElementById("stepsList");

    this.quickPromptCard = document.getElementById("quickPromptCard");
    this.quickPromptTitle = document.getElementById("quickPromptTitle");
    this.quickPromptBody = document.getElementById("quickPromptBody");
    this.inlineSearchInput = document.getElementById("inlineSearchInput");
    this.inlineCategoryChips = document.getElementById("inlineCategoryChips");
    this.inlineDestList = document.getElementById("inlineDestList");

    this.pickerModal = document.getElementById("pickerModal");
    this.modalBackdrop = document.getElementById("modalBackdrop");
    this.closeModalBtn = document.getElementById("closeModalBtn");
    this.modalTitle = document.getElementById("modalTitle");
    this.modalSearchInput = document.getElementById("modalSearchInput");
    this.modalCategoryChips = document.getElementById("modalCategoryChips");
    this.modalList = document.getElementById("modalList");

    this.toastEl = document.getElementById("toast");
  }

  getVenue() {
    return this.state.venues.find((v) => v.id === this.venueId) || null;
  }

  getFloor() {
    const v = this.getVenue();
    if (!v) return null;
    return v.floors.find((f) => f.id === this.floorId) || v.floors[0];
  }

  initFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const venueParam = params.get("venue")?.trim() || "";
    const startParam = params.get("start")?.trim() || "";
    const destParam = params.get("dest")?.trim() || "";
    const adminParam = params.get("mode") === "admin";
    const stepFreeParam = params.get("stepFree") === "1";

    this.stepFree = stepFreeParam;
    this.stepFreeToggle.checked = stepFreeParam;

    if (adminParam) {
      this.enterAdmin(venueParam || null);
      return;
    }

    // Resolve QR start link — NEVER pick a default store if missing or ambiguous!
    if (venueParam) {
      const v = this.state.venues.find((x) => x.id === venueParam);
      if (!v) {
        this.showPicker(`Unknown building "${venueParam}". Pick a building below.`);
        return;
      }
      this.openVenue(v.id, { startSlug: startParam, destSlug: destParam, updateUrl: false });
      return;
    }

    if (startParam) {
      // Find venues containing this exact start slug
      const matches = [];
      for (const v of this.state.venues) {
        const n = v.nodes.find((x) => x.slug === startParam);
        if (n) matches.push({ venue: v, node: n });
      }
      if (matches.length === 1) {
        this.openVenue(matches[0].venue.id, { startSlug: startParam, destSlug: destParam, updateUrl: false });
        return;
      }
      if (matches.length > 1) {
        this.showPicker(`Multiple buildings have "${startParam}". Select your building below.`);
        return;
      }
      this.showPicker(`Start point "${startParam}" was not found. Select a building below.`);
      return;
    }

    // No ?venue= and no ?start= -> explicitly prompt building selection (no default store)
    this.showPicker("");
  }

  showPicker(noticeText = "") {
    this.mode = "picker";
    this.venueId = null;
    this.startNodeId = null;
    this.destNodeId = null;
    this.route = null;
    this.venuePickerView.classList.remove("hidden");
    this.visitorView.classList.add("hidden");
    this.adminView.classList.add("hidden");
    this.headerMeta.classList.add("hidden");
    this.toggleAdminBtn.textContent = "Admin";

    if (noticeText) {
      this.urlNotice.textContent = noticeText;
      this.urlNotice.classList.remove("hidden");
    } else {
      this.urlNotice.classList.add("hidden");
    }
    this.renderVenuePicker();
  }

  renderVenuePicker() {
    this.venueCards.innerHTML = "";
    for (const v of this.state.venues) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "venue-card";
      const placesCount = v.nodes.filter((n) => n.searchable).length;
      card.innerHTML = `
        <span class="venue-tag">${v.tag || "Venue"} · ${v.floors.length} floors</span>
        <span class="venue-title">${v.name}</span>
        <span class="venue-sub">${v.subtitle}</span>
        <span class="dest-sub">${placesCount} destinations</span>
      `;
      card.addEventListener("click", () => {
        // Opening a building without ?start= leaves start UNSET (no fake default!)
        this.openVenue(v.id, { startSlug: "", updateUrl: true });
      });
      this.venueCards.appendChild(card);
    }

    const base = window.location.href.split("?")[0];
    this.sampleQrLinks.innerHTML = "";
    const samples = [
      { label: "Hospital · Main Entrance QR", q: "?venue=hospital&start=main-entrance" },
      { label: "Hospital · Emergency Triage QR", q: "?venue=hospital&start=emergency-triage" },
      { label: "Mall · Main Entrance QR", q: "?venue=mall&start=main-entrance" },
      { label: "Office · Main Entrance QR", q: "?venue=office&start=main-entrance" },
    ];
    for (const s of samples) {
      const row = document.createElement("div");
      row.className = "sample-link-row";
      const a = document.createElement("a");
      a.href = `${base}${s.q}`;
      a.textContent = `${s.label} (${s.q})`;
      row.appendChild(a);
      this.sampleQrLinks.appendChild(row);
    }
  }

  openVenue(venueId, { startSlug = "", destSlug = "", updateUrl = true } = {}) {
    this.mode = "visitor";
    this.venueId = venueId;
    const v = this.getVenue();
    this.floorId = v.floors[0].id;
    this.startNodeId = null;
    this.destNodeId = null;
    this.route = null;
    this.activeLegIndex = 0;

    this.venuePickerView.classList.add("hidden");
    this.adminView.classList.add("hidden");
    this.visitorView.classList.remove("hidden");
    this.headerMeta.classList.remove("hidden");
    this.toggleAdminBtn.textContent = "Admin";

    if (this.scene3d?.ok) {
      this.scene3d.loadVenue(v);
    }

    if (startSlug) {
      const sNode = v.nodes.find((n) => n.slug === startSlug);
      if (sNode) {
        this.startNodeId = sNode.id;
        this.floorId = sNode.floorId;
        this.showBanner("", "info");
      } else {
        this.showBanner(`QR start point "${startSlug}" was not found on this map. Please pick where you are.`, "warn");
      }
    } else {
      this.showBanner("No QR start point in link. Tap Start above (or pick a place below) to set where you are.", "info");
    }

    if (destSlug) {
      const dNode = v.nodes.find((n) => n.slug === destSlug && n.searchable);
      if (dNode) this.destNodeId = dNode.id;
    }

    if (updateUrl) {
      const u = new URL(window.location.href);
      u.search = "";
      u.searchParams.set("venue", v.id);
      if (startSlug && this.startNodeId) u.searchParams.set("start", startSlug);
      if (this.stepFree) u.searchParams.set("stepFree", "1");
      window.history.replaceState({}, "", u.toString());
    }

    if (this.startNodeId && this.destNodeId) {
      this.computeRoute();
    } else {
      this.renderVisitor();
    }
  }

  enterAdmin(venueId = null) {
    this.mode = "admin";
    this.venuePickerView.classList.add("hidden");
    this.visitorView.classList.add("hidden");
    this.adminView.classList.remove("hidden");
    this.headerMeta.classList.add("hidden");
    this.toggleAdminBtn.textContent = "Visitor View";
    this.editor.open(venueId || this.venueId, this.floorId);
  }

  bindEvents() {
    this.homeBtn.addEventListener("click", () => {
      const u = new URL(window.location.href);
      u.search = "";
      window.history.replaceState({}, "", u.toString());
      this.showPicker("");
    });

    this.toggleAdminBtn.addEventListener("click", () => {
      if (this.mode === "admin") {
        if (this.editor.venueId) {
          this.openVenue(this.editor.venueId, {
            startSlug: this.getVenue()?.nodes.find((n) => n.id === this.startNodeId)?.slug || "",
            updateUrl: true,
          });
        } else {
          this.showPicker("");
        }
      } else {
        this.enterAdmin(this.venueId);
      }
    });

    this.pickStartBtn.addEventListener("click", () => this.openModal("start"));
    this.pickDestBtn.addEventListener("click", () => this.openModal("dest"));
    this.closeModalBtn.addEventListener("click", () => this.closeModal());
    this.modalBackdrop.addEventListener("click", () => this.closeModal());

    this.stepFreeToggle.addEventListener("change", () => {
      this.stepFree = this.stepFreeToggle.checked;
      if (this.startNodeId && this.destNodeId) {
        this.computeRoute({ keepFloor: false });
      }
    });

    this.emergencyBtn.addEventListener("click", () => this.routeToNearestExit());

    this.clearRouteBtn.addEventListener("click", () => {
      this.destNodeId = null;
      this.route = null;
      this.activeLegIndex = 0;
      const v = this.getVenue();
      const sNode = v?.nodes.find((n) => n.id === this.startNodeId);
      if (sNode) this.floorId = sNode.floorId;
      this.showBanner("", "info");
      this.renderVisitor();
    });

    // Req 8: Switch floors ONLY after tapping "I've reached Floor X"
    this.reachedFloorBtn.addEventListener("click", () => {
      if (!this.route) return;
      const nextIdx = this.activeLegIndex + 1;
      if (nextIdx < this.route.legs.length) {
        this.activeLegIndex = nextIdx;
        this.activeStepIdx = 0;
        this.floorId = this.route.legs[nextIdx].floorId;
        this.renderVisitor();
        this.toast(`Now showing ${this.route.legs[nextIdx].floorName}.`);
      }
    });

    // 3D stage HUD controls
    this.toggleViewDimBtn.addEventListener("click", () => {
      this.viewDim = this.viewDim === "3d" ? "2d" : "3d";
      this.stage3dWrap.classList.toggle("hidden", this.viewDim === "2d");
      this.visitorMapFrame.classList.toggle("hidden", this.viewDim === "3d");
      this.spreadFloorsBtn.classList.toggle("hidden", this.viewDim === "2d");
      this.reset3dBtn.classList.toggle("hidden", this.viewDim === "2d");
      this.toggleViewDimBtn.textContent = this.viewDim === "3d" ? "2D Map" : "3D View";
      if (this.viewDim === "3d" && this.scene3d?.ok) this.scene3d.resize();
    });

    this.spreadFloorsBtn.addEventListener("click", () => {
      this.explode3d = !this.explode3d;
      this.spreadFloorsBtn.classList.toggle("on", this.explode3d);
      this.scene3d?.setExplode(this.explode3d);
    });

    this.reset3dBtn.addEventListener("click", () => {
      this.scene3d?.resetView();
    });

    this.prevStepBtn.addEventListener("click", () => {
      if (this.activeStepIdx > 0) {
        this.activeStepIdx--;
        this.renderStepsUI();
      }
    });

    this.nextStepBtn.addEventListener("click", () => {
      const leg = this.route?.legs[this.activeLegIndex];
      if (leg && this.activeStepIdx < leg.steps.length - 1) {
        this.activeStepIdx++;
        this.renderStepsUI();
      }
    });

    // Inline search & chips
    this.inlineSearchInput.addEventListener("input", () => this.renderInlineList());
    this.inlineCategoryChips.addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      this.inlineCat = btn.dataset.cat;
      for (const c of this.inlineCategoryChips.querySelectorAll(".chip")) {
        c.classList.toggle("active", c === btn);
      }
      this.renderInlineList();
    });

    // Modal search & chips
    this.modalSearchInput.addEventListener("input", () => this.renderModalList());
    this.modalCategoryChips.addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn) return;
      this.modalCat = btn.dataset.cat;
      for (const c of this.modalCategoryChips.querySelectorAll(".chip")) {
        c.classList.toggle("active", c === btn);
      }
      this.renderModalList();
    });
  }

  routeToNearestExit() {
    const v = this.getVenue();
    if (!v) return;
    if (!this.startNodeId) {
      this.openModal("start");
      this.toast("Pick your starting point first.");
      return;
    }
    const exits = v.nodes.filter((n) => n.type === "exit" && n.id !== this.startNodeId);
    let bestRoute = null;
    for (const ex of exits) {
      const r = findRoute(v, this.startNodeId, ex.id, { stepFree: this.stepFree });
      if (r && (!bestRoute || r.totalCost < bestRoute.totalCost)) {
        bestRoute = r;
      }
    }
    if (!bestRoute) {
      this.showBanner("No route to an emergency exit found with the current filter.", "warn");
      return;
    }
    this.destNodeId = bestRoute.endId;
    this.route = bestRoute;
    this.activeLegIndex = 0;
    this.floorId = bestRoute.legs[0].floorId;
    this.showBanner("", "info");
    this.renderVisitor();
  }

  computeRoute({ keepFloor = false } = {}) {
    const v = this.getVenue();
    if (!v || !this.startNodeId || !this.destNodeId) return;
    const r = findRoute(v, this.startNodeId, this.destNodeId, { stepFree: this.stepFree });
    if (!r) {
      this.route = null;
      this.showBanner(
        this.stepFree
          ? "No step-free route exists between those two places. Try turning off Step-free to check stairs."
          : "No route exists between those two places. Check connections in Admin.",
        "warn"
      );
      this.renderVisitor();
      return;
    }
    this.route = r;
    if (!keepFloor || this.activeLegIndex >= r.legs.length) {
      this.activeLegIndex = 0;
      this.activeStepIdx = 0;
      this.floorId = r.legs[0].floorId;
    }
    this.showBanner("", "info");
    this.renderVisitor();
  }

  handle3dPickNode(nodeId) {
    const v = this.getVenue();
    if (!v) return;
    const node = v.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    if (!this.startNodeId) {
      this.setStartNode(node);
      this.toast(`Start set to ${node.name}. Now tap a destination.`);
      return;
    }
    if (node.id === this.startNodeId) {
      this.toast("Already at that start point.");
      return;
    }
    this.setDestNode(node);
  }

  renderStepsUI() {
    const v = this.getVenue();
    const dNode = v?.nodes.find((n) => n.id === this.destNodeId);
    const activeLeg = this.route ? this.route.legs[this.activeLegIndex] : null;
    if (!activeLeg) return;
    this.stepsList.innerHTML = "";
    activeLeg.steps.forEach((stepText, idx) => {
      const li = document.createElement("li");
      const isLast = idx === activeLeg.steps.length - 1;
      if (isLast && !activeLeg.transition) {
        li.className = dNode?.type === "exit" ? "step-exit" : "step-final";
      }
      if (idx === this.activeStepIdx) li.classList.add("step-cur");
      if (idx < this.activeStepIdx) li.classList.add("step-done");
      li.textContent = stepText;
      li.addEventListener("click", () => {
        this.activeStepIdx = idx;
        this.renderStepsUI();
      });
      this.stepsList.appendChild(li);
    });
    this.prevStepBtn.disabled = this.activeStepIdx === 0;
    this.nextStepBtn.disabled = this.activeStepIdx >= activeLeg.steps.length - 1;
    this.scene3d?.setRoute(this.route, this.activeLegIndex, this.activeStepIdx);
  }

  showBanner(text, kind = "info") {
    if (!text) {
      this.visitorBanner.classList.add("hidden");
      return;
    }
    this.visitorBanner.textContent = text;
    this.visitorBanner.className = `notice ${kind === "warn" ? "notice-warn" : "notice-info"}`;
  }

  openModal(purpose) {
    this.modalPurpose = purpose;
    this.modalTitle.textContent = purpose === "start" ? "Where are you right now?" : "Where are you going?";
    this.modalSearchInput.value = "";
    this.modalCat = "all";
    for (const c of this.modalCategoryChips.querySelectorAll(".chip")) {
      c.classList.toggle("active", c.dataset.cat === "all");
    }
    this.pickerModal.classList.remove("hidden");
    this.renderModalList();
    setTimeout(() => this.modalSearchInput.focus(), 50);
  }

  closeModal() {
    this.pickerModal.classList.add("hidden");
  }

  filterNodes(query, cat, excludeId = null) {
    const v = this.getVenue();
    if (!v) return [];
    const floorMap = new Map(v.floors.map((f) => [f.id, f]));
    const q = (query || "").trim().toLowerCase();

    return v.nodes.filter((n) => {
      if (!n.searchable) return false;
      if (excludeId && n.id === excludeId) return false;
      if (cat === "exit" && n.type !== "exit") return false;
      if (cat === "amenity" && n.type !== "amenity") return false;
      if (cat === "room" && !["room", "entrance", "lift", "stairs"].includes(n.type)) return false;
      if (!q) return true;
      const fl = floorMap.get(n.floorId);
      const hay = [n.name, n.slug, fl?.name, ...(n.aliases || [])].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  renderListInto(container, nodes, onSelect) {
    const v = this.getVenue();
    const floorMap = new Map(v.floors.map((f) => [f.id, f]));
    container.innerHTML = "";
    if (nodes.length === 0) {
      container.innerHTML = `<p class="muted small" style="padding:8px 2px;">No matching places found.</p>`;
      return;
    }

    // Group by floor order
    for (const fl of v.floors) {
      const items = nodes.filter((n) => n.floorId === fl.id);
      if (items.length === 0) continue;
      const grp = document.createElement("div");
      grp.className = "dest-group-label";
      grp.textContent = fl.name;
      container.appendChild(grp);

      for (const n of items) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `dest-item ${n.type === "exit" ? "is-exit" : ""}`;
        const fObj = floorMap.get(n.floorId);
        const typeLabel =
          n.type === "exit"
            ? "Emergency exit"
            : n.type === "lift"
            ? "Lift · step-free"
            : n.type === "stairs"
            ? "Stairs"
            : n.type === "amenity"
            ? "Amenity"
            : n.type === "entrance"
            ? "Entrance"
            : "Place";
        btn.innerHTML = `
          <div>
            <div class="dest-name">${n.name}</div>
            <div class="dest-sub">${typeLabel}</div>
          </div>
          <span class="dest-floor-tag">${fObj?.shortName || ""}</span>
        `;
        btn.addEventListener("click", () => onSelect(n));
        container.appendChild(btn);
      }
    }
  }

  renderInlineList() {
    if (!this.startNodeId) {
      this.quickPromptTitle.textContent = "Pick where you are";
      this.quickPromptBody.textContent = "No QR start link was set. Choose your current location to begin.";
      const items = this.filterNodes(this.inlineSearchInput.value, this.inlineCat, null);
      this.renderListInto(this.inlineDestList, items, (n) => this.setStartNode(n));
    } else {
      this.quickPromptTitle.textContent = "Where are you heading?";
      this.quickPromptBody.textContent = "Search or tap a destination. Routes always follow marked corridors.";
      const items = this.filterNodes(this.inlineSearchInput.value, this.inlineCat, this.startNodeId);
      this.renderListInto(this.inlineDestList, items, (n) => this.setDestNode(n));
    }
  }

  renderModalList() {
    const excludeId = this.modalPurpose === "dest" ? this.startNodeId : null;
    const items = this.filterNodes(this.modalSearchInput.value, this.modalCat, excludeId);
    this.renderListInto(this.modalList, items, (n) => {
      this.closeModal();
      if (this.modalPurpose === "start") this.setStartNode(n);
      else this.setDestNode(n);
    });
  }

  setStartNode(node) {
    this.startNodeId = node.id;
    this.floorId = node.floorId;
    const v = this.getVenue();
    const u = new URL(window.location.href);
    u.searchParams.set("venue", v.id);
    if (node.slug) u.searchParams.set("start", node.slug);
    window.history.replaceState({}, "", u.toString());

    if (this.destNodeId && this.destNodeId !== this.startNodeId) {
      this.computeRoute();
    } else {
      this.destNodeId = null;
      this.route = null;
      this.showBanner("", "info");
      this.renderVisitor();
    }
  }

  setDestNode(node) {
    if (!this.startNodeId) {
      this.setStartNode(node);
      this.toast("Start point set — now choose your destination.");
      return;
    }
    this.destNodeId = node.id;
    this.computeRoute();
  }

  async renderVisitor() {
    const v = this.getVenue();
    const fl = this.getFloor();
    if (!v || !fl) return;

    this.headerVenueName.textContent = v.name;
    this.headerFloorName.textContent = fl.name;

    const sNode = v.nodes.find((n) => n.id === this.startNodeId);
    const dNode = v.nodes.find((n) => n.id === this.destNodeId);
    this.startLabel.textContent = sNode ? `${sNode.name} (${v.floors.find((f) => f.id === sNode.floorId)?.shortName || ""})` : "Not set — tap to choose";
    this.destLabel.textContent = dNode ? `${dNode.name} (${v.floors.find((f) => f.id === dNode.floorId)?.shortName || ""})` : "Search a place...";
    this.clearRouteBtn.classList.toggle("hidden", !this.route);

    // Floor tabs (never auto-switch active leg!)
    this.floorTabs.innerHTML = "";
    for (const f of v.floors) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isRouteActive = this.route && this.route.legs[this.activeLegIndex]?.floorId === f.id;
      btn.className = `floor-tab ${f.id === fl.id ? "active" : ""}`;
      btn.textContent = isRouteActive && f.id !== fl.id ? `${f.name} •` : f.name;
      btn.addEventListener("click", () => {
        if (this.route) {
          const activeLeg = this.route.legs[this.activeLegIndex];
          if (f.id !== activeLeg.floorId) {
            this.toast(`Follow steps on ${activeLeg.floorName}, then tap "I've reached ${activeLeg.transition?.targetFloorName || f.name}".`);
            return;
          }
        }
        this.floorId = f.id;
        this.renderVisitor();
      });
      this.floorTabs.appendChild(btn);
    }

    // Lock viewBox strictly to natural floorplan dimensions (Req 9: stable, fitted, zero jumps)
    const vbW = fl.width || 1000;
    const vbH = fl.height || 700;
    this.visitorSvg.setAttribute("viewBox", `0 0 ${vbW} ${vbH}`);

    // Paint default SVG floorplan SYNCHRONOUSLY immediately (zero blank flash / IndexedDB race),
    // then upgrade href only if user uploaded a custom floorplan image into IndexedDB.
    const cachedImg = this.floorImgCache.get(fl.id);
    this.bgLayer.innerHTML = "";
    const bgImgEl = svgEl("image", {
      href: cachedImg || fl.imageUrl,
      x: 0,
      y: 0,
      width: vbW,
      height: vbH,
      preserveAspectRatio: "xMidYMid meet",
    });
    this.bgLayer.appendChild(bgImgEl);
    if (!cachedImg) {
      getFloorImage(fl.id).then((uploaded) => {
        if (uploaded) {
          this.floorImgCache.set(fl.id, uploaded);
          if (this.floorId === fl.id) bgImgEl.setAttribute("href", uploaded);
        }
      });
    }

    // Draw route strictly along marked edge polylines for the active leg ONLY
    this.routeLayer.innerHTML = "";
    this.nodeLayer.innerHTML = "";

    const activeLeg = this.route ? this.route.legs[this.activeLegIndex] : null;
    if (activeLeg && activeLeg.floorId === fl.id) {
      for (const seg of activeLeg.segments) {
        if (seg.pts.length < 2) continue;
        const d = seg.pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
        const isExitDest = dNode?.type === "exit";
        const routeColor = isExitDest ? "#EA580C" : "#2563EB";
        // Crisp white halo underneath for strong contrast over corridor walls
        this.routeLayer.appendChild(
          svgEl("path", {
            d,
            fill: "none",
            stroke: "#FFFFFF",
            "stroke-width": 12,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
        );
        this.routeLayer.appendChild(
          svgEl("path", {
            d,
            fill: "none",
            stroke: routeColor,
            "stroke-width": 6.5,
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
        );
      }
    }

    // Draw Emergency Exit indicators + Start / Destination / Connector markers
    for (const n of v.nodes) {
      if (n.floorId !== fl.id) continue;
      if (n.type === "exit" && n.id !== this.startNodeId && n.id !== this.destNodeId) {
        this.nodeLayer.appendChild(
          svgEl("circle", {
            cx: n.x,
            cy: n.y,
            r: 7,
            fill: "#EA580C",
            stroke: "#FFFFFF",
            "stroke-width": 2,
          })
        );
      }
    }

    const drawPin = (node, color, label, ringColor) => {
      if (!node || node.floorId !== fl.id) return;
      this.nodeLayer.appendChild(
        svgEl("circle", { cx: node.x, cy: node.y, r: 16, fill: ringColor, opacity: "0.28" })
      );
      this.nodeLayer.appendChild(
        svgEl("circle", {
          cx: node.x,
          cy: node.y,
          r: 10,
          fill: color,
          stroke: "#FFFFFF",
          "stroke-width": 3,
        })
      );
      const t = svgEl("text", {
        x: node.x,
        y: node.y - 18,
        "text-anchor": "middle",
        "font-family": "Inter,Segoe UI,system-ui,sans-serif",
        "font-size": 12,
        "font-weight": 700,
        fill: "#0F172A",
        "paint-order": "stroke",
        stroke: "#FFFFFF",
        "stroke-width": 4,
      });
      t.textContent = label;
      this.nodeLayer.appendChild(t);
    };

    if (activeLeg) {
      const legStart = v.nodes.find((n) => n.id === activeLeg.startNodeId);
      const legEnd = v.nodes.find((n) => n.id === activeLeg.endNodeId);
      if (this.activeLegIndex === 0) drawPin(legStart, "#2563EB", "Start", "#2563EB");
      else drawPin(legStart, "#2563EB", "Exit here", "#2563EB");

      if (activeLeg.transition) {
        drawPin(legEnd, "#2563EB", activeLeg.transition.mode === "lift" ? "Lift" : "Stairs", "#2563EB");
      } else {
        const endCol = dNode?.type === "exit" ? "#EA580C" : "#0F172A";
        drawPin(legEnd, endCol, dNode?.name || "Destination", endCol);
      }
    } else if (sNode) {
      drawPin(sNode, "#2563EB", "You are here", "#2563EB");
    }

    // Sync HUD floor pills inside 3D stage + standard floor tabs
    this.stageFloorPills.innerHTML = "";
    for (const f of v.floors) {
      const p = document.createElement("button");
      p.type = "button";
      p.className = `hud-pill ${f.id === fl.id ? "on" : ""}`;
      p.textContent = f.level === 0 ? "G" : String(f.level);
      p.title = f.name;
      p.addEventListener("click", () => {
        if (this.route) {
          const activeLeg = this.route.legs[this.activeLegIndex];
          if (f.id !== activeLeg.floorId) {
            this.toast(`Tap "I've reached ${activeLeg.transition?.targetFloorName || f.name}" to switch floors.`);
            return;
          }
        }
        this.floorId = f.id;
        this.renderVisitor();
      });
      this.stageFloorPills.appendChild(p);
    }

    // Sync 3D view strictly to current venue, floor focus, and route leg
    if (this.scene3d?.ok) {
      this.scene3d.resize();
      this.scene3d.setFocusFloor(fl.level);
      this.scene3d.setRoute(this.route, this.activeLegIndex, this.activeStepIdx);
    }

    // Directions + Manual floor-switch gate
    if (this.route && activeLeg) {
      this.quickPromptCard.classList.add("hidden");
      this.directionsCard.classList.remove("hidden");
      this.directionsTitle.textContent = `${sNode?.name || ""} to ${dNode?.name || ""}`;
      const modeNote = this.route.stepFree
        ? "Step-free"
        : this.route.floorChanges === 0
        ? "Same floor"
        : this.route.usesStairs
        ? "Uses stairs"
        : "Lift";
      this.directionsMeta.textContent = `~${this.route.approxMeters} m · ~${this.route.approxMins} min · ${modeNote}`;
      this.legBadge.textContent = `Leg ${this.activeLegIndex + 1} of ${this.route.legs.length} · ${activeLeg.shortName}`;
      this.legBadge.className = `badge ${dNode?.type === "exit" ? "badge-warn" : ""}`;

      this.renderStepsUI();

      if (activeLeg.transition) {
        this.floorSwitchCard.classList.remove("hidden");
        this.floorSwitchText.textContent = activeLeg.transition.instruction;
        this.reachedFloorBtn.textContent = `I've reached ${activeLeg.transition.targetFloorName}`;
      } else {
        this.floorSwitchCard.classList.add("hidden");
      }
    } else {
      this.directionsCard.classList.add("hidden");
      this.floorSwitchCard.classList.add("hidden");
      this.quickPromptCard.classList.remove("hidden");
      this.renderInlineList();
    }
  }

  toast(msg) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove("hidden");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.add("hidden"), 2800);
  }
}

window.addEventListener("DOMContentLoaded", () => {
  window.__areyosApp = new AreyosApp();
});
