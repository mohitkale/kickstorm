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

  toast(text) {
    const el = this.toastEl;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(this.toastTO);
    this.toastTO = setTimeout(() => el.classList.remove('show'), 1100);
  }

  callout(text) {
    const el = this.calloutEl;
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
  }

  hint(text) {
    if (this._hint === text) return;
    this._hint = text;
    this.hintEl.textContent = text || '';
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
  }

  // Button labels follow the situation: attack vs defence.
  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    const def = mode === 'defend';
    this.labels.shoot.textContent = def ? 'TACKLE' : 'SHOOT';
    this.labels.pass.textContent = def ? 'SWITCH' : 'PASS';
    this.labels.skill.textContent = def ? 'SLIDE' : 'SKILL';
    for (const k of Object.keys(this.labels)) this.labels[k].parentElement.classList.toggle('def', def);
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
      g.fillStyle = t.info.kit;
      for (const p of t.players) {
        g.beginPath();
        g.arc(X(p.pos.x), Z(p.pos.z), p === match.userActive ? 5.5 : 3.6, 0, Math.PI * 2);
        g.fill();
        if (p === match.userActive) {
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
