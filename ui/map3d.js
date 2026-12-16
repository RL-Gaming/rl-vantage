// Vantage MAP tab: the 3D sector view.
//
// It draws the same sectorModel() as the 2D view (see map.js), in kilometres, with three.js:
//   - the sector's hex outline and a faint grid on the y = 0 plane;
//   - every object as an icon that keeps its size on screen, with a line down (or up) to the plane, so you
//     can read its height the way you do on the game's own map;
//   - 10, 25 and 50 km rings round your ship, at your ship's height.
// Controls (mouse and touch):
//   one finger / left drag: orbit · two fingers: pinch to zoom, drag to pan · right drag: pan · wheel: zoom.
// Clicking a gate goes through it; holding over an icon shows what it is.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const BG = 0x070a0e;
const KM = 1000;

/** Game sector metres to scene km. Game: x east, y up, z north. Scene: north is -z. */
const toScene = (p) => new THREE.Vector3(p.x / KM, (p.y || 0) / KM, -p.z / KM);

// ---- icons ------------------------------------------------------------------

const iconCache = new Map();

/** A canvas texture for one shape in one colour. */
function iconTexture(shape, colour, outline, faint) {
  const key = `${shape}|${colour}|${outline}|${faint}`;
  if (iconCache.has(key)) return iconCache.get(key);
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.lineJoin = 'round';
  const path = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  const hex = (r) => path([...Array(6)].map((_, i) => [r * Math.cos((Math.PI / 3) * i), r * Math.sin((Math.PI / 3) * i)]));
  const tri = (r) => path([[0, -r * 1.1], [r, r * 0.75], [-r, r * 0.75]]);
  const fill = (alpha = 1) => { g.globalAlpha = alpha; g.fillStyle = colour; g.fill(); g.globalAlpha = 1; };
  const stroke = (col, w) => { g.strokeStyle = col; g.lineWidth = w; g.stroke(); };

  switch (shape) {
    case 'gate': path([[0, -22], [22, 0], [0, 22], [-22, 0]]); fill(); stroke('#070A0E', 3); break;
    case 'defence': hex(20); fill(); stroke(outline || '#070A0E', outline ? 5 : 3); break;
    case 'station': path([[-15, -15], [15, -15], [15, 15], [-15, 15]]); fill(); stroke(outline || '#070A0E', outline ? 5 : 3); break;
    case 'ownStation': path([[-19, -19], [19, -19], [19, 19], [-19, 19]]); stroke(colour, 6); break;
    case 'ownShip': g.beginPath(); g.arc(0, 0, 14, 0, Math.PI * 2); fill(0.9); stroke('#070A0E', 3); break;
    case 'enemy': tri(20); fill(); stroke('#070A0E', 3); break;
    case 'enemyOld': tri(16); stroke(colour, 4); g.globalAlpha = 1; if (faint) { g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 0.5; g.fillRect(-32, -32, 64, 64); } break;
    case 'contact': tri(14); fill(0.9); stroke('#070A0E', 3); break;
    case 'you': path([[0, -28], [20, 22], [0, 10], [-20, 22]]); fill(); stroke('#070A0E', 4); break;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  iconCache.set(key, t);
  return t;
}

/** Icon size on screen, as a fraction of the view's height. */
const ICON_SIZE = { gate: 0.032, defence: 0.034, station: 0.026, ownStation: 0.034, ownShip: 0.026, enemy: 0.032, enemyOld: 0.026, contact: 0.024, you: 0.042 };
/** Which icons draw over which. */
const ICON_ORDER = { gate: 1, station: 1, defence: 1, enemyOld: 2, ownStation: 3, contact: 4, enemy: 5, ownShip: 6, you: 7 };

// ---- holograms --------------------------------------------------------------
// Meshes come from the deck server, built from the player's own game files (see src/gamedata/models.ts):
// u32 vertex count, u32 index count, f32 radius (m), positions (f32, metres), indices (u32).

const meshCache = new Map(); // url -> { fill, edges, radiusKm } | null | Promise

function loadMesh(url) {
  if (meshCache.has(url)) return meshCache.get(url);
  const p = fetch(url).then(async (r) => {
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    const head = new DataView(buf, 0, 12);
    const nv = head.getUint32(0, true), ni = head.getUint32(4, true), radius = head.getFloat32(8, true);
    const pos = new Float32Array(buf, 12, nv * 3);
    const idx = new Uint32Array(buf.slice(12 + nv * 12, 12 + nv * 12 + ni * 4));
    // Scene units are km.
    const km = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i++) km[i] = pos[i] / KM;
    const fill = new THREE.BufferGeometry();
    fill.setAttribute('position', new THREE.BufferAttribute(km, 3));
    fill.setIndex(new THREE.BufferAttribute(idx, 1));
    const edges = new THREE.EdgesGeometry(fill, 50); // only sharp creases: an outline, not every triangle
    return { fill, edges, radiusKm: Math.max(radius / KM, 0.001) };
  }).catch(() => null).then((m) => { meshCache.set(url, m); return m; });
  meshCache.set(url, p);
  return p;
}

const holoMaterials = new Map();
function holoMaterial(colour) {
  if (!holoMaterials.has(colour)) {
    holoMaterials.set(colour, {
      fill: new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      edges: new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false })
    });
  }
  return holoMaterials.get(colour);
}

/** Smallest a hologram may look, in pixels across; it grows to its real size when you get close. */
const HOLO_MIN_PX = { you: 70, station: 60, defence: 60, ownStation: 60, default: 34 };

// ---- the view ---------------------------------------------------------------

class SectorView3D {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(BG);
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = 'none';

    this.labels = document.createElement('div');
    this.labels.className = 'labels3d';
    host.appendChild(this.labels);
    this.tip = document.createElement('div');
    this.tip.className = 'tip3d';
    this.tip.hidden = true;
    host.appendChild(this.tip);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 20000);
    this.camera.position.set(0, 45, 70);

    const c = (this.controls = new OrbitControls(this.camera, this.renderer.domElement));
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.screenSpacePanning = false; // pan slides along the sector plane, like the game's map
    c.minDistance = 0.5;
    c.maxDistance = 3000;
    c.maxPolarAngle = Math.PI * 0.98;
    c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    // Panning by hand stops following your ship, as dragging does in 2D.
    c.addEventListener('start', () => { this.userMoved = false; });
    c.addEventListener('change', () => { this.userMoved = true; });

    this.world = new THREE.Group();   // sector outline, grid, rings
    this.things = new THREE.Group();  // icons and height lines
    this.holos = new THREE.Group();   // ship and station holograms
    this.scene.add(this.world, this.holos, this.things);
    this.showModels = localStorage.getItem('vantage.models') !== '0';

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.key = null;
    this.labelEls = [];
    this.visible = false;

    const el = this.renderer.domElement;
    let down = null;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) this.click(e);
      down = null;
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.hover(e); });
    el.addEventListener('pointerleave', () => { this.tip.hidden = true; });

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      if (!this.visible) return;
      this.glide();
      this.controls.update();
      this.scaleHolos();
      this.renderer.render(this.scene, this.camera);
      this.placeLabels();
    };
    loop();
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px';
    this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setVisible(v) {
    this.visible = v;
    this.host.hidden = !v;
    if (v) this.resize();
  }

  /** Point the camera at target from a 3/4 angle, distance d km. */
  frame(target, d) {
    const dir = new THREE.Vector3(0, 0.62, 0.78).normalize();
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, d);
    this.controls.update();
  }

  /**
   * model: sectorModel() from map.js. opts.key changes when the user picks a new sector or thing to look at;
   * opts.focus is that thing's position; opts.follow keeps your ship in the middle.
   */
  update(model, opts) {
    // New sector or new thing to look at: reframe.
    if (opts.key !== this.key) {
      this.key = opts.key;
      this.shown = [];          // nothing glides in from another sector or view
      this.youShownAt = null;
      this.buildWorld(model);
      if (opts.focus) this.frame(toScene(opts.focus), 75);
      else if (model.you) this.frame(toScene(model.you), 75);
      else this.frame(new THREE.Vector3(0, 0, 0), model.radiusKm * 2.1);
    }
    // Following: the camera slides with your ship as it glides (see glide()), keeping its angle and distance.
    this.following = Boolean(opts.follow && model.you);
    this.lastModel = model;
    this.buildThings(model);
  }

  setModels(on) {
    this.showModels = on;
    localStorage.setItem('vantage.models', on ? '1' : '0');
    if (this.lastModel) this.buildThings(this.lastModel);
  }

  /** Each frame: move ships along from where they were drawn to where they are now, and everything tied to them. */
  glide() {
    if (!this.shown?.length || this.glideDone) return;
    const now = performance.now();
    let moving = false;
    const sp = this.stalkGeo?.attributes.position.array, fp = this.footGeo?.attributes.position.array;
    for (const e of this.shown) {
      if (e.from === e.to) continue;
      const t = Math.min(1, (now - e.start) / e.ms);
      if (t < 1) moving = true;
      const p = e.sprite.position.lerpVectors(e.from, e.to, t);
      e.holo?.position.copy(p);
      if (e.stalk !== undefined && sp) {
        sp.set([p.x, p.y, p.z, p.x, 0, p.z], e.stalk * 6);
        fp.set([p.x, 0, p.z], e.stalk * 3);
      }
    }
    if (sp) { this.stalkGeo.attributes.position.needsUpdate = true; this.footGeo.attributes.position.needsUpdate = true; }
    this.followYou();
    this.glideDone = !moving;
  }

  /** Rings and their labels sit on your ship as drawn; following, the camera moves as far as the ship did. */
  followYou() {
    const you = this.you3d?.sprite.position;
    if (!you) { this.youShownAt = null; return; }
    this.ringGroup?.position.copy(you);
    for (const l of this.labelled) if (l.off) l.pos.copy(you).add(l.off);
    if (this.following && this.youShownAt) {
      const d = you.clone().sub(this.youShownAt);
      if (d.lengthSq() > 1e-9) { this.controls.target.add(d); this.camera.position.add(d); }
    }
    this.youShownAt = you.clone();
  }

  /** Holograms keep at least HOLO_MIN_PX on screen, and their real size up close. */
  scaleHolos() {
    const h = this.host.clientHeight || 1;
    const k = (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / h; // km per pixel at 1 km away
    const v = new THREE.Vector3();
    for (const g of this.holos.children) {
      const d = v.copy(g.position).distanceTo(this.camera.position);
      const want = (g.userData.minPx * k * d) / 2; // radius in km that looks minPx wide
      const s = Math.max(1, want / g.userData.radiusKm);
      g.scale.setScalar(s);
    }
  }

  buildWorld(model) {
    this.world.clear();
    const R = model.radiusKm;
    const col = new THREE.Color(model.colour);
    // Sector outline (flat-topped hex) on the plane.
    const hex = [];
    for (let i = 0; i <= 6; i++) { const a = (Math.PI / 3) * i; hex.push(new THREE.Vector3(R * Math.cos(a), 0, R * Math.sin(a))); }
    this.world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(hex), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.7 })));
    // A faint 10 km grid across the sector.
    const size = Math.ceil((R * 2) / 10) * 10;
    const grid = new THREE.GridHelper(size, size / 10, col, col);
    grid.material.transparent = true;
    grid.material.opacity = 0.07;
    grid.material.depthWrite = false;
    this.world.add(grid);
    this.rings = null;
  }

  buildThings(model) {
    // Where everything is drawn right now, so moving ships glide from there instead of jumping (live positions come
    // once a second, fleet ones every 3 s). Ships carry no id here: match by kind, model and name, nearest first.
    const prev = new Map();
    for (const e of this.shown ?? []) {
      if (!prev.has(e.key)) prev.set(e.key, []);
      prev.get(e.key).push({ e, pos: e.sprite.position.clone(), used: false });
    }
    const now = performance.now();
    this.glideDone = false;
    this.shown = [];
    this.you3d = null;
    for (const child of this.things.children) { child.geometry?.dispose?.(); child.material?.dispose?.(); }
    this.things.clear();
    this.holos.clear();
    this.pickable = [];
    this.labelled = [];
    this.withHolo = new Set();
    this.holoOf = new Map();
    if (this.showModels) this.buildHolos(model);

    // Height lines: from each object to the plane, with a dot where it meets the plane.
    const stalk = [], foot = [], stalkCol = [], footCol = [];
    const stalkOf = new Map();
    for (const o of model.objects) {
      const p = toScene(o.pos);
      if (Math.abs(p.y) < 0.02) continue;
      stalkOf.set(o, foot.length / 3);
      const c = new THREE.Color(o.colour);
      stalk.push(p.x, p.y, p.z, p.x, 0, p.z);
      stalkCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
      foot.push(p.x, 0, p.z);
      footCol.push(c.r, c.g, c.b);
    }
    if (stalk.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(stalk, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(stalkCol, 3));
      this.things.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4 })));
      this.stalkGeo = g;
      const f = new THREE.BufferGeometry();
      f.setAttribute('position', new THREE.Float32BufferAttribute(foot, 3));
      f.setAttribute('color', new THREE.Float32BufferAttribute(footCol, 3));
      this.things.add(new THREE.Points(f, new THREE.PointsMaterial({ vertexColors: true, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.6 })));
      this.footGeo = f;
    } else { this.stalkGeo = this.footGeo = null; }

    // Range rings round your ship, at its height.
    this.ringGroup = null;
    if (model.you) {
      const y = toScene(model.you);
      this.ringGroup = new THREE.Group();
      this.ringGroup.position.copy(y);
      this.things.add(this.ringGroup);
      for (const r of [10, 25, 50]) {
        const pts = [];
        for (let i = 0; i <= 96; i++) { const a = (i / 96) * Math.PI * 2; pts.push(new THREE.Vector3(r * Math.cos(a), 0, r * Math.sin(a))); }
        const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: new THREE.Color(window.vantageLook?.colour() ?? '#3DDBC3'), transparent: true, opacity: 0.3, dashSize: r / 40, gapSize: r / 40 }));
        ring.computeLineDistances();
        this.ringGroup.add(ring);
        const off = new THREE.Vector3(r * 0.71, 0, -r * 0.71);
        this.labelled.push({ pos: y.clone().add(off), off, text: `${r} km`, cls: 'ring' });
      }
    }

    // Icons that keep their size on screen.
    for (const o of model.objects) {
      const mat = new THREE.SpriteMaterial({ map: iconTexture(o.shape, o.colour, o.outline, o.faint), depthTest: false, sizeAttenuation: false, transparent: true });
      const s = new THREE.Sprite(mat);
      const to = toScene(o.pos);
      const key = `${o.shape}|${o.model ?? ''}|${(o.title ?? '').split(' · ')[0]}`;
      let best = null, bestD = 10; // km: further than this is another ship, or a jump
      for (const c of prev.get(key) ?? []) { const d = c.pos.distanceTo(to); if (!c.used && d < bestD) { best = c; bestD = d; } }
      // Glide from where it's drawn to the new place, over the time this ship's own updates take to come (about 1 s
      // live, 3 s from the fleet scan). A rebuild with no new position carries on the glide already under way.
      let from = to, start = now, ms = 1050, changedAt = now;
      if (best) {
        best.used = true;
        const b = best.e;
        if (b.to.distanceTo(to) < 0.001) ({ from, start, ms, changedAt } = b);
        else { from = best.pos; ms = Math.min(3500, Math.max(400, now - b.changedAt)); }
      }
      s.position.copy(from);
      const entry = { key, sprite: s, from, to, start, ms, changedAt, holo: this.holoOf?.get(o) ?? null, stalk: stalkOf.get(o) };
      this.shown.push(entry);
      if (o.shape === 'you') this.you3d = entry;
      const k = ICON_SIZE[o.shape] ?? 0.026;
      s.scale.set(k, k, 1);
      s.renderOrder = 10 + (ICON_ORDER[o.shape] ?? 0);
      s.userData = o;
      if (this.withHolo?.has(o)) s.center.set(0.5, -0.9); // icon floats above its hologram
      this.things.add(s);
      this.pickable.push(s);
      if (o.label) this.labelled.push({ pos: s.position, text: o.label, colour: o.colour, minor: o.minor, big: o.shape === 'you' });
    }
    this.syncLabels();
    this.followYou(); // a jump too far to glide still moves the camera with you
  }

  buildHolos(model) {
    this.withHolo = new Set();
    this.holoOf = new Map();
    let pending = false;
    for (const o of model.objects) {
      if (!o.model) continue;
      const m = meshCache.get(o.model);
      if (m === undefined || m instanceof Promise) { pending = true; if (m === undefined) loadMesh(o.model); continue; }
      if (!m) continue;
      this.withHolo.add(o);
      const mat = holoMaterial(o.colour);
      // outer: position and on-screen scale · mirror: game space is left-handed · rot: heading in game space
      const outer = new THREE.Group();
      outer.position.copy(toScene(o.pos));
      this.holoOf.set(o, outer);
      outer.userData = { radiusKm: m.radiusKm, minPx: HOLO_MIN_PX[o.shape] ?? HOLO_MIN_PX.default };
      const mirror = new THREE.Group();
      mirror.scale.set(1, 1, -1);
      const rot = new THREE.Group();
      const r = o.rot ?? (o.code ? this.stationRot(o.code) : null);
      if (r) rot.rotation.set((r.pitch * Math.PI) / 180, (r.yaw * Math.PI) / 180, (r.roll * Math.PI) / 180, 'YXZ');
      rot.add(new THREE.Mesh(m.fill, mat.fill), new THREE.LineSegments(m.edges, mat.edges));
      mirror.add(rot);
      outer.add(mirror);
      this.holos.add(outer);
    }
    // Rebuild once the meshes still loading arrive.
    if (pending && !this.rebuildQueued) {
      this.rebuildQueued = true;
      Promise.all(model.objects.filter((o) => o.model).map((o) => meshCache.get(o.model))).finally(() => {
        this.rebuildQueued = false;
        if (this.lastModel) this.buildThings(this.lastModel);
      });
    }
  }

  /** A station's heading from the save, when the live link hasn't sent one (fetched once). */
  stationRot(code) {
    this.rots ??= new Map();
    if (!this.rots.has(code)) {
      this.rots.set(code, null);
      fetch(`/api/station/${encodeURIComponent(code)}`).then((r) => (r.ok ? r.json() : null)).then((j) => {
        if (j) { this.rots.set(code, j); if (this.lastModel) this.buildThings(this.lastModel); }
      }).catch(() => {});
    }
    return this.rots.get(code);
  }

  syncLabels() {
    while (this.labelEls.length < this.labelled.length) {
      const d = document.createElement('div');
      this.labels.appendChild(d);
      this.labelEls.push(d);
    }
    this.labelEls.forEach((d, i) => {
      const l = this.labelled[i];
      if (!l) { d.style.display = 'none'; return; }
      d.textContent = l.text;
      d.className = 'label3d' + (l.cls ? ' ' + l.cls : '') + (l.big ? ' big' : '');
      d.style.color = l.colour ?? '';
    });
  }

  /** Put each HTML label over its icon; hide station names when they would crowd the view. */
  placeLabels() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const dist = this.camera.position.distanceTo(this.controls.target);
    const v = new THREE.Vector3();
    this.labelled.forEach((l, i) => {
      const d = this.labelEls[i];
      v.copy(l.pos).project(this.camera);
      const off = v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1;
      const crowded = l.minor && dist > 160;
      if (off || crowded) { d.style.display = 'none'; return; }
      d.style.display = '';
      d.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h - (l.cls === 'ring' ? 0 : 16)}px) translate(-50%, -100%)`;
    });
  }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickable ?? [], false);
    hits.sort((a, b) => (b.object.renderOrder - a.object.renderOrder));
    return hits[0]?.object.userData ?? null;
  }

  hover(e) {
    const o = this.pick(e);
    this.renderer.domElement.style.cursor = o?.goto ? 'pointer' : '';
    if (!o) { this.tip.hidden = true; return; }
    const r = this.host.getBoundingClientRect();
    this.tip.hidden = false;
    this.tip.textContent = o.title + (Math.abs(o.pos.y) >= 100 ? ` · ${o.pos.y > 0 ? '+' : ''}${(o.pos.y / KM).toFixed(1)} km height` : '');
    this.tip.style.transform = `translate(${e.clientX - r.left + 14}px, ${e.clientY - r.top + 14}px)`;
  }

  click(e) {
    const o = this.pick(e);
    if (!o) { this.tip.hidden = true; return; }
    if (o.goto) { window.VantageMap?.goto(o.goto); return; }
    // Touch has no hover: a tap shows what it is.
    this.hover(e);
  }

  /** Back to a straight-down view of the ship (or the sector). */
  topDown(model) {
    const t = model?.you ? toScene(model.you) : this.controls.target.clone();
    const d = this.camera.position.distanceTo(this.controls.target);
    this.controls.target.copy(t);
    this.camera.position.set(t.x, t.y + d, t.z + 0.001);
    this.controls.update();
  }
}

// ---- hook into map.js ---------------------------------------------------------

let view3d = null;
try {
  view3d = new SectorView3D(document.getElementById('map3d'));
} catch (err) {
  console.error('3D map unavailable:', err);
}

window.Map3D = view3d && {
  update: (model, opts) => view3d.update(model, opts),
  models: (on) => (on === undefined ? view3d.showModels : view3d.setModels(on)),
  show: (v) => view3d.setVisible(v),
  topDown: (model) => view3d.topDown(model),
  /** For checking by hand: where each moving thing is drawn now, and where it's heading. */
  moving: () => (view3d.shown ?? []).filter((e) => e.from.distanceTo(e.to) > 0.001).map((e) => ({ key: e.key, at: e.sprite.position.toArray(), to: e.to.toArray() }))
};
window.VantageMap?.ready3d();
