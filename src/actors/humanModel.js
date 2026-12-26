import * as THREE from 'three';
import { PlayerModel } from './playerModel.js';

// Realistic footballer body: a skinned mesh built offline from the CC0 MakeHuman base mesh
// (see tools/human/build_human.py). One geometry is shared by every player; each player
// gets its own skeleton and a material with its kit, skin and hair colours.

const assets = {};

export async function loadHumanAssets(lod) {
  const res = await fetch(new URL(`models/footballer-${lod}.bin`, document.baseURI));
  if (!res.ok) throw new Error('model ' + res.status);
  const buf = await res.arrayBuffer();
  parse(buf);
  return assets;
}

export function humanReady() {
  return !!assets.geometry;
}

function parse(buf) {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'KSH2') throw new Error('bad model');
  const jl = dv.getUint32(4, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl)).trim());
  let o = 8 + jl;
  const nv = meta.vertices;
  const pos = new Float32Array(buf.slice(o, o + nv * 12));
  o += nv * 12;
  const si = new Uint8Array(buf.slice(o, o + nv * 4));
  o += nv * 4;
  const sw = new Uint8Array(buf.slice(o, o + nv * 4));
  o += nv * 4;
  const mk = new Uint8Array(buf.slice(o, o + nv * 8));
  o += nv * 8;
  const mA = new Uint8Array(nv * 4);
  const mB = new Uint8Array(nv * 4);
  for (let i = 0; i < nv; i++)
    for (let c = 0; c < 4; c++) {
      mA[i * 4 + c] = mk[i * 8 + c];
      mB[i * 4 + c] = mk[i * 8 + 4 + c];
    }
  const nt = meta.triangles;
  const idx = nv < 65535 ? new Uint16Array(buf.slice(o, o + nt * 6)) : new Uint32Array(buf.slice(o, o + nt * 12));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Uint16Array.from(si), 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(Float32Array.from(sw, (v) => v / 255), 4));
  g.setAttribute('aMaskA', new THREE.BufferAttribute(mA, 4, true));
  g.setAttribute('aMaskB', new THREE.BufferAttribute(mB, 4, true));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.boundingSphere.radius *= 1.6; // poses reach beyond the rest pose
  assets.geometry = g;
  assets.meta = meta;
  assets.boneByName = Object.fromEntries(meta.bones.map((b, i) => [b.name, i]));
}

// Kit patterns: 0 plain, 1 vertical stripes, 2 hoops, 3 sash, 4 half-and-half
const vertexHead = `
attribute vec4 aMaskA;
attribute vec4 aMaskB;
varying vec4 vMaskA;
varying vec4 vMaskB;
varying vec3 vRest;
`;
const fragmentHead = `
varying vec4 vMaskA;
varying vec4 vMaskB;
varying vec3 vRest;
uniform vec3 uSkin, uKit, uKit2, uShorts, uSocks, uBoots, uHair;
uniform float uPattern;
uniform sampler2D uNumber;
uniform vec4 uNumberBox;
float hashK(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
vec3 kitColor(vec3 p) {
  vec3 c = uKit;
  if (uPattern > 0.5 && uPattern < 1.5) c = mix(uKit, uKit2, step(0.5, fract(p.x * 9.0 + 0.25)));
  else if (uPattern > 1.5 && uPattern < 2.5) c = mix(uKit, uKit2, step(0.5, fract(p.y * 7.0)));
  else if (uPattern > 2.5 && uPattern < 3.5) c = mix(uKit, uKit2, step(abs(p.x * 1.2 - (p.y - 1.25)) , 0.07) * step(0.0, p.z));
  else if (uPattern > 3.5) c = mix(uKit, uKit2, step(0.0, p.x));
  return c;
}
`;

const matCache = new Map();

export function makeKitMaterial(look) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.0 });
  const meta = assets.meta;
  const chestY = meta.bones[assets.boneByName.chest].head[1];
  const u = {
    uSkin: { value: new THREE.Color(look.skin) },
    uKit: { value: new THREE.Color(look.kit) },
    uKit2: { value: new THREE.Color(look.kit2) },
    uShorts: { value: new THREE.Color(look.shorts) },
    uSocks: { value: new THREE.Color(look.socks) },
    uBoots: { value: new THREE.Color(look.boots) },
    uHair: { value: new THREE.Color(look.hair) },
    uPattern: { value: look.pattern || 0 },
    uNumber: { value: look.numberTex },
    uNumberBox: { value: new THREE.Vector4(-0.1, chestY + 0.03, 0.2, 0.2) },
  };
  m.userData.uniforms = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = vertexHead + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vMaskA = aMaskA; vMaskB = aMaskB; vRest = position;');
    sh.fragmentShader =
      fragmentHead +
      sh.fragmentShader
        .replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );',
          `float weave = 0.965 + 0.035 * hashK(floor(vRest * 600.0));
          vec3 jersey = kitColor(vRest) * weave;
          if (vRest.z < 0.0) {
            vec2 nuv = (vRest.xy - uNumberBox.xy) / uNumberBox.zw;
            if (nuv.x > 0.0 && nuv.x < 1.0 && nuv.y > 0.0 && nuv.y < 1.0) {
              vec4 nt = texture2D(uNumber, vec2(1.0 - nuv.x, nuv.y));
              jersey = mix(jersey, uKit2 == uKit ? vec3(1.0) : uKit2, nt.a);
            }
          }
          vec3 socks = mix(uSocks, uKit2, step(0.42, vRest.y) * step(vRest.y, 0.46)) * weave;
          vec3 hair = uHair * (0.85 + 0.3 * hashK(floor(vRest * 900.0)));
          vec4 a = vMaskA; vec4 b = vMaskB;
          float sumM = clamp(a.x + a.y + a.z + a.w + b.x + b.y + b.z + b.w, 0.0, 1.0);
          float norm = max(1.0, a.x + a.y + a.z + a.w + b.x + b.y + b.z + b.w);
          vec3 base = (jersey * a.x + uShorts * weave * a.y + socks * a.z + uBoots * a.w + hair * b.x + uKit2 * b.y + vec3(0.92, 0.9, 0.86) * b.z + vec3(0.12, 0.07, 0.04) * b.w) / norm;
          base = mix(uSkin, base, sumM);
          float rough = mix(0.52, (0.78 * a.x + 0.8 * a.y + 0.85 * a.z + 0.32 * a.w + 0.9 * b.x + 0.75 * b.y + 0.15 * b.z + 0.1 * b.w) / norm, sumM);
          vec4 diffuseColor = vec4( base, opacity );`,
        )
        .replace('float roughnessFactor = roughness;', 'float roughnessFactor = rough;');
  };
  m.customProgramCacheKey = () => 'kickstorm-kit';
  return m;
}

function numberTexture(num) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = '#fff';
  g.font = '900 104px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(num), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.flipY = true;
  return t;
}

const tq = new THREE.Quaternion();
const tq2 = new THREE.Quaternion();
const ident = new THREE.Quaternion();
const down = new THREE.Vector3(0, -1, 0);

// Drop-in replacement for PlayerModel: same driver objects and pose() logic, rendered as a skinned human.
export class HumanModel {
  constructor(opts) {
    const { kit, kit2, shorts, socks, number, isKeeper, skinIndex, hairIndex, height = 1, pattern = 0, boots } = opts;
    const meta = assets.meta;
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.root.add(this.body);
    const s = (1.8 / meta.height) * height;
    this.scaleGroup = new THREE.Group();
    this.scaleGroup.scale.setScalar(s);
    this.body.add(this.scaleGroup);

    // skeleton
    const bones = meta.bones.map((b) => {
      const bone = new THREE.Bone();
      bone.name = b.name;
      return bone;
    });
    meta.bones.forEach((b, i) => {
      const p = b.parent ? meta.bones[assets.boneByName[b.parent]].head : [0, 0, 0];
      bones[i].position.set(b.head[0] - p[0], b.head[1] - p[1], b.head[2] - p[2]);
      if (b.parent) bones[assets.boneByName[b.parent]].add(bones[i]);
    });
    this.bones = Object.fromEntries(bones.map((b) => [b.name, b]));
    this.rest = Object.fromEntries(bones.map((b) => [b.name, b.position.clone()]));

    const look = {
      skin: SKIN[skinIndex % SKIN.length],
      hair: HAIR[hairIndex % HAIR.length],
      kit,
      kit2,
      shorts,
      socks,
      boots: boots || (isKeeper ? '#111111' : BOOTS[number % BOOTS.length]),
      pattern,
      numberTex: numberTexture(number),
    };
    this.material = makeKitMaterial(look);
    const mesh = new THREE.SkinnedMesh(assets.geometry, this.material);
    mesh.add(bones[0]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones));
    // a skinned mesh keeps the bounds of its first pose, so a dive or slide could be culled
    // as if off screen; 14 players are cheap enough to always draw
    mesh.frustumCulled = false;
    this.scaleGroup.add(mesh);
    this.mesh = mesh;

    // keeper gloves: small spheres on the hands
    if (isKeeper) {
      const gm = new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.6 });
      for (const side of ['L', 'R']) {
        const hb = this.bones['hand_' + side];
        const glove = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), gm);
        const hm = meta.bones[assets.boneByName['hand_' + side]].head;
        const fm = meta.bones[assets.boneByName['forearm_' + side]].head;
        const dir = new THREE.Vector3(hm[0] - fm[0], hm[1] - fm[1], hm[2] - fm[2]).normalize();
        glove.position.copy(dir.multiplyScalar(0.07));
        glove.scale.set(1, 1.3, 0.7);
        hb.add(glove);
      }
    }

    // pre-rotations that turn the A-pose limbs straight down, so pose() can work as before
    const B = (n) => meta.bones[assets.boneByName[n]].head;
    const pre = (from, to) => {
      const a = B(from);
      const b = B(to);
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      return new THREE.Quaternion().setFromUnitVectors(d, down);
    };
    this.pre = {
      upperarm_L: pre('upperarm_L', 'forearm_L'),
      upperarm_R: pre('upperarm_R', 'forearm_R'),
      thigh_L: pre('thigh_L', 'shin_L'),
      thigh_R: pre('thigh_R', 'shin_R'),
    };
    // forearms rest bent forward a little in the source mesh; straighten them relative to the upper arm
    for (const side of ['L', 'R']) {
      const ua = this.pre['upperarm_' + side];
      const a = B('forearm_' + side);
      const b = B('hand_' + side);
      const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize().applyQuaternion(ua);
      this.pre['forearm_' + side] = new THREE.Quaternion().setFromUnitVectors(d, down);
    }
    this.preInv = {};
    for (const k in this.pre) this.preInv[k] = this.pre[k].clone().invert();

    // drivers: plain objects that pose() writes to (same names as the old blocky model)
    this.hips = new THREE.Object3D();
    this.spine = new THREE.Object3D();
    this.head = new THREE.Object3D();
    this.arms = [-1, 1].map((side) => ({ sh: new THREE.Object3D(), elbow: new THREE.Object3D(), side }));
    this.legs = [-1, 1].map((side) => ({ hip: new THREE.Object3D(), knee: new THREE.Object3D(), ankle: new THREE.Object3D(), side }));

    const shadow = new THREE.Mesh(SHADOW_GEO, SHADOW_MAT);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.015;
    this.root.add(shadow);
    this.shadow = shadow;
  }

  pose(s) {
    PlayerModel.prototype.pose.call(this, s);
    this._apply();
  }

  _celebrate(s) {
    PlayerModel.prototype._celebrate.call(this, s);
  }

  _apply() {
    const b = this.bones;
    const pre = this.pre;
    const preInv = this.preInv;
    // hips: driver rest height is 0.98 in the old model
    b.hips.position.copy(this.rest.hips);
    b.hips.position.x += this.hips.position.x;
    b.hips.position.y += this.hips.position.y - 0.98;
    b.hips.position.z += this.hips.position.z;
    b.hips.quaternion.setFromEuler(this.hips.rotation);
    // spread the spine bend over two bones, the head turn over neck and head
    tq.setFromEuler(this.spine.rotation);
    b.spine.quaternion.slerpQuaternions(ident, tq, 0.45);
    b.chest.quaternion.slerpQuaternions(ident, tq, 0.55);
    tq.setFromEuler(this.head.rotation);
    b.neck.quaternion.slerpQuaternions(ident, tq, 0.35);
    b.head.quaternion.slerpQuaternions(ident, tq, 0.65);
    // In the old model x = -1 was the left list entry; here side L is +x, so arms[0]/legs[0] map to R.
    for (const a of this.arms) {
      const S = a.side < 0 ? 'R' : 'L';
      tq.setFromEuler(a.sh.rotation);
      b['upperarm_' + S].quaternion.copy(tq).multiply(pre['upperarm_' + S]);
      tq2.setFromEuler(a.elbow.rotation);
      b['forearm_' + S].quaternion.copy(preInv['upperarm_' + S]).multiply(tq2).multiply(pre['forearm_' + S]).multiply(pre['upperarm_' + S]);
    }
    for (const l of this.legs) {
      const S = l.side < 0 ? 'R' : 'L';
      tq.setFromEuler(l.hip.rotation);
      b['thigh_' + S].quaternion.copy(tq).multiply(pre['thigh_' + S]);
      tq2.setFromEuler(l.knee.rotation);
      b['shin_' + S].quaternion.copy(preInv['thigh_' + S]).multiply(tq2).multiply(pre['thigh_' + S]);
      tq2.setFromEuler(l.ankle.rotation);
      b['foot_' + S].quaternion.copy(preInv['thigh_' + S]).multiply(tq2).multiply(pre['thigh_' + S]);
    }
  }
}

const SKIN = ['#e6b896', '#e8b48f', '#c98d66', '#a06a47', '#7b4b2e', '#5c3823'];
const HAIR = ['#14100e', '#2b1a10', '#4a2c14', '#8c5a2b', '#c9a062', '#0d0d0d', '#5e3219'];
const BOOTS = ['#111111', '#ff2d55', '#f5f5f5', '#00c2ff', '#ffd60a', '#ff7a1a'];

const SHADOW_GEO = new THREE.CircleGeometry(0.55, 20);
const SHADOW_MAT = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.55)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
})();
