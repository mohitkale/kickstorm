// Unified input: keyboard, touch (virtual stick + buttons) and gamepad.
// Exposes a stick vector in screen space and button states with press/release edges.

const BUTTONS = ['pass', 'shoot', 'skill', 'sprint', 'switch'];

export class Input {
  constructor(root) {
    this.stick = { x: 0, y: 0 };
    this.keys = new Set();
    this.btn = {};
    for (const b of BUTTONS) this.btn[b] = { down: false, pressed: false, released: false, held: 0, heldAtRelease: 0, src: {} };
    this.touchStick = { active: false, id: null, ox: 0, oy: 0, x: 0, y: 0 };
    this.anyPressed = false;
    this.root = root;
    this._bindKeyboard();
    this._bindTouch();
  }

  _set(name, src, down) {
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

  _bindKeyboard() {
    const map = {
      KeyJ: 'pass', KeyZ: 'pass',
      KeyK: 'shoot', KeyX: 'shoot',
      KeyL: 'skill', KeyC: 'skill',
      ShiftLeft: 'sprint', ShiftRight: 'sprint',
      KeyQ: 'switch', Space: 'switch',
    };
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (map[e.code]) {
        this._set(map[e.code], 'k' + e.code, true);
        e.preventDefault();
      }
      if (e.code.startsWith('Arrow')) e.preventDefault();
      this.anyPressed = true;
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (map[e.code]) this._set(map[e.code], 'k' + e.code, false);
    });
    window.addEventListener('blur', () => {
      this.keys.clear();
      for (const b of BUTTONS) for (const s of Object.keys(this.btn[b].src)) this._set(b, s, false);
    });
  }

  _bindTouch() {
    const zone = this.root.querySelector('#stick-zone');
    const base = this.root.querySelector('#stick-base');
    const knob = this.root.querySelector('#stick-knob');
    this.stickEls = { zone, base, knob };
    const R = 56;
    const ts = this.touchStick;
    const showAt = (x, y) => {
      base.style.transform = `translate(${x - 70}px, ${y - 70}px)`;
      base.classList.add('active');
    };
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
      base.classList.remove('active');
      knob.style.transform = 'translate(0px,0px)';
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
        this._set(name, 't', true);
        if (navigator.vibrate) navigator.vibrate(8);
        e.preventDefault();
      });
      const up = (e) => {
        if (!ids.has(e.pointerId)) return;
        ids.delete(e.pointerId);
        if (ids.size === 0) {
          el.classList.remove('down');
          this._set(name, 't', false);
        }
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
  }

  _pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const p = pads && [...pads].find((x) => x && x.connected);
    if (!p) return null;
    const ax = p.axes[0] || 0;
    const ay = p.axes[1] || 0;
    const dz = (v) => (Math.abs(v) < 0.18 ? 0 : v);
    const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
    this._set('pass', 'g', b(0));
    this._set('shoot', 'g', b(1) || b(7));
    this._set('skill', 'g', b(2));
    this._set('switch', 'g', b(4) || b(3));
    this._set('sprint', 'g', b(5) || b(6));
    return { x: dz(ax), y: -dz(ay) };
  }

  // call once per frame before game logic
  update(dt) {
    let x = 0;
    let y = 0;
    const k = this.keys;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    if (x || y) {
      const l = Math.hypot(x, y);
      x /= l;
      y /= l;
    }
    const gp = this._pollGamepad();
    if (gp && (gp.x || gp.y)) {
      x = gp.x;
      y = gp.y;
    }
    if (this.touchStick.active) {
      x = this.touchStick.x;
      y = this.touchStick.y;
    }
    this.stick.x = x;
    this.stick.y = y;
    for (const b of BUTTONS) if (this.btn[b].down) this.btn[b].held += dt;
  }

  // call once per frame after game logic
  endFrame() {
    for (const b of BUTTONS) {
      this.btn[b].pressed = false;
      this.btn[b].released = false;
    }
    this.anyPressed = false;
  }
}
