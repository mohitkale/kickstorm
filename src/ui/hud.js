import { PITCH } from '../core/constants.js';

const $ = (s) => document.querySelector(s);

export class Hud {
  constructor() {
    this.el = $('#hud');
    this.toastEl = $('#toast');
    this.calloutEl = $('#callout');
    this.hintEl = $('#hint');
    this.powerEl = $('#power');
    this.powerBar = $('#power i');
    this.mini = $('#minimap').getContext('2d');
    this.clockEl = $('#clock');
    this.sh = $('#score-home');
    this.sa = $('#score-away');
    this.banner = $('#goal-banner');
    this.letterbox = $('#letterbox');
    this.labels = {
      shoot: $('[data-btn="shoot"] span'),
      pass: $('[data-btn="pass"] span'),
      skill: $('[data-btn="skill"] span'),
    };
    this.mode = null;
    this.toastTimer = 0;
    this.staminaEl = $('#stamina');
    this.staminaBar = $('#stamina i');
    this.shootoutEl = $('#shootout');
    this.weatherEl = $('#weather-tag');
  }

  stamina(v) {
    if (v === null) {
      this.staminaEl.style.display = 'none';
      return;
    }
    this.staminaEl.style.display = '';
    this.staminaBar.style.width = `${Math.round(v * 100)}%`;
    this.staminaEl.classList.toggle('low', v < 0.2);
  }

  // shown for a few seconds at kick-off as part of the match intro, then it fades away
  weather(text) {
    const el = this.weatherEl;
    el.textContent = text || '';
    el.classList.remove('show');
    void el.offsetWidth;
    if (text) el.classList.add('show');
  }

  shootout(kicks, teams) {
    if (!kicks) {
      this.shootoutEl.classList.add('hidden');
      return;
    }
    this.shootoutEl.classList.remove('hidden');
    for (let t = 0; t < 2; t++) {
      const row = this.shootoutEl.querySelector(`[data-team="${t}"]`);
      row.querySelector('.n').textContent = teams[t].short;
      const n = Math.max(5, kicks[0].length, kicks[1].length);
      let html = '';
      for (let i = 0; i < n; i++) {
        const k = kicks[t][i];
        html += `<i class="${k === undefined ? '' : k ? 'g' : 'm'}"></i>`;
      }
      row.querySelector('.dots').innerHTML = html;
      row.querySelector('.c').textContent = kicks[t].filter(Boolean).length;
    }
  }

  setTeams(home, away) {
    document.documentElement.style.setProperty('--home', home.kit);
    document.documentElement.style.setProperty('--away', away.kit);
    $('#scorebug .home .name').textContent = home.short;
    $('#scorebug .away .name').textContent = away.short;
    this.sh.textContent = '0';
    this.sa.textContent = '0';
  }

  show(on) {
    this.el.classList.toggle('hidden', !on);
  }

  setScore(h, a, which) {
    this.sh.textContent = h;
    this.sa.textContent = a;
    const el = which === 0 ? this.sh : this.sa;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }

  setClock(t) {
    if (this.clockEl.textContent !== t) this.clockEl.textContent = t;
  }

  // cooldown: the same pop-up is not repeated within that many milliseconds
  toast(text, cooldown = 0) {
    const now = performance.now();
    this._toastAt = this._toastAt || new Map();
    if (cooldown && now - (this._toastAt.get(text) || -1e9) < cooldown) return;
    this._toastAt.set(text, now);
    // a big callout is on screen: small pop-ups wait their turn (they are dropped, not stacked)
    if (this._calloutUntil > now && this._calloutPri >= 2) return;
    if (document.body.classList.contains('celebrating')) return;
    const el = this.toastEl;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.toastTO);
    this.toastTO = setTimeout(() => el.classList.remove('show'), 1100);
  }

  // one callout at a time; a more important one (priority) replaces a lesser one, never the reverse
  callout(text, priority = 1) {
    const now = performance.now();
    if (this._calloutUntil > now && priority < this._calloutPri) return;
    // the same line twice in a row (a parry, then the rebound) says it once
    if (text === this._lastCallout && now - this._lastCalloutT < 3000 && priority < 3) return;
    this._lastCallout = text;
    this._lastCalloutT = now;
    this._calloutPri = priority;
    this._calloutUntil = now + 1500;
    const el = this.calloutEl;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  clearCallouts() {
    this._calloutUntil = 0;
    this.calloutEl.classList.remove('show');
    this.toastEl.classList.remove('show');
    clearTimeout(this.toastTO);
  }

  hint(text) {
    if (this._hint === text) return;
    this._hint = text;
    // [K] in a hint draws a key cap
    const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    this.hintEl.innerHTML = text ? esc(text).replace(/\[([^\]]+)\]/g, '<span class="cap">$1</span>') : '';
    this.hintEl.classList.toggle('show', !!text);
  }

  power(v) {
    this.powerEl.classList.toggle('show', v > 0);
    this.powerBar.style.width = `${Math.round(v * 100)}%`;
  }

  goalBanner(text, who) {
    if (!text) {
      this.banner.classList.add('hidden');
      return;
    }
    this.banner.querySelector('.word').textContent = text;
    this.banner.querySelector('.who').textContent = who;
    this.banner.classList.remove('hidden');
    this.banner.classList.remove('small');
    clearTimeout(this.bannerTO);
    this.bannerTO = setTimeout(() => this.banner.classList.add('small'), 1600);
    const w = this.banner.querySelector('.word');
    w.style.animation = 'none';
    void w.offsetWidth;
    w.style.animation = '';
    const ui = document.querySelector('#ui');
    ui.classList.remove('flash');
    void ui.offsetWidth;
    ui.classList.add('flash');
    setTimeout(() => ui.classList.remove('flash'), 500);
  }

  replay(on) {
    this.letterbox.classList.toggle('hidden', !on);
    document.body.classList.toggle('replaying', !!on);
  }

  // Button labels follow the situation: attack vs defence.
  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    const def = mode === 'defend' || mode === 'keeper';
    const keeper = mode === 'keeper';
    const pen = mode === 'penalty';
    this.labels.shoot.textContent = keeper ? 'DIVE' : def ? 'TACKLE' : 'SHOOT';
    this.labels.pass.textContent = def ? 'SWITCH' : 'PASS';
    this.labels.skill.textContent = def ? 'SLIDE' : 'SKILL';
    for (const k of Object.keys(this.labels)) this.labels[k].parentElement.classList.toggle('def', def);
    // at a penalty only one button matters: SHOOT for the taker, DIVE for the keeper
    this.labels.pass.parentElement.classList.toggle('gone', keeper || pen);
    this.labels.skill.parentElement.classList.toggle('gone', keeper || pen);
  }

  minimap(match) {
    const g = this.mini;
    const W = g.canvas.width;
    const H = g.canvas.height;
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 2;
    g.strokeRect(4, 4, W - 8, H - 8);
    g.beginPath();
    g.moveTo(W / 2, 4);
    g.lineTo(W / 2, H - 4);
    g.stroke();
    const X = (x) => 4 + ((x + PITCH.halfL) / PITCH.length) * (W - 8);
    const Z = (z) => 4 + ((z + PITCH.halfW) / PITCH.width) * (H - 8);
    for (const t of match.teams) {
      g.fillStyle = t.kitColor || t.info.kit;
      for (const p of t.players) {
        const active = t.human && p === t.active;
        g.beginPath();
        // team 2 draws as squares so the two sides differ by shape as well as colour
        if (t.index === 1) g.rect(X(p.pos.x) - 3.4, Z(p.pos.z) - 3.4, 6.8, 6.8);
        else g.arc(X(p.pos.x), Z(p.pos.z), active ? 5.5 : 3.6, 0, Math.PI * 2);
        g.fill();
        if (active) {
          g.strokeStyle = '#fff';
          g.lineWidth = 2;
          g.stroke();
        }
      }
    }
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(X(match.ball.pos.x), Z(match.ball.pos.z), 3, 0, Math.PI * 2);
    g.fill();
  }
}
