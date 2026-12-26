import * as THREE from 'three';
import { PITCH } from '../core/constants.js';

const ROWS = 22;
const ROW_DEPTH = 0.9;
const ROW_RISE = 0.5;
const SEAT_GAP = 0.62;

// Sky dome: twilight gradient with stars, drawn in a tiny shader.
function buildSky(scene) {
  const geo = new THREE.SphereGeometry(600, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
    fragmentShader: `varying vec3 vDir; uniform float uTime;
      float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      void main(){
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 horizon = vec3(0.98,0.45,0.32);
        vec3 mid = vec3(0.36,0.17,0.48);
        vec3 top = vec3(0.03,0.04,0.14);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, h));
        col = mix(col, top, smoothstep(0.15, 0.7, h));
        vec3 sp = floor(vDir*420.0);
        float s = step(0.9975, hash(sp)) * smoothstep(0.25,0.6,h);
        col += s * (0.6 + 0.4*sin(uTime*2.0 + hash(sp)*30.0));
        gl_FragColor = vec4(col,1.0);
      }`,
  });
  const sky = new THREE.Mesh(geo, mat);
  scene.add(sky);
  return mat;
}

// Stepped concrete terrace profile extruded along a side.
function terraceGeometry(length) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  for (let r = 0; r < ROWS; r++) {
    s.lineTo(r * ROW_DEPTH, (r + 1) * ROW_RISE + 0.6);
    s.lineTo((r + 1) * ROW_DEPTH, (r + 1) * ROW_RISE + 0.6);
  }
  s.lineTo(ROWS * ROW_DEPTH + 1.5, ROWS * ROW_RISE + 0.6);
  s.lineTo(ROWS * ROW_DEPTH + 1.5, 0);
  s.lineTo(0, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -length / 2);
  return g;
}

// One crowd member: torso, head and arms (arms only show when the crowd goes up).
function crowdMemberGeometry() {
  const parts = [];
  const addBox = (w, h, d, x, y, z, part) => {
    const b = new THREE.BoxGeometry(w, h, d);
    b.translate(x, y, z);
    const n = b.attributes.position.count;
    b.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
    parts.push(b);
  };
  addBox(0.44, 0.6, 0.3, 0, 0.48, 0, 0);
  const head = new THREE.IcosahedronGeometry(0.13, 0);
  head.translate(0, 0.92, 0);
  head.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(head.attributes.position.count).fill(1), 1));
  parts.push(head);
  addBox(0.09, 0.45, 0.09, -0.26, 0.98, 0, 2);
  addBox(0.09, 0.45, 0.09, 0.26, 0.98, 0, 2);
  // merge manually (non-indexed)
  const merged = new THREE.BufferGeometry();
  const pos = [];
  const nor = [];
  const part = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    part.push(...g.attributes.aPart.array);
  }
  merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  merged.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  return merged;
}

const crowdVert = `
attribute float aPart;
attribute vec4 aData; // x: seed, y: side team (0 home, 1 away, 2 neutral), z: angle around stadium, w: shade
uniform float uTime;
uniform float uExciteHome;
uniform float uExciteAway;
uniform float uWave;
uniform float uWaveOn;
varying vec3 vColor;
varying float vLight;
void main(){
  float seed = aData.x;
  float ex = aData.y < 0.5 ? uExciteHome : (aData.y < 1.5 ? uExciteAway : max(uExciteHome, uExciteAway) * 0.6);
  ex = clamp(ex, 0.0, 1.0);
  float idle = 0.03 * sin(uTime * (1.5 + seed * 2.0) + seed * 40.0);
  float jump = ex * max(0.0, sin(uTime * (7.0 + seed * 3.0) + seed * 60.0)) * (0.25 + 0.3 * fract(seed * 13.0));
  float wd = abs(mod(aData.z - uWave + 3.14159, 6.28318) - 3.14159);
  float wave = uWaveOn * smoothstep(0.5, 0.0, wd) * 0.55;
  vec3 p = position;
  float armsUp = clamp(ex * 1.4 + wave * 2.0, 0.0, 1.0);
  if (aPart > 1.5) {
    p.y = mix(0.55, p.y, armsUp);
    p.x *= mix(0.7, 1.0, armsUp);
  }
  p.y += idle + jump + wave;
  vec4 wp = instanceMatrix * vec4(p, 1.0);
  vec3 n = normalize(mat3(instanceMatrix) * normal);
  vLight = 0.55 + 0.45 * max(dot(n, normalize(vec3(0.3, 1.0, 0.2))), 0.0);
  vec3 skin = mix(vec3(0.95, 0.76, 0.6), vec3(0.36, 0.22, 0.14), fract(seed * 7.13));
  vColor = aPart > 0.5 && aPart < 1.5 ? skin : (aPart > 1.5 ? mix(instanceColor, skin, 0.5) : instanceColor);
  vColor *= aData.w;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const crowdFrag = `
varying vec3 vColor;
varying float vLight;
void main(){ gl_FragColor = vec4(vColor * vLight, 1.0); }`;

// Canvas-texture ad boards that scroll; texts are made-up sponsors.
function boardTexture(texts, colors) {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 64;
  const g = c.getContext('2d');
  const seg = c.width / texts.length;
  texts.forEach((t, i) => {
    g.fillStyle = colors[i % colors.length];
    g.fillRect(i * seg, 0, seg, 64);
    g.fillStyle = '#ffffff';
    g.font = 'italic 900 40px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(t, i * seg + seg / 2, 34);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export class Stadium {
  constructor(scene, quality, homeTeam, awayTeam) {
    this.scene = scene;
    this.uniforms = {
      uTime: { value: 0 },
      uExciteHome: { value: 0.1 },
      uExciteAway: { value: 0.1 },
      uWave: { value: 0 },
      uWaveOn: { value: 0 },
    };
    this.skyMat = buildSky(scene);
    this.excite = [0.12, 0.12];
    this.waveTimer = 14;
    this._buildStands(quality, homeTeam, awayTeam);
    this._buildBoards();
    this._buildLights(quality);
    this._buildScreen();
  }

  _buildStands(quality, home, away) {
    const concrete = new THREE.MeshStandardMaterial({ color: 0x3b3f4a, roughness: 0.95 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x1a1c24, roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide });
    const fasciaMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const L = PITCH.halfL;
    const Wd = PITCH.halfW;
    const sideLen = PITCH.length + 16;
    const endLen = PITCH.width + 14;
    const sides = [
      // position offset from pitch edge, rotation, length, crowd team
      { x: 0, z: Wd + 7.5, rot: -Math.PI / 2, len: sideLen, team: 2 },
      { x: 0, z: -(Wd + 7.5), rot: Math.PI / 2, len: sideLen, team: 2 },
      { x: -(L + 8), z: 0, rot: Math.PI, len: endLen, team: 0 },
      { x: L + 8, z: 0, rot: 0, len: endLen, team: 1 },
    ];
    this.fascias = [];
    const fill = quality === 'low' ? 0.55 : quality === 'medium' ? 0.8 : 0.95;
    const seats = [];
    for (const s of sides) {
      const g = new THREE.Group();
      g.position.set(s.x, 0, s.z);
      g.rotation.y = s.rot;
      // ExtrudeGeometry shape is in XY, rows go +x outward; rotate so outward is +x local
      const terr = new THREE.Mesh(terraceGeometry(s.len), concrete);
      terr.rotation.y = 0;
      terr.position.x = 0;
      g.add(terr);
      // terrace shape extruded along z: x outward, y up. Good.
      const topY = ROWS * ROW_RISE + 0.6;
      const outerX = ROWS * ROW_DEPTH + 1.5;
      // roof
      const roof = new THREE.Mesh(new THREE.BoxGeometry(outerX + 4, 0.4, s.len), roofMat);
      roof.position.set(outerX / 2 - 1.5, topY + 7.5, 0);
      roof.rotation.z = -0.1;
      g.add(roof);
      // roof trusses
      for (let k = -s.len / 2 + 6; k < s.len / 2; k += 12) {
        const tr = new THREE.Mesh(new THREE.BoxGeometry(outerX + 4, 0.25, 0.25), roofMat);
        tr.position.set(outerX / 2 - 1.5, topY + 6.9, k);
        tr.rotation.z = -0.1;
        g.add(tr);
      }
      // glowing fascia strip at the front of the roof
      const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.9, s.len), fasciaMat.clone());
      fascia.position.set(-3.2, topY + 7.0, 0);
      g.add(fascia);
      this.fascias.push(fascia);
      // rear wall
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, topY + 8, s.len), concrete);
      wall.position.set(outerX, (topY + 8) / 2, 0);
      g.add(wall);
      // lower wall in front of first row (with tunnel gap look)
      const front = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.1, s.len), new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.8 }));
      front.position.set(-0.15, 0.55, 0);
      g.add(front);
      this.scene.add(g);
      g.updateMatrixWorld(true);

      const perRow = Math.floor((s.len - 2) / SEAT_GAP);
      for (let r = 0; r < ROWS; r++) {
        for (let i = 0; i < perRow; i++) {
          if (Math.random() > fill) continue;
          const lx = r * ROW_DEPTH + ROW_DEPTH * 0.45;
          const ly = (r + 1) * ROW_RISE + 0.6;
          const lz = -s.len / 2 + 1 + i * SEAT_GAP + (Math.random() - 0.5) * 0.12;
          const v = new THREE.Vector3(lx, ly, lz).applyMatrix4(g.matrixWorld);
          seats.push({ v, rot: s.rot, team: s.team, side: s });
        }
      }
    }

    // corner towers close the bowl
    const winC = document.createElement('canvas');
    winC.width = 128;
    winC.height = 128;
    const wg = winC.getContext('2d');
    wg.fillStyle = '#3a3f4d';
    wg.fillRect(0, 0, 128, 128);
    for (let y = 8; y < 128; y += 21)
      for (let x = 6; x < 128; x += 16) {
        wg.fillStyle = Math.random() < 0.65 ? '#ffe2a8' : '#20232c';
        wg.fillRect(x, y, 9, 10);
      }
    const winTex = new THREE.CanvasTexture(winC);
    winTex.colorSpace = THREE.SRGBColorSpace;
    winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
    winTex.repeat.set(3, 2);
    const cornerMat = new THREE.MeshStandardMaterial({ color: 0x8a90a0, roughness: 0.8, map: winTex, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.35 });
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x9fb3ff });
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const w = 24;
        const blk = new THREE.Mesh(new THREE.BoxGeometry(w, 20, w), cornerMat);
        blk.position.set(sx * (L + 8 + w / 2 - 2), 10, sz * (Wd + 7.5 + w / 2 - 2));
        this.scene.add(blk);
        for (let k = 0; k < 3; k++) {
          const strip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.25, w + 0.2), stripMat);
          strip.position.set(blk.position.x, 6 + k * 5, blk.position.z);
          this.scene.add(strip);
        }
      }
    const geo = crowdMemberGeometry();
    const count = seats.length;
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: crowdVert, fragmentShader: crowdFrag });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const data = new Float32Array(count * 4);
    const seatTeam = new Uint8Array(count);
    const seatRand = new Float32Array(count);
    this.seatTeam = seatTeam;
    this.seatRand = seatRand;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const s = seats[i];
      // fans face the pitch: local +x is outward, so they face -x local => rot + PI/2 about y
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.rot + Math.PI / 2);
      const k = 0.9 + Math.random() * 0.2;
      sc.set(k, k, k);
      m.compose(s.v, q, sc);
      mesh.setMatrixAt(i, m);
      let team = s.team;
      // side stands: home fans on the half near home end
      if (team === 2) team = Math.random() < 0.25 ? 2 : s.v.x < 0 ? 0 : 1;
      seatTeam[i] = team;
      seatRand[i] = Math.random();
      mesh.setColorAt(i, col.set('#888'));
      data[i * 4] = Math.random();
      data[i * 4 + 1] = team;
      data[i * 4 + 2] = Math.atan2(s.v.z, s.v.x) + Math.PI;
      data[i * 4 + 3] = 0.75 + Math.random() * 0.3;
    }
    geo.setAttribute('aData', new THREE.InstancedBufferAttribute(data, 4));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.crowd = mesh;
    this.crowdCount = count;
    this.recolor(home, away);

    // phone flashes / camera flashes as twinkling points
    const nFlash = Math.min(1600, Math.floor(count / 6));
    const fp = new Float32Array(nFlash * 3);
    const fs = new Float32Array(nFlash);
    for (let i = 0; i < nFlash; i++) {
      const s = seats[Math.floor(Math.random() * count)];
      fp[i * 3] = s.v.x;
      fp[i * 3 + 1] = s.v.y + 1.0;
      fp[i * 3 + 2] = s.v.z;
      fs[i] = Math.random();
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    fg.setAttribute('aSeed', new THREE.BufferAttribute(fs, 1));
    this.flashMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.uniforms.uTime, uFlash: { value: 0.15 }, uScale: { value: 300 } },
      vertexShader: `attribute float aSeed; uniform float uTime; uniform float uFlash; uniform float uScale; varying float vA;
        void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0);
          float t = fract(uTime*0.7 + aSeed*17.0);
          float on = step(1.0 - uFlash*0.25, fract(sin(floor(uTime*6.0+aSeed*91.0)*12.9898+aSeed*78.233)*43758.5453));
          vA = on;
          gl_PointSize = on * uScale / -mv.z;
          gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; float a = smoothstep(0.5,0.0,length(d)); gl_FragColor = vec4(vec3(1.0,0.97,0.9), a*vA); }`,
    });
    this.flashes = new THREE.Points(fg, this.flashMat);
    this.flashes.frustumCulled = false;
    this.scene.add(this.flashes);
  }

  recolor(home, away) {
    const homeCols = home.crowd.map((c) => new THREE.Color(c));
    const awayCols = away.crowd.map((c) => new THREE.Color(c));
    const neutral = ['#e8e8e8', '#2b2b2b', '#c23b3b', '#3b6bc2', '#d9b23b'].map((c) => new THREE.Color(c));
    for (let i = 0; i < this.crowdCount; i++) {
      const t = this.seatTeam[i];
      const pal = t === 0 ? homeCols : t === 1 ? awayCols : neutral;
      this.crowd.setColorAt(i, pal[Math.floor(this.seatRand[i] * pal.length)]);
    }
    this.crowd.instanceColor.needsUpdate = true;
  }

  _buildBoards() {
    const texts = ['KICKSTORM', 'NOVA COLA', 'PIXEL BANK', 'SKYLINE AIR', 'ORBIT TYRES', 'BYTE MOBILE', 'KICKSTORM', 'GOLDLEAF TEA'];
    const colors = ['#0c1a3d', '#c8102e', '#111111', '#0057b8', '#222222', '#6a1b9a', '#0c1a3d', '#1b5e20'];
    this.boardTex = [];
    const L = PITCH.halfL;
    const Wd = PITCH.halfW;
    const mk = (len, x, z, ry) => {
      const tex = boardTexture(texts, colors);
      tex.repeat.set(len / 60, 1);
      this.boardTex.push(tex);
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, 0.9, 0.12), [
        new THREE.MeshBasicMaterial({ color: 0x111111 }),
        new THREE.MeshBasicMaterial({ color: 0x111111 }),
        new THREE.MeshBasicMaterial({ color: 0x111111 }),
        new THREE.MeshBasicMaterial({ color: 0x111111 }),
        new THREE.MeshBasicMaterial({ map: tex }),
        new THREE.MeshBasicMaterial({ map: tex }),
      ]);
      m.position.set(x, 0.45, z);
      m.rotation.y = ry;
      this.scene.add(m);
    };
    mk(PITCH.length + 6, 0, Wd + 4, Math.PI);
    mk(PITCH.length + 6, 0, -(Wd + 4), 0);
    mk(PITCH.width + 6, -(L + 4.5), 0, Math.PI / 2);
    mk(PITCH.width + 6, L + 4.5, 0, -Math.PI / 2);
  }

  _buildLights(quality) {
    const L = PITCH.halfL;
    const Wd = PITCH.halfW;
    const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x1f4a24, 1.25);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff3e0, 2.4);
    key.position.set(-30, 70, 40);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xb8c8ff, 0.8);
    fill.position.set(40, 50, -40);
    this.scene.add(fill);
    this.key = key;

    // floodlight towers in the corners with glowing panels
    const towerMat = new THREE.MeshStandardMaterial({ color: 0x2a2d36, metalness: 0.6, roughness: 0.4 });
    const panelMat = new THREE.MeshBasicMaterial({ color: 0xfffbe8 });
    const glowTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grd.addColorStop(0, 'rgba(255,250,230,1)');
      grd.addColorStop(0.25, 'rgba(255,240,200,0.5)');
      grd.addColorStop(1, 'rgba(255,240,200,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    })();
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (L + 18);
        const z = sz * (Wd + 18);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.0, 16, 8), towerMat);
        pole.position.set(x, 27, z);
        this.scene.add(pole);
        const head = new THREE.Mesh(new THREE.BoxGeometry(7, 4, 0.6), panelMat);
        head.position.set(x, 35, z);
        head.lookAt(0, 0, 0);
        this.scene.add(head);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }));
        glow.position.copy(head.position);
        glow.scale.set(26, 26, 1);
        this.scene.add(glow);
      }
    this.scene.fog = new THREE.Fog(0x2a2140, 160, 420);
  }

  _buildScreen() {
    // giant screen above the away end showing the score
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 192;
    this.screenCanvas = c;
    this.screenTex = new THREE.CanvasTexture(c);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(22, 8.25), new THREE.MeshBasicMaterial({ map: this.screenTex }));
    const topY = ROWS * ROW_RISE + 0.6;
    scr.position.set(PITCH.halfL + 8 + ROWS * ROW_DEPTH * 0.5, topY + 12, 0);
    scr.rotation.y = -Math.PI / 2;
    this.scene.add(scr);
    const scr2 = scr.clone();
    scr2.position.x = -scr.position.x;
    scr2.rotation.y = Math.PI / 2;
    this.scene.add(scr2);
  }

  drawScreen(home, away, sh, sa, clock, big) {
    const g = this.screenCanvas.getContext('2d');
    g.fillStyle = '#05070d';
    g.fillRect(0, 0, 512, 192);
    if (big) {
      g.fillStyle = '#fff';
      g.font = '900 120px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(big, 256, 100);
    } else {
      g.fillStyle = home.kit;
      g.fillRect(0, 0, 18, 192);
      g.fillStyle = away.kit;
      g.fillRect(494, 0, 18, 192);
      g.fillStyle = '#fff';
      g.font = '800 56px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(`${home.short}  ${sh} - ${sa}  ${away.short}`, 256, 80);
      g.font = '600 40px system-ui, sans-serif';
      g.fillStyle = '#9fb3ff';
      g.fillText(clock, 256, 148);
    }
    this.screenTex.needsUpdate = true;
  }

  cheer(team, amount) {
    this.excite[team] = Math.min(1, Math.max(this.excite[team], amount));
  }

  startWave() {
    this.uniforms.uWaveOn.value = 1;
    this.waveT = 0;
  }

  update(dt, t, colorA, colorB) {
    this.uniforms.uTime.value = t;
    this.skyMat.uniforms.uTime.value = t;
    for (let i = 0; i < 2; i++) this.excite[i] += (0.12 - this.excite[i]) * Math.min(1, dt * 0.35);
    this.uniforms.uExciteHome.value = this.excite[0];
    this.uniforms.uExciteAway.value = this.excite[1];
    this.flashMat.uniforms.uFlash.value = 0.12 + Math.max(this.excite[0], this.excite[1]) * 0.9;
    for (const tex of this.boardTex) tex.offset.x = (t * 0.03) % 1;
    // mexican wave now and then
    this.waveTimer -= dt;
    if (this.waveTimer <= 0) {
      this.startWave();
      this.waveTimer = 40 + Math.random() * 40;
    }
    if (this.uniforms.uWaveOn.value > 0) {
      this.waveT += dt;
      this.uniforms.uWave.value = (this.waveT * 1.1) % (Math.PI * 2);
      if (this.waveT > Math.PI * 2 * 1.6 / 1.1) this.uniforms.uWaveOn.value = 0;
    }
    // fascia pulse in team colours
    const pulse = 0.5 + 0.5 * Math.sin(t * 2);
    this.fascias.forEach((f, i) => {
      f.material.color.copy(i % 2 ? colorB : colorA).multiplyScalar(0.6 + pulse * 0.6);
    });
  }
}
