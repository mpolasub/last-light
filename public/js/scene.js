// Everything drawn in 3D: the weapon, its flash and tracer, the supply cases
// around the player, and the dark studio behind the menus.
import * as THREE from '/vendor/three/three.module.js';

export const PLAYER_COLORS = { red: '#ff5147', blue: '#4c9dff', green: '#3ed48a', violet: '#b18cff' };
const AMMO = '#ffc46b';
const CASE_DISTANCE = 4;
const CASE_REACH = 6.5 * (Math.PI / 180); // how close the crosshair must be
const HAND_FOV = 50;
const OPTIC_Y = 0.178; // height of the sight above the weapon's origin
const rad = THREE.MathUtils.degToRad;

export class Scene {
  constructor(canvas, motion) {
    this.motion = motion;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.autoClear = false;
    r.toneMapping = THREE.ACESFilmicToneMapping;

    const env = new THREE.PMREMGenerator(r).fromScene(lightStudio(), 0.015).texture;
    this.world = new THREE.Scene();
    this.world.environment = env;
    this.world.environmentIntensity = 1.8;
    this.hand = new THREE.Scene();
    this.hand.environment = env;
    this.eye = new THREE.PerspectiveCamera(60, 1, 0.1, 50);
    this.handEye = new THREE.PerspectiveCamera(HAND_FOV, 1, 0.01, 50);
    this.stageEye = new THREE.PerspectiveCamera(22, 1, 0.1, 50);
    this.root = new THREE.Group(); // turns with the interface when the page is upright
    this.hand.add(this.root);

    Object.assign(this, buildWeapon());
    this.root.add(this.weapon);

    this.tracer = new THREE.Mesh(
      new THREE.CylinderGeometry(0.002, 0.007, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5),
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.flashLight = new THREE.PointLight('#ffc98a', 0, 3);
    this.root.add(this.tracer, this.flash, this.flashLight);
    this.shells = Array.from({ length: 5 }, () => {
      const m = new THREE.Mesh(SHELL, SHELL_MAT);
      m.visible = false;
      m.userData.v = new THREE.Vector3();
      this.root.add(m);
      return m;
    });

    this.dust = buildDust();
    this.cases = new Map();
    this.bits = [];
    this.turn = 0;
    this.kick = 0; this.aim = 0; this.shotAge = 1; this.time = 0;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    for (const c of [this.eye, this.handEye, this.stageEye]) c.aspect = innerWidth / innerHeight;
    const upright = this.turn !== 0;
    const half = Math.tan(rad(HAND_FOV / 2)) * (upright ? innerHeight / innerWidth : 1);
    this.handEye.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half));
    this.handEye.updateProjectionMatrix();
    this.root.rotation.z = -rad(this.turn);
  }

  /** Degrees the interface is turned on the page: 0, 90 or -90. */
  setTurn(turn) {
    if (turn === this.turn) return;
    this.turn = turn;
    this.resize();
  }

  /** For phones that cannot keep up. */
  lighten() { this.renderer.setPixelRatio(1); this.resize(); }

  setColor(name) {
    const c = PLAYER_COLORS[name] ?? '#ffffff';
    this.line.color.set(c);
    this.tracer.material.color.set(c).lerp(new THREE.Color('#ffffff'), 0.45);
  }

  fire() {
    this.kick = 1;
    this.shotAge = 0;
    this.flash.material.rotation = Math.random() * Math.PI;
    const s = this.shells.find((m) => !m.visible);
    if (s) {
      s.visible = true;
      s.scale.setScalar(this.weapon.scale.x);
      s.position.copy(this.weapon.localToWorld(new THREE.Vector3(0.05, 0.07, -0.02)));
      this.root.worldToLocal(s.position);
      s.userData.v.set(0.7 + Math.random() * 0.4, 0.8 + Math.random() * 0.4, 0.2);
    }
  }

  // ---- supply cases ----

  setCases(list) {
    const keep = new Set(list.map((c) => c.id));
    for (const [id, c] of this.cases) if (!keep.has(id)) { this.world.remove(c.mesh); this.cases.delete(id); }
    for (const { id, yaw, pitch } of list) {
      if (this.cases.has(id) || this.taken === id) continue;
      const f = this.#forward();
      const heading = Math.atan2(-f.x, -f.z) + rad(yaw);
      const mesh = buildCase();
      this.world.add(mesh);
      this.cases.set(id, { mesh, heading, pitch: rad(pitch), born: this.time, seed: yaw });
    }
  }

  /** Break a case open now rather than waiting for the server to confirm. */
  takeCase(id) {
    const c = this.cases.get(id);
    if (!c) return;
    this.taken = id;
    this.world.remove(c.mesh);
    this.cases.delete(id);
    for (let i = 0; i < 16; i++) {
      const bit = new THREE.Mesh(BIT, i % 2 ? CASE.light : CASE.metal);
      bit.position.copy(c.mesh.position);
      bit.userData.v = new THREE.Vector3().randomDirection().multiplyScalar(0.8 + Math.random() * 1.8);
      this.world.add(bit);
      this.bits.push(bit);
    }
  }

  caseInSights() {
    const f = this.#forward();
    for (const [id, c] of this.cases) if (f.angleTo(c.mesh.position) < CASE_REACH) return id;
    return null;
  }

  /** Direction on the page to each case that is out of view. */
  hiddenCases() {
    const angles = [];
    const inv = this.eye.quaternion.clone().invert();
    const h = Math.tan(rad(this.eye.fov / 2)), w = h * this.eye.aspect;
    for (const c of this.cases.values()) {
      const p = c.mesh.position.clone().applyQuaternion(inv);
      const inView = p.z < 0 && Math.abs(p.x / p.z) < w && Math.abs(p.y / p.z) < h;
      if (!inView) angles.push(Math.atan2(-p.y, p.x));
    }
    return angles;
  }

  #forward() { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.eye.quaternion); }

  #moveCases(dt) {
    const turn = -rad(this.turn);
    for (const c of this.cases.values()) {
      const age = this.time - c.born;
      if (this.motion.active) {
        const p = c.pitch + Math.sin(this.time * 1.1 + c.seed) * 0.015;
        c.mesh.position.set(-Math.sin(c.heading) * Math.cos(p), Math.sin(p), -Math.cos(c.heading) * Math.cos(p));
        c.mesh.rotation.set(0, this.time * 0.5 + c.seed, 0);
      } else {
        // No motion sensors: drift in a figure of eight that crosses the middle.
        const t = age * 0.6 + c.seed;
        c.mesh.position.set(Math.sin(t) * 0.34, Math.sin(t * 2) * 0.1, -1).normalize().applyAxisAngle(FACING, turn);
        c.mesh.quaternion.setFromAxisAngle(FACING, turn).multiply(SPIN.setFromAxisAngle(UP, this.time * 0.5 + c.seed));
      }
      c.mesh.position.multiplyScalar(CASE_DISTANCE);
      c.mesh.scale.setScalar(1 - Math.exp(-age * 5));
    }
    this.bits = this.bits.filter((b) => {
      b.position.addScaledVector(b.userData.v, dt);
      b.rotation.x += 5 * dt; b.rotation.y += 4 * dt;
      b.scale.multiplyScalar(Math.exp(-3.4 * dt));
      if (b.scale.x > 0.06) return true;
      this.world.remove(b);
      return false;
    });
  }

  // ---- frames ----

  renderGame(dt, { fov, aiming, armed }) {
    this.time += dt;
    this.kick *= Math.exp(-15 * dt);
    this.shotAge += dt;
    this.aim += (aiming - this.aim) * (1 - Math.exp(-14 * dt));

    if (this.motion.active) this.eye.quaternion.slerp(this.motion.quaternion, 1 - Math.exp(-30 * dt));
    this.eye.fov = fov;
    this.eye.updateProjectionMatrix();
    this.#moveCases(dt);

    // Held low and right; the sight slides onto the crosshair when aiming.
    const a = this.aim, hip = 1 - a, k = this.kick, size = 0.6;
    const breathe = Math.sin(this.time * 1.5) * 0.0025 * hip;
    this.weapon.visible = armed;
    this.stock.visible = false;
    this.weapon.scale.setScalar(size);
    this.weapon.position.set(0.115 * hip, (-0.2 + breathe) * hip - OPTIC_Y * size * a + k * 0.006, -0.36 - 0.06 * a + k * 0.055);
    this.weapon.rotation.set(0.03 * hip + k * 0.05, 0.1 * hip, -0.06 * hip + k * 0.02 * hip);
    this.hand.environmentRotation.y = this.motion.active ? this.eye.rotation.y : Math.sin(this.time * 0.3) * 0.3;
    this.hand.environmentIntensity = 2;
    this.root.updateMatrixWorld(true);

    const from = this.root.worldToLocal(this.muzzle.getWorldPosition(new THREE.Vector3()));
    const burst = armed ? Math.max(0, 1 - this.shotAge / 0.07) : 0;
    this.flash.visible = burst > 0;
    this.flash.position.copy(from);
    this.flash.scale.setScalar(0.12 + 0.22 * burst);
    this.flash.material.opacity = burst;
    this.flashLight.position.copy(from);
    this.flashLight.intensity = burst * 2.5;
    const fly = this.shotAge / 0.11;
    this.tracer.visible = armed && fly < 1;
    if (this.tracer.visible) {
      const far = new THREE.Vector3(0, 0, -16);
      this.tracer.position.copy(from).lerp(far, fly * fly);
      this.tracer.lookAt(this.root.localToWorld(far));
      this.tracer.scale.set(1, 1, 4 * (1 - fly) + 0.4);
      this.tracer.material.opacity = 1 - fly * 0.6;
    }
    for (const s of this.shells) {
      if (!s.visible) continue;
      s.userData.v.y -= 5.5 * dt;
      s.position.addScaledVector(s.userData.v, dt);
      s.rotation.x += 22 * dt; s.rotation.z += 15 * dt;
      s.visible = s.position.y > -0.6;
    }

    this.renderer.clear();
    this.renderer.render(this.world, this.eye);
    this.renderer.clearDepth();
    this.renderer.render(this.hand, this.handEye);
  }

  /** The weapon in a dark studio, with one light passing over it. */
  renderStage(dt, { still }) {
    if (!still) this.time += dt;
    this.tracer.visible = this.flash.visible = false;
    this.flashLight.intensity = 0;
    for (const s of this.shells) s.visible = false;
    this.weapon.visible = this.stock.visible = true;
    this.root.rotation.z = 0;

    const cam = this.stageEye, wide = cam.aspect > 1;
    const across = 1.36 / (wide ? 0.74 : 1.25); // how much of the width it fills
    cam.position.z = across / 2 / Math.tan(rad(cam.fov / 2)) / cam.aspect;
    cam.updateProjectionMatrix();
    this.weapon.scale.setScalar(1);
    this.weapon.position.set(0.02, wide ? -0.045 : 0.18, 0);
    this.weapon.rotation.set(0.1, Math.PI / 2 + 0.34 + Math.sin(this.time * 0.16) * 0.12, 0, 'XYZ');
    this.hand.environmentIntensity = 1;
    this.hand.environmentRotation.set(0, 0.5 + this.time * 0.16, 0);
    this.dust.rotation.y = this.time * 0.02;
    this.dust.position.y = Math.sin(this.time * 0.1) * 0.05;

    this.renderer.clear();
    this.renderer.render(this.hand, cam);
    this.renderer.render(this.dustScene ??= new THREE.Scene().add(this.dust), cam);
    this.root.rotation.z = -rad(this.turn);
  }

  clear() { this.renderer.clear(); }
}

const FACING = new THREE.Vector3(0, 0, 1), UP = new THREE.Vector3(0, 1, 0), SPIN = new THREE.Quaternion();

// ---- light ----

/** A black room with a few softboxes. Only ever seen reflected in metal. */
function lightStudio() {
  const s = new THREE.Scene();
  const box = (w, h, d, x, y, z, color, power) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) }));
    m.position.set(x, y, z);
    s.add(m);
  };
  s.add(new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20), new THREE.MeshBasicMaterial({ color: '#0e1014', side: THREE.BackSide })));
  box(9, 0.1, 1.6, 0, 6, 0, '#fff1df', 24); // long overhead key
  // Tall panels at uneven spacing: turning the room slides them along the metal.
  box(2.2, 6, 0.1, -2.5, 1.5, 8, '#fff1df', 7);
  box(0.6, 7, 0.1, 3.4, 1, 8, '#cfdcf2', 9);
  box(2.6, 5, 0.1, 2, 2, -8, '#ffe3c2', 5);
  box(0.1, 7, 0.9, -8, 2, 1, '#cfdcf2', 9);
  box(0.1, 4, 2.4, 8, 1, -2, '#fff1df', 5);
  box(6, 0.1, 6, 0, -7, 0, '#5d6a80', 0.9); // floor bounce
  return s;
}

function buildDust() {
  const n = 130, p = new Float32Array(n * 3);
  for (let i = 0; i < p.length; i++) p[i] = (Math.random() - 0.5) * (i % 3 === 1 ? 1.6 : 3.2);
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({
    map: glowTexture(), color: '#fff1df', size: 0.014, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
}

// ---- weapon ----

/** A compact carbine pointing down -Z, extruded from side profiles. */
function buildWeapon() {
  const weapon = new THREE.Group(), stock = new THREE.Group();
  weapon.add(stock);
  const metal = new THREE.MeshStandardMaterial({ color: '#4a4d53', metalness: 1, roughness: 0.34 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1f2125', metalness: 0.85, roughness: 0.42 });
  const grip = new THREE.MeshStandardMaterial({ color: '#0d0e10', metalness: 0.1, roughness: 0.68 });
  const steel = new THREE.MeshStandardMaterial({ color: '#a3a6ab', metalness: 1, roughness: 0.22 });
  const line = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  const lens = new THREE.MeshStandardMaterial({ color: '#7f9dc0', metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false });

  // Points are [forward, up]; thickness runs across the weapon.
  const slab = (points, thickness, mat, { bevel = 0.007, holes = [], to = weapon } = {}) => {
    const path = (pts) => pts.map(([x, y]) => new THREE.Vector2(x, y));
    const shape = new THREE.Shape(path(points));
    shape.holes = holes.map((h) => new THREE.Path(path(h)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: thickness - bevel * 2, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3 });
    g.translate(0, 0, -thickness / 2 + bevel).rotateY(Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    to.add(m);
    return m;
  };
  const tube = (r, len, forward, up, mat, side = 0) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 24).rotateX(Math.PI / 2), mat);
    m.position.set(side, up, -forward);
    weapon.add(m);
    return m;
  };
  const pin = (r, forward, up, half, mat) => { // round detail on both flanks
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, half * 2, 18).rotateZ(Math.PI / 2), mat);
    m.position.set(0, up, -forward);
    weapon.add(m);
  };

  // receiver
  slab([[-0.33, 0], [-0.33, 0.072], [-0.3, 0.1], [0.21, 0.1], [0.23, 0.092], [0.23, 0]], 0.066, metal, { bevel: 0.011 });
  slab([[-0.31, 0.012], [-0.29, -0.052], [0.1, -0.052], [0.125, 0.012]], 0.054, dark, { bevel: 0.009 });
  slab([[-0.07, 0.035], [-0.07, 0.074], [0.075, 0.074], [0.092, 0.05], [0.092, 0.035]], 0.0685, dark, { bevel: 0.002 }); // ejection port
  slab([[-0.045, 0.046], [-0.045, 0.063], [0.06, 0.063], [0.06, 0.046]], 0.07, steel, { bevel: 0.002 }); // bolt
  slab([[-0.33, 0.082], [-0.37, 0.088], [-0.37, 0.1], [-0.3, 0.1]], 0.036, dark, { bevel: 0.004 }); // charging handle
  for (const x of [-0.265, 0.1]) pin(0.008, x, -0.022, 0.0285, steel);
  pin(0.013, -0.2, -0.008, 0.031, grip);

  // handguard with vents
  const vents = [0.275, 0.335, 0.395, 0.455].map((x) => [[x, 0.036], [x + 0.036, 0.036], [x + 0.028, 0.06], [x - 0.008, 0.06]]);
  slab([[0.232, 0.006], [0.232, 0.094], [0.52, 0.09], [0.535, 0.076], [0.535, 0.024], [0.515, 0.006]], 0.056, dark, { bevel: 0.01, holes: vents });
  for (const side of [-1, 1]) { // a single thin light line in the player's colour
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.0016, 0.0035, 0.255), line);
    m.position.set(side * 0.0284, 0.0745, -0.383);
    weapon.add(m);
  }
  slab([[0.3, 0.006], [0.41, 0.006], [0.385, -0.04], [0.315, -0.03]], 0.034, grip, { bevel: 0.008 }); // hand stop

  // barrel and brake
  tube(0.013, 0.2, 0.6, 0.05, steel);
  tube(0.021, 0.085, 0.685, 0.05, dark);
  for (const x of [0.664, 0.686, 0.708]) tube(0.0222, 0.006, x, 0.05, grip);

  // top rail
  const teeth = [];
  for (let x = -0.29; x < 0.5; x += 0.022) teeth.push([x, 0.1], [x, 0.113], [x + 0.012, 0.113], [x + 0.012, 0.1]);
  slab([[-0.3, 0.092], ...teeth, [0.505, 0.092]], 0.026, dark, { bevel: 0.0015 });

  // magazine, grip, trigger
  slab([[-0.01, -0.045], [0.078, -0.045], [0.092, -0.13], [0.125, -0.225], [0.04, -0.25], [0.006, -0.14]], 0.036, grip, { bevel: 0.007 });
  for (const y of [-0.12, -0.15, -0.18]) slab([[0.02 - (y + 0.12) * 0.35, y], [0.085 - (y + 0.12) * 0.35, y + 0.012], [0.085 - (y + 0.12) * 0.35, y + 0.018], [0.02 - (y + 0.12) * 0.35, y + 0.006]], 0.0385, dark, { bevel: 0.0015 });
  slab([[-0.245, -0.045], [-0.165, -0.045], [-0.178, -0.09], [-0.212, -0.22], [-0.29, -0.205], [-0.262, -0.1]], 0.042, grip, { bevel: 0.012 });
  slab([[-0.17, -0.048], [-0.02, -0.048], [-0.03, -0.1], [-0.16, -0.1]], 0.012, dark, { bevel: 0.002, holes: [[[-0.158, -0.056], [-0.032, -0.056], [-0.039, -0.092], [-0.152, -0.092]]] });
  slab([[-0.115, -0.05], [-0.098, -0.05], [-0.094, -0.082], [-0.104, -0.086]], 0.008, steel, { bevel: 0.002 });

  // stock: only on show in the menus, it would sit inside your shoulder in play
  slab([[-0.33, 0.012], [-0.33, 0.07], [-0.43, 0.066], [-0.6, 0.076], [-0.62, 0.066], [-0.62, -0.1], [-0.59, -0.11], [-0.42, 0.0]], 0.038, dark,
    { bevel: 0.009, to: stock, holes: [[[-0.44, 0.012], [-0.47, 0.044], [-0.578, 0.05], [-0.578, -0.062]]] });
  slab([[-0.622, 0.074], [-0.638, 0.07], [-0.638, -0.104], [-0.622, -0.108]], 0.044, grip, { bevel: 0.006, to: stock });

  // sight: an open frame you look through when aiming
  slab([[-0.17, 0.108], [-0.17, 0.128], [-0.155, 0.138], [-0.065, 0.138], [-0.05, 0.128], [-0.05, 0.108]], 0.034, dark, { bevel: 0.004 });
  const ring = (w, h, r) => {
    const p = new THREE.Path();
    p.moveTo(-w + r, -h).lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r).lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h)
      .lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r).lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h);
    return p;
  };
  const frame = new THREE.Shape(ring(0.044, 0.04, 0.015).getPoints(8));
  frame.holes = [new THREE.Path(ring(0.037, 0.033, 0.011).getPoints(8))];
  const housing = new THREE.Mesh(new THREE.ExtrudeGeometry(frame, { depth: 0.05, bevelSize: 0.0015, bevelThickness: 0.0015, bevelSegments: 2 }), dark);
  housing.position.set(0, OPTIC_Y, 0.075);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.073, 0.065), lens);
  glass.position.set(0, OPTIC_Y, 0.09);
  weapon.add(housing, glass);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.05, -0.74);
  weapon.add(muzzle);
  return { weapon, stock, line, muzzle };
}

const SHELL = new THREE.CylinderGeometry(0.0055, 0.0055, 0.03, 10);
const SHELL_MAT = new THREE.MeshStandardMaterial({ color: '#c9a25e', metalness: 1, roughness: 0.25 });

// ---- supply case ----

const BIT = new THREE.BoxGeometry(0.07, 0.07, 0.07);
const CASE = {
  metal: new THREE.MeshStandardMaterial({ color: '#3a3d43', metalness: 0.95, roughness: 0.36 }),
  light: new THREE.MeshBasicMaterial({ color: AMMO, toneMapped: false }),
};
let caseParts = null;

function buildCase() {
  caseParts ??= makeCaseParts();
  const g = new THREE.Group();
  for (const [geometry, material] of caseParts) g.add(new THREE.Mesh(geometry, material));
  return g;
}

function makeCaseParts() {
  const s = new THREE.Shape([[-0.27, -0.13], [-0.23, -0.17], [0.23, -0.17], [0.27, -0.13], [0.27, 0.13], [0.23, 0.17], [-0.23, 0.17], [-0.27, 0.13]].map(([x, y]) => new THREE.Vector2(x, y)));
  const body = (depth) => new THREE.ExtrudeGeometry(s, { depth, bevelSize: 0.018, bevelThickness: 0.018, bevelSegments: 2 });
  const beam = new THREE.CylinderGeometry(0.1, 0.17, 1.9, 24, 1, true).translate(0, 1.1, 0);
  const icon = new THREE.MeshBasicMaterial({ map: roundsTexture(), transparent: true, toneMapped: false });
  const face = new THREE.PlaneGeometry(0.3, 0.2);
  return [
    [body(0.11).translate(0, 0, 0.03), CASE.metal], // two halves with light between
    [body(0.11).translate(0, 0, -0.14), CASE.metal],
    [new THREE.BoxGeometry(0.53, 0.32, 0.05), CASE.light],
    [face.clone().translate(0, 0, 0.161), icon],
    [face.clone().rotateY(Math.PI).translate(0, 0, -0.161), icon],
    [beam, new THREE.MeshBasicMaterial({ map: fadeTexture(), color: AMMO, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false })],
  ];
}

// ---- textures ----

function paint(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function roundsTexture() {
  return paint(192, 128, (x) => {
    x.fillStyle = '#fff3df';
    for (const i of [-1, 0, 1]) {
      const cx = 96 + i * 44;
      x.beginPath();
      x.moveTo(cx - 12, 104); x.lineTo(cx - 12, 56);
      x.quadraticCurveTo(cx - 11, 32, cx, 20);
      x.quadraticCurveTo(cx + 11, 32, cx + 12, 56);
      x.lineTo(cx + 12, 104);
      x.fill();
    }
  });
}
function fadeTexture() {
  return paint(4, 128, (x) => {
    const g = x.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,1)');
    x.fillStyle = g; x.fillRect(0, 0, 4, 128);
  });
}
function glowTexture() {
  return paint(32, 32, (x) => {
    const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  });
}
function flashTexture() {
  return paint(256, 256, (x) => {
    x.translate(128, 128);
    x.globalCompositeOperation = 'lighter';
    const glow = x.createRadialGradient(0, 0, 0, 0, 0, 120);
    glow.addColorStop(0, 'rgba(255,248,232,1)'); glow.addColorStop(0.16, 'rgba(255,205,130,.9)');
    glow.addColorStop(0.42, 'rgba(255,130,50,.28)'); glow.addColorStop(1, 'rgba(255,90,20,0)');
    x.fillStyle = glow; x.fillRect(-128, -128, 256, 256);
    for (const [angle, len, wide] of [[0.1, 124, 11], [1.3, 88, 8], [2.2, 118, 9], [3.4, 96, 10], [4.4, 122, 8], [5.4, 84, 9]]) {
      x.save(); x.rotate(angle);
      const g = x.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, 'rgba(255,240,210,1)'); g.addColorStop(1, 'rgba(255,140,60,0)');
      x.fillStyle = g;
      x.beginPath(); x.moveTo(0, -wide); x.quadraticCurveTo(len * 0.4, 0, len, 0); x.quadraticCurveTo(len * 0.4, 0, 0, wide); x.fill();
      x.restore();
    }
  });
}
