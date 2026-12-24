// Admin Map Editor: upload floorplan, add/move/connect/delete nodes, bend waypoints around walls,
// link lifts/stairs across floors, live graph health check, QR URL generator.

import { analyzeGraph, getEdgePoints } from "./router.js";
import {
  deleteFloorImage,
  exportVenueJson,
  getFloorImage,
  saveFloorImage,
  validateImportedVenue,
} from "./storage.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || `node-${Date.now().toString(36).slice(-4)}`;
}

export class AdminEditor {
  constructor({ getState, onStateChange, showToast, getInitialVenueId }) {
    this.getState = getState;
    this.onStateChange = onStateChange;
    this.showToast = showToast;
    this.getInitialVenueId = getInitialVenueId;

    this.venueId = null;
    this.floorId = null;
    this.tool = "select"; // select | add-node | connect | add-bend | delete
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    this.connectFromId = null;
    this.dragState = null; // { kind: 'node'|'bend', id, bendIndex? }
    this.floorImgCache = new Map();

    this.bindElements();
    this.bindEvents();
  }

  bindElements() {
    this.venueSelect = document.getElementById("adminVenueSelect");
    this.floorTabsEl = document.getElementById("adminFloorTabs");
    this.toolBtns = [...document.querySelectorAll(".tool-btn")];
    this.editorHint = document.getElementById("editorHint");
    this.svg = document.getElementById("adminSvg");
    this.bgLayer = document.getElementById("adminBgLayer");
    this.edgeLayer = document.getElementById("adminEdgeLayer");
    this.bendLayer = document.getElementById("adminBendLayer");
    this.nodeLayer = document.getElementById("adminNodeLayer");

    this.uploadFloorInput = document.getElementById("uploadFloorInput");
    this.exportJsonBtn = document.getElementById("exportJsonBtn");
    this.importJsonInput = document.getElementById("importJsonInput");
    this.resetVenueBtn = document.getElementById("resetVenueBtn");

    this.inspectorCard = document.getElementById("inspectorCard");
    this.nodeInspector = document.getElementById("nodeInspector");
    this.edgeInspector = document.getElementById("edgeInspector");

    this.nodeNameInput = document.getElementById("nodeNameInput");
    this.nodeSlugInput = document.getElementById("nodeSlugInput");
    this.nodeTypeSelect = document.getElementById("nodeTypeSelect");
    this.nodeSearchableInput = document.getElementById("nodeSearchableInput");
    this.nodeAliasesInput = document.getElementById("nodeAliasesInput");
    this.deleteNodeBtn = document.getElementById("deleteNodeBtn");
    this.nodeQrUrl = document.getElementById("nodeQrUrl");
    this.copyQrBtn = document.getElementById("copyQrBtn");
    this.connectorLinkBox = document.getElementById("connectorLinkBox");
    this.connectorLinksList = document.getElementById("connectorLinksList");

    this.edgeModeSelect = document.getElementById("edgeModeSelect");
    this.edgeCostInput = document.getElementById("edgeCostInput");
    this.edgeBendInfo = document.getElementById("edgeBendInfo");
    this.addBendModeBtn = document.getElementById("addBendModeBtn");
    this.clearBendsBtn = document.getElementById("clearBendsBtn");
    this.deleteEdgeBtn = document.getElementById("deleteEdgeBtn");

    this.healthBadge = document.getElementById("healthBadge");
    this.healthDetails = document.getElementById("healthDetails");
  }

  getVenue() {
    const state = this.getState();
    return state.venues.find((v) => v.id === this.venueId) || state.venues[0];
  }

  getFloor() {
    const v = this.getVenue();
    return v.floors.find((f) => f.id === this.floorId) || v.floors[0];
  }

  open(venueId = null, floorId = null) {
    const state = this.getState();
    this.venueId = venueId || this.getInitialVenueId() || state.venues[0].id;
    const v = this.getVenue();
    this.floorId = floorId && v.floors.some((f) => f.id === floorId) ? floorId : v.floors[0].id;
    this.selectedNodeId = null;
    this.selectedEdgeId = null;
    this.connectFromId = null;
    this.setTool("select");
    this.renderVenueSelect();
    this.render();
  }

  renderVenueSelect() {
    const state = this.getState();
    this.venueSelect.innerHTML = "";
    for (const v of state.venues) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.name;
      if (v.id === this.venueId) opt.selected = true;
      this.venueSelect.appendChild(opt);
    }
  }

  setTool(tool) {
    this.tool = tool;
    if (tool !== "connect") this.connectFromId = null;
    for (const b of this.toolBtns) {
      b.classList.toggle("active", b.dataset.tool === tool);
    }
    const hints = {
      select: "Select a node or path segment. Drag nodes or blue bend handles to adjust around walls.",
      "add-node": "Tap anywhere on the floorplan to place a new node.",
      connect: this.connectFromId
        ? "Now tap the second node to connect."
        : "Tap the first node, then the second node to connect a path.",
      "add-bend": this.selectedEdgeId
        ? "Tap anywhere on the floorplan to insert a bend waypoint on the selected path."
        : "First tap a path segment (or select one), then tap the map to bend it around walls.",
      delete: "Tap any node, bend waypoint, or path segment to delete it.",
    };
    this.editorHint.textContent = hints[tool] || "";
    this.renderGraph();
  }

  svgPoint(clientX, clientY) {
    const rect = this.svg.getBoundingClientRect();
    const fl = this.getFloor();
    const vbW = fl.width || 1000;
    const vbH = fl.height || 700;
    const scale = Math.min(rect.width / vbW, rect.height / vbH);
    const drawnW = vbW * scale;
    const drawnH = vbH * scale;
    const offX = (rect.width - drawnW) / 2;
    const offY = (rect.height - drawnH) / 2;
    return {
      x: Math.max(0, Math.min(vbW, Math.round((clientX - rect.left - offX) / scale))),
      y: Math.max(0, Math.min(vbH, Math.round((clientY - rect.top - offY) / scale))),
    };
  }

  bindEvents() {
    this.venueSelect.addEventListener("change", () => {
      this.venueId = this.venueSelect.value;
      const v = this.getVenue();
      this.floorId = v.floors[0].id;
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
      this.connectFromId = null;
      this.render();
    });

    for (const btn of this.toolBtns) {
      btn.addEventListener("click", () => this.setTool(btn.dataset.tool));
    }

    // Upload custom floorplan image per floor -> persisted in IndexedDB
    this.uploadFloorInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result);
        const img = new Image();
        img.onload = async () => {
          const fl = this.getFloor();
          await saveFloorImage(fl.id, dataUrl);
          this.floorImgCache.set(fl.id, dataUrl);
          // Preserve crisp aspect ratio in SVG viewBox while keeping normalized coordinate space usable
          fl.width = img.naturalWidth || fl.width || 1000;
          fl.height = img.naturalHeight || fl.height || 700;
          this.onStateChange(this.getState(), { quiet: true });
          this.render();
          this.showToast(`Floorplan updated for ${fl.name} (saved locally).`);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
      e.target.value = "";
    });

    this.exportJsonBtn.addEventListener("click", () => {
      const v = this.getVenue();
      const blob = new Blob([exportVenueJson(v)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `areyos-${v.id}-map.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      this.showToast("Exported map JSON.");
    });

    this.importJsonInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = validateImportedVenue(String(reader.result));
          const state = this.getState();
          const idx = state.venues.findIndex((v) => v.id === imported.id);
          if (idx >= 0) state.venues[idx] = imported;
          else state.venues.push(imported);
          this.venueId = imported.id;
          this.floorId = imported.floors[0].id;
          this.onStateChange(state);
          this.renderVenueSelect();
          this.render();
          this.showToast(`Imported ${imported.name}.`);
        } catch (err) {
          this.showToast(err.message || "Could not import JSON.");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    this.resetVenueBtn.addEventListener("click", async () => {
      const v = this.getVenue();
      for (const fl of v.floors) {
        await deleteFloorImage(fl.id);
        this.floorImgCache.delete(fl.id);
      }
      this.onStateChange(null, { resetVenueId: v.id });
      const nv = this.getVenue();
      this.floorId = nv.floors[0].id;
      this.selectedNodeId = null;
      this.selectedEdgeId = null;
      this.render();
      this.showToast(`Reset ${nv.name} to demo floorplans.`);
    });

    // SVG click / pointer drag handling
    this.svg.addEventListener("pointerdown", (e) => this.handlePointerDown(e));
    window.addEventListener("pointermove", (e) => this.handlePointerMove(e));
    window.addEventListener("pointerup", () => this.handlePointerUp());

    // Node inspector bindings
    this.nodeNameInput.addEventListener("input", () => {
      const n = this.getSelectedNode();
      if (!n) return;
      n.name = this.nodeNameInput.value;
      this.commitAndRefreshMinor();
    });
    this.nodeSlugInput.addEventListener("change", () => {
      const n = this.getSelectedNode();
      if (!n) return;
      n.slug = slugify(this.nodeSlugInput.value || n.name);
      this.nodeSlugInput.value = n.slug;
      this.updateQrDisplay(n);
      this.commitAndRefreshMinor();
    });
    this.nodeTypeSelect.addEventListener("change", () => {
      const n = this.getSelectedNode();
      if (!n) return;
      n.type = this.nodeTypeSelect.value;
      if (n.type === "corridor") n.searchable = false;
      this.nodeSearchableInput.checked = n.searchable;
      this.renderConnectorLinker(n);
      this.commitAndRefreshMinor();
    });
    this.nodeSearchableInput.addEventListener("change", () => {
      const n = this.getSelectedNode();
      if (!n) return;
      n.searchable = this.nodeSearchableInput.checked;
      this.commitAndRefreshMinor();
    });
    this.nodeAliasesInput.addEventListener("input", () => {
      const n = this.getSelectedNode();
      if (!n) return;
      n.aliases = this.nodeAliasesInput.value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      this.commitAndRefreshMinor();
    });
    this.deleteNodeBtn.addEventListener("click", () => {
      if (this.selectedNodeId) this.deleteNode(this.selectedNodeId);
    });
    this.copyQrBtn.addEventListener("click", async () => {
      const txt = this.nodeQrUrl.textContent;
      try {
        await navigator.clipboard.writeText(txt);
        this.showToast("QR URL copied.");
      } catch {
        this.showToast(txt);
      }
    });

    // Edge inspector bindings
    this.edgeModeSelect.addEventListener("change", () => {
      const e = this.getSelectedEdge();
      if (!e) return;
      e.mode = this.edgeModeSelect.value;
      this.commitAndRefreshMinor();
    });
    this.edgeCostInput.addEventListener("change", () => {
      const e = this.getSelectedEdge();
      if (!e) return;
      e.extraCost = Math.max(0, Number(this.edgeCostInput.value) || 0);
      this.commitAndRefreshMinor();
    });
    this.addBendModeBtn.addEventListener("click", () => this.setTool("add-bend"));
    this.clearBendsBtn.addEventListener("click", () => {
      const e = this.getSelectedEdge();
      if (!e) return;
      e.waypoints = [];
      this.commitAndRefreshMinor();
      this.showToast("Cleared bend waypoints.");
    });
    this.deleteEdgeBtn.addEventListener("click", () => {
      if (this.selectedEdgeId) this.deleteEdge(this.selectedEdgeId);
    });
  }

  getSelectedNode() {
    if (!this.selectedNodeId) return null;
    return this.getVenue().nodes.find((n) => n.id === this.selectedNodeId) || null;
  }

  getSelectedEdge() {
    if (!this.selectedEdgeId) return null;
    return this.getVenue().edges.find((e) => e.id === this.selectedEdgeId) || null;
  }

  handlePointerDown(e) {
    const target = e.target;
    const role = target.dataset?.role;

    if (role === "bend") {
      const edgeId = target.dataset.edgeId;
      const bIdx = Number(target.dataset.bendIndex);
      if (this.tool === "delete") {
        const edge = this.getVenue().edges.find((x) => x.id === edgeId);
        if (edge && Array.isArray(edge.waypoints)) {
          edge.waypoints.splice(bIdx, 1);
          this.commitAndRefreshMinor();
          this.showToast("Deleted bend waypoint.");
        }
        return;
      }
      this.selectedEdgeId = edgeId;
      this.selectedNodeId = null;
      this.dragState = { kind: "bend", id: edgeId, bendIndex: bIdx };
      this.renderInspector();
      e.preventDefault();
      return;
    }

    if (role === "node") {
      const nid = target.dataset.nodeId;
      if (this.tool === "delete") {
        this.deleteNode(nid);
        return;
      }
      if (this.tool === "connect") {
        this.handleConnectClick(nid);
        return;
      }
      this.selectedNodeId = nid;
      this.selectedEdgeId = null;
      this.dragState = { kind: "node", id: nid };
      this.renderGraph();
      this.renderInspector();
      e.preventDefault();
      return;
    }

    if (role === "edge") {
      const eid = target.dataset.edgeId;
      if (this.tool === "delete") {
        this.deleteEdge(eid);
        return;
      }
      this.selectedEdgeId = eid;
      this.selectedNodeId = null;
      if (this.tool === "add-bend") {
        const pt = this.svgPoint(e.clientX, e.clientY);
        this.insertBendPoint(eid, pt);
      } else {
        this.renderGraph();
        this.renderInspector();
      }
      return;
    }

    // Clicked empty floorplan canvas
    const pt = this.svgPoint(e.clientX, e.clientY);
    if (this.tool === "add-node") {
      this.addNodeAt(pt);
    } else if (this.tool === "add-bend" && this.selectedEdgeId) {
      this.insertBendPoint(this.selectedEdgeId, pt);
    }
  }

  handlePointerMove(e) {
    if (!this.dragState) return;
    const pt = this.svgPoint(e.clientX, e.clientY);
    const v = this.getVenue();
    if (this.dragState.kind === "node") {
      const n = v.nodes.find((x) => x.id === this.dragState.id);
      if (n) {
        n.x = pt.x;
        n.y = pt.y;
        this.renderGraph();
      }
    } else if (this.dragState.kind === "bend") {
      const edge = v.edges.find((x) => x.id === this.dragState.id);
      if (edge && edge.waypoints?.[this.dragState.bendIndex]) {
        edge.waypoints[this.dragState.bendIndex] = { x: pt.x, y: pt.y };
        this.renderGraph();
      }
    }
  }

  handlePointerUp() {
    if (!this.dragState) return;
    this.dragState = null;
    this.commitAndRefreshMinor();
  }

  addNodeAt(pt) {
    const v = this.getVenue();
    const fl = this.getFloor();
    const idx = v.nodes.length + 1;
    const id = `${fl.id}-n${Date.now().toString(36).slice(-4)}-${idx}`;
    const node = {
      id,
      slug: `point-${idx}`,
      floorId: fl.id,
      x: pt.x,
      y: pt.y,
      type: "room",
      name: `New Place ${idx}`,
      aliases: [],
      searchable: true,
    };
    v.nodes.push(node);
    this.selectedNodeId = id;
    this.selectedEdgeId = null;
    this.commitAndRefreshMinor();
    this.showToast("Node added. Rename it or switch to Connect.");
  }

  handleConnectClick(nodeId) {
    const v = this.getVenue();
    if (!this.connectFromId) {
      this.connectFromId = nodeId;
      this.selectedNodeId = nodeId;
      this.editorHint.textContent = "Now tap the second node to connect.";
      this.renderGraph();
      return;
    }
    if (this.connectFromId === nodeId) {
      this.connectFromId = null;
      this.editorHint.textContent = "Tap the first node, then the second node to connect a path.";
      this.renderGraph();
      return;
    }
    const exists = v.edges.some(
      (e) =>
        (e.from === this.connectFromId && e.to === nodeId) ||
        (e.from === nodeId && e.to === this.connectFromId)
    );
    if (exists) {
      this.showToast("Those nodes are already connected.");
      this.connectFromId = null;
      this.renderGraph();
      return;
    }
    const nA = v.nodes.find((n) => n.id === this.connectFromId);
    const nB = v.nodes.find((n) => n.id === nodeId);
    let mode = "walk";
    let extraCost = 0;
    if (nA.floorId !== nB.floorId) {
      mode = nA.type === "stairs" || nB.type === "stairs" ? "stairs" : "lift";
      extraCost = mode === "lift" ? 120 : 140;
    }
    const newEdge = {
      id: `e-${Date.now().toString(36).slice(-5)}`,
      from: this.connectFromId,
      to: nodeId,
      mode,
      waypoints: [],
      extraCost,
    };
    v.edges.push(newEdge);
    this.connectFromId = null;
    this.selectedEdgeId = newEdge.id;
    this.selectedNodeId = null;
    this.commitAndRefreshMinor();
    this.showToast("Path connected. Use + Bend to route around walls.");
  }

  insertBendPoint(edgeId, pt) {
    const v = this.getVenue();
    const edge = v.edges.find((x) => x.id === edgeId);
    if (!edge) return;
    if (!Array.isArray(edge.waypoints)) edge.waypoints = [];
    const nodeMap = new Map(v.nodes.map((n) => [n.id, n]));
    const pts = getEdgePoints(edge, nodeMap, edge.from);

    // Insert bend into the closest segment along the polyline
    let bestIdx = edge.waypoints.length;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = this.pointToSegDist(pt, pts[i], pts[i + 1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    edge.waypoints.splice(bestIdx, 0, { x: pt.x, y: pt.y });
    this.commitAndRefreshMinor();
    this.showToast("Bend waypoint added — drag to fine-tune.");
  }

  pointToSegDist(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  deleteNode(nodeId) {
    const v = this.getVenue();
    v.nodes = v.nodes.filter((n) => n.id !== nodeId);
    v.edges = v.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);
    if (this.selectedNodeId === nodeId) this.selectedNodeId = null;
    if (this.connectFromId === nodeId) this.connectFromId = null;
    this.commitAndRefreshMinor();
    this.showToast("Deleted node and connected paths.");
  }

  deleteEdge(edgeId) {
    const v = this.getVenue();
    v.edges = v.edges.filter((e) => e.id !== edgeId);
    if (this.selectedEdgeId === edgeId) this.selectedEdgeId = null;
    this.commitAndRefreshMinor();
    this.showToast("Deleted path segment.");
  }

  commitAndRefreshMinor() {
    this.onStateChange(this.getState(), { quiet: true });
    this.renderGraph();
    this.renderInspector();
    this.renderHealth();
  }

  async render() {
    const v = this.getVenue();
    const fl = this.getFloor();

    // Floor tabs
    this.floorTabsEl.innerHTML = "";
    for (const f of v.floors) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `floor-tab ${f.id === fl.id ? "active" : ""}`;
      btn.textContent = f.name;
      btn.addEventListener("click", () => {
        this.floorId = f.id;
        this.selectedEdgeId = null;
        this.render();
      });
      this.floorTabsEl.appendChild(btn);
    }

    // Lock viewBox to floorplan natural dimensions (no jumps!)
    const vbW = fl.width || 1000;
    const vbH = fl.height || 700;
    this.svg.setAttribute("viewBox", `0 0 ${vbW} ${vbH}`);

    // Paint default SVG floorplan SYNCHRONOUSLY immediately, then swap if IndexedDB has a custom upload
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

    this.renderGraph();
    this.renderInspector();
    this.renderHealth();
  }

  renderGraph() {
    const v = this.getVenue();
    const fl = this.getFloor();
    const nodeMap = new Map(v.nodes.map((n) => [n.id, n]));

    this.edgeLayer.innerHTML = "";
    this.bendLayer.innerHTML = "";
    this.nodeLayer.innerHTML = "";

    // Edges on this floor
    for (const edge of v.edges) {
      const nA = nodeMap.get(edge.from);
      const nB = nodeMap.get(edge.to);
      if (!nA || !nB) continue;
      if (nA.floorId !== fl.id || nB.floorId !== fl.id) continue;

      const pts = getEdgePoints(edge, nodeMap, edge.from);
      const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
      const isSel = edge.id === this.selectedEdgeId;

      // Wide invisible hit-stroke for easy mobile tapping
      const hit = svgEl("path", {
        d,
        fill: "none",
        stroke: "transparent",
        "stroke-width": 20,
        class: "svg-edge",
        "data-role": "edge",
        "data-edge-id": edge.id,
      });
      this.edgeLayer.appendChild(hit);

      const line = svgEl("path", {
        d,
        fill: "none",
        stroke: isSel ? "#2563EB" : "#64748B",
        "stroke-width": isSel ? 6 : 3.5,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "stroke-dasharray": isSel ? "none" : "7 5",
        class: "svg-edge",
        "data-role": "edge",
        "data-edge-id": edge.id,
      });
      this.edgeLayer.appendChild(line);

      // Bend handles for selected edge
      if (isSel && Array.isArray(edge.waypoints)) {
        edge.waypoints.forEach((wp, idx) => {
          const bh = svgEl("circle", {
            cx: wp.x,
            cy: wp.y,
            r: 10,
            fill: "#FFFFFF",
            stroke: "#2563EB",
            "stroke-width": 3,
            class: "svg-bend",
            "data-role": "bend",
            "data-edge-id": edge.id,
            "data-bend-index": idx,
          });
          this.bendLayer.appendChild(bh);
        });
      }
    }

    // Nodes on this floor
    const health = analyzeGraph(v);
    const badIds = new Set(health.unreachable.map((x) => x.id));

    for (const n of v.nodes) {
      if (n.floorId !== fl.id) continue;
      const isSel = n.id === this.selectedNodeId;
      const isConn = n.id === this.connectFromId;
      let fill = "#2563EB";
      let r = 8.5;
      if (n.type === "corridor") { fill = "#64748B"; r = 6; }
      if (n.type === "exit") { fill = "#EA580C"; r = 10; }
      if (n.type === "lift") { fill = "#1D4ED8"; r = 11; }
      if (n.type === "stairs") { fill = "#334155"; r = 10; }
      if (n.type === "entrance") { fill = "#2563EB"; r = 11; }
      if (badIds.has(n.id)) { fill = "#DC2626"; r = 11; }

      if (isSel || isConn) {
        this.nodeLayer.appendChild(
          svgEl("circle", {
            cx: n.x,
            cy: n.y,
            r: r + 7,
            fill: "none",
            stroke: isConn ? "#EA580C" : "#2563EB",
            "stroke-width": 3,
          })
        );
      }

      const circle = svgEl("circle", {
        cx: n.x,
        cy: n.y,
        r,
        fill,
        stroke: "#FFFFFF",
        "stroke-width": 2.5,
        class: "svg-node",
        "data-role": "node",
        "data-node-id": n.id,
      });
      this.nodeLayer.appendChild(circle);

      if (isSel || isConn || ["entrance", "exit"].includes(n.type)) {
        const lbl = svgEl("text", {
          x: n.x,
          y: n.y - r - 6,
          "text-anchor": "middle",
          "font-family": "Inter,Segoe UI,system-ui,sans-serif",
          "font-size": 10.5,
          "font-weight": 600,
          fill: "#0F172A",
          "paint-order": "stroke",
          stroke: "#FFFFFF",
          "stroke-width": 3,
        });
        lbl.textContent = n.name;
        this.nodeLayer.appendChild(lbl);
      }
    }
  }

  renderInspector() {
    const n = this.getSelectedNode();
    const e = this.getSelectedEdge();

    if (!n && !e) {
      this.inspectorCard.classList.add("hidden");
      return;
    }
    this.inspectorCard.classList.remove("hidden");

    if (n) {
      this.nodeInspector.classList.remove("hidden");
      this.edgeInspector.classList.add("hidden");
      this.nodeNameInput.value = n.name;
      this.nodeSlugInput.value = n.slug || "";
      this.nodeTypeSelect.value = n.type;
      this.nodeSearchableInput.checked = Boolean(n.searchable);
      this.nodeAliasesInput.value = (n.aliases || []).join(", ");
      this.updateQrDisplay(n);
      this.renderConnectorLinker(n);
    } else if (e) {
      this.nodeInspector.classList.add("hidden");
      this.edgeInspector.classList.remove("hidden");
      this.edgeModeSelect.value = e.mode;
      this.edgeCostInput.value = e.extraCost || 0;
      const count = Array.isArray(e.waypoints) ? e.waypoints.length : 0;
      this.edgeBendInfo.textContent =
        count === 0
          ? "0 bend waypoints. Tap \"Click Map to Add Bend\" then tap near walls to route around them."
          : `${count} bend waypoint${count === 1 ? "" : "s"}. Drag blue circles on the map to adjust.`;
    }
  }

  updateQrDisplay(node) {
    const base = window.location.href.split("?")[0];
    this.nodeQrUrl.textContent = `${base}?venue=${encodeURIComponent(this.venueId)}&start=${encodeURIComponent(node.slug || node.id)}`;
  }

  renderConnectorLinker(node) {
    if (node.type !== "lift" && node.type !== "stairs") {
      this.connectorLinkBox.classList.add("hidden");
      return;
    }
    this.connectorLinkBox.classList.remove("hidden");
    const v = this.getVenue();
    const floorMap = new Map(v.floors.map((f) => [f.id, f]));
    const others = v.nodes.filter((o) => o.type === node.type && o.floorId !== node.floorId);

    this.connectorLinksList.innerHTML = "";
    if (others.length === 0) {
      this.connectorLinksList.innerHTML = `<p class="muted small">No matching ${node.type} nodes on other floors yet.</p>`;
      return;
    }

    for (const o of others) {
      const fl = floorMap.get(o.floorId);
      const existing = v.edges.find(
        (e) =>
          (e.from === node.id && e.to === o.id) || (e.from === o.id && e.to === node.id)
      );
      const row = document.createElement("div");
      row.className = "link-row";
      const label = document.createElement("span");
      label.textContent = `${fl?.name || o.floorId} · ${o.name}`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `btn btn-sm ${existing ? "btn-danger-outline" : "btn-primary"}`;
      btn.textContent = existing ? "Unlink" : "Link";
      btn.addEventListener("click", () => {
        if (existing) {
          v.edges = v.edges.filter((x) => x.id !== existing.id);
          this.showToast(`Unlinked ${o.name}.`);
        } else {
          v.edges.push({
            id: `vlink-${Date.now().toString(36).slice(-5)}`,
            from: node.id,
            to: o.id,
            mode: node.type,
            waypoints: [],
            extraCost: node.type === "lift" ? 120 : 140,
          });
          this.showToast(`Linked ${node.name} to ${fl?.name || ""} ${o.name}.`);
        }
        this.commitAndRefreshMinor();
        this.renderConnectorLinker(node);
      });
      row.appendChild(label);
      row.appendChild(btn);
      this.connectorLinksList.appendChild(row);
    }
  }

  renderHealth() {
    const h = analyzeGraph(this.getVenue());
    const issues = h.unreachable.length + h.stepFreeUnreachable.length + h.unlinkedConnectors.length + h.duplicateSlugs.length;
    this.healthBadge.textContent = issues === 0 ? "All reachable" : `${issues} issue${issues === 1 ? "" : "s"}`;
    this.healthBadge.className = `badge ${issues === 0 ? "badge-ok" : "badge-warn"}`;

    const parts = [
      `${h.searchableNodes} searchable places · ${h.totalNodes} total nodes · ${h.totalEdges} paths.`,
    ];
    if (h.unreachable.length > 0) {
      parts.push(`Unreachable: ${h.unreachable.map((x) => x.name).join(", ")}.`);
    }
    if (h.stepFreeUnreachable.length > 0) {
      parts.push(`No step-free path: ${h.stepFreeUnreachable.map((x) => x.name).join(", ")}.`);
    }
    if (h.unlinkedConnectors.length > 0) {
      parts.push(`Unlinked lift/stairs: ${h.unlinkedConnectors.map((x) => x.name).join(", ")}.`);
    }
    if (h.duplicateSlugs.length > 0) {
      parts.push(`Duplicate QR slugs: ${h.duplicateSlugs.join(", ")}.`);
    }
    this.healthDetails.textContent = parts.join(" ");
  }
}
