import * as THREE from 'three';
import { PITCH, PLAYER, BALL, FORMATIONS, DIFFICULTY, TEAMS, SURNAMES } from '../core/constants.js';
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
    this.diffBase = DIFFICULTY[opts.difficulty] || DIFFICULTY.normal;
    this.diff = this.diffBase;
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
    // human-controlled teams: none in the menu demo, team 0 normally, both in local two-player
    this.humans = opts.demo ? [] : opts.twoPlayer ? [0, 1] : [0];
    this.userTeam = this.humans.length ? 0 : -1;
    this.cards = [{}, {}];
    this.fouls = [0, 0];
    this.lastScorer = null;
    this.goldenGoal = false;
    this.assist = opts.assist !== false;

    const formation = FORMATIONS[this.size];
    const kits = [opts.home, opts.away];
    this.teams = [0, 1].map((ti) => {
      // keepers wear a colour that clashes with neither team's shirts
      const info = { ...kits[ti], gk: keeperColour(kits[ti].gk, kits[0].kit, kits[1].kit, ti) };
      const dir = ti === 0 ? 1 : -1;
      const human = this.humans.includes(ti);
      const team = { index: ti, info, dir, players: [], active: null, goal: null, human, inputIndex: ti, ctl: { switchCooldown: 0, idleStick: 0, shotCharge: 0, passCharge: 0 } };
      formation.forEach((slot, i) => {
        const pl = new Player(ctx.scene, team, i, slot, info, { speedMul: human ? 1 : this.diff.speed });
        pl.skillCooldown = 0;
        team.players.push(pl);
      });
      team.keeper = team.players[0];
      // each club always fields the same squad names
      const ci = Math.max(0, TEAMS.findIndex((t) => t.id === kits[ti].id));
      team.players.forEach((p, i) => (p.name = SURNAMES[(ci * 11 + i * 7) % SURNAMES.length]));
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
    // the other team waits outside the centre circle, in its own half (the half its goal is in)
    for (const p of this.other(kt).players) {
      if (p.pos.x * kt.dir < 0.5) p.pos.x = kt.dir * Math.max(0.5, Math.abs(p.pos.x));
      const d = Math.hypot(p.pos.x, p.pos.z);
      if (d < 9.6) p.pos.set((p.pos.x / d) * 9.8, 0, (p.pos.z / d) * 9.8);
    }
    const taker = kt.players[kt.players.length - 1];
    taker.pos.set(-kt.dir * 0.6, 0, 0);
    const mate = kt.players[kt.players.length - 2];
    mate.pos.set(-kt.dir * 1.5, 0, 3);
    ball.owner = taker;
    this.restart = { type: 'kickoff', team: kt, taker, wait: kt.human ? 10 : 1.2 };
    for (const t of this.teams) if (t.human) t.active = t === kt ? taker : t.players[this.size - 1];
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
    let inX = type === 'corner' ? -Math.sign(x) : type === 'goalkick' ? team.dir : 0;
    let inZ = type === 'throw' ? -Math.sign(z) : type === 'corner' ? -Math.sign(z) * 0.6 : 0;
    if (type === 'freekick') {
      inX = team.dir * PITCH.halfL - x;
      inZ = -z;
    }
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
    if (type === 'freekick') this.buildWall(team, x, z);
    if (team.human && !taker.isKeeper) team.active = taker;
    // you take your own restarts; if you leave it for 10 s a team-mate takes it for you
    this.restart = { type, team, taker, wait: team.human && !taker.isKeeper ? 10 : rand(1.0, 1.6) };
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
    if (!k.penalty) for (const t of this.teams) if (t.keeper.react === 99) t.keeper.react = undefined;
    p.pendingKick = null;
    p.faceLock = null;
    const ball = this.ball;
    if (ball.owner !== p) return;
    const v = k.vel;
    // put the ball just in front of the boot
    const d = p.dir;
    // strike the ball from in front of the foot, easing it there rather than snapping
    const fx = p.pos.x + d.x * 0.45;
    const fz = p.pos.z + d.z * 0.45;
    const gap = Math.hypot(ball.pos.x - fx, ball.pos.z - fz);
    const pull = gap > 0.35 ? 0.35 / gap : 1;
    ball.pos.x += (fx - ball.pos.x) * pull;
    ball.pos.z += (fz - ball.pos.z) * pull;
    ball.pos.y = Math.max(BALL.radius + 0.02, ball.pos.y * 0.5);
    ball.kick(v.vx, v.vy, v.vz, v.spinY || 0, p);
    p.controlCooldown = 0.35;
    p.lastKickAt = this.time;
    this.lastKicker = p;
    this.emit('kick', { power: k.power, kind: k.kind, player: p });
    if (k.kind === 'shoot' && k.penalty) this.penaltyKeeperGuess(p.team, v);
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
    if (team.human && !receiver.isKeeper) {
      team.active = receiver;
      team.ctl.switchCooldown = 0.6;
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
    const acc = team.human ? 0.96 : this.diff.accuracy;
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
    const acc = (team.human ? 0.86 : this.diff.accuracy) - (1 - p.stamina) * 0.12;
    // shooting on the run, under pressure or across the body costs accuracy
    const opp = this.other(team);
    let pressure = 0;
    for (const o of opp.players) {
      const d = dist2(o.pos.x, o.pos.z, p.pos.x, p.pos.z);
      if (d < 2.5) pressure += (2.5 - d) / 2.5;
    }
    let a = clamp(acc - pressure * 0.12, 0.3, 0.98);
    const isPen = this.restart && this.restart.type === 'penalty';
    // penalties: the closer to the post, the bigger the risk of missing
    if (isPen) a -= Math.max(0, Math.abs(aimZ) - 0.75) * 0.7;
    const v = shotVelocity(this.ball, goalX, aimZ, power, a, curl);
    this.doKick(p, v, 'shoot', power);
    if (isPen) p.pendingKick.penalty = true;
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
    // nobody may tackle the player taking a throw-in, corner, free kick or goal kick
    if (this.restart && ball.owner === this.restart.taker && p.team !== this.restart.team) return;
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
      const chance = dodging ? 0.05 : p.team.human ? 0.72 : 0.45 * this.diff.press;
      // lunging in from behind is a foul more often than not
      const fromBehind = (p.pos.x - carrier.pos.x) * carrier.dir.x + (p.pos.z - carrier.pos.z) * carrier.dir.z < -0.4;
      if (fromBehind && Math.random() < 0.45) {
        p.setState('kick', 0.28, { kickSide: -1, variant: 0.6 });
        this.foul(p, carrier, false);
        return;
      }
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
    if (tackler.team.human && !tackler.isKeeper) tackler.team.active = tackler;
    this.emit('tackle', { player: tackler });
  }

  // ---------- main update ----------

  update(dt, input) {
    this.stateT += dt;
    for (const t of this.teams) t.ctl.switchCooldown -= dt;
    switch (this.state) {
      case 'intro':
        // the penalties mode goes straight to the first kick
        if (this.opts.mode === 'shootout') this.toState('shootout');
        else if (this.stateT > 3.2 || (input.anyPressed && this.humans.length)) this.toState('kickoff');
        break;
      case 'kickoff':
        if (this.stateT > 0.6) {
          this.toState('play');
          this.emit('whistle', { kind: 'short' });
        }
        break;
      case 'play':
        // the clock waits for the kick-off to be taken
        if (!(this.restart && this.restart.type === 'kickoff')) this.time += dt;
        this.updatePlay(dt, input);
        if (this.time >= this.duration && !this.goldenGoal && this.state === 'play') {
          if (this.score[0] === this.score[1] && this.opts.penaltiesOnDraw) this.startShootout();
          else if (this.score[0] === this.score[1] && this.opts.goldenGoal) {
            this.goldenGoal = true;
            this.emit('golden');
          } else this.toState('fulltime');
        }
        break;
      case 'stoppage':
        // a foul: everyone pulls up for a moment, then the free kick or penalty is set
        for (const t of this.teams) for (const p of t.players) if (!p.busy) p.desired.set(0, 0, 0);
        if (this.stateT > 1.1) {
          const r = this.pendingRestart;
          this.pendingRestart = null;
          this.toState('play');
          if (r.type === 'penalty') this.setupPenalty(r.team, false);
          else this.setupRestart('freekick', r.team, r.x, r.z);
        }
        break;
      case 'shootout':
        this.updateShootout(dt, input);
        break;
      case 'goal':
        this.updateCelebration(dt);
        // in training the drill decides what happens next (no replay, no kick-off)
        if (this.opts.training) break;
        if (this.stateT > 3.2 || (this.stateT > 0.9 && (input.anyPressed || this.skipRequested))) this.toState(this.replay.length > 30 ? 'replay' : 'post');
        break;
      case 'replay':
        this.replayStep += dt * 30 * (this.replaySpeed || 0.6);
        if (this.replayStep >= this.replayFrozen.length - 1 || (this.stateT > 0.4 && (input.anyPressed || this.skipRequested))) this.toState('post');
        break;
      case 'post':
        if (this.goldenGoal) {
          this.toState('fulltime');
          break;
        }
        this.setupKickoff(this.lastConcede);
        this.emit('kickoffSet');
        this.toState('kickoff');
        break;
      case 'fulltime':
        this.updateCelebration(dt, true);
        break;
    }
    if (['play', 'goal', 'fulltime', 'kickoff', 'intro', 'stoppage', 'shootout'].includes(this.state)) this.stepWorld(dt);
  }

  toState(s) {
    const prev = this.state;
    this.skipRequested = false;
    this.state = s;
    this.stateT = 0;
    if (s === 'replay') {
      // your goals get a 4 s slow-motion replay; a goal you let in gets a quick 2.5 s look
      const conceded = this.teams[this.lastConcede] && this.teams[this.lastConcede].human && !this.teams[1 - this.lastConcede].human;
      this.replaySpeed = conceded ? 0.8 : 0.6;
      this.replayFrozen = this.replay.slice(-Math.round((conceded ? 2.5 : 4) * 30));
      this.replayStep = 0;
      this.emit('replayStart');
    }
    if (prev === 'replay') this.emit('replayEnd');
    if (s === 'fulltime') {
      this.restart = null;
      this.emit('whistle', { kind: 'end' });
      this.emit('fulltime');
      const w = this.winner();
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
        p.carrying = ball.owner === p;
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
      // gather the ball into the hands over a few frames
      const kh = 1 - Math.exp(-22 * dt);
      ball.pos.x += (p.pos.x + d.x * 0.35 - ball.pos.x) * kh;
      ball.pos.y += (1.05 - ball.pos.y) * kh;
      ball.pos.z += (p.pos.z + d.z * 0.35 - ball.pos.z) * kh;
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
    if (this.trainingHook) this.trainingHook(dt);
    this.resolveSlides();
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
    if (r.type === 'penalty') return this.shoot(p, randomAimZ(opp.keeper) * rand(0.6, 1), rand(0.5, 0.8), 0);
    if (r.type === 'freekick') {
      const dGoal = dist2(p.pos.x, p.pos.z, team.dir * PITCH.halfL, 0);
      if (dGoal < 30) return this.shoot(p, randomAimZ(opp.keeper), rand(0.55, 0.8), Math.random() < 0.5 ? -0.8 : 0.8);
      if (dGoal < 40) return this.cross(p);
    }
    if (r.type === 'goalkick') {
      const choice = choosePassTarget(p, team, opp, team.dir, 0, true);
      if (choice.target && choice.score > 0.5) return this.pass(p, choice.target);
      return this.clear(p);
    }
    const choice = choosePassTarget(p, team, opp, 0, 0, false);
    let target = choice.target;
    if (!target) {
      // nobody looks free: give it to the nearest team-mate rather than freeze the game
      let bd = 1e9;
      for (const q of team.players) {
        if (q === p || q.isKeeper) continue;
        const dq = dist2(q.pos.x, q.pos.z, p.pos.x, p.pos.z);
        if (dq < bd) {
          bd = dq;
          target = q;
        }
      }
    }
    if (target) this.pass(p, target, { power: 0.3 });
    else this.clear(p);
  }

  // Stick is in screen space; the broadcast camera looks across the pitch, so x is x and up is -z.
  stickWorld(input) {
    const m = Math.min(1, Math.hypot(input.stick.x, input.stick.y));
    // behind-the-taker penalty view: screen up is towards the goal, screen right is +z times the side
    if (this.restart && this.restart.type === 'penalty' && this.ctx.camera.mode === 'penalty') {
      const side = this.restart.team.dir;
      return { x: input.stick.y * side, z: input.stick.x * side, m };
    }
    // portrait view looks along +x: screen up is +x, screen right is +z
    if (this.ctx.camera.portrait) return { x: input.stick.y, z: input.stick.x, m };
    const flip = this.ctx.camera.flip ? -1 : 1;
    return { x: input.stick.x * flip, z: -input.stick.y * flip, m };
  }

  userControl(dt, inputs) {
    for (const team of this.teams) if (team.human) this.controlTeam(dt, team, inputs.players ? inputs.players[team.inputIndex] : inputs);
    // HUD shows player 1's charge
    const t0 = this.teams[this.userTeam];
    if (t0) {
      this.userCharge = Math.max(t0.ctl.shotCharge, t0.ctl.passCharge);
      this.userChargeKind = t0.ctl.shotCharge > 0 ? 'shoot' : t0.ctl.passCharge > 0 ? 'pass' : null;
    }
  }

  controlTeam(dt, team, input) {
    const opp = this.other(team);
    const ball = this.ball;
    const c = team.ctl;
    let p = team.active;
    if (!p) p = team.active = team.players[this.size - 1];
    const st = this.stickWorld(input);
    const hasBall = ball.owner === p;
    const teamHasBall = ball.owner && ball.owner.team === team;
    const b = input.btn;
    // facing a penalty: you are the keeper; pick a side and press any button to dive at the kick
    if (this.restart && this.restart.type === 'penalty' && this.restart.team !== team) {
      team.active = team.keeper;
      if (b.shoot.pressed || b.skill.pressed || b.pass.pressed) {
        c.diveGuess = Math.abs(st.z) > 0.3 ? Math.sign(st.z) : 0;
        c.diveHigh = st.m > 0.3 && Math.abs(st.x) > 0.6;
        this.emit('guess', { team: team.index, side: c.diveGuess });
      }
      return;
    }

    // auto switch to the best defender when the ball is not ours
    if (!teamHasBall && c.switchCooldown <= 0) {
      const best = this.closestToBall(team, true);
      if (best && best !== p) {
        const dBest = dist2(best.pos.x, best.pos.z, ball.pos.x, ball.pos.z);
        const dCur = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z);
        if ((dCur - dBest > 7 && !team.noAutoSwitch) || b.switch.pressed || b.pass.pressed) {
          team.active = p = best;
          const manual = b.switch.pressed || b.pass.pressed;
          c.switchCooldown = manual ? 0.25 : 1.2;
          this.emit('switch', { team: team.index, manual });
        }
      }
    }
    // if a teammate has the ball, follow it
    if (teamHasBall && ball.owner !== p && !ball.owner.isKeeper) team.active = p = ball.owner;

    if (p.busy && p.state !== 'skill') {
      p.desired.set(0, 0, 0);
    } else {
      // the taker of a throw-in, corner, goal kick or free kick aims with the stick but stays put
      const placed = this.restart && hasBall && this.restart.type !== 'kickoff';
      const running = st.m > 0.12 && !placed;
      if (placed) p.desired.set(0, 0, 0);
      c.idleStick = running ? 0 : c.idleStick + dt;
      p.sprinting = b.sprint.down && running;
      const max = (p.sprinting ? p.sprintSpeed : PLAYER.jog) * (0.35 + 0.65 * st.m);
      if (running) p.desired.set(st.x * max, 0, st.z * max);
      else if (!hasBall && this.assist && c.idleStick > 0.5 && !this.restart) {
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
        // at kick-off you can simply run with the ball; other restarts need a pass or a shot
        if (this.restart.type === 'kickoff' && running) this.restart = null;
        else p.desired.set(0, 0, 0);
      }
    }

    const aimDir = st.m > 0.2 ? { x: st.x, z: st.z, has: true } : { x: p.dir.x, z: p.dir.z, has: false };

    if (hasBall && !p.busy) {
      // turn the taker of a set piece with the stick (not for penalties: there the stick aims)
      if (this.restart && st.m > 0.2 && this.restart.type !== 'penalty') p.heading = Math.atan2(st.x, st.z);
      // shoot: hold to charge, release to strike
      if (b.shoot.down) {
        c.shotCharge = Math.min(1, b.shoot.held / 0.85);
        if (b.shoot.held > 1.05) this.userShoot(p, aimDir, 1, input);
      }
      if (b.shoot.released && c.shotCharge > 0) this.userShoot(p, aimDir, Math.max(0.15, c.shotCharge), input);
      // pass: tap for ground pass, hold for a lofted/through ball
      if (b.pass.down) c.passCharge = Math.min(1, b.pass.held / 0.6);
      if (b.pass.released && !(this.restart && this.restart.type === 'penalty')) {
        const lofted = b.pass.heldAtRelease > 0.28;
        const choice = choosePassTarget(p, team, opp, aimDir.x, aimDir.z, aimDir.has || lofted, false);
        let target = choice.target;
        if (!target) target = choosePassTarget(p, team, opp, 0, 0, false).target;
        // a pass button press always does something: fall back to the nearest team-mate
        if (!target) {
          let bd = 1e9;
          for (const q of team.players) {
            if (q === p || q.isKeeper) continue;
            const dq = dist2(q.pos.x, q.pos.z, p.pos.x, p.pos.z);
            if (dq < bd) {
              bd = dq;
              target = q;
            }
          }
        }
        if (target) {
          const inCrossZone = Math.abs(p.pos.z) > PITCH.halfW * 0.45 && p.pos.x * team.dir > PITCH.halfL * 0.45;
          if (this.restart && this.restart.type === 'corner') this.cross(p);
          else if (lofted && inCrossZone) this.cross(p);
          else this.pass(p, target, { loft: lofted, through: lofted, power: 0.3 + c.passCharge * 0.5 });
        }
        c.passCharge = 0;
      }
      if (b.skill.pressed && !this.restart) this.skill(p);
    } else {
      c.shotCharge = 0;
      c.passCharge = 0;
      if (!teamHasBall) {
        if (b.shoot.pressed) this.tryTackle(p, false);
        if (b.skill.pressed) this.tryTackle(p, true);
      }
      // first-time shot / volley when the ball arrives and shoot is tapped
      if (!ball.owner && b.shoot.pressed && !p.busy) {
        const d = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z);
        if (d < 1.4 && ball.pos.y < 1.3) this.volley(p, aimDir, 0.8);
      }
    }
    if (b.shoot.released) c.shotCharge = 0;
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
    // penalties: the stick picks the corner directly
    if (this.restart && this.restart.type === 'penalty') aimZ = aimDir.has ? clamp(aimDir.z * 1.25, -1, 1) : randomAimZ(keeper) * 0.7;
    this.shoot(p, aimZ, power, curl);
    team.ctl.shotCharge = 0;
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
      if ((outfieldOnly && p.isKeeper) || p.benched) continue;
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
      // training drills hold a team still (the keeper still keeps goal)
      for (const p of team.players) if (p.benched) p.desired.set(0, 0, 0);
      // until the kick-off is taken, everyone holds their place (nobody steals it off the spot)
      if (this.restart && this.restart.type === 'kickoff') {
        for (const p of team.players) if (!(team.human && p === team.active)) p.desired.set(0, 0, 0);
        continue;
      }
      if (team.frozen) {
        for (const p of team.players) if (!p.isKeeper && !(team.human && p === team.active) && !p.busy) p.desired.set(0, 0, 0);
        continue;
      }
      const opp = this.other(team);
      const attacking = ball.owner ? ball.owner.team === team : ball.lastTouch ? ball.lastTouch.team === team : false;
      // who chases the loose ball / presses
      let chaser = null;
      let chaserT = 1e9;
      for (const p of team.players) {
        if (p.isKeeper || p.benched) continue;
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
        if (team.human && p === team.active) continue;
        if (p.benched) {
          p.desired.set(0, 0, 0);
          continue;
        }
        if (p.busy) {
          if (p.state !== 'skill') p.desired.set(0, 0, 0);
          continue;
        }
        if (this.restart && (this.restart.taker === p || this.restart.type === 'penalty' || (p.wallUntil && this.time < p.wallUntil))) {
          p.desired.set(0, 0, 0);
          if (p.wallUntil && this.restart.type === 'freekick') p.faceLock = Math.atan2(this.ball.pos.x - p.pos.x, this.ball.pos.z - p.pos.z);
          continue;
        }
        if (p.wallUntil) {
          p.wallUntil = 0;
          p.faceLock = null;
        }
        p.nextThink = (p.nextThink || 0) - dt;

        if (ball.owner === p) {
          // AI carrier
          if (p.nextThink <= 0) {
            p.nextThink = rand(0.18, 0.32);
            const act = carrierDecision(p, team, opp, ball, team.human ? DIFFICULTY.normal : this.diff, this);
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
            const rate = team.human ? 0.8 : 1.2 * this.diff.press;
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
      if (team.human && !best.isKeeper) {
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

  keeperLogic(dt, only = null) {
    const ball = this.ball;
    for (const team of this.teams) {
      if (only && team !== only) continue;
      const k = team.keeper;
      const gx = team.goal.x;
      const s = team.goal.side; // -1 left goal, +1 right
      const skill = team.human ? 0.84 : this.diff.keeper;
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
            k.react = (k.react ?? this.diff.react * rand(0.7, 1.3) * (team.human ? 0.7 : 1)) - dt;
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
      } else if (k.react !== 99) k.react = undefined;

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
    // the ball sits on the line for a throw-in or corner: that is not the ball going out again
    if (this.restart && ball.owner === this.restart.taker) return;
    if (Math.abs(p.z) > PITCH.halfW + BALL.radius) {
      const last = ball.lastTouch;
      const team = last ? this.other(last.team) : this.teams[0];
      this.emit('out', { kind: 'throw' });
      this.setupRestart('throw', team, clamp(p.x, -PITCH.halfL + 1, PITCH.halfL - 1), Math.sign(p.z) * (PITCH.halfW - 0.35)); // just inside the line, so the throw does not go straight out again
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
    this.adaptDifficulty();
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

  // ---------- fouls, free kicks, penalties ----------

  resolveSlides() {
    const ball = this.ball;
    const carrier = ball.owner;
    if (!carrier) return;
    if (this.restart && carrier === this.restart.taker) return;
    for (const p of this.other(carrier.team).players) {
      if (p.state !== 'slide' || p.slideDone) continue;
      const d = dist2(p.pos.x, p.pos.z, carrier.pos.x, carrier.pos.z);
      if (d > 1.05) continue;
      p.slideDone = true;
      // which way is the slide coming in relative to where the carrier faces?
      const fx = carrier.dir.x;
      const fz = carrier.dir.z;
      const behind = (p.pos.x - carrier.pos.x) * fx + (p.pos.z - carrier.pos.z) * fz < -0.3;
      const ballFirst = dist2(p.pos.x, p.pos.z, ball.pos.x, ball.pos.z) < d - 0.1;
      if (carrier.skillT > 0) {
        this.emit('dodge', { player: carrier });
      } else if (behind || (!ballFirst && Math.random() < 0.35)) {
        this.foul(p, carrier, behind);
      } else {
        const dv = p.dir;
        ball.owner = null;
        ball.kick(dv.x * 8 + rand(-2, 2), 0.8, dv.z * 8 + rand(-2, 2), 0, p);
        carrier.controlCooldown = 0.6;
        if (Math.random() < 0.6) carrier.setState('fallen', 0.9);
        this.stats[p.team.index].tackles++;
        this.emit('tackle', { player: p, slide: true });
      }
    }
  }

  foul(offender, victim, hard) {
    if (this.opts.training) return;
    if (this.state !== 'play') return;
    const ball = this.ball;
    victim.setState('fallen', 1.1);
    victim.controlCooldown = 1.2;
    this.fouls[offender.team.index]++;
    let card = null;
    // arcade rules: one booking per player, nobody is sent off
    if (!offender.yellow && (hard || Math.random() < 0.18)) {
      offender.yellow = 1;
      card = 'yellow';
    }
    const team = victim.team;
    const x = clamp(victim.pos.x, -PITCH.halfL + 1, PITCH.halfL - 1);
    const z = clamp(victim.pos.z, -PITCH.halfW + 1, PITCH.halfW - 1);
    const gx = team.dir * PITCH.halfL;
    const inBox = Math.abs(x - gx) < PITCH.boxDepth && Math.abs(z) < PITCH.boxWidth / 2;
    ball.owner = null;
    ball.vel.multiplyScalar(0.2);
    this.restart = null;
    this.pendingShot = null;
    this.pendingRestart = { type: inBox ? 'penalty' : 'freekick', team, x, z };
    this.emit('foul', { player: offender, victim, card, penalty: inBox, team: team.index });
    this.emit('whistle', { kind: inBox ? 'long' : 'short' });
    this.toState('stoppage');
  }

  // Defenders stand 9 m away; a wall of two or three lines up between the ball and the goal.
  buildWall(team, x, z) {
    const opp = this.other(team);
    const gx = team.dir * PITCH.halfL;
    const dx = gx - x;
    const dz = 0 - z;
    const L = Math.hypot(dx, dz) || 1;
    const ux = dx / L;
    const uz = dz / L;
    const wallN = L < 32 ? (this.size >= 7 ? 3 : 2) : 0;
    const outfield = opp.players.filter((p) => !p.isKeeper);
    outfield.sort((a, b) => dist2(a.pos.x, a.pos.z, gx, 0) - dist2(b.pos.x, b.pos.z, gx, 0));
    outfield.slice(0, wallN).forEach((p, i) => {
      const off = (i - (wallN - 1) / 2) * 0.62;
      p.pos.set(x + ux * 9.15 - uz * off, 0, z + uz * 9.15 + ux * off);
      p.vel.set(0, 0, 0);
      p.heading = Math.atan2(-ux, -uz);
      p.wallUntil = this.time + 4;
    });
    for (const p of opp.players) {
      const d = dist2(p.pos.x, p.pos.z, x, z);
      if (d < 9.15 && !p.wallUntil) {
        const a = Math.atan2(p.pos.z - z, p.pos.x - x);
        p.pos.x = x + Math.cos(a) * 9.3;
        p.pos.z = z + Math.sin(a) * 9.3;
      }
    }
  }

  // A penalty: in a match (shootout = false) or one kick of a shootout.
  setupPenalty(team, shootout) {
    const ball = this.ball;
    const opp = this.other(team);
    const gx = team.dir * PITCH.halfL;
    const sx = gx - team.dir * PITCH.penaltySpot;
    ball.place(sx, 0);
    ball.lastTouch = null;
    let taker;
    if (shootout) {
      const order = team.players.filter((p) => !p.isKeeper).reverse();
      taker = order[(this.shootout.kicks[team.index].length) % order.length];
    } else taker = team.human && team.active && !team.active.isKeeper ? team.active : team.players[this.size - 1];
    for (const t of this.teams)
      for (const p of t.players) {
        p.setState('run');
        p.vel.set(0, 0, 0);
        p.desired.set(0, 0, 0);
        p.faceLock = null;
        p.wallUntil = 0;
        if (p === taker || p === opp.keeper) continue;
        if (shootout) {
          // everyone else waits arm in arm at the centre circle
          const i = t.players.indexOf(p);
          p.pos.set(t.index ? 1.2 : -1.2, 0, (i - this.size / 2) * 1.1);
          p.heading = 0;
        } else {
          // outside the box and the arc, behind the ball
          const k = t.players.indexOf(p);
          p.pos.set(gx - team.dir * (PITCH.boxDepth + 2 + (k % 3) * 1.5), 0, (k - this.size / 2) * 3.2);
          p.heading = team.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        }
      }
    taker.pos.set(sx - team.dir * 2.2, 0, -0.6);
    taker.heading = Math.atan2(team.dir, 0.25);
    ball.owner = taker;
    const k = opp.keeper;
    k.pos.set(gx - team.dir * 0.3, 0, 0);
    k.heading = Math.atan2(-team.dir, 0);
    k.react = undefined;
    opp.ctl.diveGuess = undefined;
    if (team.human) team.active = taker;
    this.restart = { type: 'penalty', team, taker, wait: team.human ? 99 : rand(1.4, 2.2), shootout };
    this.emit('penaltySet', { team: team.index, shootout });
  }

  // The defending keeper commits early: a human picks the side, the AI guesses.
  penaltyKeeperGuess(shootingTeam, v) {
    const def = this.other(shootingTeam);
    const k = def.keeper;
    const ball = this.ball;
    const gx = def.goal.x;
    const t = Math.abs((gx - ball.pos.x) / (v.vx || 1));
    const zc = ball.pos.z + v.vz * t;
    const yc = Math.max(0.2, ball.pos.y + v.vy * t - 0.5 * BALL.gravity * t * t);
    let guess;
    if (def.human && def.ctl.diveGuess !== undefined) guess = def.ctl.diveGuess;
    else if (def.human) guess = null; // no button pressed: the keeper reacts on his own
    else guess = Math.random() < 0.18 ? 0 : Math.random() < 0.5 ? -1 : 1;
    if (guess === null || guess === undefined) return;
    const right = guess === 0 ? Math.abs(zc) < 1.1 : Math.sign(zc) === guess && Math.abs(zc) > 0.6;
    const reachable = Math.abs(zc) < 3.6 && yc < 2.4;
    // a keeper who guesses right stops most central kicks, fewer tucked in by the post
    const nearPost = clamp((Math.abs(zc) - 2.1) / 1.5, 0, 1);
    const base = def.human ? 0.7 : 0.55 * this.diff.keeper + 0.15;
    const save = right && reachable && Math.random() < base * (1 - 0.65 * nearPost);
    if (guess === 0) {
      k.setState('catch', 0.7);
      if (save) this.scheduleCatch(k, def);
    } else {
      const out = { z: guess * Math.min(3.2, Math.abs(zc) + (right ? 0 : 1.5)), y: yc };
      this.dive(k, def, out, Math.max(0.2, t), save);
    }
    k.react = 99; // already committed
    def.ctl.diveGuess = undefined;
  }

  // ---------- penalty shootout ----------

  startShootout() {
    this.shootout = { kicks: [[], []], turn: Math.random() < 0.5 ? 0 : 1, phase: 'setup', t: 0, winner: -1 };
    this.ball.owner = null;
    this.restart = null;
    if (this.state !== 'intro') this.emit('whistle', { kind: 'long' });
    this.emit('shootoutStart');
    this.toState('shootout');
  }

  updateShootout(dt, input) {
    let so = this.shootout;
    if (!so) {
      this.startShootout();
      so = this.shootout;
    }
    so.t += dt;
    const ball = this.ball;
    const team = this.teams[so.turn];
    const def = this.other(team);
    if (so.phase === 'setup') {
      so.struck = false;
      this.setupPenalty(team, true);
      so.phase = 'aim';
      so.t = 0;
      return;
    }
    if (so.phase === 'aim') {
      this.userControl(dt, input);
      if (this.restart) {
        this.restart.wait -= dt;
        if (this.restart.wait <= 0) this.aiRestart(this.restart);
      } else if (!ball.owner || ball.vel.length() > 1) {
        so.phase = 'flight';
        so.t = 0;
      }
      this.keeperLogic(dt, def);
      return;
    }
    if (so.phase === 'flight') {
      this.keeperLogic(dt, def);
      for (const t of this.teams) if (t.keeper.catchPending) t.keeper.catchCheck();
      const g = def.goal;
      const behind = (ball.pos.x - g.x) * g.side;
      const scored = behind > BALL.radius && Math.abs(ball.pos.z) < PITCH.goalWidth / 2 && ball.pos.y < PITCH.goalHeight && ball.inNet === g;
      // judge the kick only once the ball has actually been struck (the run-up can take a moment)
      if (!so.struck && ball.vel.length() > 3) {
        so.struck = true;
        so.t = 0;
      }
      const dead = so.struck
        ? so.t > 3 || (ball.owner && ball.owner.isKeeper) || behind > 1.5 || ((ball.pos.x - g.x) * g.side < -6 && ball.vel.x * g.side < 0) || (so.t > 1 && ball.vel.length() < 1.5)
        : so.t > 4;
      if (scored || dead) {
        so.kicks[team.index].push(scored);
        so.phase = 'result';
        so.t = 0;
        const shooter = this.lastKicker || team.players[this.size - 1];
        if (scored) {
          shooter.setState('celebrate', 0, { variant: 1 });
          this.emit('penResult', { team: team.index, scored: true });
        } else {
          shooter.setState('dejected');
          def.keeper.setState('celebrate', 0, { variant: 1 });
          this.emit('penResult', { team: team.index, scored: false });
        }
        this.emit('shootoutUpdate', { kicks: so.kicks });
      }
      return;
    }
    if (so.phase === 'result') {
      if (so.t > 1.8) {
        const w = this.shootoutWinner();
        if (w >= 0) {
          so.winner = w;
          this.toState('fulltime');
        } else {
          so.turn = 1 - so.turn;
          so.phase = 'setup';
        }
      }
    }
  }

  shootoutWinner() {
    const k = this.shootout.kicks;
    const a = k[0].filter(Boolean).length;
    const b = k[1].filter(Boolean).length;
    const na = k[0].length;
    const nb = k[1].length;
    if (na <= 5 && nb <= 5) {
      if (a > b + (5 - nb)) return 0;
      if (b > a + (5 - na)) return 1;
      if (na === 5 && nb === 5 && a !== b) return a > b ? 0 : 1;
      return -1;
    }
    if (na === nb && a !== b) return a > b ? 0 : 1;
    return -1;
  }

  // A gentle hand on the scales against the computer: if you fall two behind the CPU eases off a
  // little, and if you run away with it, it tightens up. Never more than part of a level either way.
  adaptDifficulty() {
    if (this.humans.length !== 1) return;
    const u = this.userTeam;
    const lead = this.score[u] - this.score[1 - u];
    const order = ['easy', 'normal', 'hard'];
    const i = order.indexOf(this.opts.difficulty);
    let toward = null;
    let t = 0;
    if (lead <= -2 && i > 0) {
      toward = DIFFICULTY[order[i - 1]];
      t = Math.min(0.6, 0.3 * (-lead - 1));
    } else if (lead <= -2) {
      // already on Easy: soften it further
      toward = { speed: 0.8, react: 0.55, accuracy: 0.5, keeper: 0.45, press: 0.6 };
      t = Math.min(0.6, 0.3 * (-lead - 1));
    } else if (lead >= 3 && i < 2) {
      toward = DIFFICULTY[order[i + 1]];
      t = Math.min(0.5, 0.25 * (lead - 2));
    }
    const b = this.diffBase;
    const d = {};
    for (const k of Object.keys(b)) d[k] = toward ? b[k] + (toward[k] - b[k]) * t : b[k];
    this.diff = d;
    for (const p of this.teams[1 - u].players) p.speedMul = d.speed;
  }

  winner() {
    if (this.score[0] > this.score[1]) return 0;
    if (this.score[1] > this.score[0]) return 1;
    if (this.shootout && this.shootout.winner >= 0) return this.shootout.winner;
    return -1;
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

const GK_COLOURS = ['#ffd23f', '#ff3d7f', '#34e0a1', '#ff2f2f', '#ff8a00', '#9b5cff', '#1a1a1a', '#e8e8e8'];
function hexRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function colourGap(a, b) {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
function keeperColour(own, kitA, kitB, ti) {
  if (Math.min(colourGap(own, kitA), colourGap(own, kitB)) > 140) return own;
  const ranked = GK_COLOURS.map((c) => [c, Math.min(colourGap(c, kitA), colourGap(c, kitB))]).sort((a, b) => b[1] - a[1]);
  return ranked[ti % 2 === 0 ? 0 : 1][0];
}
