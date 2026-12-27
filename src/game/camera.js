import * as THREE from 'three';
import { PITCH } from '../core/constants.js';
import { clamp, damp } from '../core/util.js';

// Broadcast-style camera with goal, replay and intro shots, plus trauma-based shake.
export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.look = new THREE.Vector3();
    this.pos = new THREE.Vector3(0, 30, 40);
    this.trauma = 0;
    this.flip = false;
    this.mode = 'intro';
    this.modeT = 0;
    this.zoom = 1;
    this.orbit = 0;
  }

  setMode(m) {
    if (this.mode !== m) {
      this.mode = m;
      this.modeT = 0;
    }
  }

  shake(amount) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  resize(aspect) {
    const hfov = (58 * Math.PI) / 180;
    let v = 2 * Math.atan(Math.tan(hfov / 2) / aspect);
    v = clamp(v, (30 * Math.PI) / 180, ((aspect < 1 ? 78 : 70) * Math.PI) / 180);
    this.cam.fov = (v * 180) / Math.PI;
    this.portrait = aspect < 1;
    this.cam.aspect = aspect;
    this.cam.updateProjectionMatrix();
  }

  update(dt, match, ball) {
    this.modeT += dt;
    const c = this.cam;
    const bx = ball.pos.x;
    const bz = ball.pos.z;
    let tl;
    let tp;
    let lam = 4;
    switch (this.mode) {
      case 'intro': {
        const t = this.modeT;
        const a = -1.1 + t * 0.34;
        const r = 44 - t * 4;
        tl = new THREE.Vector3(0, 0, 0);
        tp = new THREE.Vector3(Math.sin(a) * r, 15 - t * 1.5, Math.cos(a) * r * 0.8);
        lam = 30;
        break;
      }
      case 'play':
      default: {
        if (this.portrait) {
          // portrait: look up the pitch from behind, so you attack up the screen
          const ax = clamp(bx + 7, -PITCH.halfL + 4, PITCH.halfL - 2);
          const az = clamp(bz * 0.85, -PITCH.halfW + 6, PITCH.halfW - 6);
          tl = new THREE.Vector3(ax, 0.5, az);
          tp = new THREE.Vector3(ax - 19, 17, az);
          lam = 3.2;
          break;
        }
        const nearGoal = clamp((Math.abs(bx) - PITCH.halfL * 0.55) / (PITCH.halfL * 0.45), 0, 1);
        const z = this.portrait ? 1.35 : 1;
        const lx = clamp(bx * 0.93, -PITCH.halfL + 6, PITCH.halfL - 6);
        const lz = clamp(bz * 0.55 - 1.5, -PITCH.halfW * 0.5, PITCH.halfW * 0.35);
        tl = new THREE.Vector3(lx, 0.5, lz);
        const h = (12.5 - nearGoal * 1.5) * z;
        const d = (21 - nearGoal * 2.5) * z;
        tp = new THREE.Vector3(lx - Math.sign(bx) * nearGoal * 3, h, lz + d);
        lam = 3.2;
        break;
      }
      case 'goal': {
        const s = match.lastScorer;
        const sp = s ? s.pos : ball.pos;
        // stay on the pitch side of the scorer so the stands are the backdrop
        const base = Math.atan2(-sp.x, -sp.z + 6);
        const a = base + Math.sin(this.modeT * 0.5) * 0.7;
        tl = new THREE.Vector3(sp.x, 1.1, sp.z);
        const r = 5.5 + this.modeT * 0.4;
        tp = new THREE.Vector3(sp.x + Math.sin(a) * r, 1.8 + this.modeT * 0.25, sp.z + Math.cos(a) * r);
        lam = this.modeT < 0.15 ? 40 : 4;
        break;
      }
      case 'replay': {
        const prog = match.replayStep / Math.max(1, match.replayFrozen.length - 1);
        const goalSide = Math.sign(bx) || 1;
        if (prog < 0.55) {
          // low, close follow shot from the side
          tl = new THREE.Vector3(bx, Math.max(0.6, ball.pos.y * 0.6), bz);
          tp = new THREE.Vector3(bx - goalSide * 5, 4.2, bz + 11);
        } else {
          // behind the goal as the ball comes in
          tl = new THREE.Vector3(bx, Math.max(0.5, ball.pos.y), bz);
          tp = new THREE.Vector3(goalSide * (PITCH.halfL + 4.2), 2.6, bz * 0.3 + 1.2);
        }
        lam = this.modeT < 0.1 || Math.abs(prog - 0.55) < 0.02 ? 50 : 5;
        break;
      }
      case 'penalty': {
        // behind the penalty taker, looking at the goal
        const r = match && match.restart;
        const side = r ? r.team.dir : Math.sign(bx) || 1;
        const gx = side * PITCH.halfL;
        tl = new THREE.Vector3(gx, 1.3, 0);
        tp = new THREE.Vector3(gx - side * (PITCH.penaltySpot + 7.5), 2.6, 1.2);
        if (!r && match && match.shootout && match.shootout.phase !== 'aim') {
          // follow the ball a little after the kick
          tl.set(gx, Math.max(1, ball.pos.y), ball.pos.z * 0.6);
        }
        lam = this.modeT < 0.1 ? 40 : 3;
        break;
      }
      case 'fulltime': {
        const a = this.modeT * 0.12;
        tl = new THREE.Vector3(0, 0, 0);
        tp = new THREE.Vector3(Math.sin(a) * 40, 14, Math.cos(a) * 30);
        lam = 2;
        break;
      }
      case 'menu': {
        const a = this.modeT * 0.07;
        tl = new THREE.Vector3(0, 2, 0);
        tp = new THREE.Vector3(Math.sin(a) * 42, 11 + Math.sin(this.modeT * 0.2) * 3, Math.cos(a) * 30);
        lam = 2;
        break;
      }
    }
    this.look.x = damp(this.look.x, tl.x, lam * 1.2, dt);
    this.look.y = damp(this.look.y, tl.y, lam * 1.2, dt);
    this.look.z = damp(this.look.z, tl.z, lam * 1.2, dt);
    this.pos.x = damp(this.pos.x, tp.x, lam, dt);
    this.pos.y = damp(this.pos.y, tp.y, lam, dt);
    this.pos.z = damp(this.pos.z, tp.z, lam, dt);
    c.position.copy(this.pos);
    // shake
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const s = this.trauma * this.trauma;
    if (s > 0) {
      const t = performance.now() * 0.001;
      c.position.x += Math.sin(t * 61) * s * 0.9;
      c.position.y += Math.sin(t * 47 + 1) * s * 0.6;
      c.position.z += Math.sin(t * 53 + 2) * s * 0.5;
    }
    c.lookAt(this.look);
  }
}
