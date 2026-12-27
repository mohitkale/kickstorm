import * as THREE from 'three';
import { PLAYER, PITCH } from '../core/constants.js';
import { clamp, dampAngle, rand } from '../core/util.js';
import { PlayerModel } from './playerModel.js';
import { HumanModel, humanReady } from './humanModel.js';

let uid = 0;

export class Player {
  constructor(scene, team, index, slot, kitInfo, opts = {}) {
    this.id = uid++;
    this.team = team; // team object
    this.index = index;
    this.role = slot.role;
    this.isKeeper = slot.role === 'GK';
    this.slot = slot;
    this.number = this.isKeeper ? 1 : [0, 4, 5, 8, 6, 7, 9, 10, 11][index] || index + 2;
    this.height = rand(0.95, 1.06) * (this.isKeeper ? 1.04 : 1);
    const Model = humanReady() ? HumanModel : PlayerModel;
    this.model = new Model({
      kit: this.isKeeper ? kitInfo.gk : kitInfo.kit,
      kit2: kitInfo.kit2,
      shorts: this.isKeeper ? '#151515' : kitInfo.shorts,
      socks: this.isKeeper ? kitInfo.gk : kitInfo.socks,
      number: this.number,
      isKeeper: this.isKeeper,
      skinIndex: Math.floor(Math.random() * 6),
      hairIndex: Math.floor(Math.random() * 7),
      height: this.height,
      pattern: this.isKeeper ? 0 : kitInfo.pattern || 0,
    });
    scene.add(this.model.root);

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.heading = 0; // radians, 0 = facing +z
    this.desired = new THREE.Vector3(); // desired velocity from AI or user
    this.sprinting = false;
    this.state = 'run';
    this.stateT = 0;
    this.stateDur = 0;
    this.phase = Math.random() * 6;
    this.variant = 0;
    this.kickSide = 1;
    this.dive = 0;
    this.lockT = 0; // cannot act while > 0
    this.controlCooldown = 0; // cannot take the ball while > 0
    this.stun = 0;
    this.skillT = 0; // dodge window
    this.speedMul = opts.speedMul || 1;
    this.stamina = 1;
    this.lean = 0;
    this.diveVel = new THREE.Vector3();
  }

  // sprinting gets slower as the legs tire
  get sprintSpeed() {
    const k = clamp(this.stamina * 2.5, 0, 1);
    return (PLAYER.jog * 1.08 + (PLAYER.sprint - PLAYER.jog * 1.08) * k) * this.speedMul;
  }

  get dir() {
    return { x: Math.sin(this.heading), z: Math.cos(this.heading) };
  }

  setState(state, dur = 0, extra = {}) {
    this.state = state;
    this.stateT = 0;
    this.stateDur = dur;
    Object.assign(this, extra);
  }

  get busy() {
    return this.state === 'kick' || this.state === 'slide' || this.state === 'fallen' || this.state === 'dive' || this.state === 'skill' || this.state === 'header';
  }

  update(dt, frozen = false) {
    this.stateT += dt;
    if (this.lockT > 0) this.lockT -= dt;
    if (this.controlCooldown > 0) this.controlCooldown -= dt;
    if (this.skillT > 0) this.skillT -= dt;

    const maxSpeed = this.sprinting ? this.sprintSpeed : PLAYER.jog * this.speedMul;
    const moving = Math.hypot(this.vel.x, this.vel.z);
    if (this.sprinting && moving > PLAYER.jog * 0.9) this.stamina = Math.max(0, this.stamina - dt * 0.085);
    else this.stamina = Math.min(1, this.stamina + dt * (moving < 2 ? 0.07 : 0.035));
    let target = this.desired;
    if (frozen) target = new THREE.Vector3();

    if (this.state === 'slide') {
      // momentum carries the slide
      this.vel.multiplyScalar(Math.exp(-2.2 * dt));
      if (this.stateT > this.stateDur) this.setState('fallen', 0.7);
    } else if (this.state === 'fallen') {
      this.vel.multiplyScalar(Math.exp(-6 * dt));
      if (this.stateT > this.stateDur) this.setState('run');
    } else if (this.state === 'dive') {
      this.vel.copy(this.diveVel);
      if (this.stateT > (this.diveHold || 0.3)) this.diveVel.multiplyScalar(Math.exp(-7 * dt));
      if (this.stateT > this.stateDur) this.setState('run');
    } else if (this.state === 'celebrate' || this.state === 'dejected') {
      const tv = target.clone();
      const l = tv.length();
      if (l > maxSpeed) tv.multiplyScalar(maxSpeed / l);
      this.vel.lerp(tv, 1 - Math.exp(-4 * dt));
    } else {
      // accelerate toward desired velocity
      const tv = target.clone();
      const l = tv.length();
      const cap = this.state === 'kick' ? maxSpeed * 0.45 : this.state === 'skill' ? maxSpeed * 1.1 : maxSpeed;
      if (l > cap) tv.multiplyScalar(cap / l);
      const dv = tv.sub(this.vel);
      const acc = PLAYER.accel * dt * (this.state === 'kick' ? 0.5 : 1);
      const dl = dv.length();
      if (dl > acc) dv.multiplyScalar(acc / dl);
      this.vel.add(dv);
      if ((this.state === 'kick' || this.state === 'skill' || this.state === 'header' || this.state === 'catch') && this.stateT > this.stateDur) this.setState('run');
    }

    this.pos.addScaledVector(this.vel, dt);
    // stay inside the stadium floor
    this.pos.x = clamp(this.pos.x, -PITCH.halfL - 4, PITCH.halfL + 4);
    this.pos.z = clamp(this.pos.z, -PITCH.halfW - 3, PITCH.halfW + 3);

    const sp = Math.hypot(this.vel.x, this.vel.z);
    const prevHeading = this.heading;
    if (sp > 0.3 && this.state !== 'dive' && this.state !== 'skill' && !this.faceLock) {
      this.heading = dampAngle(this.heading, Math.atan2(this.vel.x, this.vel.z), PLAYER.turnRate, dt);
    }
    if (this.faceLock) {
      this.heading = dampAngle(this.heading, this.faceLock, 10, dt);
    }
    // body language: lean into acceleration, bank into turns (smoothed so it never twitches)
    let dh = this.heading - prevHeading;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    const accel = (sp - this.speed) / dt;
    const k = 1 - Math.exp(-dt * 6);
    this.lean += (clamp(accel * 0.025, -0.12, 0.16) - this.lean) * k;
    this.bank = (this.bank || 0) + (clamp((dh / dt) * sp * 0.035, -0.32, 0.32) - (this.bank || 0)) * k;
    // which way are we moving relative to where we face? (back-pedalling and side steps)
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.fwd = sp > 0.3 ? (this.vel.x * fx + this.vel.z * fz) / sp : 1;
    this.lat = sp > 0.3 ? (this.vel.x * fz - this.vel.z * fx) / sp : 0;
    // stride frequency: about 1 stride a second walking, 1.65 at full sprint;
    // the cycle runs backwards when the player moves backwards, so feet never moonwalk
    this.phase += dt * (sp < 0.3 ? 3 : 5 + sp * 0.68) * (this.fwd < -0.25 ? -1 : 1);
    this.speed = sp;
  }

  render() {
    const m = this.model;
    m.root.position.set(this.pos.x, 0, this.pos.z);
    let rot = this.heading;
    if (this.state === 'skill') rot += this.variant === 0 ? clamp(this.stateT / this.stateDur, 0, 1) * Math.PI * 2 : 0;
    m.root.rotation.y = rot;
    let animState = this.state;
    if (this.isKeeper && this.state === 'run' && this.speed < 2.2 && this.keeperSet) animState = 'keeperReady';
    m.pose({
      state: animState,
      t: this.stateDur ? this.stateT / this.stateDur : this.stateT,
      phase: this.phase,
      speed: this.speed,
      lean: this.lean,
      bank: this.bank || 0,
      fwd: this.fwd ?? 1,
      lat: this.lat || 0,
      carrying: !!this.carrying,
      side: this.kickSide,
      dive: this.dive,
      variant: this.variant,
    });
  }

  // replay snapshot
  snapshot() {
    return [this.pos.x, this.pos.z, this.heading, this.state, this.stateT, this.stateDur, this.phase, this.speed, this.kickSide, this.dive, this.variant, this.keeperSet ? 1 : 0];
  }

  applySnapshot(s) {
    this.pos.x = s[0];
    this.pos.z = s[1];
    this.heading = s[2];
    this.state = s[3];
    this.stateT = s[4];
    this.stateDur = s[5];
    this.phase = s[6];
    this.speed = s[7];
    this.kickSide = s[8];
    this.dive = s[9];
    this.variant = s[10];
    this.keeperSet = !!s[11];
  }
}
