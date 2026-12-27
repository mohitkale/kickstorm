import * as THREE from 'three';
import { clamp, lerp } from '../core/util.js';

// Shared geometries so 14 players cost little memory.
const G = {
  torso: new THREE.CapsuleGeometry(0.17, 0.3, 4, 10),
  shorts: new THREE.CylinderGeometry(0.19, 0.2, 0.22, 10),
  head: new THREE.SphereGeometry(0.118, 14, 10),
  hair: new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
  neck: new THREE.CylinderGeometry(0.055, 0.06, 0.1, 8),
  upperArm: new THREE.CapsuleGeometry(0.058, 0.2, 3, 8),
  foreArm: new THREE.CapsuleGeometry(0.048, 0.2, 3, 8),
  hand: new THREE.SphereGeometry(0.05, 8, 6),
  thigh: new THREE.CapsuleGeometry(0.083, 0.3, 3, 8),
  shin: new THREE.CapsuleGeometry(0.066, 0.3, 3, 8),
  boot: new THREE.BoxGeometry(0.1, 0.075, 0.25),
  glove: new THREE.SphereGeometry(0.07, 8, 6),
  shadow: new THREE.CircleGeometry(0.55, 20),
  eye: new THREE.SphereGeometry(0.016, 6, 4),
};
// pivot each limb at its top joint
G.upperArm.translate(0, -0.15, 0);
G.foreArm.translate(0, -0.14, 0);
G.thigh.translate(0, -0.2, 0);
G.shin.translate(0, -0.2, 0);
G.boot.translate(0, -0.03, 0.05);

const shadowTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });

const SKIN = ['#f1c7a5', '#e0a884', '#c68863', '#9c6644', '#7a4a2c', '#5a3520'];
const HAIR = ['#151010', '#2b1a10', '#4a2c14', '#a06a2c', '#d8b26a', '#0d0d0d', '#6b3a1e'];

function numberTexture(num, color, bg) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = color;
  g.font = '900 92px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(num), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Material cache per colour so the GPU sees few distinct materials.
const matCache = new Map();
function mat(color, rough = 0.7) {
  const k = color + rough;
  if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.02 }));
  return matCache.get(k);
}

export class PlayerModel {
  constructor({ kit, kit2, shorts, socks, number, isKeeper, skinIndex, hairIndex, height = 1 }) {
    this.root = new THREE.Group();
    const body = new THREE.Group(); // scaled for height variety
    body.scale.setScalar(height);
    this.root.add(body);
    this.body = body;

    const skin = mat(SKIN[skinIndex % SKIN.length], 0.6);
    const hair = mat(HAIR[hairIndex % HAIR.length], 0.9);
    const jersey = mat(kit, 0.62);
    const trim = mat(kit2, 0.6);
    const shortsM = mat(shorts, 0.7);
    const sockM = mat(socks, 0.8);
    const bootM = mat(isKeeper ? '#111111' : ['#111111', '#ff2d55', '#f5f5f5', '#00e5ff', '#ffd60a'][number % 5], 0.35);

    const hips = new THREE.Group();
    hips.position.y = 0.98;
    body.add(hips);
    this.hips = hips;

    const sh = new THREE.Mesh(G.shorts, shortsM);
    sh.position.y = -0.04;
    hips.add(sh);

    const spine = new THREE.Group();
    spine.position.y = 0.05;
    hips.add(spine);
    this.spine = spine;
    const torso = new THREE.Mesh(G.torso, jersey);
    torso.scale.set(1.22, 1, 0.78);
    torso.position.y = 0.26;
    spine.add(torso);
    // collar trim
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 6, 12), trim);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.53;
    spine.add(collar);
    // number on the back
    const numPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.22),
      new THREE.MeshStandardMaterial({ map: numberTexture(number, kit2, kit), roughness: 0.7 }),
    );
    numPlane.position.set(0, 0.3, -0.137);
    numPlane.rotation.y = Math.PI;
    spine.add(numPlane);

    const neck = new THREE.Mesh(G.neck, skin);
    neck.position.y = 0.58;
    spine.add(neck);
    const headG = new THREE.Group();
    headG.position.y = 0.7;
    spine.add(headG);
    this.head = headG;
    const head = new THREE.Mesh(G.head, skin);
    head.scale.set(0.92, 1.05, 1);
    headG.add(head);
    const hairM = new THREE.Mesh(G.hair, hair);
    hairM.position.y = 0.012;
    hairM.rotation.x = -0.25;
    headG.add(hairM);
    const eyeM = mat('#111111', 0.3);
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(G.eye, eyeM);
      e.position.set(s * 0.038, 0.015, 0.105);
      headG.add(e);
    }

    const sleeve = isKeeper ? jersey : jersey;
    this.arms = [];
    for (const s of [-1, 1]) {
      const sh = new THREE.Group();
      sh.position.set(s * 0.235, 0.47, 0);
      spine.add(sh);
      const ua = new THREE.Mesh(G.upperArm, sleeve);
      sh.add(ua);
      const elbow = new THREE.Group();
      elbow.position.y = -0.3;
      sh.add(elbow);
      const fa = new THREE.Mesh(G.foreArm, isKeeper ? jersey : skin);
      elbow.add(fa);
      const hand = new THREE.Mesh(isKeeper ? G.glove : G.hand, isKeeper ? mat('#f2f2f2', 0.5) : skin);
      hand.position.y = -0.3;
      elbow.add(hand);
      this.arms.push({ sh, elbow, side: s });
    }

    this.legs = [];
    for (const s of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(s * 0.1, -0.07, 0);
      hips.add(hip);
      const th = new THREE.Mesh(G.thigh, skin);
      hip.add(th);
      const knee = new THREE.Group();
      knee.position.y = -0.42;
      hip.add(knee);
      const shin = new THREE.Mesh(G.shin, sockM);
      knee.add(shin);
      const ankle = new THREE.Group();
      ankle.position.y = -0.44;
      knee.add(ankle);
      const boot = new THREE.Mesh(G.boot, bootM);
      ankle.add(boot);
      this.legs.push({ hip, knee, ankle, side: s });
    }

    const shadow = new THREE.Mesh(G.shadow, shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.015;
    this.root.add(shadow);
    this.shadow = shadow;
  }

  // Procedural pose. s = { state, t, phase, speed, lean, dive, side, variant }
  pose(s) {
    const H = this.hips;
    const sp = this.spine;
    const [la, ra] = this.arms;
    const [ll, rl] = this.legs;
    // reset
    H.position.set(0, 0.98, 0);
    H.rotation.set(0, 0, 0);
    sp.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);
    for (const a of this.arms) {
      a.sh.rotation.set(0, 0, a.side * 0.12);
      a.elbow.rotation.set(-0.3, 0, 0);
    }
    for (const l of this.legs) {
      l.hip.rotation.set(0, 0, 0);
      l.knee.rotation.set(0, 0, 0);
      l.ankle.rotation.set(0, 0, 0);
    }

    const run = clamp(s.speed / 8.2, 0, 1);
    const ph = s.phase;

    if (s.state === 'run' || s.state === 'idle' || s.state === 'dribble') {
      PlayerModel.prototype._locomotion.call(this, s, run, ph);
    } else if (s.state === 'kick') {
      // t: 0..1 over the kick. wind-up then strike with the right leg.
      const t = s.t;
      const k = s.side || 1; // kicking leg: 1 right, -1 left
      const leg = k > 0 ? rl : ll;
      const plant = k > 0 ? ll : rl;
      const wind = t < 0.4 ? t / 0.4 : 1;
      const strike = t < 0.4 ? 0 : Math.min(1, (t - 0.4) / 0.3);
      const follow = t > 0.7 ? (t - 0.7) / 0.3 : 0;
      const power = s.variant || 1;
      leg.hip.rotation.x = lerp(0.9 * wind * power, -1.5 * power, strike) + follow * 0.3;
      leg.knee.rotation.x = lerp(1.7 * wind, 0.15, strike);
      leg.ankle.rotation.x = 0.4;
      plant.hip.rotation.x = -0.25;
      plant.knee.rotation.x = 0.35;
      sp.rotation.x = lerp(-0.15 * wind, 0.35, strike);
      sp.rotation.y = k * lerp(0.3 * wind, -0.35, strike);
      H.position.y -= 0.05 * strike;
      la.sh.rotation.z = -0.9 * (k > 0 ? 1 : 0.4);
      ra.sh.rotation.z = 0.9 * (k > 0 ? 0.4 : 1);
      la.sh.rotation.x = -0.4 * strike;
      ra.sh.rotation.x = 0.5 * strike;
    } else if (s.state === 'slide') {
      const t = clamp(s.t, 0, 1);
      const down = Math.min(1, t * 4);
      this.body.rotation.x = -1.15 * down;
      this.body.position.y = -0.55 * down;
      this.body.position.z = 0.25 * down;
      ll.hip.rotation.x = -1.2 * down;
      ll.knee.rotation.x = 0.1;
      rl.hip.rotation.x = -0.6 * down;
      rl.knee.rotation.x = 1.2 * down;
      la.sh.rotation.x = 1.6 * down;
      ra.sh.rotation.z = 1.2 * down;
      sp.rotation.x = 0.5 * down;
      this.head.rotation.x = 0.6 * down;
    } else if (s.state === 'fallen') {
      const t = clamp(s.t, 0, 1);
      const down = t < 0.25 ? t / 0.25 : t > 0.75 ? (1 - t) / 0.25 : 1;
      // tumble forward onto the turf: the body pivots at the feet, so lift it by its own
      // thickness to lie on top of the grass instead of sinking through it
      this.body.rotation.x = 1.38 * down;
      this.body.position.y = 0.13 * down;
      sp.rotation.x = -0.25 * down;
      this.head.rotation.x = -0.45 * down;
      la.sh.rotation.x = -1.5 * down;
      ra.sh.rotation.x = -1.1 * down;
      la.elbow.rotation.x = -0.9 * down;
      ra.elbow.rotation.x = -1.2 * down;
      ll.knee.rotation.x = 0.7 * down;
      rl.knee.rotation.x = 0.25 * down;
    } else if (s.state === 'dive') {
      // keeper dive: s.dive = -1 left, +1 right (in keeper's local x), s.variant = height 0..1
      const t = clamp(s.t, 0, 1);
      const up = Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5);
      const land = t > 0.7 ? (t - 0.7) / 0.3 : 0;
      const d = s.dive;
      const hgt = s.variant || 0.3;
      this.body.rotation.z = -d * lerp(1.3, 1.45, hgt) * up;
      this.body.position.x = d * 0.3 * up;
      // rise with the dive height, then land lying on the grass (never below it)
      this.body.position.y = (hgt * 0.9 * Math.sin(t * Math.PI) * (1 - land * 0.6) - 0.1 - 0.12 * (1 - land)) * up;
      for (const a of this.arms) {
        a.sh.rotation.x = 0;
        a.sh.rotation.z = a.side * 0.1 - d * 2.6 * up;
        a.elbow.rotation.x = -0.1;
      }
      ll.hip.rotation.z = -0.3 * up;
      rl.hip.rotation.z = 0.3 * up;
      ll.knee.rotation.x = 0.6 * up;
    } else if (s.state === 'keeperReady') {
      H.position.y -= 0.16;
      sp.rotation.x = 0.36;
      for (const l of this.legs) {
        l.hip.rotation.x = -0.6;
        l.hip.rotation.z = l.side * 0.18;
        l.knee.rotation.x = 1.0;
        l.ankle.rotation.x = -0.4;
      }
      for (const a of this.arms) {
        a.sh.rotation.x = -0.7;
        a.sh.rotation.z = a.side * 0.55;
        a.elbow.rotation.x = -0.6;
      }
      H.position.y += Math.sin(ph * 2) * 0.02;
      // shuffling across the goal: small side steps, feet never cross
      if ((s.speed || 0) > 0.5) {
        const lead = Math.sign(s.lat || 1);
        const sh = Math.sin(ph * 2);
        for (const l of this.legs) {
          const open = Math.max(0, l.side === lead ? sh : -sh);
          l.hip.rotation.z = l.side * (0.18 + open * 0.2);
          l.knee.rotation.x = 1.0 + open * 0.25;
        }
      }
    } else if (s.state === 'catch') {
      sp.rotation.x = 0.45;
      H.position.y -= 0.12;
      for (const a of this.arms) {
        a.sh.rotation.x = -1.2;
        a.sh.rotation.z = a.side * 0.15;
        a.elbow.rotation.x = -1.2;
      }
      for (const l of this.legs) {
        l.hip.rotation.x = -0.4;
        l.knee.rotation.x = 0.7;
      }
    } else if (s.state === 'header') {
      const t = clamp(s.t, 0, 1);
      const j = Math.sin(t * Math.PI);
      this.body.position.y = j * 0.55;
      sp.rotation.x = lerp(-0.4, 0.5, t);
      this.head.rotation.x = lerp(-0.3, 0.4, t);
      for (const a of this.arms) {
        a.sh.rotation.x = -0.6;
        a.sh.rotation.z = a.side * 0.8;
      }
      for (const l of this.legs) l.knee.rotation.x = 0.9 * j;
    } else if (s.state === 'skill') {
      // roulette spin / step-over. handled mostly by root rotation; legs do a quick shuffle.
      const t = clamp(s.t, 0, 1);
      const sw = Math.sin(t * Math.PI * 4);
      ll.hip.rotation.x = sw * 0.5;
      rl.hip.rotation.x = -sw * 0.5;
      ll.knee.rotation.x = 0.5;
      rl.knee.rotation.x = 0.5;
      ll.hip.rotation.z = -Math.max(0, sw) * 0.5;
      rl.hip.rotation.z = Math.max(0, -sw) * 0.5;
      sp.rotation.x = 0.25;
      for (const a of this.arms) a.sh.rotation.z = a.side * 0.7;
      H.position.y -= 0.06;
    } else if (s.state === 'celebrate') {
      this._celebrate(s);
    } else if (s.state === 'dejected') {
      sp.rotation.x = 0.5;
      this.head.rotation.x = 0.5;
      for (const a of this.arms) {
        a.sh.rotation.x = -1.6;
        a.sh.rotation.z = a.side * 0.4;
        a.elbow.rotation.x = -1.8;
      }
      for (const l of this.legs) {
        l.hip.rotation.x = -0.15;
        l.knee.rotation.x = 0.3;
      }
    }
  }

  // Locomotion from real gait curves (sagittal joint angles over one stride), blended from
  // walk to jog to sprint. One stride (left foot strike to left foot strike) = 2*PI of phase.
  _locomotion(s, run, ph) {
    const H = this.hips;
    const sp = this.spine;
    const [la, ra] = this.arms;
    const [ll, rl] = this.legs;
    const v = s.speed;
    const carrying = s.carrying;
    if (v < 0.35) {
      // standing: knees soft, weight drifting from foot to foot, breathing, small looks around
      const t = ph;
      const shift = Math.sin(t * 0.31) * 0.5 + Math.sin(t * 0.13) * 0.5;
      const breathe = Math.sin(t * 0.9);
      H.position.y += -0.05 + breathe * 0.006 + Math.max(0, Math.sin(t * 2.2)) * 0.008;
      H.position.x = shift * 0.035;
      H.rotation.z = -shift * 0.04;
      H.rotation.y = Math.sin(t * 0.17) * 0.06;
      sp.rotation.x = 0.13 + breathe * 0.015;
      sp.rotation.z = shift * 0.03;
      this.head.rotation.y = Math.sin(t * 0.23) * 0.35 + Math.sin(t * 0.07) * 0.2;
      this.head.rotation.x = -0.05 + (carrying ? 0.3 : 0);
      for (const l of this.legs) {
        const load = 0.5 + l.side * shift * 0.5; // 1 = carrying the weight
        // athletic ready stance: knees bent, weight on the balls of the feet
        l.hip.rotation.x = -0.3 - (1 - load) * 0.1;
        l.hip.rotation.z = l.side * 0.07;
        l.knee.rotation.x = 0.46 + (1 - load) * 0.22;
        l.ankle.rotation.x = -0.16 - (1 - load) * 0.12;
      }
      for (const a of this.arms) {
        a.sh.rotation.x = -0.12 + breathe * 0.02;
        a.sh.rotation.z = a.side * 0.2;
        a.elbow.rotation.x = -0.75;
      }
      return;
    }
    const D = Math.PI / 180;
    const u = (((ph / (Math.PI * 2)) % 1) + 1) % 1;
    const w = smooth(clamp((v - 1.9) / 1.4, 0, 1)); // 0 walk, 1 run
    const r = clamp((v - 3.2) / 4.8, 0, 1); // jog -> sprint
    const stride = carrying ? 0.86 : 1;
    const legAt = (q) => {
      const hip = lerp(sample(WALK_HIP, q), sample(RUN_HIP, q) * lerp(0.72, 1.12, r), w) * stride;
      const knee = lerp(sample(WALK_KNEE, q), sample(RUN_KNEE, q) * lerp(0.72, 1.08, r), w);
      const ank = lerp(sample(WALK_ANK, q), sample(RUN_ANK, q), w);
      return [hip * D, knee * D, ank * D];
    };
    const L = legAt(u);
    const R = legAt((u + 0.5) % 1);
    ll.hip.rotation.x = -L[0];
    ll.knee.rotation.x = L[1];
    ll.ankle.rotation.x = L[2];
    rl.hip.rotation.x = -R[0];
    rl.knee.rotation.x = R[1];
    rl.ankle.rotation.x = R[2];
    // legs swing slightly inward under the body when running
    ll.hip.rotation.z = -0.035 * w;
    rl.hip.rotation.z = 0.035 * w;
    // moving sideways: shuffle steps (legs open and close) instead of running forwards
    const f = s.fwd ?? 1;
    const side = smooth(clamp((0.75 - Math.abs(f)) / 0.45, 0, 1));
    if (side > 0) {
      const lead = Math.sign(s.lat || 1);
      const sh = Math.sin(ph * 2);
      for (const l of this.legs) {
        l.hip.rotation.x *= 1 - side * 0.85;
        l.knee.rotation.x = lerp(l.knee.rotation.x, 0.32 + Math.max(0, l.side === lead ? sh : -sh) * 0.35, side);
        l.ankle.rotation.x *= 1 - side;
        l.hip.rotation.z += side * l.side * (0.08 + Math.max(0, l.side === lead ? sh : -sh) * 0.22);
      }
    }
    // moving backwards: shorter steps (the phase already runs in reverse)
    if (f < -0.25) {
      for (const l of this.legs) {
        l.hip.rotation.x *= 0.62;
        l.knee.rotation.x *= 0.75;
      }
    }

    // pelvis: low at mid-stance, high in flight; turns with the swinging leg; drops on the swing side
    const bobAmp = lerp(0.018, lerp(0.032, 0.045, r), w);
    H.position.y += -Math.cos((u - 0.18) * Math.PI * 4) * bobAmp - lerp(0.01, 0.05 + r * 0.03, w);
    const swingL = Math.sin(u * Math.PI * 2);
    H.rotation.y = swingL * lerp(0.07, 0.12, w);
    H.rotation.z = Math.sin((u - 0.1) * Math.PI * 4) * 0.035;
    H.position.x = Math.sin((u + 0.25) * Math.PI * 2) * lerp(0.025, 0.012, w);
    // trunk leans forward with speed and acceleration, counter-rotates against the pelvis
    sp.rotation.x = lerp(0.03, 0.16 + r * 0.2, w) * (f < -0.25 ? 0.2 : 1) + (s.lean || 0) + (carrying ? 0.06 : 0);
    sp.rotation.y = -swingL * lerp(0.1, 0.2 + r * 0.06, w);
    sp.rotation.z = -H.rotation.z * 0.6;
    // head stays level and looks where it is going (down at the ball when dribbling)
    this.head.rotation.y = -(H.rotation.y + sp.rotation.y) * 0.85;
    this.head.rotation.x = -sp.rotation.x * 0.7 + (carrying ? 0.32 : 0.02);
    // lean into turns with the whole body
    this.body.rotation.z = -(s.bank || 0);

    // arms swing against the legs; elbows bend more as the pace rises
    const armSwing = lerp(0.32, lerp(0.75, 1.15, r), w);
    const elbow = lerp(0.3, lerp(1.2, 1.55, r), w);
    for (const a of this.arms) {
      // each arm moves with the opposite leg: forward as that thigh comes through
      const opp = a.side > 0 ? L[0] : R[0];
      const fwd = clamp((opp / D - lerp(8, 16, w)) / lerp(18, 30, w), -1.2, 1.2);
      a.sh.rotation.x = -fwd * armSwing * 0.62 + lerp(0.04, 0.16, w);
      a.sh.rotation.z = a.side * lerp(0.12, carrying ? 0.34 : 0.2, w);
      a.elbow.rotation.x = -(elbow + Math.max(0, fwd) * 0.3 * w);
    }
  }

  _celebrate(s) {
    const t = s.t;
    const v = s.variant || 0;
    // running while celebrating: real running legs, celebration arms on top
    const moving = (s.speed || 0) > 0.8 && v !== 0;
    if (moving) PlayerModel.prototype._locomotion.call(this, { ...s, carrying: false }, clamp(s.speed / 8.2, 0, 1), s.phase);
    const sp = this.spine;
    const [la, ra] = this.arms;
    const [ll, rl] = this.legs;
    if (v === 0) {
      // knee slide with arms wide
      const k = Math.min(1, t * 2);
      this.body.position.y = -0.42 * k;
      for (const l of this.legs) {
        l.hip.rotation.x = 0.15;
        l.knee.rotation.x = 1.75 * k;
        l.ankle.rotation.x = 0.6;
      }
      sp.rotation.x = -0.35 * k;
      this.head.rotation.x = -0.5 * k;
      for (const a of this.arms) {
        a.sh.rotation.z = a.side * (1.3 + Math.sin(t * 9) * 0.15) * k;
        a.sh.rotation.x = -0.5;
        a.elbow.rotation.x = -0.2;
      }
    } else if (v === 1) {
      // jumping fist pump
      const j = Math.abs(Math.sin(t * 6));
      this.body.position.y = moving ? 0 : j * 0.45; // jump on the spot, but keep the feet down when running
      ra.sh.rotation.x = -2.9;
      ra.elbow.rotation.x = -0.4 - j * 0.6;
      la.sh.rotation.z = -0.5;
      if (!moving) for (const l of this.legs) l.knee.rotation.x = 0.8 * j;
      sp.rotation.x = -0.15;
    } else if (v === 2) {
      // airplane run: arms out, body banking
      const ph = s.phase;
      const bank = Math.sin(t * 2.5) * 0.35;
      this.body.rotation.z = bank;
      for (const a of this.arms) {
        a.sh.rotation.z = a.side * 1.5;
        a.elbow.rotation.x = 0;
      }
      if (!moving) for (const l of this.legs) l.knee.rotation.x = 0.15;
      sp.rotation.x = 0.2;
    } else {
      // both arms up, cupping ear to the crowd
      const j = Math.max(0, Math.sin(t * 5));
      this.body.position.y = j * 0.2;
      la.sh.rotation.x = -2.8;
      la.sh.rotation.z = -0.3;
      ra.sh.rotation.z = 2.3;
      ra.elbow.rotation.z = 0;
      ra.elbow.rotation.x = -2.0;
      this.head.rotation.z = 0.3;
      sp.rotation.x = -0.2;
      if (!moving) for (const l of this.legs) l.knee.rotation.x = 0.3 * j;
    }
  }
}

// Joint angles in degrees through one stride, starting at this leg's foot strike.
// Hip: + flexion (thigh forward). Knee: + flexion. Ankle: + toes up.
// Shapes follow published walking and running gait curves.
const WALK_HIP = [24, 20, 12, 3, -6, -11, -4, 12, 23, 27, 24];
const WALK_KNEE = [4, 14, 12, 6, 6, 18, 42, 60, 42, 12, 4];
const WALK_ANK = [0, -4, 4, 9, 6, -10, -14, 0, 2, 1, 0];
const RUN_HIP = [32, 26, 12, -2, -12, -6, 14, 34, 46, 42, 32];
const RUN_KNEE = [22, 36, 40, 26, 16, 48, 88, 112, 84, 36, 22];
const RUN_ANK = [2, 14, 18, 4, -22, -16, -4, 6, 6, 2, 2];

// smooth periodic sample of an 11-point table (last point = first) with Catmull-Rom
function sample(tab, u) {
  const n = tab.length - 1;
  const x = u * n;
  const i = Math.floor(x);
  const f = x - i;
  const p0 = tab[(i - 1 + n) % n];
  const p1 = tab[i % n];
  const p2 = tab[(i + 1) % n];
  const p3 = tab[(i + 2) % n];
  return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
}
function smooth(x) {
  return x * x * (3 - 2 * x);
}
