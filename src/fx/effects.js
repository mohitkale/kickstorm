import * as THREE from 'three';
import { fxRand as rand } from '../core/util.js';

// One pooled particle system for confetti, fireworks, turf spray and sparks.
class ParticlePool {
  constructor(scene, max, additive) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 600 }, uSquare: { value: additive ? 0 : 1 } },
      vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 color; varying vec3 vC; varying float vA; uniform float uScale;
        void main(){ vC=color; vA=aAlpha; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize = aSize*uScale/max(1.0,-mv.z); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA; uniform float uSquare;
        void main(){ vec2 d=gl_PointCoord-0.5; float a = uSquare>0.5 ? step(abs(d.x),0.45)*step(abs(d.y),0.3) : smoothstep(0.5,0.0,length(d)); if(a<0.01) discard; gl_FragColor=vec4(vC, a*vA); }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, color, life, size, drag = 0.5, grav = 9.8) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = color.r;
    this.col[i * 3 + 1] = color.g;
    this.col[i * 3 + 2] = color.b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.drag[i] = drag;
    this.grav[i] = grav;
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.02) {
        this.pos[i * 3 + 1] = 0.02;
        this.vel[i * 3 + 1] *= -0.2;
        this.vel[i * 3] *= 0.5;
        this.vel[i * 3 + 2] *= 0.5;
      }
      this.alpha[i] = Math.min(1, this.life[i] / Math.min(0.5, this.maxLife[i]));
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = true;
    a.aAlpha.needsUpdate = true;
    a.color.needsUpdate = true;
    a.aSize.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, quality) {
    this.scene = scene;
    const low = quality === 'low';
    this.flat = new ParticlePool(scene, low ? 900 : 2200, false);
    this.glow = new ParticlePool(scene, low ? 700 : 1800, true);
    this.tmp = new THREE.Color();
    // ball trail
    this.trailN = 26;
    this.trail = new ParticlePool(scene, this.trailN * 2, true);
    this.trailIdx = 0;
    // active-player ring
    const ringGeo = new THREE.RingGeometry(0.55, 0.72, 32);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
    this.ring.rotation.x = -Math.PI / 2;
    scene.add(this.ring);
    // arrow above head
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 4), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    arrow.rotation.x = Math.PI;
    scene.add(arrow);
    this.arrow = arrow;
    // pass target marker
    this.target = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.48, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false }));
    this.target.rotation.x = -Math.PI / 2;
    scene.add(this.target);
    // shot power arc
    this.aim = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 1), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.8, depthWrite: false }));
    this.aim.geometry.translate(0, 0.5, 0);
    this.aim.rotation.x = -Math.PI / 2;
    scene.add(this.aim);
    this.time = 0;
    // second player's marker (local two-player)
    this.ring2 = this.ring.clone();
    this.ring2.material = this.ring.material.clone();
    this.arrow2 = this.arrow.clone();
    this.arrow2.material = this.arrow.material.clone();
    scene.add(this.ring2, this.arrow2);
    this.ring2.visible = this.arrow2.visible = false;
  }

  setMarker2(player, color, show) {
    this.ring2.visible = this.arrow2.visible = !!(show && player);
    if (!show || !player) return;
    this.ring2.position.set(player.pos.x, 0.03, player.pos.z);
    this.ring2.material.color.set(color);
    this.arrow2.position.set(player.pos.x, 2.35 * player.height + Math.sin(this.time * 5 + 1) * 0.06, player.pos.z);
    this.arrow2.material.color.set(color);
  }

  confetti(x, z, colors, n = 260) {
    for (let i = 0; i < n; i++) {
      this.tmp.set(colors[i % colors.length]);
      this.flat.emit(x + rand(-3, 3), rand(4, 9), z + rand(-3, 3), rand(-6, 6), rand(2, 9), rand(-6, 6), this.tmp, rand(2.5, 4.5), rand(0.12, 0.2), 1.6, 3.2);
    }
  }

  confettiStands(colors, n = 500) {
    for (let i = 0; i < n; i++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const x = rand(-50, 50);
      const z = side * rand(38, 44);
      this.tmp.set(colors[i % colors.length]);
      this.flat.emit(x, rand(10, 16), z, rand(-2, 2), rand(0, 3), -side * rand(2, 6), this.tmp, rand(3, 5), rand(0.15, 0.25), 1.2, 2.2);
    }
  }

  firework(x, y, z, color) {
    this.tmp.set(color);
    for (let i = 0; i < 110; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(rand(-1, 1));
      const s = rand(9, 15);
      this.glow.emit(x, y, z, Math.sin(ph) * Math.cos(th) * s, Math.cos(ph) * s, Math.sin(ph) * Math.sin(th) * s, this.tmp, rand(1.2, 2), rand(0.5, 0.9), 1.8, 4);
    }
  }

  turf(x, z, dx, dz, power = 1) {
    this.tmp.set('#4f8f3a');
    const n = Math.floor(6 + power * 14);
    for (let i = 0; i < n; i++) this.flat.emit(x, 0.05, z, dx * rand(1, 4) + rand(-1, 1), rand(1, 3.5) * power, dz * rand(1, 4) + rand(-1, 1), this.tmp, rand(0.4, 0.8), rand(0.05, 0.09), 2, 9.8);
  }

  sparks(x, y, z, color = '#ffffff', n = 30) {
    this.tmp.set(color);
    for (let i = 0; i < n; i++) this.glow.emit(x, y, z, rand(-5, 5), rand(-2, 6), rand(-5, 5), this.tmp, rand(0.25, 0.5), rand(0.15, 0.3), 3, 6);
  }

  ballTrail(ball, color) {
    if (ball.hot <= 0) return;
    this.tmp.set(color);
    const p = ball.pos;
    this.trail.emit(p.x, p.y, p.z, 0, 0, 0, this.tmp, 0.32, 0.55 * Math.min(1, ball.hot * 2), 0, 0);
  }

  update(dt) {
    this.time += dt;
    this.flat.update(dt);
    this.glow.update(dt);
    this.trail.update(dt);
  }

  setMarker(player, color, show) {
    this.ring.visible = this.arrow.visible = !!(show && player);
    if (!show || !player) return;
    this.ring.position.set(player.pos.x, 0.03, player.pos.z);
    this.ring.material.color.set(color);
    const s = 1 + Math.sin(this.time * 6) * 0.06;
    this.ring.scale.setScalar(s);
    this.arrow.position.set(player.pos.x, 2.35 * player.height + Math.sin(this.time * 5) * 0.06, player.pos.z);
    this.arrow.material.color.set(color);
  }

  setTarget(p) {
    this.target.visible = !!p;
    if (p) this.target.position.set(p.pos.x, 0.03, p.pos.z);
  }

  setAim(player, dirX, dirZ, power) {
    this.aim.visible = !!player;
    if (!player) return;
    this.aim.position.set(player.pos.x, 0.04, player.pos.z);
    this.aim.rotation.z = Math.atan2(-dirX, -dirZ);
    this.aim.scale.y = 1 + power * 5;
    this.aim.material.color.setHSL(0.14 - power * 0.14, 1, 0.55);
  }
}
