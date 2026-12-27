// Training: short drills that move on only when the player has done the thing.
// It drives an ordinary Match (opts.training) by placing players and the ball for each drill.
import { PITCH } from '../core/constants.js';

const DRILLS = ['move', 'sprint', 'pass', 'shoot', 'skill', 'tackle', 'switch', 'goal'];

// What to press, for each kind of device. [X] draws a key cap.
const TEXT = {
  keys: {
    move: ['Move', 'Run around with [W] [A] [S] [D] or the arrow keys'],
    sprint: ['Sprint', 'Hold [Shift] while you run'],
    pass: ['Pass', 'Face the team-mate with the yellow arrow and tap [J]'],
    shoot: ['Shoot', 'Hold [K] to power up, let go to shoot. Steer with the arrows'],
    skill: ['Skill move', 'Run at the defender and tap [L] to spin past'],
    tackle: ['Tackle', 'Get close to the player with the ball and tap [K]'],
    switch: ['Switch player', 'Tap [Q] to take over the team-mate with the yellow arrow'],
    goal: ['Score a goal', 'Beat the defender and the keeper. Everything you learnt counts'],
  },
  pad: {
    move: ['Move', 'Push the left stick to run'],
    sprint: ['Sprint', 'Hold [RB] while you run'],
    pass: ['Pass', 'Face the team-mate with the yellow arrow and tap [A]'],
    shoot: ['Shoot', 'Hold [B] to power up, let go to shoot'],
    skill: ['Skill move', 'Run at the defender and tap [X] to spin past'],
    tackle: ['Tackle', 'Get close to the player with the ball and tap [B]'],
    switch: ['Switch player', 'Tap [LB] to take over the team-mate with the yellow arrow'],
    goal: ['Score a goal', 'Beat the defender and the keeper'],
  },
  touch: {
    move: ['Move', 'Put your left thumb anywhere on the left half and slide it'],
    sprint: ['Sprint', 'Push your thumb all the way to the edge of the ring'],
    pass: ['Pass', 'Face the team-mate with the yellow arrow and tap PASS'],
    shoot: ['Shoot', 'Hold SHOOT to power up, let go to shoot'],
    skill: ['Skill move', 'Run at the defender and tap SKILL to spin past'],
    tackle: ['Tackle', 'Get close to the player with the ball and tap TACKLE'],
    switch: ['Switch player', 'Tap SWITCH to take over the team-mate with the yellow arrow'],
    goal: ['Score a goal', 'Beat the defender and the keeper'],
  },
};

const PRAISE = ['Nice!', 'Great!', 'Spot on!', 'Lovely!', 'Perfect!', 'Brilliant!', 'Smooth!'];

export class Training {
  constructor(match, ui) {
    this.match = match;
    this.ui = ui; // { show(step, total, title, text), done(text), praise(text), device() }
    this.step = 0;
    this.t = 0;
    this.doneT = -1;
    this.finished = false;
    this.acc = 0;
    match.trainingHook = (dt) => this.hook(dt);
    this.setup();
  }

  get drill() {
    return DRILLS[this.step];
  }

  get user() {
    return this.match.teams[0];
  }

  text() {
    return TEXT[this.ui.device()][this.drill];
  }

  // place everyone for the current drill
  setup() {
    const m = this.match;
    const ball = m.ball;
    const [us, them] = m.teams;
    const d = this.drill;
    this._setups = (this._setups || 0) + 1;
    this.t = 0;
    this.doneT = -1;
    this.counting = false;
    this.acc = 0;
    this.lastPos = null;
    this.focus = null;
    m.restart = null;
    m.pendingShot = null;
    if (m.state !== 'play') m.toState('play');
    us.frozen = them.frozen = d !== 'goal';
    for (const t of [us, them]) for (const p of t.players) p.benched = false;
    us.noAutoSwitch = false;
    // park everyone by the touchline, then bring in who the drill needs
    const park = (p, x, z) => {
      p.pos.set(x, 0, z);
      p.vel.set(0, 0, 0);
      p.desired.set(0, 0, 0);
      p.faceLock = null;
      p.pendingKick = null;
      p.setState('run');
    };
    us.players.forEach((p, i) => !p.isKeeper && park(p, -28 + i * 4, PITCH.halfW - 3));
    them.players.forEach((p, i) => !p.isKeeper && park(p, 8 + i * 4, PITCH.halfW - 3));
    park(us.keeper, -PITCH.halfL + 1.5, 0);
    park(them.keeper, PITCH.halfL - 1.5, 0);
    them.keeper.heading = -Math.PI / 2;
    const [a, b2, c] = us.players.filter((p) => !p.isKeeper);
    const [x, y] = them.players.filter((p) => !p.isKeeper);
    ball.place(0, 0);
    const give = (p) => {
      ball.place(p.pos.x + 0.6, p.pos.z);
      ball.owner = p;
      ball.lastTouch = p;
      us.active = p.team === us ? p : us.active;
    };
    us.active = a;
    if (d === 'move' || d === 'sprint') {
      park(a, -10, 0);
      a.heading = Math.PI / 2;
      give(a);
    } else if (d === 'pass') {
      park(a, -8, 2);
      park(b2, 0, -5);
      b2.heading = -Math.PI / 2;
      give(a);
      this.passer = a;
      this.focus = b2;
    } else if (d === 'shoot') {
      park(a, 26, 4);
      a.heading = Math.PI / 2;
      give(a);
    } else if (d === 'skill') {
      park(a, 4, 0);
      park(x, 14, 0);
      x.heading = -Math.PI / 2;
      give(a);
      this.focus = x;
    } else if (d === 'tackle') {
      park(a, 6, 0);
      a.heading = Math.PI / 2;
      park(x, 20, 1);
      x.heading = -Math.PI / 2;
      ball.place(x.pos.x - 0.6, x.pos.z);
      ball.owner = x;
      ball.lastTouch = x;
      this.carrier = x;
      this.focus = x;
    } else if (d === 'switch') {
      park(a, 2, 9);
      park(b2, 8, -1);
      park(x, 13, -2);
      this.focus = b2;
      ball.place(x.pos.x - 0.6, x.pos.z);
      ball.owner = x;
      ball.lastTouch = x;
      us.ctl.switchCooldown = 0;
      us.noAutoSwitch = true; // you do the switching in this drill
    } else if (d === 'goal') {
      // two team-mates, one defender and the keeper: exactly what the card says
      park(a, 8, 0);
      park(b2, 10, -9);
      park(c, 10, 9);
      park(x, 24, 0);
      x.heading = -Math.PI / 2;
      give(a);
      us.ctl.switchCooldown = 0;
      const keep = new Set([a, b2, c, x, us.keeper, them.keeper]);
      us.players.forEach((p, i) => !keep.has(p) && (park(p, -30 + i * 3, PITCH.halfW + 2), (p.benched = true)));
      them.players.forEach((p, i) => !keep.has(p) && (park(p, -18 + i * 3, PITCH.halfW + 2), (p.benched = true)));
    }
    if (d === 'shoot') this.focus = { pos: { x: PITCH.halfL, z: 0 } }; // keep the goal in shot
    const [title, text] = this.text();
    if (this.ui.cut) this.ui.cut(this._again ? 'AGAIN' : title.toUpperCase());
    this._again = false;
    this.ui.show(this.step + 1, DRILLS.length, title, text);
  }

  // runs inside the match update, after the AI, so drills can move players
  hook(dt) {
    const m = this.match;
    const a = this.user.active;
    if ((this.drill === 'move' || this.drill === 'sprint') && a) {
      // a soft fence keeps you (and the ball) on the pitch while you practise running
      const lx = PITCH.halfL - 3;
      const lz = PITCH.halfW - 3;
      if (Math.abs(a.pos.x) > lx && a.desired.x * Math.sign(a.pos.x) > 0) a.desired.x = 0;
      if (Math.abs(a.pos.z) > lz && a.desired.z * Math.sign(a.pos.z) > 0) a.desired.z = 0;
    }
    if (this.drill === 'tackle' && this.carrier && m.ball.owner === this.carrier) {
      // the attacker dribbles slowly at you
      const p = this.carrier;
      p.desired.set(-2.2, 0, Math.sin(this.t * 1.3) * 0.8);
    }
  }

  // called with every match event
  onEvent(e) {
    if (this.finished || this.doneT >= 0) return;
    const d = this.drill;
    const ours = (pl) => pl && pl.team && pl.team.index === 0;
    if (d === 'shoot' && e.type === 'shot' && e.team === 0) this.complete(e.power < 0.45 ? 'Good. Hold it longer next time for more power' : null, 2.6);
    if (d === 'skill' && e.type === 'skill' && ours(e.player)) this.complete(null, 1.2);
    if (d === 'tackle' && e.type === 'tackle' && ours(e.player)) this.complete(null, 1);
    if (d === 'switch' && e.type === 'switch' && e.team === 0 && e.manual) this.complete(null, 0.8);
    if (d === 'goal' && e.type === 'goal') {
      if (e.team === 0) this.complete('GOAL! You are ready to play', 3.6);
      else this.retry('They scored. Have another go');
    }
  }

  // A drill is finished: say so, let the moment play out, then count down to the next one.
  complete(msg, wait) {
    this.doneT = this.t + Math.max(1.4, wait);
    this.counting = false;
    this.ui.praise(msg || PRAISE[this.step % PRAISE.length], true);
  }

  // called by the Next button
  advance() {
    if (this.doneT >= 0) this.next();
  }

  retry(msg, why) {
    this._why = why;
    this._again = true;
    this.ui.praise(msg);
    this.doneT = -1;
    this.retryT = this.t + 1.4;
  }

  update(dt) {
    if (this.finished) return;
    const m = this.match;
    this.t += dt;
    const us = this.user;
    const p = us.active;
    const d = this.drill;
    if (this.retryT && this.t > this.retryT) {
      this.retryT = 0;
      this.setup();
      return;
    }
    if (this.doneT >= 0) {
      if (this.t >= this.doneT) {
        const last = this.step + 1 >= DRILLS.length;
        if (last) return this.next();
        if (!this.counting) {
          this.counting = true;
          this.countEnd = this.t + 3;
        }
        const n = Math.ceil(this.countEnd - this.t);
        this.ui.countdown(TEXT[this.ui.device()][DRILLS[this.step + 1]][0], n);
        if (this.t >= this.countEnd) this.next();
      }
      return;
    }
    m.cameraFocus = this.doneT < 0 ? this.focus : null;
    if (this.retryT) return;
    if (m.state !== 'play' && d !== 'goal') return;
    if (d === 'move' && p) {
      if (this.lastPos) this.acc += Math.hypot(p.pos.x - this.lastPos.x, p.pos.z - this.lastPos.z);
      this.lastPos = { x: p.pos.x, z: p.pos.z };
      if (this.acc > 9) this.complete(null, 0.6);
    }
    if (d === 'sprint' && p) {
      if (p.sprinting && p.speed > 5) this.acc += dt;
      if (this.acc > 1.2) this.complete(null, 0.6);
    }
    if (d === 'pass') {
      const o = m.ball.owner;
      if (o && o.team === us && o !== this.passer) this.complete(null, 0.8);
    }
    // a drill that went wrong (ball out, lost, gone too far) starts again
    const out = m.restart || (d === 'goal' && m.state === 'play' && m.ball.owner && m.ball.owner.team.index === 1 && m.ball.owner.isKeeper);
    const lost = (d === 'pass' || d === 'skill' || d === 'shoot') && m.ball.owner && m.ball.owner.team.index === 1;
    const passedYou = d === 'tackle' && this.carrier && this.carrier.pos.x < (p ? p.pos.x : 0) - 8;
    if (out || lost || passedYou || (d === 'tackle' && this.t > 30)) this.retry(d === 'goal' && out ? 'Saved! Have another go' : 'Let us try that again', out ? 'out:' + (m.restart ? m.restart.type : 'keeper') : lost ? 'lost' : passedYou ? 'passed' : 'timeout');
  }

  next() {
    this.step++;
    if (this.step >= DRILLS.length) {
      this.finished = true;
      this.ui.done();
      return;
    }
    this.setup();
  }

  skip() {
    this.next();
  }
}
