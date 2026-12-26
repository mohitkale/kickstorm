import { BALL, PITCH } from '../core/constants.js';
import { clamp, rand, pointSegDist } from '../core/util.js';

// Distance a ground pass rolls before slowing to vEnd, using the same friction model as Ball.step.
function rollDistance(v0, vEnd) {
  let v = v0;
  let d = 0;
  const dt = 1 / 60;
  for (let i = 0; i < 600 && v > vEnd; i++) {
    v -= BALL.rollFriction * dt + v * 0.35 * dt;
    d += v * dt;
  }
  return d;
}

export function groundPassSpeed(dist, vEnd = 5.5) {
  let lo = 3;
  let hi = 40;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (rollDistance(mid, vEnd) < dist) lo = mid;
    else hi = mid;
  }
  return clamp((lo + hi) / 2, 7, 30);
}

// Time for a ground pass of speed v0 to cover dist.
export function groundPassTime(v0, dist) {
  let v = v0;
  let d = 0;
  let t = 0;
  const dt = 1 / 60;
  while (d < dist && v > 0.3 && t < 6) {
    v -= BALL.rollFriction * dt + v * 0.35 * dt;
    d += v * dt;
    t += dt;
  }
  return t;
}

// How exposed a pass lane is to the opponents (0 = clean, bigger = risky).
export function laneRisk(ax, az, bx, bz, opponents) {
  let risk = 0;
  for (const o of opponents) {
    const d = pointSegDist(o.pos.x, o.pos.z, ax, az, bx, bz);
    if (d < 2.6) risk += (2.6 - d) / 2.6;
  }
  return risk;
}

// Pick the best teammate to receive a pass, optionally biased by a direction.
export function choosePassTarget(passer, team, opp, dirX, dirZ, hasDir, forwardOnly = false) {
  let best = null;
  let bestScore = -1e9;
  const atk = team.dir;
  for (const t of team.players) {
    if (t === passer) continue;
    const dx = t.pos.x - passer.pos.x;
    const dz = t.pos.z - passer.pos.z;
    const L = Math.hypot(dx, dz);
    if (L < 3 || L > 48) continue;
    const cos = hasDir ? (dx * dirX + dz * dirZ) / L : 0;
    if (hasDir && cos < 0.35) continue;
    const fwd = (dx * atk) / L;
    if (forwardOnly && fwd < 0.1) continue;
    const risk = laneRisk(passer.pos.x, passer.pos.z, t.pos.x, t.pos.z, opp.players);
    let nearestOpp = 99;
    for (const o of opp.players) nearestOpp = Math.min(nearestOpp, Math.hypot(o.pos.x - t.pos.x, o.pos.z - t.pos.z));
    let score = (hasDir ? cos * 3 : 0) + fwd * 1.2 - L / 35 - risk * 1.4 + Math.min(nearestOpp, 8) * 0.12;
    if (t.isKeeper) score -= 2.5;
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }
  return { target: best, score: bestScore };
}

// Velocity to send a ground pass to (and slightly ahead of) a receiver.
export function passVelocity(passer, receiver, ball) {
  const lead = Math.hypot(receiver.pos.x - ball.pos.x, receiver.pos.z - ball.pos.z) / 16;
  const tx = receiver.pos.x + receiver.vel.x * lead * 0.9;
  const tz = receiver.pos.z + receiver.vel.z * lead * 0.9;
  const dx = tx - ball.pos.x;
  const dz = tz - ball.pos.z;
  const L = Math.hypot(dx, dz) || 1;
  const v = groundPassSpeed(L);
  return { vx: (dx / L) * v, vy: 0, vz: (dz / L) * v, tx, tz };
}

// Lofted ball / cross landing at (tx, tz).
export function loftVelocity(ball, tx, tz, hang = 1) {
  const dx = tx - ball.pos.x;
  const dz = tz - ball.pos.z;
  const L = Math.hypot(dx, dz) || 1;
  const T = clamp(L / 17, 0.75, 2.3) * hang;
  const h = (L / T) * (1 + L * 0.0042);
  const vy = (BALL.gravity * T) / 2 + 0.6;
  return { vx: (dx / L) * h, vy, vz: (dz / L) * h, T };
}

// A shot at goal. aimZ in [-1, 1] across the goal mouth. power 0..1.
export function shotVelocity(ball, goalX, aimZ, power, accuracy, curl = 0) {
  const hw = PITCH.goalWidth / 2 - 0.35;
  let tz = clamp(aimZ, -1, 1) * hw;
  let ty = power < 0.35 ? 0.25 : power < 0.75 ? 0.5 + (power - 0.35) * 2.6 : 1.55 + (power - 0.75) * 2.2;
  const dx0 = goalX - ball.pos.x;
  const dz0 = tz - ball.pos.z;
  const dist = Math.hypot(dx0, dz0);
  // errors grow with distance, power and lack of skill
  const err = (1 - accuracy) * (0.6 + dist / 11) + (power > 0.93 ? (power - 0.93) * 30 : 0);
  tz += rand(-1, 1) * err * 1.4;
  ty += rand(-0.4, 1) * err * 0.9;
  if (power > 0.97) ty += rand(0.4, 1.6);
  const speed = 14 + power * 17;
  // pre-aim against the curl
  const spinY = curl * 9;
  const tFlight = dist / (speed * 0.92);
  const latAcc = BALL.magnus * spinY * speed * speed * 0.15;
  const curlDisp = 0.5 * latAcc * tFlight * tFlight;
  const dx = goalX - ball.pos.x;
  const dz = tz - ball.pos.z;
  const L = Math.hypot(dx, dz) || 1;
  // perpendicular of (dx,dz) consistent with the Magnus formula: a = s*(vz, -vx)
  const px = dz / L;
  const pz = -dx / L;
  const ax = dx - px * curlDisp;
  const az = dz - pz * curlDisp;
  const AL = Math.hypot(ax, az) || 1;
  const t = L / (speed * 0.9);
  const vy = (ty - ball.pos.y) / t + 0.5 * BALL.gravity * t;
  return { vx: (ax / AL) * speed, vy: clamp(vy, -2, 14), vz: (az / AL) * speed, spinY, speed };
}

// Ball state at time t ahead, using a cheap prediction (no collisions).
export function predictBall(ball, t, out) {
  const p = ball.pos;
  const v = ball.vel;
  if (p.y > BALL.radius + 0.05 || v.y > 0.5) {
    const k = Math.exp(-BALL.drag * Math.hypot(v.x, v.y, v.z) * t * 0.5);
    out.x = p.x + v.x * t * k;
    out.z = p.z + v.z * t * k;
    out.y = Math.max(BALL.radius, p.y + v.y * t - 0.5 * BALL.gravity * t * t);
  } else {
    const h = Math.hypot(v.x, v.z);
    // integrate the rolling model analytically-ish
    let s = h;
    let d = 0;
    const dt = 1 / 30;
    for (let tt = 0; tt < t && s > 0.05; tt += dt) {
      s -= BALL.rollFriction * dt + s * 0.35 * dt;
      d += Math.max(0, s) * dt;
    }
    out.x = p.x + (h ? (v.x / h) * d : 0);
    out.z = p.z + (h ? (v.z / h) * d : 0);
    out.y = BALL.radius;
  }
  return out;
}
