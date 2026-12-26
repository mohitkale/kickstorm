import * as THREE from 'three';
import { PITCH, PLAYER, BALL, FORMATIONS, DIFFICULTY } from '../core/constants.js';
import { clamp, rand, pick, dist2, angleDiff } from '../core/util.js';
import { Player } from '../actors/player.js';
import { seek, interceptPoint, formationTarget, carrierDecision, dribbleDir, randomAimZ, aiClock } from './ai.js';
import { choosePassTarget, passVelocity, loftVelocity, shotVelocity, predictBall } from './actions.js';

const KICK_DUR = 0.3;
const KICK_IMPACT = 0.52; // fraction of KICK_DUR when the foot meets the ball
const REPLAY_SECONDS = 6;

export class Match {
  constructor(ctx, opts) {
    this.ctx = ctx; // { scene, ball, goals, sound, fx, stadium, hud, camera }
    this.opts = opts;
    this.diff = DIFFICULTY[opts.difficulty] || DIFFICULTY.normal;
    this.size = opts.size || 7;
    this.duration = opts.duration || 180; // real seconds for the whole match
    this.time = 0; // game clock in real seconds
    this.score = [0, 0];
    this.stats = [
      { shots: 0, onTarget: 0, poss: 0, passes: 0, tackles: 0 },
      { shots: 0, onTarget: 0, poss: 0, passes: 0, tackles: 0 },
    ];
    this.state = 'intro';
    this.stateT = 0;
    this.slowmo = 1;
    this.events = [];
    this.replay = [];
    this.replayStep = 0;
    this.userTeam = opts.demo ? -1 : 0;
    this.lastScorer = null;
    this.goldenGoal = false;
    this.switchCooldown = 0;
    this.idleStick = 0;
    this.shotCharge = 0;
    this.passCharge = 0;
    this.assist = opts.assist !== false;

    const formation = FORMATIONS[this.size];
    this.teams = [0, 1].map((ti) => {
      const info = ti === 0 ? opts.home : opts.away;
      const dir = ti === 0 ? 1 : -1;
      const team = { index: ti, info, dir, players: [], active: null, goal: null };
      formation.forEach((slot, i) => {
        const pl = new Player(ctx.scene, team, i, slot, info, { speedMul: ti === 1 ? this.diff.speed : 1 });
        pl.skillCooldown = 0;
        team.players.push(pl);
      });
      team.keeper = team.players[0];
      return team;
    });
    // team 0 defends the left goal (x<0)
    this.teams[0].goal = ctx.goals[0];
    this.teams[1].goal = ctx.goals[1];
    this.kickoffTeam = 0;
    this.setupKickoff(0);
  }

  get ball() {
    return this.ctx.ball;
  }

  dispose() {
    for (const t of this.teams) for (const p of t.players) this.ctx.scene.remove(p.model.root);
  }

  other(team) {
    return this.teams[1 - team.index];
  }

  emit(type, data = {}) {
    this.events.push({ ...data, type });
  }

  // ---------- set pieces ----------

  setupKickoff(teamIndex) {
    this.kickoffTeam = teamIndex;
    this.replay.length = 0;
    const ball = this.ball;
    ball.place(0, 0);
    ball.lastTouch = null;
    for (const team of this.teams) {
      const formation = FORMATIONS[this.size];
      team.players.forEach((p, i) => {
        const s = formation[i];
        let x = s.x * PITCH.halfL * 0.95 * team.dir;
        if (Math.abs(x) < 2) x = -team.dir * 2;
        p.pos.set(x, 0, s.z * PITCH.halfW * 0.7);
        p.vel.set(0, 0, 0);
        p.desired.set(0, 0, 0);
        p.heading = team.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        p.setState('run');
        p.faceLock = null;
      });
    }
    const kt = this.teams[teamIndex];
    const taker = kt.players[kt.players.length - 1];
    taker.pos.set(-kt.dir * 0.6, 0, 0);
    const mate = kt.players[kt.players.length - 2];
    mate.pos.set(-kt.dir * 1.5, 0, 3);
    ball.owner = taker;
    this.restart = { type: 'kickoff', team: kt, taker, wait: teamIndex === this.userTeam ? 99 : 1.2 };
    if (kt.index === this.userTeam) kt.active = taker;
    else if (this.userTeam >= 0) this.teams[this.userTeam].active = this.teams[this.userTeam].players[this.size - 1];
  }

  setupRestart(type, team, x, z) {
    const ball = this.ball;
    let taker;
    if (type === 'goalkick') {
      taker = team.keeper;
      x = (team.dir > 0 ? -1 : 1) * (PITCH.halfL - 5);
      z = rand(-4, 4);
    } else {
      // nearest outfielder takes it
      let best = 1e9;
      for (const p of team.players) {
        if (p.isKeeper) continue;
        const d = dist2(p.pos.x, p.pos.z, x, z);
        if (d < best) {
          best = d;
          taker = p;
        }
      }
    }
    ball.place(x, z);
    ball.lastTouch = null;
    const off = type === 'throw' ? 0.5 : type === 'corner' ? 0.7 : 0.7;
    // stand just behind the ball, facing into the pitch
    const inX = type === 'corner' ? -Math.sign(x) : type === 'goalkick' ? team.dir : 0;
    const inZ = type === 'throw' ? -Math.sign(z) : type === 'corner' ? -Math.sign(z) * 0.6 : 0;
    const n = Math.hypot(inX, inZ) || 1;
    taker.pos.set(x - (inX / n) * off, 0, z - (inZ / n) * off);
    taker.vel.set(0, 0, 0);
    taker.heading = Math.atan2(inX, inZ);
    taker.setState('run');
    ball.owner = taker;
    // nobody may crowd the taker
    for (const t of this.teams)
      for (const p of t.players) {
        if (p === taker) continue;
        const d = dist2(p.pos.x, p.pos.z, x, z);
        if (d < 5) {
          const a = Math.atan2(p.pos.z - z, p.pos.x - x);
          p.pos.x = x + Math.cos(a) * 5;
          p.pos.z = z + Math.sin(a) * 5;
        }
      }
    if (team.index === this.userTeam && !taker.isKeeper) team.active = taker;
    this.restart = { type, team, taker, wait: team.index === this.userTeam && !taker.isKeeper ? 99 : rand(1.0, 1.6) };
    this.emit('restart', { kind: type, team: team.index });
  }

  // ---------- kicking ----------

  // Start a kick animation; the ball leaves the foot at the impact moment.
  doKick(p, vel, kind, power = 0.5) {
    const ball = this.ball;
    if (ball.owner !== p && kind !== 'volley') return;
    p.setState('kick', KICK_DUR, { kickSide: 1, variant: 0.7 + power * 0.6 });
    p.pendingKick = { at: KICK_DUR * KICK_IMPACT, vel, kind, power };
    p.faceLock = Math.atan2(vel.vx, vel.vz);
    this.restart = null;
  }

  releaseKick(p) {
    const k = p.pendingKick;
    p.pendingKick = null;
    p.faceLock = null;
    const ball = this.ball;
    if (ball.owner !== p) return;
    const v = k.vel;
    // put the ball just in front of the boot
    const d = p.dir;
    ball.pos.x = p.pos.x + d.x * 0.45;
    ball.pos.z = p.pos.z + d.z * 0.45;
    ball.pos.y = BALL.radius + 0.02;
    ball.kick(v.vx, v.vy, v.vz, v.spinY || 0, p);
    p.controlCooldown = 0.35;
    p.lastKickAt = this.time;
    this.lastKicker = p;
    this.emit('kick', { power: k.power, kind: k.kind, player: p });
    if (k.kind === 'shoot') {
      const team = p.team;
      this.stats[team.index].shots++;
      this.pendingShot = { team: team.index, player: p, time: this.time, power: k.power, from: dist2(p.pos.x, p.pos.z, team.dir * PITCH.halfL, 0) };
      if (k.power > 0.72) ball.hot = 1.2;
      this.emit('shot', { power: k.power, team: team.index });
    } else if (k.kind === 'pass' || k.kind === 'cross' || k.kind === 'through') {
      this.stats[p.team.index].passes++;
      if (k.receiver) this.passTo(p.team, k.receiver);
    }
  }

  passTo(team, receiver) {
    team.receiver = receiver;
    team.receiverUntil = this.time + 3;
    if (team.index === this.userTeam && !receiver.isKeeper) {
      team.active = receiver;
      this.switchCooldown = 0.6;
    }
  }

  pass(p, target, opts = {}) {
    const team = p.team;
    const ball = this.ball;
    let vel;
    let kind = 'pass';
    if (opts.loft || opts.cross) {
      const lead = opts.through ? 7 : 1.5;
      const tx = target.pos.x + team.dir * lead * (opts.through ? 1 : 0.3) + target.vel.x * 0.6;
      const tz = target.pos.z + target.vel.z * 0.6;
      vel = loftVelocity(ball, tx, tz, opts.cross ? 1.05 : 1);
      kind = opts.cross ? 'cross' : 'through';
    } else if (opts.through) {
      const tx = target.pos.x + team.dir * 6;
      const tz = target.pos.z * 0.9;
      const fake = { pos: { x: tx, z: tz }, vel: { x: 0, z: 0 } };
      vel = passVelocity(p, fake, ball);
      kind = 'through';
    } else {
      vel = passVelocity(p, target, ball);
    }
    // inaccuracy
    const acc = team.index === this.userTeam ? 0.96 : this.diff.accuracy;
    const e = (1 - acc) * 0.25;
    const ang = rand(-e, e);
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const vx = vel.vx * c - vel.vz * s;
    const vz = vel.vx * s + vel.vz * c;
    this.doKick(p, { vx, vy: vel.vy, vz }, kind, opts.power || 0.4);
    p.pendingKick.receiver = target;
  }

  shoot(p, aimZ, power, curl = 0) {
    const team = p.team;
    const goalX = team.dir * PITCH.halfL;
    const acc = team.index === this.userTeam ? 0.86 : this.diff.accuracy;
    // shooting on the run, under pressure or across the body costs accuracy
    const opp = this.other(team);
    let pressure = 0;
    for (const o of opp.players) {
      const d = dist2(o.pos.x, o.pos.z, p.pos.x, p.pos.z);
      if (d < 2.5) pressure += (2.5 - d) / 2.5;
    }
    const a = clamp(acc - pressure * 0.12, 0.3, 0.98);
    const v = shotVelocity(this.ball, goalX, aimZ, power, a, curl);
    this.doKick(p, v, 'shoot', power);
  }

  clear(p) {
    const team = p.team;
    const tx = team.dir * rand(10, 25) + p.pos.x;
    const tz = rand(-PITCH.halfW * 0.7, PITCH.halfW * 0.7);
    const v = loftVelocity(this.ball, clamp(tx, -PITCH.halfL + 5, PITCH.halfL - 5), tz, 1.1);
    this.doKick(p, v, 'pass', 0.8);
  }

  cross(p) {
    const team = p.team;
    // find the best header/finisher in the box
    let best = null;
    let bestD = 1e9;
    const gx = team.dir * PITCH.halfL;
    for (const t of team.players) {
      if (t === p || t.isKeeper) continue;
      const d = dist2(t.pos.x, t.pos.z, gx - team.dir * 9, 0);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (!best) return this.clear(p);
    const tx = gx - team.dir * rand(6, 11);
    const tz = rand(-5, 5);
    const v = loftVelocity(this.ball, tx, tz, 1.05);
    this.doKick(p, v, 'cross', 0.6);
    p.pendingKick.receiver = best;
  }

  skill(p) {
    if (p.skillCooldown > 0 || p.busy) return;
    const variant = Math.random() < 0.6 ? 0 : 1;
    p.setState('skill', variant === 0 ? 0.5 : 0.42, { variant });
    p.skillT = 0.55;
    p.skillCooldown = 1.4;
    // little burst in the stick / facing direction
    const d = p.dir;
    const lat = variant === 1 ? (Math.random() < 0.5 ? -1 : 1) : 0;
    p.vel.x = d.x * 6.5 + -d.z * lat * 3;
    p.vel.z = d.z * 6.5 + d.x * lat * 3;
    this.emit('skill', { player: p, name: variant === 0 ? 'ROULETTE' : 'STEP-OVER' });
  }

  tryTackle(p, slide) {
    if (p.busy || p.lockT > 0) return;
    const ball = this.ball;
    if (slide) {
      const d = p.dir;
      p.setState('slide', 0.55);
      p.vel.set(d.x * 9.5, 0, d.z * 9.5);
      p.lockT = 1.1;
      this.emit('slide', { player: p });
      return;
    }
    // standing tackle: lunge a short distance
    const carrier = ball.owner;
    const d = carrier ? dist2(p.pos.x, p.pos.z, carrier.pos.x, carrier.pos.z) : dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z);
    p.lockT = 0.45;
    if (carrier && carrier.team !== p.team && d < 1.9) {
      const dodging = carrier.skillT > 0;
      const chance = dodging ? 0.05 : p.team.index === this.userTeam ? 0.72 : 0.45 * this.diff.press;
      if (Math.random() < chance) {
        this.winBall(p, carrier);
      } else {
        p.vel.multiplyScalar(0.2);
        p.lockT = 0.75;
        if (dodging) this.emit('dodge', { player: carrier });
      }
      p.setState('kick', 0.28, { kickSide: -1, variant: 0.6 });
    }
  }

  winBall(tackler, victim) {
    const ball = this.ball;
    this.stats[tackler.team.index].tackles++;
    // knock the ball a little ahead of the tackler or take it outright
    if (Math.random() < 0.55) {
      ball.owner = tackler;
      ball.lastTouch = tackler;
    } else {
      ball.owner = null;
      const d = tackler.dir;
      ball.kick(d.x * 5 + rand(-2, 2), 0.5, d.z * 5 + rand(-2, 2), 0, tackler);
    }
    victim.controlCooldown = 0.6;
    victim.lockT = 0.5;
    if (Math.random() < 0.35) victim.setState('fallen', 0.9);
    if (tackler.team.index === this.userTeam && !tackler.isKeeper) tackler.team.active = tackler;
    this.emit('tackle', { player: tackler });
  }

  // ---------- main update ----------

  update(dt, input) {
    this.stateT += dt;
    this.switchCooldown -= dt;
    switch (this.state) {
      case 'intro':
        if (this.stateT > 3.2 || (input.anyPressed && this.userTeam >= 0)) this.toState('kickoff');
        break;
      case 'kickoff':
        if (this.stateT > 0.6) {
          this.toState('play');
          this.emit('whistle', { kind: 'short' });
        }
        break;
      case 'play':
        this.time += dt;
        this.updatePlay(dt, input);
        if (this.time >= this.duration && !this.goldenGoal) {
          if (this.score[0] === this.score[1] && this.opts.goldenGoal) {
            this.goldenGoal = true;
            this.emit('golden');
          } else this.toState('fulltime');
        }
        break;
      case 'goal':
        this.updateCelebration(dt);
        if (this.stateT > 3.6 || (this.stateT > 1.2 && input.anyPressed)) this.toState(this.replay.length > 30 ? 'replay' : 'post');
        break;
      case 'replay':
        this.replayStep += dt * 30 * 0.55;
        if (this.replayStep >= this.replay.length - 1 || (this.stateT > 0.6 && input.anyPressed)) this.toState('post');
        break;
      case 'post':
        if (this.goldenGoal) {
          this.toState('fulltime');
          break;
        }
        this.setupKickoff(this.lastConcede);
        this.toState('kickoff');
        break;
      case 'fulltime':
        this.updateCelebration(dt, true);
        break;
    }
    if (this.state === 'play' || this.state === 'goal' || this.state === 'fulltime' || this.state === 'kickoff' || this.state === 'intro') this.stepWorld(dt);
  }

  toState(s) {
    const prev = this.state;
    this.state = s;
    this.stateT = 0;
    if (s === 'replay') {
      this.replayStep = 0;
      this.replayFrozen = this.replay.slice();
      this.emit('replayStart');
    }
    if (prev === 'replay') this.emit('replayEnd');
    if (s === 'fulltime') {
      this.emit('whistle', { kind: 'end' });
      this.emit('fulltime');
      const w = this.score[0] > this.score[1] ? 0 : this.score[1] > this.score[0] ? 1 : -1;
      for (const t of this.teams)
        for (const p of t.players) {
          p.faceLock = null;
          if (w === -1) continue;
          if (t.index === w) p.setState('celebrate', 0, { variant: Math.floor(Math.random() * 4) });
          else p.setState('dejected');
        }
      this.ball.owner = null;
    }
  }

  stepWorld(dt) {
    const ball = this.ball;
    for (const team of this.teams)
      for (const p of team.players) {
        if (p.skillCooldown > 0) p.skillCooldown -= dt;
        p.update(dt);
        if (p.pendingKick && p.stateT >= p.pendingKick.at) this.releaseKick(p);
      }
    this.separate();
    if (ball.owner) this.dribble(dt);
    else ball.step(dt, this.ctx.goals);
    for (const g of this.ctx.goals) g.update(dt);
    for (const e of ball.events) this.emit('ball_' + e.type, e);
    ball.events.length = 0;
  }

  separate() {
    const all = this.teams[0].players.concat(this.teams[1].players);
    const R = PLAYER.radius * 2;
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < R && d > 0.0001) {
          const push = (R - d) * 0.5;
          a.pos.x -= (dx / d) * push;
          a.pos.z -= (dz / d) * push;
          b.pos.x += (dx / d) * push;
          b.pos.z += (dz / d) * push;
        }
      }
  }

  dribble(dt) {
    const ball = this.ball;
    const p = ball.owner;
    const d = p.dir;
    // keepers carry the ball in their hands
    if (p.isKeeper && p.holding) {
      ball.pos.set(p.pos.x + d.x * 0.35, 1.05, p.pos.z + d.z * 0.35);
      ball.vel.set(p.vel.x, 0, p.vel.z);
      return;
    }
    const sp = p.speed || 0;
    const touch = 0.5 + 0.5 * Math.sin(p.phase * 0.5);
    const ahead = PLAYER.dribbleAhead * (0.75 + Math.min(1, sp / 8) * 0.6 * touch);
    const tx = p.pos.x + d.x * ahead;
    const tz = p.pos.z + d.z * ahead;
    const k = 1 - Math.exp(-18 * dt);
    const nx = ball.pos.x + (tx - ball.pos.x) * k;
    const nz = ball.pos.z + (tz - ball.pos.z) * k;
    ball.vel.set((nx - ball.pos.x) / dt, 0, (nz - ball.pos.z) / dt);
    ball.pos.set(nx, BALL.radius, nz);
  }

  // ---------- play ----------

  updatePlay(dt, input) {
    const ball = this.ball;
    const owner = ball.owner;
    if (owner) {
      this.stats[owner.team.index].poss += dt;
      ball.lastTouch = owner;
    }
    // restart waiting
    if (this.restart) {
      this.restart.wait -= dt;
      const r = this.restart;
      if (ball.owner !== r.taker) this.restart = null;
      else if (r.wait <= 0) this.aiRestart(r);
    }
    this.userControl(dt, input);
    this.aiUpdate(dt);
    if (!ball.owner) this.looseBall(dt);
    this.keeperLogic(dt);
    this.checkBounds();
    this.recordReplay();
  }

  aiRestart(r) {
    const p = r.taker;
    const team = r.team;
    const opp = this.other(team);
    if (r.type === 'corner') return this.cross(p);
    if (r.type === 'goalkick') {
      const choice = choosePassTarget(p, team, opp, team.dir, 0, true);
      if (choice.target && choice.score > 0.5) return this.pass(p, choice.target);
      return this.clear(p);
    }
    const choice = choosePassTarget(p, team, opp, 0, 0, false);
    if (choice.target) this.pass(p, choice.target, { power: 0.3 });
    else this.clear(p);
  }

  // Stick is in screen space; the broadcast camera looks across the pitch, so x is x and up is -z.
  stickWorld(input) {
    const flip = this.ctx.camera.flip ? -1 : 1;
    return { x: input.stick.x * flip, z: -input.stick.y * flip, m: Math.min(1, Math.hypot(input.stick.x, input.stick.y)) };
  }

  userControl(dt, input) {
    if (this.userTeam < 0) return;
    const team = this.teams[this.userTeam];
    const opp = this.other(team);
    const ball = this.ball;
    let p = team.active;
    if (!p) p = team.active = team.players[this.size - 1];
    const st = this.stickWorld(input);
    const hasBall = ball.owner === p;
    const teamHasBall = ball.owner && ball.owner.team === team;
    const b = input.btn;

    // auto switch to the best defender when the ball is not ours
    if (!teamHasBall && this.switchCooldown <= 0) {
      const best = this.closestToBall(team, true);
      if (best && best !== p) {
        const dBest = dist2(best.pos.x, best.pos.z, ball.pos.x, ball.pos.z);
        const dCur = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z);
        if (dCur - dBest > 7 || (b.switch.pressed || (b.pass.pressed && !teamHasBall))) {
          team.active = p = best;
          this.switchCooldown = b.switch.pressed || b.pass.pressed ? 0.25 : 1.2;
          this.emit('switch');
        }
      }
    }
    // if a teammate has the ball, follow it
    if (teamHasBall && ball.owner !== p && !ball.owner.isKeeper) team.active = p = ball.owner;

    if (p.busy && p.state !== 'skill') {
      p.desired.set(0, 0, 0);
    } else {
      const running = st.m > 0.12;
      this.idleStick = running ? 0 : this.idleStick + dt;
      p.sprinting = b.sprint.down && running;
      const max = (p.sprinting ? PLAYER.sprint : PLAYER.jog) * (0.35 + 0.65 * st.m);
      if (running) p.desired.set(st.x * max, 0, st.z * max);
      else if (!hasBall && this.assist && this.idleStick > 0.5 && !this.restart) {
        // assisted defending/positioning when the thumb is off the stick
        if (!teamHasBall) {
          const ip = interceptPoint(p, ball);
          seek(p, ip.x, ip.z, 0.7);
        } else {
          const t = formationTarget(p, team, ball, true);
          seek(p, t.x, t.z, 0.4);
        }
      } else p.desired.set(0, 0, 0);
      if (this.restart && this.restart.taker === p) {
        // at kick-off you can simply run with the ball; other restarts need a pass
        if (this.restart.type === 'kickoff' && running) this.restart = null;
        else p.desired.set(0, 0, 0);
      }
    }

    const aimDir = st.m > 0.2 ? { x: st.x, z: st.z, has: true } : { x: p.dir.x, z: p.dir.z, has: false };

    if (hasBall && !p.busy) {
      // turn the taker of a set piece with the stick
      if (this.restart && st.m > 0.2) p.heading = Math.atan2(st.x, st.z);
      // shoot: hold to charge, release to strike
      if (b.shoot.down) {
        this.shotCharge = Math.min(1, b.shoot.held / 0.85);
        if (b.shoot.held > 1.05) this.userShoot(p, aimDir, 1, input);
      }
      if (b.shoot.released && this.shotCharge > 0) this.userShoot(p, aimDir, Math.max(0.15, this.shotCharge), input);
      // pass: tap for ground pass, hold for a lofted/through ball
      if (b.pass.down) this.passCharge = Math.min(1, b.pass.held / 0.6);
      if (b.pass.released) {
        const lofted = b.pass.heldAtRelease > 0.28;
        const choice = choosePassTarget(p, team, opp, aimDir.x, aimDir.z, aimDir.has || lofted, false);
        let target = choice.target;
        if (!target && aimDir.has) {
          const c2 = choosePassTarget(p, team, opp, 0, 0, false);
          target = c2.target;
        }
        if (target) {
          const inCrossZone = Math.abs(p.pos.z) > PITCH.halfW * 0.45 && (p.pos.x * team.dir) > PITCH.halfL * 0.45;
          if (this.restart && this.restart.type === 'corner') this.cross(p);
          else if (lofted && inCrossZone) this.cross(p);
          else this.pass(p, target, { loft: lofted, through: lofted, power: 0.3 + this.passCharge * 0.5 });
        }
        this.passCharge = 0;
      }
      if (b.skill.pressed && !this.restart) this.skill(p);
    } else {
      this.shotCharge = 0;
      this.passCharge = 0;
      if (!teamHasBall) {
        if (b.shoot.pressed) this.tryTackle(p, false);
        if (b.skill.pressed) this.tryTackle(p, true);
      }
      // first-time shot / volley when the ball arrives and shoot is held or tapped
      if (!ball.owner && b.shoot.pressed && !p.busy) {
        const d = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z);
        if (d < 1.4 && ball.pos.y < 1.3) this.volley(p, aimDir, 0.8);
      }
    }
    if (b.shoot.released) this.shotCharge = 0;
    this.userCharge = Math.max(this.shotCharge, this.passCharge);
    this.userChargeKind = this.shotCharge > 0 ? 'shoot' : this.passCharge > 0 ? 'pass' : null;
  }

  userShoot(p, aimDir, power, input) {
    const team = p.team;
    const goalX = team.dir * PITCH.halfL;
    // aim: stick across the goal picks a corner, otherwise far post from the keeper
    let aimZ;
    const keeper = this.other(team).keeper;
    if (aimDir.has) {
      const toGoalX = goalX - p.pos.x;
      const tz = p.pos.z + (aimDir.z / Math.max(0.2, Math.abs(aimDir.x) || 0.2)) * Math.abs(toGoalX) * 0.35;
      aimZ = clamp(tz / (PITCH.goalWidth / 2), -1, 1);
      if (Math.abs(aimDir.z) < 0.25) aimZ = randomAimZ(keeper) * 0.6;
    } else aimZ = randomAimZ(keeper);
    const curl = input.btn.skill.down ? -Math.sign(aimZ - p.pos.z / 10) * 0.8 : 0;
    this.shoot(p, aimZ, power, curl);
    this.shotCharge = 0;
  }

  volley(p, aimDir, power) {
    const team = p.team;
    const ball = this.ball;
    const goalX = team.dir * PITCH.halfL;
    const dGoal = dist2(p.pos.x, p.pos.z, goalX, 0);
    ball.owner = p;
    if (dGoal < 30) {
      const v = shotVelocity(ball, goalX, randomAimZ(this.other(team).keeper), power, 0.7);
      this.doKick(p, v, 'shoot', power);
    } else this.clear(p);
    p.pendingKick.at = 0.05;
  }

  closestToBall(team, outfieldOnly) {
    const ball = this.ball;
    let best = null;
    let bd = 1e9;
    for (const p of team.players) {
      if (outfieldOnly && p.isKeeper) continue;
      const d = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z) + (p.state === 'fallen' ? 6 : 0);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  aiUpdate(dt) {
    const ball = this.ball;
    aiClock.t = this.time;
    for (const team of this.teams) {
      const opp = this.other(team);
      const attacking = ball.owner ? ball.owner.team === team : ball.lastTouch ? ball.lastTouch.team === team : false;
      // who chases the loose ball / presses
      let chaser = null;
      let chaserT = 1e9;
      for (const p of team.players) {
        if (p.isKeeper) continue;
        const ip = interceptPoint(p, ball);
        const t = ip.t + (p.state === 'fallen' ? 1 : 0);
        if (t < chaserT) {
          chaserT = t;
          chaser = p;
        }
      }
      if (team.receiver && this.time > team.receiverUntil) team.receiver = null;
      const receiver = !ball.owner && team.receiver ? team.receiver : null;
      // second presser covers
      let cover = null;
      if (!attacking) {
        let bd = 1e9;
        for (const p of team.players) {
          if (p.isKeeper || p === chaser) continue;
          const d = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z);
          if (d < bd) {
            bd = d;
            cover = p;
          }
        }
      }

      for (const p of team.players) {
        if (p.isKeeper) continue; // handled by keeperLogic
        if (team.index === this.userTeam && p === team.active) continue;
        if (p.busy) {
          if (p.state !== 'skill') p.desired.set(0, 0, 0);
          continue;
        }
        if (this.restart && this.restart.taker === p) {
          p.desired.set(0, 0, 0);
          continue;
        }
        p.nextThink = (p.nextThink || 0) - dt;

        if (ball.owner === p) {
          // AI carrier
          if (p.nextThink <= 0) {
            p.nextThink = rand(0.18, 0.32);
            const act = carrierDecision(p, team, opp, ball, team.index === this.userTeam ? DIFFICULTY.normal : this.diff, this);
            if (act) {
              if (act.type === 'shoot') this.shoot(p, randomAimZ(opp.keeper), rand(0.42, 0.86), Math.random() < 0.25 ? (Math.random() < 0.5 ? -0.7 : 0.7) : 0);
              else if (act.type === 'pass') this.pass(p, act.target, { through: act.through, power: 0.4 });
              else if (act.type === 'cross') this.cross(p);
              else if (act.type === 'skill') this.skill(p);
              else if (act.type === 'clear') this.clear(p);
              continue;
            }
          }
          const dd = dribbleDir(p, team, opp);
          const sp = PLAYER.jog * 1.05 * p.speedMul;
          p.sprinting = Math.random() < 0.6;
          p.desired.set(dd.x * sp * (p.sprinting ? 1.35 : 1), 0, dd.z * sp * (p.sprinting ? 1.35 : 1));
          continue;
        }

        if (receiver === p) {
          const ip = interceptPoint(p, ball);
          seek(p, ip.x, ip.z, 1, 1.2);
          continue;
        }
        if (p === chaser && (!attacking || !ball.owner)) {
          if (ball.owner && ball.owner.team !== team) {
            // press the carrier, try to tackle when close
            const c = ball.owner;
            const ahead = c.dir;
            seek(p, c.pos.x + ahead.x * 1.2, c.pos.z + ahead.z * 1.2, this.diff.press, 1.2);
            const d = dist2(p.pos.x, p.pos.z, c.pos.x, c.pos.z);
            const rate = team.index === this.userTeam ? 0.8 : 1.2 * this.diff.press;
            if (d < 1.7 && p.lockT <= 0 && Math.random() < rate * dt * 2.2) this.tryTackle(p, Math.random() < 0.15);
          } else {
            const ip = interceptPoint(p, ball);
            seek(p, ip.x, ip.z, 1, 1);
          }
          continue;
        }
        if (p === cover && ball.owner) {
          // sit between the ball and our goal
          const gx = -team.dir * PITCH.halfL;
          const bx = ball.pos.x;
          const bz = ball.pos.z;
          const dx = gx - bx;
          const dz = 0 - bz;
          const l = Math.hypot(dx, dz) || 1;
          seek(p, bx + (dx / l) * 7, bz + (dz / l) * 7, 0.7);
          continue;
        }
        const t = formationTarget(p, team, ball, attacking);
        // attackers make runs in behind when a teammate has it
        if (attacking && ball.owner && ball.owner.team === team && (p.slot.role === 'FW' || (p.slot.role === 'MF' && p.id % 2))) {
          const lastDef = this.lastDefenderX(opp);
          t.x = team.dir > 0 ? Math.min(t.x + 6, lastDef - 0.5) : Math.max(t.x - 6, lastDef + 0.5);
        }
        seek(p, t.x, t.z, attacking ? 0.6 : 0.75);
      }
    }
  }

  lastDefenderX(team) {
    let x = team.dir > 0 ? 1e9 : -1e9;
    for (const p of team.players) {
      if (p.isKeeper) continue;
      if (team.dir > 0) x = Math.min(x, p.pos.x);
      else x = Math.max(x, p.pos.x);
    }
    return x;
  }

  looseBall(dt) {
    const ball = this.ball;
    let best = null;
    let bd = 1e9;
    const speed = ball.vel.length();
    for (const team of this.teams)
      for (const p of team.players) {
        if (p.controlCooldown > 0 || p.state === 'fallen' || p.state === 'dive' || p.pendingKick) continue;
        const d = Math.hypot(p.pos.x - ball.pos.x, p.pos.z - ball.pos.z);
        // headers
        if (ball.pos.y > 1.25 && ball.pos.y < 2.5 && d < 0.75 && !p.isKeeper && p.state !== 'header') {
          this.header(p);
          return;
        }
        if (p.state === 'slide') {
          if (d < 1.1 && ball.pos.y < 0.6) {
            const dv = p.dir;
            ball.kick(dv.x * 8 + rand(-2, 2), 0.8, dv.z * 8 + rand(-2, 2), 0, p);
            p.controlCooldown = 0.5;
            this.stats[p.team.index].tackles++;
            this.emit('tackle', { player: p, slide: true });
          }
          continue;
        }
        if (ball.pos.y > 1.0) continue;
        const reach = PLAYER.controlRange + (speed > 16 ? -0.35 : 0);
        if (d < reach && d < bd) {
          bd = d;
          best = p;
        }
      }
    if (best) {
      // very hard balls can bounce off
      if (speed > 21 && Math.random() < 0.5) {
        ball.vel.multiplyScalar(-0.3);
        best.controlCooldown = 0.3;
        return;
      }
      ball.owner = best;
      ball.lastTouch = best;
      best.holding = false;
      const team = best.team;
      if (team.receiver === best) team.receiver = null;
      if (team.index === this.userTeam && !best.isKeeper) {
        if (team.active !== best) this.emit('switch');
        team.active = best;
      }
      this.pendingShot = null;
      this.emit('control', { player: best });
    }
  }

  header(p) {
    const ball = this.ball;
    const team = p.team;
    const goalX = team.dir * PITCH.halfL;
    const dGoal = dist2(p.pos.x, p.pos.z, goalX, 0);
    p.setState('header', 0.45);
    p.controlCooldown = 0.4;
    let vx, vy, vz;
    if (dGoal < 16) {
      const aimZ = randomAimZ(this.other(team).keeper) * PITCH.goalWidth * 0.45;
      const dx = goalX - ball.pos.x;
      const dz = aimZ - ball.pos.z;
      const l = Math.hypot(dx, dz) || 1;
      const s = rand(13, 18);
      vx = (dx / l) * s;
      vz = (dz / l) * s;
      vy = rand(-3.5, 0.5);
      this.stats[team.index].shots++;
      this.pendingShot = { team: team.index, player: p, time: this.time, power: 0.6, from: dGoal, header: true };
      this.emit('shot', { power: 0.6, team: team.index, header: true });
    } else {
      // defensive / knock-down header
      vx = team.dir * rand(6, 12) + rand(-3, 3);
      vz = rand(-5, 5);
      vy = rand(2, 5);
    }
    ball.kick(vx, vy, vz, 0, p);
    this.emit('kick', { power: 0.5, kind: 'header', player: p });
  }

  // ---------- keepers ----------

  keeperLogic(dt) {
    const ball = this.ball;
    for (const team of this.teams) {
      const k = team.keeper;
      const gx = team.goal.x;
      const s = team.goal.side; // -1 left goal, +1 right
      const skill = team.index === this.userTeam ? 0.84 : this.diff.keeper;
      k.keeperSet = false;
      if (k.state === 'dive') {
        // did we reach the ball?
        const hx = k.pos.x;
        const hz = k.pos.z;
        const reach = 1.0;
        const d = Math.hypot(ball.pos.x - hx, ball.pos.z - hz);
        if (!ball.owner && d < reach + 0.4 && ball.pos.y < 2.6 && k.diveSave && !k.diveDone) {
          k.diveDone = true;
          this.keeperSave(k, team);
        }
        continue;
      }
      if (ball.owner === k) {
        // hold, then distribute
        k.desired.set(0, 0, 0);
        k.holdT = (k.holdT || 0) + dt;
        if (k.holdT > 1.1 && !k.pendingKick) {
          k.holdT = 0;
          k.holding = false;
          const opp = this.other(team);
          const choice = choosePassTarget(k, team, opp, team.dir, 0, false);
          if (choice.target && choice.score > -0.5) this.pass(k, choice.target, { power: 0.4 });
          else this.clear(k);
        }
        continue;
      }
      k.holdT = 0;
      // shot coming?
      const vToward = ball.vel.x * s;
      if (!ball.owner && vToward > 6) {
        const tLine = (gx - ball.pos.x) / ball.vel.x;
        if (tLine > 0 && tLine < 2.2) {
          const out = predictBall(ball, tLine, {});
          const onTarget = Math.abs(out.z) < PITCH.goalWidth / 2 + 0.3 && out.y < PITCH.goalHeight + 0.2;
          if (onTarget) {
            if (this.pendingShot && !this.pendingShot.counted && this.pendingShot.team !== team.index) {
              this.pendingShot.counted = true;
              this.stats[this.pendingShot.team].onTarget++;
            }
            k.react = (k.react ?? this.diff.react * rand(0.7, 1.3) * (team.index === this.userTeam ? 0.7 : 1)) - dt;
            if (k.react <= 0) {
              // where will the ball cross the keeper's own line of depth?
              const tK = (k.pos.x - ball.pos.x) / ball.vel.x;
              if (tK > 0.04 && tK < tLine) {
                const atK = predictBall(ball, tK, {});
                out.z = atK.z;
                out.y = atK.y;
              }
              const tReach = tK > 0.04 && tK < tLine ? tK : tLine;
              const dz = out.z - k.pos.z;
              const avail = Math.max(0.05, tReach - 0.05);
              const lateralReach = 1.1 + Math.min(2.8, avail * 7.5);
              const speed = ball.vel.length();
              const hardness = clamp((speed - 14) / 20, 0, 1) * 0.5 + (Math.abs(out.z) > 2.6 ? 0.25 : 0) + (out.y > 1.8 ? 0.2 : 0);
              const willSave = Math.abs(dz) < lateralReach && Math.random() < skill * (1.15 - hardness);
              if (Math.abs(dz) < 0.7 && out.y < 1.7) {
                // straight at him
                k.setState('catch', 0.6);
                if (Math.random() < skill + 0.15) this.scheduleCatch(k, team);
              } else this.dive(k, team, out, tReach, willSave);
              this.lastDiveDebug = { dz: +dz.toFixed(2), reach: +lateralReach.toFixed(2), hard: +hardness.toFixed(2), speed: +speed.toFixed(1), tReach: +tReach.toFixed(2), y: +out.y.toFixed(2), willSave };
              k.react = undefined;
            }
            continue;
          }
        }
      } else k.react = undefined;

      // rush out for loose balls in the box
      const inBox = Math.abs(ball.pos.x - gx) < PITCH.sixDepth + 7 && Math.abs(ball.pos.z) < PITCH.boxWidth / 2 - 4;
      const closest = this.closestToBall(this.other(team), false);
      const myD = dist2(k.pos.x, k.pos.z, ball.pos.x, ball.pos.z);
      const theirD = closest ? dist2(closest.pos.x, closest.pos.z, ball.pos.x, ball.pos.z) : 99;
      if (!ball.owner && inBox && myD < theirD + 1.5 && ball.vel.length() < 14) {
        const ip = interceptPoint(k, ball);
        seek(k, ip.x, ip.z, 1, 1);
        if (myD < 1.3 && ball.pos.y < 2.3) {
          ball.owner = k;
          ball.lastTouch = k;
          k.holding = true;
          ball.vel.set(0, 0, 0);
          this.emit('keeperCatch', { player: k });
        }
        continue;
      }
      // positioning on the line between ball and goal centre
      const bx = ball.pos.x;
      const bz = ball.pos.z;
      const dGoal = Math.hypot(bx - gx, bz);
      const out = clamp(dGoal * 0.09, 0.6, 3.2);
      const dx = bx - gx;
      const dz = bz;
      const l = Math.hypot(dx, dz) || 1;
      const tx = gx + (dx / l) * out;
      const tz = clamp((dz / l) * out * 1.4, -PITCH.goalWidth / 2 + 0.4, PITCH.goalWidth / 2 - 0.4);
      seek(k, tx, tz, 0.6, 1.5);
      k.keeperSet = true;
      k.faceLock = Math.atan2(bx - k.pos.x, bz - k.pos.z);
    }
  }

  dive(k, team, out, tLine, willSave) {
    const dz = out.z - k.pos.z;
    // the model dives along its local x axis; work out which side that is in world terms
    const hx = Math.sin(k.heading + Math.PI / 2);
    const hz = Math.cos(k.heading + Math.PI / 2);
    // world lateral dir is along z (goal line), sign relative to local +x
    const localSide = Math.sign(dz * hz + 0 * hx) || 1;
    const t = Math.max(0.15, tLine);
    const reachZ = willSave ? dz - Math.sign(dz) * 0.6 : dz * rand(0.35, 0.6);
    const vz = clamp(reachZ / t, -8.5, 8.5);
    k.diveVel.set(0, 0, vz);
    k.setState('dive', 1.05, { dive: localSide, variant: clamp(out.y / 2.4, 0, 1), diveHold: t });
    k.faceLock = null;
    k.diveSave = willSave;
    k.diveDone = false;
    this.emit('dive', { player: k, save: willSave });
  }

  scheduleCatch(k, team) {
    k.catchPending = true;
    const ball = this.ball;
    // resolve when the ball arrives
    const check = () => {
      if (!k.catchPending) return;
      const d = Math.hypot(ball.pos.x - k.pos.x, ball.pos.z - k.pos.z);
      if (d < 1.1 && ball.pos.y < 2) {
        k.catchPending = false;
        ball.owner = k;
        ball.lastTouch = k;
        k.holding = true;
        ball.vel.set(0, 0, 0);
        this.pendingShot && (this.pendingShot.saved = true);
        this.emit('save', { player: k, catch: true, team: team.index });
        return true;
      }
      return false;
    };
    k.catchCheck = check;
  }

  keeperSave(k, team) {
    const ball = this.ball;
    const speed = ball.vel.length();
    if (speed < 17 && Math.random() < 0.5) {
      ball.owner = k;
      ball.lastTouch = k;
      k.holding = true;
      ball.vel.set(0, 0, 0);
      this.emit('save', { player: k, catch: true, team: team.index });
    } else {
      // parry wide or over
      const s = team.goal.side;
      const side = Math.sign(ball.pos.z) || 1;
      ball.kick(-s * rand(3, 7), rand(2, 6), side * rand(4, 9), 0, k);
      k.controlCooldown = 0.6;
      this.emit('save', { player: k, catch: false, team: team.index });
    }
    if (this.pendingShot) this.pendingShot.saved = true;
  }

  // ---------- rules ----------

  checkBounds() {
    const ball = this.ball;
    // catch scheduled by a keeper
    for (const t of this.teams) if (t.keeper.catchCheck && t.keeper.catchPending) t.keeper.catchCheck();
    const p = ball.pos;
    const hw = PITCH.goalWidth / 2;
    // goal: crossed the line between the posts, under the bar
    for (const team of this.teams) {
      const g = team.goal;
      const behind = (p.x - g.x) * g.side;
      const walkedIn = ball.owner && ball.owner.team !== team && !ball.owner.isKeeper;
      if (behind > BALL.radius && Math.abs(p.z) < hw && p.y < PITCH.goalHeight && (ball.inNet === g || walkedIn)) {
        this.goalScored(this.other(team));
        return;
      }
    }
    if (ball.owner && ball.owner.isKeeper) return;
    if (Math.abs(p.z) > PITCH.halfW + BALL.radius) {
      const last = ball.lastTouch;
      const team = last ? this.other(last.team) : this.teams[0];
      this.emit('out', { kind: 'throw' });
      this.setupRestart('throw', team, clamp(p.x, -PITCH.halfL + 1, PITCH.halfL - 1), Math.sign(p.z) * (PITCH.halfW + 0.2));
      return;
    }
    if (Math.abs(p.x) > PITCH.halfL + BALL.radius && !ball.inNet) {
      const side = Math.sign(p.x); // which goal line
      const defending = this.teams.find((t) => t.goal.side === side);
      const last = ball.lastTouch;
      if (last && last.team === defending) {
        const attackers = this.other(defending);
        this.emit('out', { kind: 'corner', team: attackers.index });
        this.setupRestart('corner', attackers, side * (PITCH.halfL - 0.4), Math.sign(p.z || 1) * (PITCH.halfW - 0.4));
      } else {
        if (this.pendingShot && !this.pendingShot.saved) this.emit('miss', { team: this.pendingShot.team, near: Math.abs(p.z) < hw + 2.5 && p.y < PITCH.goalHeight + 1.5 });
        this.pendingShot = null;
        this.setupRestart('goalkick', defending, 0, 0);
      }
    }
  }

  goalScored(team) {
    this.score[team.index]++;
    const ball = this.ball;
    const scorer = ball.lastTouch && ball.lastTouch.team === team ? ball.lastTouch : this.lastKicker && this.lastKicker.team === team ? this.lastKicker : team.players[this.size - 1];
    this.lastScorer = scorer;
    this.lastConcede = 1 - team.index;
    const shot = this.pendingShot;
    this.emit('goal', { team: team.index, scorer, from: shot ? shot.from : 10, power: shot ? shot.power : 0.5, header: shot && shot.header, ownGoal: ball.lastTouch && ball.lastTouch.team !== team });
    this.pendingShot = null;
    this.restart = null;
    // celebrations
    scorer.setState('celebrate', 0, { variant: Math.floor(Math.random() * 4) });
    scorer.celebrateDir = { x: -team.dir * 0.2, z: Math.sign(scorer.pos.z || 1) };
    for (const p of team.players) {
      p.faceLock = null;
      if (p !== scorer && !p.isKeeper) p.setState('run');
    }
    for (const p of this.other(team).players) {
      p.faceLock = null;
      if (!p.isKeeper) p.setState('dejected');
    }
    this.toState('goal');
  }

  updateCelebration(dt, fulltime = false) {
    const ball = this.ball;
    const goalTeam = this.lastScorer ? this.lastScorer.team : null;
    for (const t of this.teams)
      for (const p of t.players) {
        if (p.state === 'celebrate') {
          if (fulltime) {
            p.desired.set(0, 0, 0);
            continue;
          }
          // run toward the corner flag / crowd
          const cx = Math.sign(p.pos.x || 1) * (PITCH.halfL - 2);
          const cz = Math.sign(p.pos.z || 1) * (PITCH.halfW - 1);
          const v = p.variant;
          if (v === 2) seek(p, cx, cz, 1, 3);
          else if (v === 0 && p.stateT < 0.9) {
            p.desired.set(p.vel.x * 0.9, 0, p.vel.z * 0.9);
          } else p.desired.set(0, 0, 0);
        } else if (p.state === 'dejected') {
          p.desired.set(0, 0, 0);
        } else if (goalTeam && t === goalTeam && !p.isKeeper && this.lastScorer) {
          // teammates mob the scorer
          const s = this.lastScorer;
          const ang = p.id * 1.7;
          seek(p, s.pos.x + Math.cos(ang) * 1.2, s.pos.z + Math.sin(ang) * 1.2, 1, 2);
        } else p.desired.set(0, 0, 0);
      }
    ball.owner = null;
  }

  // ---------- replay ----------

  recordReplay() {
    this.recordAcc = (this.recordAcc || 0) + 1;
    if (this.recordAcc % 2) return; // 30 Hz
    const ball = this.ball;
    const q = ball.mesh.quaternion;
    const frame = {
      b: [ball.pos.x, ball.pos.y, ball.pos.z, q.x, q.y, q.z, q.w, ball.hot],
      p: [],
    };
    for (const t of this.teams) for (const p of t.players) frame.p.push(p.snapshot());
    this.replay.push(frame);
    if (this.replay.length > REPLAY_SECONDS * 30) this.replay.shift();
  }

  applyReplayFrame() {
    const fr = this.replayFrozen;
    const i = Math.min(fr.length - 1, Math.floor(this.replayStep));
    const f = fr[i];
    const ball = this.ball;
    ball.pos.set(f.b[0], f.b[1], f.b[2]);
    ball.mesh.quaternion.set(f.b[3], f.b[4], f.b[5], f.b[6]);
    ball.hot = f.b[7];
    let k = 0;
    for (const t of this.teams) for (const p of t.players) p.applySnapshot(f.p[k++]);
    return i / (fr.length - 1);
  }

  clockText() {
    const total = Math.min(this.time, this.duration);
    const mins = (total / this.duration) * 90;
    if (this.goldenGoal) return 'GOLDEN GOAL';
    const m = Math.floor(mins);
    const s = Math.floor((mins - m) * 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  get userActive() {
    return this.userTeam >= 0 ? this.teams[this.userTeam].active : null;
  }
}
