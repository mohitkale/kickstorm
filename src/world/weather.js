import * as THREE from 'three';

// Weather + time of day for the stadium. Everything is procedural and cheap:
// one sky dome, one draw call per particle system, particles animated on the GPU
// (positions wrap inside a box that follows the camera, so no per-frame buffer uploads).

const BUDGET = { low: 800, medium: 1500, high: 2500 };

// Base looks per time of day. Sky colours are display-space (the dome skips tone mapping).
const SKY_PRESETS = {
  night: {
    top: [0.008, 0.016, 0.055], mid: [0.025, 0.05, 0.14], horizon: [0.08, 0.11, 0.26], glow: [0.1, 0.13, 0.24],
    stars: 1.2, moon: 1, sun: 0, sunDir: [0.3, 0.5, -0.8], sunCol: [1, 1, 1],
    clouds: 0.25, cloudCol: [0.13, 0.15, 0.26], cloudShade: [0.04, 0.05, 0.1],
    hemiSky: 0x9fb6ff, hemiGround: 0x1a3a1e, hemiI: 1.05,
    keyCol: 0xf2f5ff, keyI: 2.9, fillCol: 0xaabbff, fillI: 1.0,
    fog: 0x0a0f22, fogNear: 170, fogFar: 450, exposure: 1.12,
    flood: 1.0, panel: 1.0, rainAlpha: 0.55,
  },
  dusk: {
    top: [0.03, 0.04, 0.14], mid: [0.36, 0.17, 0.48], horizon: [0.98, 0.45, 0.32], glow: [0.1, 0.035, 0.02],
    stars: 0.8, moon: 0.35, sun: 0.7, sunDir: [-0.78, 0.05, 0.62], sunCol: [1.0, 0.55, 0.28],
    clouds: 0.55, cloudCol: [1.0, 0.6, 0.45], cloudShade: [0.3, 0.15, 0.34],
    hemiSky: 0xbfd4ff, hemiGround: 0x1f4a24, hemiI: 1.25,
    keyCol: 0xfff3e0, keyI: 2.4, fillCol: 0xb8c8ff, fillI: 0.8,
    fog: 0x2a2140, fogNear: 160, fogFar: 420, exposure: 1.05,
    flood: 0.9, panel: 1.0, rainAlpha: 0.45,
  },
  day: {
    top: [0.12, 0.38, 0.86], mid: [0.36, 0.62, 0.96], horizon: [0.76, 0.87, 0.98], glow: [0.1, 0.1, 0.08],
    stars: 0, moon: 0, sun: 1, sunDir: null, sunCol: [1.0, 0.95, 0.82],
    clouds: 1, cloudCol: [1, 1, 1], cloudShade: [0.62, 0.7, 0.82],
    hemiSky: 0xdcecff, hemiGround: 0x4a7a34, hemiI: 1.55,
    keyCol: 0xfff0d2, keyI: 3.1, fillCol: 0xd8e6ff, fillI: 0.65,
    fog: 0xa6c4e6, fogNear: 200, fogFar: 560, exposure: 1.0,
    flood: 0.12, panel: 0.3, rainAlpha: 0.32,
  },
};

const skyVert = `varying vec3 vDir;
void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const skyFrag = `varying vec3 vDir;
uniform float uTime;
uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uGlow;
uniform float uStars; uniform float uMoon;
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform float uSun;
uniform float uClouds; uniform float uOvercast; uniform vec3 uCloudCol; uniform vec3 uCloudShade;
float hash3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p){
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < OCTAVES; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}
void main(){
  float h = clamp(vDir.y, -0.2, 1.0);
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
  col = mix(col, uTop, smoothstep(0.18, 0.75, h));
  col += uGlow * exp(-max(h, 0.0) * 14.0); // haze band: floodlight spill at night, warm band at dusk
  float sd = max(dot(vDir, uSunDir), 0.0);
  col += uSunCol * uSun * (pow(sd, 900.0) * 4.0 + pow(sd, 10.0) * 0.3);
  vec3 md = normalize(vec3(0.55, 0.42, -0.72));
  float m = dot(vDir, md);
  col += vec3(0.9, 0.93, 1.0) * uMoon * (smoothstep(0.99925, 0.9996, m) * 1.4 + pow(max(m, 0.0), 220.0) * 0.18);
  vec3 sp = floor(vDir * 420.0);
  float hs = hash3(sp);
  float star = step(0.9972, hs) * smoothstep(0.12, 0.5, h);
  col += star * uStars * (0.55 + 0.45 * sin(uTime * (1.5 + hs * 3.0) + hs * 40.0));
  if (uClouds > 0.001) {
    vec2 uv = vDir.xz / (max(vDir.y, 0.0) + 0.12) * 0.9 + vec2(uTime * 0.012, uTime * 0.004);
    float n = fbm(uv);
    float cov = mix(0.58, 0.3, uOvercast);
    float c = smoothstep(cov, cov + 0.26, n) * smoothstep(0.0, 0.2, h) * uClouds;
    vec3 cc = mix(uCloudShade, uCloudCol, smoothstep(cov - 0.05, cov + 0.45, fbm(uv * 1.3 + vec2(0.2, 0.1))));
    col = mix(col, cc, c * 0.92);
  }
  col = mix(col, vec3(dot(col, vec3(0.3, 0.5, 0.2))), uOvercast * 0.35); // greyer under heavy cloud
  gl_FragColor = vec4(col, 1.0);
}`;

// Shared wrap: a particle's world position is its offset moved by velocity, wrapped into a
// box around uCenter. World-stable (camera moves through it) and needs no CPU updates.
const wrapChunk = `
uniform vec3 uCenter; uniform vec3 uBox; uniform vec3 uVel; uniform float uTime; uniform float uAmount;
attribute vec3 aOffset; attribute float aSeed;
vec3 wrapPos(float speedVar, out vec3 lp){
  vec3 p = aOffset + uVel * uTime * speedVar;
  lp = mod(p - uCenter, uBox) - uBox * 0.5;
  return uCenter + lp;
}
float edgeFade(vec3 lp){
  vec3 e = abs(lp) / (uBox * 0.5);
  return 1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)));
}`;

const rainVert = `${wrapChunk}
attribute vec2 aCorner; // x: side -1..1, y: 0 head .. 1 tail
uniform float uLen; uniform float uWidth;
varying float vAlpha; varying float vSide;
void main(){
  vec3 lp;
  vec3 head = wrapPos(0.85 + 0.3 * aSeed, lp);
  vec3 dir = normalize(uVel);
  vec3 pos = head - dir * uLen * (0.7 + 0.6 * aSeed) * aCorner.y;
  vec3 toCam = cameraPosition - head;
  float d = length(toCam);
  vec3 side = normalize(cross(dir, toCam / max(d, 0.001)));
  pos += side * aCorner.x * uWidth * max(1.0, d / 22.0); // keep far streaks at least ~1px
  vAlpha = edgeFade(lp) * smoothstep(0.8, 3.5, d) * (1.0 - aCorner.y * 0.85) * uAmount;
  vSide = aCorner.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`;
const rainFrag = `uniform vec3 uColor; uniform float uOpacity;
varying float vAlpha; varying float vSide;
void main(){ gl_FragColor = vec4(uColor, vAlpha * uOpacity * (1.0 - vSide * vSide)); }`;

const snowVert = `${wrapChunk}
uniform float uSize; uniform float uViewH;
varying float vAlpha;
void main(){
  vec3 lp;
  vec3 p = wrapPos(0.7 + 0.6 * aSeed, lp);
  p.x += sin(uTime * (0.8 + aSeed) + aSeed * 40.0) * 0.6; // lazy flutter
  p.z += cos(uTime * (0.6 + aSeed * 0.7) + aSeed * 23.0) * 0.5;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float z = max(-mv.z, 0.1);
  gl_PointSize = clamp(uSize * (0.6 + 0.8 * aSeed) * projectionMatrix[1][1] * uViewH * 0.5 / z, 1.0, 48.0);
  vAlpha = edgeFade(lp) * smoothstep(0.6, 2.5, z) * uAmount;
  gl_Position = projectionMatrix * mv;
}`;
const snowFrag = `uniform vec3 uColor; uniform float uOpacity;
varying float vAlpha;
void main(){
  vec2 d = gl_PointCoord - 0.5;
  float a = 1.0 - smoothstep(0.15, 0.5, length(d));
  gl_FragColor = vec4(uColor, a * vAlpha * uOpacity);
}`;

const col3 = (a) => new THREE.Color().setRGB(a[0], a[1], a[2]);
const lerp = (a, b, k) => a + (b - a) * k;

export class Weather {
  constructor(scene, renderer, stadium, quality = 'high') {
    this.scene = scene;
    this.renderer = renderer;
    this.stadium = stadium;
    this.quality = BUDGET[quality] ? quality : 'high';
    this.sky = 'dusk';
    this.weather = 'clear';
    this.time = 0;
    this._v2 = new THREE.Vector2();
    this._fwd = new THREE.Vector3();
    this._cam = new THREE.Vector3();
    this._findSceneObjects();
    this._buildSky();
    this._buildRain();
    this._buildSnow();
    this.cur = null;
    this.set({ sky: 'dusk', weather: 'clear' }, true);
  }

  // Look up what Stadium and buildPitch put directly into scene.children.
  _findSceneObjects() {
    const kids = this.scene.children;
    const st = this.stadium;
    this.oldSky = kids.find((o) => o.isMesh && st && o.material === st.skyMat) || null;
    if (this.oldSky) this.oldSky.visible = false;
    this.hemi = kids.find((o) => o.isHemisphereLight) || null;
    const dirs = kids.filter((o) => o.isDirectionalLight);
    this.key = (st && st.key) || dirs[0] || null;
    this.fill = dirs.find((d) => d !== this.key) || null;
    this.sunDir = this.key ? this.key.position.clone().normalize() : new THREE.Vector3(-0.35, 0.8, 0.47).normalize();
    // floodlight glow sprites
    this.floods = kids
      .filter((o) => o.isSprite && o.material && o.material.blending === THREE.AdditiveBlending)
      .map((s) => ({ s, scale: s.scale.clone() }));
    // floodlight panels share one basic material of colour 0xfffbe8
    const panelHex = new THREE.Color(0xfffbe8).getHex();
    const panel = kids.find((o) => o.isMesh && o.material && o.material.isMeshBasicMaterial && o.material.color.getHex() === panelHex);
    this.panelMat = panel ? panel.material : null;
    this.panelOn = new THREE.Color(0xfffbe8);
    this.panelOff = new THREE.Color(0x7d828e);
    // turf: the big standard-material planes (pitch + ground ring); skips small planes like corner flags
    const planes = kids.filter(
      (o) => o.isMesh && o.geometry && o.geometry.type === 'PlaneGeometry' && o.geometry.parameters.width > 20 && o.material && o.material.isMeshStandardMaterial,
    );
    this.turf = planes.map((m) => ({
      mat: m.material,
      roughness: m.material.roughness,
      color: m.material.color.clone(),
      emissive: m.material.emissive.clone(),
    }));
    if (!this.scene.fog) this.scene.fog = new THREE.Fog(0x2a2140, 160, 420);
  }

  _buildSky() {
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      defines: { OCTAVES: this.quality === 'low' ? 3 : 4 },
      uniforms: {
        uTime: { value: 0 },
        uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
        uStars: { value: 0 }, uMoon: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() }, uSun: { value: 0 },
        uClouds: { value: 0 }, uOvercast: { value: 0 }, uCloudCol: { value: new THREE.Color() }, uCloudShade: { value: new THREE.Color() },
      },
      vertexShader: skyVert,
      fragmentShader: skyFrag,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 16), this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -1;
    this.scene.add(this.skyMesh);
  }

  _particleUniforms(box, vel) {
    return {
      uCenter: { value: new THREE.Vector3() },
      uBox: { value: new THREE.Vector3(...box) },
      uVel: { value: new THREE.Vector3(...vel) },
      uTime: { value: 0 },
      uAmount: { value: 0 },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uOpacity: { value: 0.5 },
    };
  }

  _offsets(n, box) {
    const off = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      off[i * 3] = Math.random() * box[0];
      off[i * 3 + 1] = Math.random() * box[1];
      off[i * 3 + 2] = Math.random() * box[2];
      seed[i] = Math.random();
    }
    return { off, seed };
  }

  // Rain: camera-facing streak quads (4 verts each) in one indexed mesh.
  _buildRain() {
    const n = BUDGET[this.quality];
    const box = [44, 28, 44];
    const { off, seed } = this._offsets(n, box);
    const aOff = new Float32Array(n * 12);
    const aSeed = new Float32Array(n * 4);
    const aCorner = new Float32Array(n * 8);
    const idx = new Uint16Array(n * 6);
    const corners = [-1, 0, 1, 0, -1, 1, 1, 1];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        const v = i * 4 + k;
        aOff[v * 3] = off[i * 3];
        aOff[v * 3 + 1] = off[i * 3 + 1];
        aOff[v * 3 + 2] = off[i * 3 + 2];
        aSeed[v] = seed[i];
        aCorner[v * 2] = corners[k * 2];
        aCorner[v * 2 + 1] = corners[k * 2 + 1];
      }
      const b = i * 4;
      idx.set([b, b + 2, b + 1, b + 1, b + 2, b + 3], i * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 12), 3)); // unused, keeps three happy
    g.setAttribute('aOffset', new THREE.BufferAttribute(aOff, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
    g.setAttribute('aCorner', new THREE.BufferAttribute(aCorner, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const u = this._particleUniforms(box, [2.6, -22, 1.3]);
    u.uLen = { value: 1.25 };
    u.uWidth = { value: 0.022 };
    u.uColor.value.setRGB(0.8, 0.87, 1.0);
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: rainVert, fragmentShader: rainFrag,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.rain = new THREE.Mesh(g, this.rainMat);
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.rain.renderOrder = 5;
    this.scene.add(this.rain);
    this.rainFwd = 18;
  }

  // Snow: soft round point sprites that drift and flutter.
  _buildSnow() {
    const n = BUDGET[this.quality];
    const box = [40, 24, 40];
    const { off, seed } = this._offsets(n, box);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aOffset', new THREE.BufferAttribute(off, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const u = this._particleUniforms(box, [0.7, -1.5, 0.35]);
    u.uSize = { value: 0.075 };
    u.uViewH = { value: 800 };
    u.uOpacity.value = 0.9;
    this.snowMat = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: snowVert, fragmentShader: snowFrag,
      transparent: true, depthWrite: false,
    });
    this.snow = new THREE.Points(g, this.snowMat);
    this.snow.frustumCulled = false;
    this.snow.visible = false;
    this.snow.renderOrder = 5;
    this.scene.add(this.snow);
    this.snowFwd = 15;
  }

  // Target state for a sky + weather pair; numbers and colours only so it can be blended.
  _target(sky, weather) {
    const p = SKY_PRESETS[sky];
    const rain = weather === 'rain' ? 1 : 0;
    const snow = weather === 'snow' ? 1 : 0;
    const overcast = rain * 0.75 + snow * 0.6;
    const dim = 1 - rain * 0.15 - snow * 0.05;
    const fog = new THREE.Color(p.fog);
    if (rain) fog.lerp(new THREE.Color(0x5c6678), 0.35);
    if (snow) fog.lerp(new THREE.Color(0xdde4ee), sky === 'night' ? 0.18 : 0.32);
    const sunDir = p.sunDir ? new THREE.Vector3(...p.sunDir).normalize() : this.sunDir.clone();
    return {
      top: col3(p.top).multiplyScalar(dim), mid: col3(p.mid).multiplyScalar(dim), horizon: col3(p.horizon).multiplyScalar(dim),
      glow: col3(p.glow), sunCol: col3(p.sunCol), cloudCol: col3(p.cloudCol).multiplyScalar(dim), cloudShade: col3(p.cloudShade).multiplyScalar(dim),
      sunDir,
      stars: p.stars * (1 - overcast * 0.85), moon: p.moon * (1 - overcast * 0.75), sun: p.sun * (1 - overcast * 0.85),
      clouds: Math.max(p.clouds, overcast > 0 ? 0.9 : 0), overcast,
      hemiSky: new THREE.Color(p.hemiSky), hemiGround: new THREE.Color(p.hemiGround), hemiI: p.hemiI * (1 - rain * 0.08 + snow * 0.08),
      keyCol: new THREE.Color(p.keyCol), keyI: p.keyI * (1 - rain * 0.18 - snow * 0.06),
      fillCol: new THREE.Color(p.fillCol), fillI: p.fillI,
      fog, fogNear: p.fogNear * (1 - rain * 0.45 - snow * 0.5), fogFar: p.fogFar * (1 - rain * 0.3 - snow * 0.35),
      exposure: p.exposure * (1 - rain * 0.02 + snow * 0.03),
      flood: Math.min(1, p.flood + rain * 0.08), floodScale: 1 + rain * 0.25 + snow * 0.15, panel: p.panel,
      rain, snow, rainAlpha: p.rainAlpha,
      snowCol: sky === 'night' ? new THREE.Color(0.86, 0.9, 1.0) : new THREE.Color(1, 1, 1),
      wet: rain, frost: snow,
    };
  }

  // Change sky and/or weather. Blends over ~1.5 s unless instant is true.
  set({ sky, weather } = {}, instant = false) {
    if (sky && SKY_PRESETS[sky]) this.sky = sky;
    if (weather && ['clear', 'rain', 'snow'].includes(weather)) this.weather = weather;
    this.tgt = this._target(this.sky, this.weather);
    if (instant || !this.cur) {
      this.cur = this._target(this.sky, this.weather);
      this._apply();
    }
  }

  // Blend this.cur toward this.tgt in place.
  _blend(k) {
    for (const key in this.tgt) {
      const t = this.tgt[key];
      const c = this.cur[key];
      if (typeof t === 'number') this.cur[key] = lerp(c, t, k);
      else if (t.isColor) c.lerp(t, k);
      else if (t.isVector3) c.lerp(t, k).normalize();
    }
  }

  // Push the current blended state into the scene.
  _apply() {
    const c = this.cur;
    const u = this.skyMat.uniforms;
    u.uTop.value.copy(c.top);
    u.uMid.value.copy(c.mid);
    u.uHorizon.value.copy(c.horizon);
    u.uGlow.value.copy(c.glow);
    u.uSunCol.value.copy(c.sunCol);
    u.uSunDir.value.copy(c.sunDir);
    u.uCloudCol.value.copy(c.cloudCol);
    u.uCloudShade.value.copy(c.cloudShade);
    u.uStars.value = c.stars;
    u.uMoon.value = c.moon;
    u.uSun.value = c.sun;
    u.uClouds.value = c.clouds;
    u.uOvercast.value = c.overcast;
    if (this.hemi) {
      this.hemi.color.copy(c.hemiSky);
      this.hemi.groundColor.copy(c.hemiGround);
      this.hemi.intensity = c.hemiI;
    }
    if (this.key) {
      this.key.color.copy(c.keyCol);
      this.key.intensity = c.keyI;
    }
    if (this.fill) {
      this.fill.color.copy(c.fillCol);
      this.fill.intensity = c.fillI;
    }
    const fog = this.scene.fog;
    if (fog) {
      fog.color.copy(c.fog);
      if (fog.isFog) {
        fog.near = c.fogNear;
        fog.far = c.fogFar;
      }
    }
    this.renderer.toneMappingExposure = c.exposure;
    for (const f of this.floods) {
      f.s.material.opacity = c.flood;
      f.s.visible = c.flood > 0.02;
      f.s.scale.copy(f.scale).multiplyScalar(c.floodScale);
    }
    if (this.panelMat) this.panelMat.color.copy(this.panelOff).lerp(this.panelOn, c.panel);
    // turf: wet = glossier, darker, richer green; frost = lighter with a cool lift
    for (const t of this.turf) {
      t.mat.roughness = t.roughness + (0.5 - t.roughness) * c.wet + (0.96 - t.roughness) * c.frost;
      t.mat.color.copy(t.color).multiply(_wetTint.setRGB(lerp(1, 0.8, c.wet), lerp(1, 0.9, c.wet), lerp(1, 0.78, c.wet)));
      t.mat.emissive.copy(t.emissive).add(_frostLift.setRGB(0.035, 0.04, 0.048).multiplyScalar(c.frost));
      t.mat.metalness = 0;
    }
    this.rain.visible = c.rain > 0.01;
    this.rainMat.uniforms.uAmount.value = c.rain;
    this.rainMat.uniforms.uOpacity.value = c.rainAlpha;
    this.snow.visible = c.snow > 0.01;
    this.snowMat.uniforms.uAmount.value = c.snow;
    this.snowMat.uniforms.uColor.value.copy(c.snowCol);
  }

  update(dt, camera) {
    this.time += dt;
    if (this.tgt && this.cur) {
      this._blend(1 - Math.exp(-dt * 2.5));
      this._apply();
    }
    this.skyMat.uniforms.uTime.value = this.time;
    if (!camera) return;
    camera.getWorldPosition(this._cam);
    camera.getWorldDirection(this._fwd);
    if (this.rain.visible) {
      const ru = this.rainMat.uniforms;
      ru.uTime.value = this.time;
      ru.uCenter.value.copy(this._cam).addScaledVector(this._fwd, this.rainFwd);
    }
    if (this.snow.visible) {
      const su = this.snowMat.uniforms;
      su.uTime.value = this.time;
      su.uCenter.value.copy(this._cam).addScaledVector(this._fwd, this.snowFwd);
      su.uViewH.value = this.renderer.getDrawingBufferSize(this._v2).y;
    }
  }

  // Ball rolling-friction multiplier for the physics.
  get ballFriction() {
    return this.weather === 'rain' ? 0.8 : this.weather === 'snow' ? 1.25 : 1;
  }

  get label() {
    const cap = (s) => s[0].toUpperCase() + s.slice(1);
    return `${cap(this.sky)} · ${cap(this.weather)}`;
  }

  // Remove everything and put the stadium back as it was.
  dispose() {
    for (const o of [this.skyMesh, this.rain, this.snow]) {
      this.scene.remove(o);
      o.geometry.dispose();
      o.material.dispose();
    }
    if (this.oldSky) this.oldSky.visible = true;
    for (const t of this.turf) {
      t.mat.roughness = t.roughness;
      t.mat.color.copy(t.color);
      t.mat.emissive.copy(t.emissive);
    }
    for (const f of this.floods) f.s.scale.copy(f.scale);
  }
}

const _wetTint = new THREE.Color();
const _frostLift = new THREE.Color();
