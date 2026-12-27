// Unified input for up to two local players: keyboard, touch (virtual stick + buttons) and gamepads.
// Each PlayerInput exposes a stick vector in screen space and buttons with press/release edges.

const BUTTONS = ['pass', 'shoot', 'skill', 'sprint', 'switch'];

class PlayerInput {
  constructor() {
    this.stick = { x: 0, y: 0 };
    this.btn = {};
    for (const b of BUTTONS) this.btn[b] = { down: false, pressed: false, released: false, held: 0, heldAtRelease: 0, src: {} };
    this.anyPressed = false;
  }

  set(name, src, down) {
    const b = this.btn[name];
    b.src[src] = down;
    const now = Object.values(b.src).some(Boolean);
    if (now && !b.down) {
      b.pressed = true;
      b.held = 0;
      this.anyPressed = true;
    }
    if (!now && b.down) {
      b.released = true;
      b.heldAtRelease = b.held;
    }
    b.down = now;
  }

  releaseAll() {
    for (const b of BUTTONS) for (const s of Object.keys(this.btn[b].src)) this.set(b, s, false);
  }

  endFrame() {
    for (const b of BUTTONS) {
      this.btn[b].pressed = false;
      this.btn[b].released = false;
    }
    this.anyPressed = false;
  }
}

// Keyboard layouts. In one-player mode every key drives player 1.
const MOVE_SOLO = { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'] };
const BTN_SOLO = { KeyJ: 'pass', KeyZ: 'pass', KeyK: 'shoot', KeyX: 'shoot', KeyL: 'skill', KeyC: 'skill', ShiftLeft: 'sprint', ShiftRight: 'sprint', KeyQ: 'switch', Space: 'switch' };
const MOVE_P1 = { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] };
const BTN_P1 = { KeyF: 'pass', KeyG: 'shoot', KeyH: 'skill', ShiftLeft: 'sprint', KeyR: 'switch' };
const MOVE_P2 = { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] };
const BTN_P2 = { Comma: 'pass', Period: 'shoot', Slash: 'skill', ShiftRight: 'sprint', KeyM: 'switch', Numpad1: 'pass', Numpad2: 'shoot', Numpad3: 'skill', Numpad0: 'sprint' };

export class Input {
  constructor(root) {
    this.players = [new PlayerInput(), new PlayerInput()];
    this.twoPlayer = false;
    this.keys = new Set();
    this.touchStick = { active: false, id: null, ox: 0, oy: 0, x: 0, y: 0 };
    this.root = root;
    this._bindKeyboard();
    this._bindTouch();
  }

  // Player 1 shortcuts so single-player code can keep using input.stick / input.btn
  get stick() {
    return this.players[0].stick;
  }
  get btn() {
    return this.players[0].btn;
  }
  get anyPressed() {
    return this.players[0].anyPressed || this.players[1].anyPressed;
  }

  setTwoPlayer(on) {
    this.twoPlayer = on;
    for (const p of this.players) p.releaseAll();
  }

  _keyTarget(code) {
    if (!this.twoPlayer) return BTN_SOLO[code] ? [0, BTN_SOLO[code]] : null;
    if (BTN_P1[code]) return [0, BTN_P1[code]];
    if (BTN_P2[code]) return [1, BTN_P2[code]];
    return null;
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      const t = this._keyTarget(e.code);
      if (t) {
        this.players[t[0]].set(t[1], 'k' + e.code, true);
        e.preventDefault();
      }
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      this.players[0].anyPressed = true;
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const t = this._keyTarget(e.code);
      if (t) this.players[t[0]].set(t[1], 'k' + e.code, false);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      for (const p of this.players) p.releaseAll();
    });
  }

  _bindTouch() {
    const zone = this.root.querySelector('#stick-zone');
    const base = this.root.querySelector('#stick-base');
    const knob = this.root.querySelector('#stick-knob');
    const R = 56;
    const ts = this.touchStick;
    const showAt = (x, y) => {
      base.style.transform = `translate(${x - 70}px, ${y - 70}px)`;
      base.classList.add('active');
    };
    // the stick rests in the bottom-left corner, always visible, and jumps to your thumb on touch
    const rest = () => {
      const r = zone.getBoundingClientRect();
      const sl = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-l')) || 0;
      const sb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-b')) || 0;
      base.style.transform = `translate(${Math.max(20, r.left + 30 + sl)}px, ${window.innerHeight - 170 - sb}px)`;
    };
    this.restStick = rest;
    window.addEventListener('resize', () => !ts.active && rest());
    setTimeout(rest, 0);
    // stop the browser zooming or scrolling when thumbs land on the game
    const block = (e) => e.preventDefault();
    for (const el of [this.root.querySelector('#touch'), this.root.querySelector('#game')]) {
      if (!el) continue;
      el.addEventListener('touchstart', block, { passive: false });
      el.addEventListener('touchmove', block, { passive: false });
      el.addEventListener('touchend', block, { passive: false });
    }
    zone.addEventListener('pointerdown', (e) => {
      if (ts.active) return;
      ts.active = true;
      ts.id = e.pointerId;
      ts.ox = e.clientX;
      ts.oy = e.clientY;
      ts.x = ts.y = 0;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch (err) {
        /* synthetic or already released pointer */
      }
      showAt(e.clientX, e.clientY);
      knob.style.transform = 'translate(0px,0px)';
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (!ts.active || e.pointerId !== ts.id) return;
      let dx = e.clientX - ts.ox;
      let dy = e.clientY - ts.oy;
      const d = Math.hypot(dx, dy);
      // pushing the thumb to the edge of the ring sprints
      const edge = d > R * 0.92;
      if (edge !== ts.sprint) {
        ts.sprint = edge;
        this.players[0].set('sprint', 'te', edge);
        base.classList.toggle('sprint', edge);
      }
      if (d > R) {
        // floating stick follows the thumb a little so it never "runs out"
        const over = d - R;
        ts.ox += (dx / d) * over;
        ts.oy += (dy / d) * over;
        dx = (dx / d) * R;
        dy = (dy / d) * R;
        showAt(ts.ox, ts.oy);
      }
      ts.x = dx / R;
      ts.y = -dy / R;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      e.preventDefault();
    });
    const end = (e) => {
      if (e.pointerId !== ts.id) return;
      ts.active = false;
      ts.x = ts.y = 0;
      ts.sprint = false;
      this.players[0].set('sprint', 'te', false);
      base.classList.remove('active', 'sprint');
      knob.style.transform = 'translate(0px,0px)';
      rest();
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);

    for (const el of this.root.querySelectorAll('[data-btn]')) {
      const name = el.dataset.btn;
      const ids = new Set();
      el.addEventListener('pointerdown', (e) => {
        ids.add(e.pointerId);
        try {
          el.setPointerCapture(e.pointerId);
        } catch (err) {
          /* ignore */
        }
        el.classList.add('down');
        this.players[0].set(name, 't', true);
        if (navigator.vibrate && this.haptics !== false) navigator.vibrate(8);
        e.preventDefault();
      });
      const up = (e) => {
        if (!ids.has(e.pointerId)) return;
        ids.delete(e.pointerId);
        if (ids.size === 0) {
          el.classList.remove('down');
          this.players[0].set(name, 't', false);
        }
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
  }

  _pollGamepads() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((x) => x && x.connected) : [];
    const out = [null, null];
    pads.slice(0, 2).forEach((p, i) => {
      if (!this.twoPlayer && i > 0) return;
      const who = this.twoPlayer ? i : 0;
      const dz = (v) => (Math.abs(v) < 0.18 ? 0 : v);
      const b = (k) => !!(p.buttons[k] && p.buttons[k].pressed);
      const pl = this.players[who];
      pl.set('pass', 'g', b(0));
      pl.set('shoot', 'g', b(1) || b(7));
      pl.set('skill', 'g', b(2));
      pl.set('switch', 'g', b(4) || b(3));
      pl.set('sprint', 'g', b(5) || b(6));
      let x = dz(p.axes[0] || 0);
      let y = -dz(p.axes[1] || 0);
      if (b(14)) x = -1;
      if (b(15)) x = 1;
      if (b(12)) y = 1;
      if (b(13)) y = -1;
      out[who] = { x, y };
    });
    return out;
  }

  _keyStick(map) {
    let x = 0;
    let y = 0;
    const k = this.keys;
    if (map.left.some((c) => k.has(c))) x -= 1;
    if (map.right.some((c) => k.has(c))) x += 1;
    if (map.up.some((c) => k.has(c))) y += 1;
    if (map.down.some((c) => k.has(c))) y -= 1;
    if (x || y) {
      const l = Math.hypot(x, y);
      x /= l;
      y /= l;
    }
    return { x, y };
  }

  // call once per frame before game logic
  update(dt) {
    const sticks = this.twoPlayer ? [this._keyStick(MOVE_P1), this._keyStick(MOVE_P2)] : [this._keyStick(MOVE_SOLO), { x: 0, y: 0 }];
    const pads = this._pollGamepads();
    for (let i = 0; i < 2; i++) if (pads[i] && (pads[i].x || pads[i].y)) sticks[i] = pads[i];
    if (this.touchStick.active) sticks[0] = { x: this.touchStick.x, y: this.touchStick.y };
    for (let i = 0; i < 2; i++) {
      const pl = this.players[i];
      pl.stick.x = sticks[i].x;
      pl.stick.y = sticks[i].y;
      for (const b of BUTTONS) if (pl.btn[b].down) pl.btn[b].held += dt;
    }
  }

  // call once per frame after game logic
  endFrame() {
    for (const p of this.players) p.endFrame();
  }
}
