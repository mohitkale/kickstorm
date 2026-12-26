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
      if (run < 0.05) {
        // idle: subtle breathing / bouncing on toes
        const b = Math.sin(ph * 0.5) * 0.012;
        H.position.y += b;
        sp.rotation.x = 0.05;
        for (const l of this.legs) {
          l.hip.rotation.x = -0.12;
          l.knee.rotation.x = 0.24;
          l.ankle.rotation.x = -0.12;
        }
        for (const a of this.arms) {
          a.sh.rotation.x = 0.1;
          a.elbow.rotation.x = -0.5;
        }
      } else {
        const stride = lerp(0.45, 1.05, run);
        const sinp = Math.sin(ph);
        const cosp = Math.cos(ph);
        H.position.y += Math.abs(cosp) * 0.06 * run - 0.03 * run;
        H.rotation.y = sinp * 0.12 * run;
        sp.rotation.y = -sinp * 0.22 * run;
        sp.rotation.x = 0.08 + run * 0.22 + (s.lean || 0);
        this.head.rotation.x = -run * 0.18;
        ll.hip.rotation.x = -sinp * stride;
        rl.hip.rotation.x = sinp * stride;
        ll.knee.rotation.x = Math.max(0, Math.sin(ph - 1.4)) * 1.6 * stride + 0.1;
        rl.knee.rotation.x = Math.max(0, Math.sin(ph + Math.PI - 1.4)) * 1.6 * stride + 0.1;
        ll.ankle.rotation.x = -0.2 + Math.sin(ph) * 0.3;
        rl.ankle.rotation.x = -0.2 - Math.sin(ph) * 0.3;
        la.sh.rotation.x = sinp * stride * 0.9;
        ra.sh.rotation.x = -sinp * stride * 0.9;
        la.elbow.rotation.x = -0.6 - run * 0.8;
        ra.elbow.rotation.x = -0.6 - run * 0.8;
      }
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
      this.body.rotation.x = 1.4 * down;
      this.body.position.y = -0.7 * down;
      la.sh.rotation.x = -1.2 * down;
      ra.sh.rotation.x = -1.2 * down;
      ll.knee.rotation.x = 0.8 * down;
    } else if (s.state === 'dive') {
      // keeper dive: s.dive = -1 left, +1 right (in keeper's local x), s.variant = height 0..1
      const t = clamp(s.t, 0, 1);
      const up = Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5);
      const land = t > 0.7 ? (t - 0.7) / 0.3 : 0;
      const d = s.dive;
      const hgt = s.variant || 0.3;
      this.body.rotation.z = -d * lerp(1.3, 1.45, hgt) * up;
      this.body.position.x = d * 0.3 * up;
      this.body.position.y = (hgt * 0.9 * Math.sin(t * Math.PI) - land * 0.5) * up - 0.25 * up;
      for (const a of this.arms) {
        a.sh.rotation.x = 0;
        a.sh.rotation.z = a.side * 0.1 - d * 2.6 * up;
        a.elbow.rotation.x = -0.1;
      }
      ll.hip.rotation.z = -0.3 * up;
      rl.hip.rotation.z = 0.3 * up;
      ll.knee.rotation.x = 0.6 * up;
    } else if (s.state === 'keeperReady') {
      H.position.y -= 0.1;
      sp.rotation.x = 0.3;
      for (const l of this.legs) {
        l.hip.rotation.x = -0.45;
        l.hip.rotation.z = l.side * 0.18;
        l.knee.rotation.x = 0.75;
        l.ankle.rotation.x = -0.3;
      }
      for (const a of this.arms) {
        a.sh.rotation.x = -0.7;
        a.sh.rotation.z = a.side * 0.55;
        a.elbow.rotation.x = -0.6;
      }
      H.position.y += Math.sin(ph * 2) * 0.02;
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

  _celebrate(s) {
    const t = s.t;
    const v = s.variant || 0;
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
      this.body.position.y = j * 0.45;
      ra.sh.rotation.x = -2.9;
      ra.elbow.rotation.x = -0.4 - j * 0.6;
      la.sh.rotation.z = -0.5;
      for (const l of this.legs) l.knee.rotation.x = 0.8 * j;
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
      ll.hip.rotation.x = -Math.sin(ph) * 0.9;
      rl.hip.rotation.x = Math.sin(ph) * 0.9;
      ll.knee.rotation.x = Math.max(0, Math.sin(ph - 1.4)) * 1.4;
      rl.knee.rotation.x = Math.max(0, Math.sin(ph + Math.PI - 1.4)) * 1.4;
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
      for (const l of this.legs) l.knee.rotation.x = 0.3 * j;
    }
  }
}
