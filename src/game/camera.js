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

  // Move (and if needed pull back) the shot until both the ball and the player you control
  // sit inside the screen with a margin. The ball always wins if both cannot fit.
  _frame(tl, tp, ballPos, youPos, extra) {
    const sc = this._sc || (this._sc = new THREE.PerspectiveCamera());
    sc.fov = this.cam.fov;
    sc.aspect = this.cam.aspect;
    sc.near = this.cam.near;
    sc.far = this.cam.far;
    sc.updateProjectionMatrix();
    const off = tp.clone().sub(tl);
    const v = new THREE.Vector3();
    const pts = [new THREE.Vector3(ballPos.x, Math.max(0.1, ballPos.y), ballPos.z), new THREE.Vector3(youPos.x, 1, youPos.z), new THREE.Vector3(youPos.x, 0, youPos.z)];
    // anything else that should be in shot, like the team-mate a training drill asks you to pass to
    if (extra) pts.push(new THREE.Vector3(extra.pos.x, 1, extra.pos.z));
    const mx = 0.84;
    const safe = this.safe || { top: 0.8, bottom: -0.8 };
    // the band between the top HUD and the bottom controls; if it is very thin, use the middle
    const yTop = Math.max(safe.top, safe.bottom + 0.5);
    const yBot = Math.min(safe.bottom, yTop - 0.5);
    const yMid = (yTop + yBot) / 2;
    const yHalf = (yTop - yBot) / 2;
    const look = tl.clone();
    const tryFit = (z) => {
      look.copy(tl);
      for (let it = 0; it < 10; it++) {
        sc.position.copy(look).addScaledVector(off, z);
        sc.lookAt(look);
        sc.updateMatrixWorld();
        let worst = null;
        let wv = 0;
        for (const q of pts) {
          v.copy(q).project(sc);
          const over = Math.max(Math.abs(v.x) / mx, Math.abs(v.y - yMid) / yHalf, v.z > 1 ? 9 : 0);
          if (over > 1 && over > wv) {
            wv = over;
            worst = q;
          }
        }
        if (!worst) return true;
        look.x += (worst.x - look.x) * 0.3;
        look.z += (worst.z - look.z) * 0.3;
      }
      return false;
    };
    for (const z of [1, 1.15, 1.3, 1.45, 1.6]) {
      if (tryFit(z)) {
        tl.copy(look);
        tp.copy(look).addScaledVector(off, z);
        return;
      }
    }
    // cannot fit both: frame the ball only, and if even that fails, centre on it
    pts.length = 1;
    if (tryFit(1.15)) {
      tl.copy(look);
      tp.copy(look).addScaledVector(off, 1.15);
    } else {
      tl.set(ballPos.x, tl.y, ballPos.z);
      tp.copy(tl).add(off);
    }
  }

  snap() {
    this.snapFrames = 2;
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
        // portrait's tall view would show mostly crowd, so it comes in higher and steeper
        const r = (this.portrait ? 30 : 44) - t * 4;
        tl = new THREE.Vector3(0, 0, 0);
        tp = new THREE.Vector3(Math.sin(a) * r, (this.portrait ? 30 : 15) - t * 1.5, Math.cos(a) * r * 0.8);
        lam = 30;
        break;
      }
      case 'play':
      default: {
        if (this.portrait) {
          // portrait: look up the pitch from behind, so you attack up the screen
          // near the bottom goal the camera rises and looks back at it, so the goalmouth
          // stays above the thumbs instead of sliding under the controls
          const low = clamp((-bx - PITCH.halfL * 0.4) / (PITCH.halfL * 0.5), 0, 1);
          const ax = clamp(bx + 5 - low * 8, -PITCH.halfL - 1, PITCH.halfL - 2);
          const az = clamp(bz * 0.9, -PITCH.halfW + 5, PITCH.halfW - 5);
          tl = new THREE.Vector3(ax, 0.5, az);
          tp = new THREE.Vector3(ax - 14 + low * 3, 12.5 + low * 4, az);
          // defending the bottom goal: keep the goalmouth itself in the clear part of the screen
          this._goalPt = low > 0.2 ? { pos: { x: -PITCH.halfL + 1, z: clamp(bz * 0.4, -3, 3) } } : null;
          lam = 4.5 + Math.min(5, ball.vel.length() / 5);
          break;
        }
        const nearGoal = clamp((Math.abs(bx) - PITCH.halfL * 0.55) / (PITCH.halfL * 0.45), 0, 1);
        const z = this.portrait ? 1.35 : 1;
        const lx = clamp(bx * 0.93, -PITCH.halfL + 6, PITCH.halfL - 6);
        // the near touchline is under the camera, so look further towards it when the ball goes there
        const lz = clamp(bz > 0 ? bz * 0.92 - 3 : bz * 0.55 - 1.5, -PITCH.halfW * 0.5, PITCH.halfW * 0.85);
        tl = new THREE.Vector3(lx, 0.5, lz);
        const h = (12.5 - nearGoal * 1.5) * z;
        const d = (21 - nearGoal * 2.5) * z;
        tp = new THREE.Vector3(lx - Math.sign(bx) * nearGoal * 3, h, lz + d);
        // keep up with long balls
        lam = 3.2 + Math.min(5, ball.vel.length() / 6);
        break;
      }
      case 'goal': {
        const s = match.lastScorer;
        const sp = s ? s.pos : ball.pos;
        // stay on the pitch side of the scorer so the stands are the backdrop, and pick the
        // angle with the clearest view (nobody standing between the camera and the scorer)
        const base = Math.atan2(-sp.x, -sp.z + 6);
        const r = (this.portrait ? 7.5 : 5.5) + this.modeT * 0.4;
        if (this.modeT < 0.05 || this._goalScorer !== s) {
          this._goalScorer = s;
          let best = 0;
          let bestScore = -1e9;
          for (let k = -6; k <= 6; k++) {
            const off = k * 0.2;
            const a = base + off;
            const cx = sp.x + Math.sin(a) * r;
            const cz = sp.z + Math.cos(a) * r;
            let clear = 9;
            if (match) {
              for (const t of match.teams)
                for (const p of t.players) {
                  if (p === s) continue;
                  // distance from p to the segment camera -> scorer
                  const vx = sp.x - cx;
                  const vz = sp.z - cz;
                  const L2 = vx * vx + vz * vz || 1;
                  const u = clamp(((p.pos.x - cx) * vx + (p.pos.z - cz) * vz) / L2, 0, 1);
                  const d = Math.hypot(cx + vx * u - p.pos.x, cz + vz * u - p.pos.z);
                  if (u > 0.05 && u < 0.95) clear = Math.min(clear, d);
                }
            }
            const score = Math.min(clear, 2.5) - Math.abs(off) * 0.4;
            if (score > bestScore) {
              bestScore = score;
              best = off;
            }
          }
          this._goalAngle = base + best;
        }
        const a = this._goalAngle + Math.sin(this.modeT * 0.5) * 0.3;
        tl = new THREE.Vector3(sp.x, this.portrait ? 0.9 : 1.1, sp.z);
        tp = new THREE.Vector3(sp.x + Math.sin(a) * r, (this.portrait ? 2.6 : 1.8) + this.modeT * 0.25, sp.z + Math.cos(a) * r);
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
          // high enough to look over the crossbar, not through it
          tp = new THREE.Vector3(goalSide * (PITCH.halfL + 6), 3.8, bz * 0.3 + 1.2);
        }
        lam = this.modeT < 0.1 || Math.abs(prog - 0.55) < 0.02 ? 50 : 5;
        break;
      }
      case 'penalty': {
        // behind the penalty taker, looking at the goal
        const r = match && match.restart;
        const side = r ? r.team.dir : Math.sign(bx) || 1;
        const gx = side * PITCH.halfL;
        // high enough that the ball at the taker's feet stays in shot
        tl = new THREE.Vector3(gx, 0.6, 0);
        tp = new THREE.Vector3(gx - side * (PITCH.penaltySpot + 9.5), 3.2, 1.2);
        if (!r && match && match.shootout && match.shootout.phase !== 'aim') {
          // follow the ball a little after the kick
          tl.set(gx, Math.max(1, ball.pos.y), ball.pos.z * (this.portrait ? 0.15 : 0.6));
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
    if ((this.mode === 'play' || !this.mode) && match && match.userTeam >= 0) {
      const you = match.teams[match.userTeam].active;
      if (you) this._frame(tl, tp, ball.pos, you.pos, match.cameraFocus || (this.portrait && (this.mode === 'play' || !this.mode) ? this._goalPt : null));
    }
    if (this.snapFrames > 0) {
      // a cut: jump straight to the new shot instead of sweeping across the pitch
      this.snapFrames--;
      lam = 1e4;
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
