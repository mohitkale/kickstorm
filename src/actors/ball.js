import * as THREE from 'three';
import { BALL, PITCH } from '../core/constants.js';

function ballTexture() {
  // original panel design: white base, angular "storm" panels in two colours
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#f7f7f7';
  g.fillRect(0, 0, 512, 256);
  const cols = ['#ff3b30', '#1b1f3b'];
  for (let i = 0; i < 8; i++) {
    const x = i * 64 + 10;
    const y = 50 + (i % 2) * 110;
    g.fillStyle = cols[i % 2];
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 40, y - 18);
    g.lineTo(x + 52, y + 14);
    g.lineTo(x + 22, y + 40);
    g.closePath();
    g.fill();
  }
  g.strokeStyle = 'rgba(0,0,0,0.18)';
  g.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    g.moveTo(i * 64, 0);
    g.lineTo(i * 64 + 32, 256);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Ball {
  constructor(scene) {
    this.pos = new THREE.Vector3(0, BALL.radius, 0);
    this.vel = new THREE.Vector3();
    this.spin = new THREE.Vector3(); // angular velocity (rad/s)
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL.radius, 24, 16),
      new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.35, metalness: 0.05 }),
    );
    scene.add(this.mesh);
    const sc = document.createElement('canvas');
    sc.width = sc.height = 64;
    const g = sc.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.6)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.3, 16),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    scene.add(this.shadow);
    this.owner = null;
    this.lastTouch = null; // player
    this.inNet = null;
    this.hot = 0; // >0 after a power shot: drives the trail effect
    this.events = [];
  }

  place(x, z) {
    this.pos.set(x, BALL.radius, z);
    this.vel.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.owner = null;
    this.inNet = null;
    this.hot = 0;
  }

  kick(vx, vy, vz, spinY = 0, by = null) {
    this.vel.set(vx, vy, vz);
    this.spin.set(0, spinY, 0);
    this.owner = null;
    if (by) this.lastTouch = by;
  }

  step(dt, goals) {
    if (this.owner) return;
    const p = this.pos;
    const v = this.vel;
    const r = BALL.radius;
    const speed = v.length();
    const airborne = p.y > r + 0.02 || v.y > 0.5;

    if (airborne) {
      v.y -= BALL.gravity * dt;
      // drag
      const k = BALL.drag * speed;
      v.x -= v.x * k * dt;
      v.y -= v.y * k * dt;
      v.z -= v.z * k * dt;
      // Magnus (only the vertical spin axis matters for curl)
      const sy = this.spin.y;
      v.x += BALL.magnus * sy * v.z * dt * speed * 0.15;
      v.z += -BALL.magnus * sy * v.x * dt * speed * 0.15;
    } else {
      // rolling
      const h = Math.hypot(v.x, v.z);
      if (h > 0) {
        const dec = Math.min(h, BALL.rollFriction * dt + h * 0.35 * dt);
        v.x -= (v.x / h) * dec;
        v.z -= (v.z / h) * dec;
      }
      const sy = this.spin.y;
      v.x += BALL.magnus * sy * v.z * dt * 0.6;
      v.z += -BALL.magnus * sy * v.x * dt * 0.6;
      v.y = 0;
      p.y = r;
    }
    this.spin.multiplyScalar(Math.exp(-BALL.spinDecay * dt));

    const prev = p.clone();
    p.addScaledVector(v, dt);

    if (p.y < r) {
      p.y = r;
      if (v.y < -1.2) {
        v.y = -v.y * BALL.restitution;
        v.x *= 0.86;
        v.z *= 0.86;
        this.events.push({ type: 'bounce', power: Math.min(1, Math.abs(v.y) / 8) });
      } else v.y = 0;
    }

    this._goalCollisions(prev, goals);
    if (this.hot > 0) this.hot -= dt;
  }

  _goalCollisions(prev, goals) {
    const p = this.pos;
    const v = this.vel;
    const r = BALL.radius;
    const hw = PITCH.goalWidth / 2;
    const gh = PITCH.goalHeight;
    const pr = 0.06 + r;
    for (const goal of goals) {
      const gx = goal.x;
      const s = goal.side;
      // posts (vertical cylinders)
      for (const zp of [-hw, hw]) {
        const dx = p.x - gx;
        const dz = p.z - zp;
        const d = Math.hypot(dx, dz);
        if (d < pr && p.y < gh + r) {
          const nx = dx / (d || 1);
          const nz = dz / (d || 1);
          const vn = v.x * nx + v.z * nz;
          if (vn < 0) {
            v.x -= 1.7 * vn * nx;
            v.z -= 1.7 * vn * nz;
            this.events.push({ type: 'post', power: Math.min(1, -vn / 20) });
          }
          p.x = gx + nx * pr;
          p.z = zp + nz * pr;
        }
      }
      // crossbar (horizontal cylinder along z at height gh)
      if (Math.abs(p.z) < hw + 0.1) {
        const dx = p.x - gx;
        const dy = p.y - gh;
        const d = Math.hypot(dx, dy);
        if (d < pr) {
          const nx = dx / (d || 1);
          const ny = dy / (d || 1);
          const vn = v.x * nx + v.y * ny;
          if (vn < 0) {
            v.x -= 1.7 * vn * nx;
            v.y -= 1.7 * vn * ny;
            this.events.push({ type: 'post', power: Math.min(1, -vn / 20) });
          }
          p.x = gx + nx * pr;
          p.y = gh + ny * pr;
        }
      }
      // inside the goal: net box catches the ball
      const behind = (p.x - gx) * s; // >0 behind goal line
      if (behind > 0 && behind < PITCH.goalDepth + 0.6 && Math.abs(p.z) < hw + 0.5 && p.y < gh + 0.3) {
        const wasIn = (prev.x - gx) * s > 0;
        const fromFront = !wasIn && Math.abs(prev.z) < hw && prev.y < gh;
        if (fromFront || this.inNet === goal) {
          if (this.inNet !== goal) this.inNet = goal;
          // back net
          if (behind > PITCH.goalDepth - r) {
            goal.impact(p.x, p.y, p.z, v.x * 0.06, v.y * 0.06, v.z * 0.06, 1);
            p.x = gx + s * (PITCH.goalDepth - r);
            v.x *= -0.15;
            v.z *= 0.4;
            v.y *= 0.5;
            this.events.push({ type: 'net', power: Math.min(1, v.length() / 10 + 0.3) });
          }
          // side nets
          if (Math.abs(p.z) > hw - r) {
            goal.impact(p.x, p.y, p.z, v.x * 0.04, 0, v.z * 0.08, 0.7);
            p.z = Math.sign(p.z) * (hw - r);
            v.z *= -0.2;
            v.x *= 0.6;
          }
          // roof
          if (p.y > gh - r * 2) {
            p.y = gh - r * 2;
            if (v.y > 0) v.y *= -0.2;
          }
        } else if (!wasIn) {
          // hitting outside of side netting
          if (Math.abs(prev.z) >= hw && Math.abs(p.z) < hw + 0.5) {
            goal.impact(p.x, p.y, p.z, 0, 0, v.z * 0.05, 0.5);
            p.z = Math.sign(prev.z) * (hw + 0.5);
            v.z *= -0.25;
            v.x *= 0.5;
          } else if (prev.y >= gh) {
            p.y = gh + 0.3;
            v.y = Math.abs(v.y) * 0.25;
          }
        }
      }
    }
  }

  render(dt) {
    const p = this.pos;
    this.mesh.position.copy(p);
    // roll / spin visual
    const v = this.vel;
    const h = Math.hypot(v.x, v.z);
    if (h > 0.01) {
      const axis = new THREE.Vector3(v.z, 0, -v.x).normalize();
      this.mesh.rotateOnWorldAxis(axis, (h / BALL.radius) * dt);
    }
    if (this.spin.y) this.mesh.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), this.spin.y * dt);
    this.shadow.position.set(p.x, 0.012, p.z);
    const s = 1 / (1 + p.y * 0.25);
    this.shadow.scale.setScalar(s);
    this.shadow.material.opacity = s;
  }
}
