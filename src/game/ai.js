import { PITCH, PLAYER } from '../core/constants.js';
import { clamp, rand, dist2 } from '../core/util.js';
import { choosePassTarget, predictBall } from './actions.js';

const tmp = { x: 0, y: 0, z: 0 };
// match clock for small, deterministic variations in positioning
export const aiClock = { t: 0 };

// Steering toward a point with arrival slow-down. Returns desired velocity into player.desired.
export function seek(p, tx, tz, urgency = 1, arrive = 2.5) {
  const dx = tx - p.pos.x;
  const dz = tz - p.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.25) {
    p.desired.set(0, 0, 0);
    p.sprinting = false;
    return d;
  }
  // AI saves its legs: only sprints when it matters and it has the energy
  p.sprinting = urgency > 0.8 && d > 6 && p.stamina > 0.18;
  const max = p.sprinting ? p.sprintSpeed : PLAYER.jog * p.speedMul;
  const sp = Math.min(max, (d / arrive) * max);
  p.desired.set((dx / d) * sp, 0, (dz / d) * sp);
  return d;
}

// Where would this player meet the ball (time-to-intercept search).
export function interceptPoint(p, ball) {
  for (let t = 0.1; t < 3; t += 0.1) {
    predictBall(ball, t, tmp);
    const d = dist2(p.pos.x, p.pos.z, tmp.x, tmp.z);
    if (d <= PLAYER.sprint * p.speedMul * t + 0.6) return { x: tmp.x, z: tmp.z, t, y: tmp.y };
  }
  predictBall(ball, 3, tmp);
  return { x: tmp.x, z: tmp.z, t: 3, y: tmp.y };
}

// Formation target for a player, shifted with the ball and the phase of play.
export function formationTarget(p, team, ball, attacking) {
  const L = PITCH.halfL;
  const W = PITCH.halfW;
  const s = p.slot;
  const dir = team.dir;
  const bx = ball.pos.x * dir; // ball x in this team's attacking frame
  // block moves up and down the pitch with the ball
  const shift = clamp(bx * 0.55 + (attacking ? 12 : -4), -L * 0.35, L * 0.55);
  let x = s.x * L * (attacking ? 0.85 : 0.75) + shift;
  if (s.role === 'FW') x += attacking ? 10 : 2;
  if (s.role === 'MF') x += attacking ? 4 : 0;
  if (s.role === 'DF') x = Math.min(x, bx - 4);
  x = clamp(x, -L + 4, L - 3);
  let z = s.z * W * (attacking ? 0.9 : 0.65) + ball.pos.z * (attacking ? 0.25 : 0.45);
  z = clamp(z, -W + 2, W - 2);
  // personal variation so lines never look robotic
  z += Math.sin(p.id * 7.3 + aiClock.t * 0.3) * 1.5;
  return { x: x * dir, z };
}

// Decide what an AI ball carrier does. Returns an action or null (keep dribbling).
export function carrierDecision(p, team, opp, ball, diff, match) {
  const goalX = team.dir * PITCH.halfL;
  const dGoal = dist2(p.pos.x, p.pos.z, goalX, 0);
  let nearestOpp = 99;
  let nearest = null;
  for (const o of opp.players) {
    const d = dist2(o.pos.x, o.pos.z, p.pos.x, p.pos.z);
    if (d < nearestOpp) {
      nearestOpp = d;
      nearest = o;
    }
  }
  const angle = Math.abs(Math.atan2(p.pos.z, Math.abs(goalX - p.pos.x)));
  if (!p.isKeeper) {
    if (dGoal < 12 && angle < 1.0) return { type: 'shoot' };
    if (dGoal < 17 && angle < 0.85 && Math.random() < (nearestOpp < 3 ? 0.5 : 0.25)) return { type: 'shoot' };
    if (dGoal < 26 && angle < 0.6 && Math.random() < 0.07) return { type: 'shoot' };
  }
  if (p.isKeeper) {
    const choice = choosePassTarget(p, team, opp, team.dir, 0, false);
    if (choice.target && choice.score > -1.2) return { type: 'pass', target: choice.target };
    return { type: 'clear' };
  }
  if (nearestOpp < 2.4) {
    const r = Math.random();
    if (r < 0.18 && p.skillCooldown <= 0) return { type: 'skill' };
    const choice = choosePassTarget(p, team, opp, 0, 0, false);
    if (choice.target && choice.score > -0.6) return { type: 'pass', target: choice.target };
  }
  // look for a forward pass now and then
  if (match.time - (p.lastLook || 0) > 0.9) {
    p.lastLook = match.time;
    const choice = choosePassTarget(p, team, opp, team.dir, 0, true, true);
    if (choice.target) {
      const gain = (choice.target.pos.x - p.pos.x) * team.dir;
      if (gain > 5 && choice.score > 0.3 && Math.random() < 0.6 * diff.accuracy) return { type: 'pass', target: choice.target, through: gain > 16 };
    }
    // crosses from wide areas near the box
    if (Math.abs(p.pos.z) > PITCH.halfW * 0.55 && dGoal < 26 && Math.random() < 0.5) return { type: 'cross' };
  }
  return null;
}

// Dribble direction toward goal, swerving around nearby defenders.
export function dribbleDir(p, team, opp) {
  const goalX = team.dir * (PITCH.halfL + 2);
  let dx = goalX - p.pos.x;
  let dz = (0 - p.pos.z) * 0.6;
  const l = Math.hypot(dx, dz) || 1;
  dx /= l;
  dz /= l;
  for (const o of opp.players) {
    const ox = p.pos.x - o.pos.x;
    const oz = p.pos.z - o.pos.z;
    const d = Math.hypot(ox, oz);
    if (d < 6 && d > 0.01) {
      const ahead = (o.pos.x - p.pos.x) * team.dir > -1;
      if (!ahead) continue;
      const w = ((6 - d) / 6) * 1.6;
      dx += (ox / d) * w * 0.5;
      dz += (oz / d) * w * 1.2;
    }
  }
  // keep away from the touchlines
  if (Math.abs(p.pos.z) > PITCH.halfW - 4) dz -= Math.sign(p.pos.z) * 0.8;
  const n = Math.hypot(dx, dz) || 1;
  return { x: dx / n, z: dz / n };
}

export function randomAimZ(keeper) {
  // aim away from where the keeper stands
  const k = keeper ? keeper.pos.z : 0;
  const side = k > 0.3 ? -1 : k < -0.3 ? 1 : Math.random() < 0.5 ? -1 : 1;
  return side * rand(0.45, 0.95);
}
