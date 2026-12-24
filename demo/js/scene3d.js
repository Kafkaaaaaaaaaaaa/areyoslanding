// areyos 3D Architectural Building Viewer (Three.js r128, offline-bundled)
// Builds crisp, light, exploded 3D models for Hospital, Mall, and Office Complex
// directly from the unified floorplan graph (zero coordinate drift with 2D / router).

const SCALE = 0.044;
const CX = 500;
const CY = 350;

// Exact room bay rectangles matching js/data-generator.py (single source of truth)
const BAYS = [
  { key: "TL",  x: 60,  y: 60,  w: 180, h: 140 },
  { key: "TML", x: 300, y: 60,  w: 170, h: 140 },
  { key: "TMR", x: 530, y: 60,  w: 170, h: 140 },
  { key: "TR",  x: 760, y: 60,  w: 180, h: 140 },
  { key: "ML",  x: 60,  y: 260, w: 180, h: 180 },
  { key: "MML", x: 300, y: 260, w: 170, h: 180 },
  { key: "MMR", x: 530, y: 260, w: 170, h: 180 },
  { key: "MR",  x: 760, y: 260, w: 180, h: 180 },
  { key: "BL",  x: 60,  y: 500, w: 180, h: 140 },
  { key: "BML", x: 300, y: 500, w: 170, h: 140 },
  { key: "BMR", x: 530, y: 500, w: 170, h: 140 },
  { key: "BR",  x: 760, y: 500, w: 180, h: 140 },
];

const CORRIDOR_BANDS = [
  { x: 60,  y: 200, w: 880, h: 60 },
  { x: 60,  y: 440, w: 880, h: 60 },
  { x: 240, y: 60,  w: 60,  h: 580 },
  { x: 470, y: 60,  w: 60,  h: 580 },
  { x: 700, y: 60,  w: 60,  h: 580 },
];

const THEME = {
  hospital: {
    slab: 0xf1f6ff,
    slabEdge: 0x2563eb,
    corridor: 0xdbeafe,
    room: 0xffffff,
    roomEdge: 0x8aa8e8,
    accent: 0x2563eb,
    foliage: 0x9ad3b3,
    ground: 0xeef4ff,
    glass: 0x93c5fd,
  },
  mall: {
    slab: 0xf8f9ff,
    slabEdge: 0x2563eb,
    corridor: 0xe0eaff,
    room: 0xffffff,
    roomEdge: 0x94a9d8,
    accent: 0x2563eb,
    foliage: 0x8fd0aa,
    ground: 0xf1f5ff,
    glass: 0xbfdbfe,
  },
  office: {
    slab: 0xf2f5fa,
    slabEdge: 0x1e40af,
    corridor: 0xdbe5f4,
    room: 0xffffff,
    roomEdge: 0x7c93b8,
    accent: 0x2563eb,
    foliage: 0x86c7a1,
    ground: 0xedf2f9,
    glass: 0x93c5fd,
  },
};

function toWorld(x, y) {
  return { x: (x - CX) * SCALE, z: (y - CY) * SCALE };
}

function makeLabelSprite(text, { bold = false, color = "#0F172A", scale = 5.4, bg = null } = {}) {
  const THREE = window.THREE;
  const c = document.createElement("canvas");
  c.width = 384;
  c.height = 88;
  const ctx = c.getContext("2d");

  const words = String(text || "").split(" ");
  let l1 = String(text || "");
  let l2 = "";
  if (l1.length > 15 && words.length > 1) {
    const mid = Math.ceil(words.length / 2);
    l1 = words.slice(0, mid).join(" ");
    l2 = words.slice(mid).join(" ");
  }

  ctx.font = `${bold ? "700" : "600"} 29px Inter, "Segoe UI", system-ui, sans-serif`;
  if (bg) {
    const w1 = ctx.measureText(l1).width;
    const w2 = l2 ? ctx.measureText(l2).width : 0;
    const bw = Math.min(372, Math.max(w1, w2) + 40);
    const bh = l2 ? 78 : 50;
    const bx = (384 - bw) / 2;
    const by = (88 - bh) / 2;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 18) : ctx.rect(bx, by, bw, bh);
    ctx.fill();
  }

  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (l2) {
    ctx.fillText(l1, 192, 30);
    ctx.fillText(l2, 192, 60);
  } else {
    ctx.fillText(l1, 192, 44);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(scale, scale * (88 / 384), 1);
  sp.renderOrder = 20;
  return sp;
}

export class Scene3D {
  constructor(canvas, { onPickNode = null } = {}) {
    this.canvas = canvas;
    this.onPickNode = onPickNode;
    this.ok = Boolean(window.THREE);
    if (!this.ok) return;

    const THREE = window.THREE;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.2, 400);

    // Soft, luminous architectural studio lighting (inspired by reference)
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xc3d2f0, 1.05));
    const key = new THREE.DirectionalLight(0xffffff, 0.72);
    key.position.set(-22, 44, 28);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xbfdbfe, 0.32);
    rim.position.set(28, 22, -24);
    this.scene.add(rim);

    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);
    this.routeGroup = new THREE.Group();
    this.scene.add(this.routeGroup);

    // Animated step-reading beacon (explicitly NOT live GPS location)
    this.marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 24, 16),
      new THREE.MeshBasicMaterial({ color: 0x2563eb })
    );
    this.markerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.12, 0.12, 12, 36),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 })
    );
    this.markerRing.rotation.x = Math.PI / 2;
    this.marker.add(this.markerRing);
    this.marker.visible = false;
    this.scene.add(this.marker);

    this.floorGroups = [];
    this.coreColumns = [];
    this.pickMeshes = [];
    this.nodeMeshes = new Map(); // nodeId -> mesh
    this.venue = null;
    this.route = null;
    this.focusFloorLevel = 0;
    this.explode = true;
    this.floorHeight = 7.4;

    // Camera orbit state
    this.theta = -0.52;
    this.phi = 0.95;
    this.radius = 66;
    this.theta0 = this.theta;
    this.phi0 = this.phi;
    this.radius0 = this.radius;
    this.camTarget = new THREE.Vector3(0, 7.6, 0);
    this.camTargetGoal = new THREE.Vector3(0, 7.6, 0);
    this.markerGoal = new THREE.Vector3(0, 0.6, 0);

    this.drag = false;
    this.moved = 0;
    this.lx = 0;
    this.ly = 0;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this.bindInput();
    this.resize();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  bindInput() {
    this.canvas.addEventListener("pointerdown", (e) => {
      this.drag = true;
      this.moved = 0;
      this.lx = e.clientX;
      this.ly = e.clientY;
      try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!this.drag) {
        const hit = this.pick(e);
        this.canvas.style.cursor = hit ? "pointer" : "grab";
        return;
      }
      const dx = e.clientX - this.lx;
      const dy = e.clientY - this.ly;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.theta -= dx * 0.008;
      this.phi = Math.max(0.28, Math.min(1.48, this.phi - dy * 0.006));
      this.lx = e.clientX;
      this.ly = e.clientY;
    });
    this.canvas.addEventListener("pointerup", (e) => {
      this.drag = false;
      if (this.moved < 6) {
        const nodeId = this.pick(e);
        if (nodeId && this.onPickNode) this.onPickNode(nodeId);
      }
    });
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.radius = Math.max(26, Math.min(115, this.radius * (1 + e.deltaY * 0.001)));
      },
      { passive: false }
    );
    window.addEventListener("resize", () => this.resize());
  }

  pick(e) {
    if (!this.ok || !this.pickMeshes.length) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickMeshes, false);
    if (!hits.length) return null;
    return hits[0].object.userData.nodeId || null;
  }

  resize() {
    if (!this.ok) return;
    const w = Math.max(100, this.canvas.clientWidth || 640);
    const h = Math.max(100, this.canvas.clientHeight || 420);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  resetView() {
    this.theta = this.theta0;
    this.phi = this.phi0;
    this.radius = this.radius0;
  }

  setExplode(on) {
    this.explode = Boolean(on);
    this.floorHeight = this.explode ? 7.4 : 3.5;
    this.applyVerticalLayout();
    this.rebuildRoute();
    this.updateMarkerTarget(true);
  }

  applyVerticalLayout() {
    if (!this.ok) return;
    for (const fg of this.floorGroups) {
      fg.group.position.y = fg.level * this.floorHeight;
    }
    const totalH = Math.max(1, (this.venue?.floors.length || 3) - 1) * this.floorHeight + 1.5;
    for (const col of this.coreColumns) {
      col.mesh.scale.y = totalH;
      col.mesh.position.y = totalH / 2 - 0.15;
    }
    if (this.roofGroup) {
      this.roofGroup.position.y = ((this.venue?.floors.length || 3) - 1) * this.floorHeight + 2.35;
    }
  }

  clearScene() {
    while (this.rootGroup.children.length) this.rootGroup.remove(this.rootGroup.children[0]);
    while (this.routeGroup.children.length) this.routeGroup.remove(this.routeGroup.children[0]);
    this.floorGroups = [];
    this.coreColumns = [];
    this.pickMeshes = [];
    this.nodeMeshes.clear();
    this.roofGroup = null;
    this.marker.visible = false;
  }

  loadVenue(venue) {
    if (!this.ok || !venue) return;
    const THREE = window.THREE;
    this.venue = venue;
    this.clearScene();
    const th = THEME[venue.id] || THEME.hospital;

    // Ground plaza & architectural landscaping beneath Floor 0
    const plaza = new THREE.Mesh(
      new THREE.BoxGeometry(50, 0.35, 38),
      new THREE.MeshLambertMaterial({ color: th.ground })
    );
    plaza.position.set(0, -0.58, 0);
    this.rootGroup.add(plaza);
    const plazaEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(plaza.geometry),
      new THREE.LineBasicMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.7 })
    );
    plazaEdge.position.copy(plaza.position);
    this.rootGroup.add(plazaEdge);

    // Subtle trees flanking the front facade & sides (matches clean architectural model vibe)
    const addTree = (x, z, scale = 1) => {
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11 * scale, 0.14 * scale, 1.3 * scale, 8),
        new THREE.MeshLambertMaterial({ color: 0x8da3c8 })
      );
      trunk.position.set(x, 0.25 * scale, z);
      const crown = new THREE.Mesh(
        new THREE.SphereGeometry(0.92 * scale, 14, 10),
        new THREE.MeshLambertMaterial({ color: th.foliage, transparent: true, opacity: 0.92 })
      );
      crown.position.set(x, 1.35 * scale, z);
      this.rootGroup.add(trunk, crown);
    };
    const treeCoords = [
      [-12, 16.5, 1.05], [-7, 16.8, 0.9], [7, 16.8, 0.9], [12, 16.5, 1.05],
      [-22.6, -9, 1.1], [-22.6, 0, 0.95], [22.6, -7, 1.05], [22.6, 9, 0.95],
    ];
    treeCoords.forEach(([tx, tz, sc]) => addTree(tx, tz, sc));

    // Helper: add tracked translucent box inside a floor group
    const addBox = (fg, w, h, d, x, y, z, color, hi, lo, edgeColor = null) => {
      const m = new THREE.MeshLambertMaterial({ color, transparent: true, opacity: hi });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      fg.group.add(mesh);
      fg.mats.push({ m, hi, lo });
      if (edgeColor !== null) {
        const em = new THREE.LineBasicMaterial({ color: edgeColor, transparent: true, opacity: 0.88 });
        const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), em);
        line.position.copy(mesh.position);
        fg.group.add(line);
        fg.lines.push({ m: em, hi: 0.92, lo: 0.14 });
      }
      return mesh;
    };

    // Build all 3 floors directly from BAYS + venue.nodes
    for (const fl of venue.floors) {
      const group = new THREE.Group();
      const fg = { id: fl.id, level: fl.level, group, mats: [], lines: [], labels: [] };

      // Main floor slab (outer building shell: 920x620 -> 40.48 x 27.28)
      const slabW = 920 * SCALE;
      const slabD = 620 * SCALE;
      addBox(fg, slabW, 0.34, slabD, 0, -0.17, 0, th.slab, 0.98, 0.11, th.slabEdge);

      // Inlaid walkable corridor bands
      for (const cb of CORRIDOR_BANDS) {
        const p = toWorld(cb.x + cb.w / 2, cb.y + cb.h / 2);
        addBox(fg, cb.w * SCALE, 0.06, cb.h * SCALE, p.x, 0.03, p.z, th.corridor, 0.96, 0.12);
      }

      // Floor badge floating on the left corner
      const fBadge = makeLabelSprite(fl.name, { bold: true, color: "#1854C8", scale: 4.5, bg: "rgba(255,255,255,0.92)" });
      fBadge.position.set(-slabW / 2 + 2.8, 2.2, slabD / 2 + 1.2);
      group.add(fBadge);
      fg.labels.push(fBadge);

      // Extruded room blocks matched directly to venue.nodes inside each BAY
      const floorNodes = venue.nodes.filter((n) => n.floorId === fl.id && n.type !== "corridor");
      for (const bay of BAYS) {
        const p = toWorld(bay.x + bay.w / 2, bay.y + bay.h / 2);
        const rw = (bay.w - 6) * SCALE;
        const rd = (bay.h - 6) * SCALE;
        const roomNode = floorNodes.find(
          (n) => n.x >= bay.x && n.x <= bay.x + bay.w && n.y >= bay.y && n.y <= bay.y + bay.h
        );

        let color = th.room;
        let edge = th.roomEdge;
        let h = 1.05;
        let hi = 0.96;
        if (roomNode?.type === "lift") {
          color = 0xbfd8ff;
          edge = 0x2563eb;
          h = 1.7;
        } else if (roomNode?.type === "stairs") {
          color = 0xdbe5f4;
          edge = 0x475569;
          h = 1.5;
        } else if (roomNode?.type === "exit") {
          color = 0xffedd5;
          edge = 0xea580c;
          h = 1.25;
        } else if (roomNode?.type === "amenity") {
          color = 0xf8fafc;
        }

        const mesh = addBox(fg, rw, h, rd, p.x, h / 2, p.z, color, 0.98, 0.10, edge);
        if (roomNode) {
          mesh.userData = { nodeId: roomNode.id, baseColor: color, roomNode };
          this.pickMeshes.push(mesh);
          this.nodeMeshes.set(roomNode.id, mesh);

          // 3D stair steps sculpture inside stairwell bay
          if (roomNode.type === "stairs") {
            for (let s = 0; s < 5; s++) {
              addBox(fg, rw * 0.56, 0.22, rd * 0.12, p.x, 1.62 + s * 0.16, p.z - rd * 0.28 + s * (rd * 0.14), 0x94a3b8, 0.9, 0.2);
            }
          }

          // Floating crisp label sprite
          const lblCol = roomNode.type === "exit" ? "#C2410C" : roomNode.type === "lift" ? "#1D4ED8" : "#1E293B";
          const sp = makeLabelSprite(roomNode.name, { bold: roomNode.type === "lift", color: lblCol, scale: 4.5 });
          sp.position.set(p.x, h + 1.15, p.z);
          group.add(sp);
          fg.labels.push(sp);
        }
      }

      // Exterior Emergency Exit beacons (East / West) in #EA580C
      for (const n of floorNodes) {
        if (n.type === "exit" && (n.x > 900 || n.x < 100)) {
          const ep = toWorld(n.x, n.y);
          const bx = addBox(fg, 0.95, 1.9, 2.3, ep.x, 0.95, ep.z, 0xea580c, 1, 0.4);
          bx.userData = { nodeId: n.id, baseColor: 0xea580c, roomNode: n };
          this.pickMeshes.push(bx);
          this.nodeMeshes.set(n.id, bx);
          const el = makeLabelSprite(n.name, { bold: true, color: "#FFFFFF", scale: 3.8, bg: "rgba(234,88,12,0.92)" });
          el.position.set(ep.x + (n.x > 900 ? 1.5 : -1.5), 2.85, ep.z);
          group.add(el);
          fg.labels.push(el);
        }
      }

      // Ground Floor: distinct Entrance portal + venue-specific hero architecture
      if (fl.level === 0) {
        const entNode = floorNodes.find((n) => n.type === "entrance");
        if (entNode) {
          const ep = toWorld(entNode.x, 656);
          const canopy = addBox(fg, 5.2, 0.28, 2.4, ep.x, 2.3, ep.z + 0.8, 0x2563eb, 1, 0.45);
          canopy.userData = { nodeId: entNode.id, baseColor: 0x2563eb, roomNode: entNode };
          this.pickMeshes.push(canopy);
          this.nodeMeshes.set(entNode.id, canopy);
          // Canopy columns
          addBox(fg, 0.24, 2.3, 0.24, ep.x - 2.1, 1.15, ep.z + 1.5, 0xffffff, 1, 0.4, 0x2563eb);
          addBox(fg, 0.24, 2.3, 0.24, ep.x + 2.1, 1.15, ep.z + 1.5, 0xffffff, 1, 0.4, 0x2563eb);

          // Hospital medical cross emblem on canopy
          if (venue.id === "hospital") {
            addBox(fg, 0.36, 1.05, 0.16, ep.x, 2.95, ep.z + 1.65, 0xffffff, 1, 0.4, 0x2563eb);
            addBox(fg, 1.05, 0.36, 0.16, ep.x, 2.95, ep.z + 1.65, 0xffffff, 1, 0.4, 0x2563eb);
          }

          const entLbl = makeLabelSprite("Entrance: scan QR", { bold: true, color: "#FFFFFF", scale: 5.0, bg: "rgba(37,99,235,0.96)" });
          entLbl.position.set(ep.x, venue.id === "hospital" ? 5.15 : 4.05, ep.z + 1.8);
          group.add(entLbl);
          fg.labels.push(entLbl);
        }

        // Mall: circular centerpiece water/atrium fountain in the front plaza
        if (venue.id === "mall") {
          const ring = new THREE.Mesh(
            new THREE.CylinderGeometry(2.1, 2.25, 0.32, 32),
            new THREE.MeshLambertMaterial({ color: 0xffffff })
          );
          ring.position.set(0, -0.26, 16.4);
          const water = new THREE.Mesh(
            new THREE.CylinderGeometry(1.75, 1.75, 0.34, 32),
            new THREE.MeshLambertMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.78 })
          );
          water.position.set(0, -0.24, 16.4);
          this.rootGroup.add(ring, water);
        }
      }

      group.position.y = fl.level * this.floorHeight;
      this.rootGroup.add(group);
      this.floorGroups.push(fg);
    }

    // Translucent glass lift & stair core shafts spanning all 3 floors
    const liftPos = toWorld(385, 350);
    const stairPos = toWorld(615, 350);
    const liftCol = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 1, 5.6),
      new THREE.MeshLambertMaterial({ color: 0x2563eb, transparent: true, opacity: 0.12 })
    );
    liftCol.position.set(liftPos.x, 0, liftPos.z);
    const stairCol = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 1, 5.6),
      new THREE.MeshLambertMaterial({ color: 0x64748b, transparent: true, opacity: 0.08 })
    );
    stairCol.position.set(stairPos.x, 0, stairPos.z);
    this.rootGroup.add(liftCol, stairCol);
    this.coreColumns.push({ mesh: liftCol }, { mesh: stairCol });

    // Venue-specific rooftop architectural signature above Floor 2
    const roof = new THREE.Group();
    if (venue.id === "mall") {
      // Translucent arched atrium skylight dome
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(5.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: 0xbfdbfe, transparent: true, opacity: 0.32 })
      );
      dome.scale.set(1.4, 0.55, 0.9);
      roof.add(dome);
      const wire = new THREE.LineSegments(
        new THREE.WireframeGeometry(dome.geometry),
        new THREE.LineBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.28 })
      );
      wire.scale.copy(dome.scale);
      roof.add(wire);
    } else if (venue.id === "office") {
      // Sleek architectural crown pergola frame
      const frame = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(36, 0.8, 24)),
        new THREE.LineBasicMaterial({ color: 0x1e40af, transparent: true, opacity: 0.4 })
      );
      frame.position.y = 0.6;
      roof.add(frame);
      for (let rx = -14; rx <= 14; rx += 7) {
        const beam = new THREE.Mesh(
          new THREE.BoxGeometry(0.35, 0.25, 24),
          new THREE.MeshLambertMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55 })
        );
        beam.position.set(rx, 1.0, 0);
        roof.add(beam);
      }
    } else if (venue.id === "hospital") {
      // Helipad ring subtle architectural landmark on rooftop wing
      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(3.2, 3.2, 0.12, 32),
        new THREE.MeshLambertMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.65 })
      );
      pad.position.set(12.5, 0.2, 8);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(2.5, 0.16, 10, 32),
        new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.65 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(12.5, 0.28, 8);
      roof.add(pad, ring);
    }
    this.roofGroup = roof;
    this.rootGroup.add(roof);

    this.applyVerticalLayout();
    this.setFocusFloor(0);
  }

  setFocusFloor(level) {
    this.focusFloorLevel = level;
    for (const fg of this.floorGroups) {
      const on = fg.level === level;
      fg.mats.forEach((o) => { o.m.opacity = on ? o.hi : o.lo; });
      fg.lines.forEach((o) => { o.m.opacity = on ? o.hi : o.lo; });
      fg.labels.forEach((l) => { l.material.opacity = on ? 1 : 0.08; });
      fg.group.renderOrder = on ? 4 : 1;
    }
    this.camTargetGoal.set(0, level * this.floorHeight * 0.5 + this.floorHeight * 0.65, 0);
    this.highlightNodes();
  }

  highlightNodes() {
    if (!this.venue) return;
    const destId = this.route?.endId || null;
    const startId = this.route?.startId || null;
    for (const [id, mesh] of this.nodeMeshes.entries()) {
      const isDest = id === destId;
      const isStart = id === startId;
      const isExit = mesh.userData.roomNode?.type === "exit";
      if (isDest) {
        mesh.material.color.setHex(isExit ? 0xea580c : 0x2563eb);
        mesh.material.opacity = Math.max(mesh.material.opacity, 0.9);
      } else if (isStart) {
        mesh.material.color.setHex(0x2563eb);
      } else {
        mesh.material.color.setHex(mesh.userData.baseColor);
      }
    }
  }

  setRoute(route, activeLegIndex = 0, activeStepIdx = 0) {
    this.route = route || null;
    this.activeLegIndex = activeLegIndex;
    this.activeStepIdx = activeStepIdx;
    this.rebuildRoute();
    this.highlightNodes();
    this.updateMarkerTarget(false);
  }

  rebuildRoute() {
    if (!this.ok) return;
    const THREE = window.THREE;
    while (this.routeGroup.children.length) this.routeGroup.remove(this.routeGroup.children[0]);
    if (!this.route || !this.venue) {
      this.marker.visible = false;
      return;
    }

    const nodeMap = new Map(this.venue.nodes.map((n) => [n.id, n]));
    const floorMap = new Map(this.venue.floors.map((f) => [f.id, f]));
    const destNode = nodeMap.get(this.route.endId);
    const routeColor = destNode?.type === "exit" ? 0xea580c : 0x2563eb;
    const pinColor = destNode?.type === "exit" ? 0xea580c : 0xe5484d;

    // Build exact 3D polyline strictly through edge waypoints + vertical lift/stairs shafts!
    const cp = new THREE.CurvePath();
    let lastVec = null;
    const pushSeg = (a, b) => {
      if (a.distanceTo(b) > 0.02) cp.add(new THREE.LineCurve3(a, b));
      lastVec = b;
    };

    for (const s of this.route.edgeSteps) {
      const nf = nodeMap.get(s.from);
      const nt = nodeMap.get(s.to);
      if (!nf || !nt) continue;
      const yf = (floorMap.get(nf.floorId)?.level || 0) * this.floorHeight + 0.55;
      const yt = (floorMap.get(nt.floorId)?.level || 0) * this.floorHeight + 0.55;

      const wps = Array.isArray(s.edge.waypoints) ? s.edge.waypoints : [];
      const orderedWps = s.from === s.edge.from ? wps : [...wps].reverse();
      const rawPts = [{ x: nf.x, y: nf.y }, ...orderedWps, { x: nt.x, y: nt.y }];

      if (s.edge.mode === "lift" || s.edge.mode === "stairs" || nf.floorId !== nt.floorId) {
        const pf = toWorld(nf.x, nf.y);
        const pt = toWorld(nt.x, nt.y);
        pushSeg(new THREE.Vector3(pf.x, yf, pf.z), new THREE.Vector3(pt.x, yt, pt.z));
      } else {
        for (let i = 0; i < rawPts.length - 1; i++) {
          const pa = toWorld(rawPts[i].x, rawPts[i].y);
          const pb = toWorld(rawPts[i + 1].x, rawPts[i + 1].y);
          pushSeg(new THREE.Vector3(pa.x, yf, pa.z), new THREE.Vector3(pb.x, yf, pb.z));
        }
      }
    }

    if (cp.curves.length > 0) {
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(cp, Math.max(96, cp.curves.length * 10), 0.24, 8, false),
        new THREE.MeshBasicMaterial({ color: routeColor })
      );
      this.routeGroup.add(tube);
    }

    // 3D destination pin floating cleanly over final destination
    if (lastVec) {
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 2.2, 8),
        new THREE.MeshBasicMaterial({ color: pinColor })
      );
      stem.position.set(lastVec.x, lastVec.y + 1.1, lastVec.z);
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 20, 14),
        new THREE.MeshBasicMaterial({ color: pinColor })
      );
      head.position.set(lastVec.x, lastVec.y + 2.35, lastVec.z);
      this.routeGroup.add(stem, head);
    }

    this.marker.material.color.setHex(routeColor);
    this.marker.visible = true;
  }

  updateMarkerTarget(snap = false) {
    if (!this.route || !this.venue) return;
    const leg = this.route.legs[this.activeLegIndex];
    if (!leg || !leg.polyline || leg.polyline.length === 0) return;

    const totalPts = leg.polyline.length;
    const maxStep = Math.max(1, leg.steps.length - 1);
    const frac = Math.min(1, Math.max(0, this.activeStepIdx / maxStep));
    const pIdx = Math.min(totalPts - 1, Math.round(frac * (totalPts - 1)));
    const pt = leg.polyline[pIdx];
    const wp = toWorld(pt.x, pt.y);
    const y = leg.floorLevel * this.floorHeight + 0.65;
    this.markerGoal.set(wp.x, y, wp.z);
    if (snap) this.marker.position.copy(this.markerGoal);
  }

  loop(t) {
    requestAnimationFrame(this.loop);
    if (!this.ok) return;

    this.camTarget.lerp(this.camTargetGoal, 0.08);
    if (this.marker.visible) {
      this.marker.position.lerp(this.markerGoal, 0.12);
      const pulse = 1 + 0.16 * Math.sin(t / 240);
      this.markerRing.scale.set(pulse, pulse, pulse);
    }

    this.camera.position.set(
      this.camTarget.x + this.radius * Math.sin(this.phi) * Math.sin(this.theta),
      this.camTarget.y + this.radius * Math.cos(this.phi),
      this.camTarget.z + this.radius * Math.sin(this.phi) * Math.cos(this.theta)
    );
    this.camera.lookAt(this.camTarget);
    this.renderer.render(this.scene, this.camera);
  }
}
