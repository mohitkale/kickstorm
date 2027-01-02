// Your record across matches, trophies to unlock, and the story of each match for the full-time card.
// Everything is kept on this device (no account, no server).
import { load, save } from '../core/storage.js';

export const TROPHIES = [
  { id: 'first-goal', name: 'Off the mark', how: 'Score your first goal' },
  { id: 'first-win', name: 'First win', how: 'Win a match against the computer' },
  { id: 'hat-trick', name: 'Hat-trick hero', how: 'Score three goals with one player in a match' },
  { id: 'clean-sheet', name: 'Brick wall', how: 'Win without letting a goal in' },
  { id: 'comeback', name: 'Comeback kings', how: 'Win after being behind' },
  { id: 'thrashing', name: 'Statement win', how: 'Win by three goals or more' },
  { id: 'hard-win', name: 'Giant killer', how: 'Win on Hard' },
  { id: 'showboat', name: 'Showboat', how: 'Do five skill moves in one match' },
  { id: 'nutmeg', name: 'Through the legs', how: 'Nutmeg a defender' },
  { id: 'header', name: 'Head of the class', how: 'Score with a header' },
  { id: 'screamer', name: 'Screamer', how: 'Score from more than 25 metres' },
  { id: 'pen-save', name: 'Spot-kick stopper', how: 'Save a penalty as the keeper' },
  { id: 'shootout', name: 'Nerves of steel', how: 'Win a penalty shootout' },
  { id: 'cup', name: 'Champions', how: 'Lift the Kickstorm Cup' },
  { id: 'trained', name: 'Graduate', how: 'Finish training' },
];

const KEY_REC = 'kickstorm.record';
const KEY_TRO = 'kickstorm.trophies';

function read(key, fallback) {
  try {
    return JSON.parse(load(key)) || fallback;
  } catch {
    return fallback;
  }
}

export class Progress {
  constructor() {
    this.record = read(KEY_REC, { played: 0, won: 0, drawn: 0, lost: 0, goals: 0, stars: 0 });
    this.trophies = new Set(read(KEY_TRO, []));
    this.onUnlock = null;
    this.m = null;
  }

  get count() {
    return this.trophies.size;
  }

  unlock(id) {
    if (this.trophies.has(id)) return;
    const t = TROPHIES.find((x) => x.id === id);
    if (!t) return;
    this.trophies.add(id);
    save(KEY_TRO, JSON.stringify([...this.trophies]));
    if (this.m) this.m.newTrophies.push(t);
    if (this.onUnlock) this.onUnlock(t);
  }

  // a new match against the computer starts (two-player and training matches are not counted)
  start(match, counted) {
    this.m = counted
      ? { match, scorers: [], skills: new Map(), tackles: new Map(), saves: 0, penSaves: 0, behind: false, newTrophies: [], goalsBy: new Map() }
      : null;
  }

  event(e) {
    const s = this.m;
    if (!s) return;
    const user = s.match.userTeam;
    switch (e.type) {
      case 'goal': {
        const sc = s.match.score;
        const mine = e.team === user;
        if (!e.ownGoal && e.scorer) {
          s.scorers.push({ team: e.team, player: e.scorer, min: s.match.clockText() });
          if (mine) s.goalsBy.set(e.scorer, (s.goalsBy.get(e.scorer) || 0) + 1);
        } else s.scorers.push({ team: e.team, player: null, own: true, min: s.match.clockText() });
        if (sc[user] < sc[1 - user]) s.behind = true;
        if (mine && !e.ownGoal && e.scorer && e.scorer.team.index === user) {
          this.unlock('first-goal');
          if (e.header) this.unlock('header');
          if (e.from > 25) this.unlock('screamer');
          if (s.goalsBy.get(e.scorer) >= 3) this.unlock('hat-trick');
        }
        break;
      }
      case 'skill':
        if (e.player.team.index === user) {
          s.skills.set(e.player, (s.skills.get(e.player) || 0) + 1);
          let n = 0;
          for (const v of s.skills.values()) n += v;
          if (n >= 5) this.unlock('showboat');
        }
        break;
      case 'dodge':
        if (e.player.team.index === user) this.unlock('nutmeg');
        break;
      case 'tackle':
        if (e.player.team.index === user) s.tackles.set(e.player, (s.tackles.get(e.player) || 0) + 1);
        break;
      case 'save':
        if (e.player.team.index === user) s.saves++;
        break;
      case 'penResult':
        if (e.team !== user && !e.scored) {
          s.penSaves++;
          if (s.match.teams[user].keeper) s.saves++;
          this.unlock('pen-save');
        }
        break;
      default:
    }
  }

  // full time: stars, the player of the match, and the record
  finish() {
    const s = this.m;
    if (!s) return null;
    const m = s.match;
    const u = m.userTeam;
    const mine = m.score[u];
    const theirs = m.score[1 - u];
    const w = m.winner();
    const won = w === u;
    const shootout = m.opts.mode === 'shootout';
    const scoredPens = m.shootout ? m.shootout.kicks[u].filter(Boolean).length : 0;
    const stars = shootout
      ? [
          { lit: won, text: 'Win' },
          { lit: scoredPens >= 4, text: 'Score 4 penalties' },
          { lit: s.penSaves > 0, text: 'Stop one' },
        ]
      : [
          { lit: won, text: 'Win' },
          { lit: mine >= 2, text: 'Score 2 or more' },
          { lit: won && theirs === 0, text: 'Clean sheet' },
        ];
    if (!shootout) {
      if (won) this.unlock('first-win');
      if (won && theirs === 0) this.unlock('clean-sheet');
      if (won && s.behind) this.unlock('comeback');
      if (won && mine - theirs >= 3) this.unlock('thrashing');
      if (won && m.opts.difficulty === 'hard') this.unlock('hard-win');
    }
    if (m.shootout && m.shootout.winner === u) this.unlock('shootout');
    // count goals from the scorers list so the card and the award always agree
    s.goalsBy = new Map();
    for (const g of s.scorers) if (!g.own && g.team === u && g.player) s.goalsBy.set(g.player, (s.goalsBy.get(g.player) || 0) + 1);
    // player of the match: goals count most, then skills, tackles and the keeper's saves
    let best = null;
    let bestPts = -1;
    const team = m.teams[u];
    for (const p of team.players) {
      const pts = (s.goalsBy.get(p) || 0) * 10 + (s.skills.get(p) || 0) * 1.5 + (s.tackles.get(p) || 0) * 2 + (p.isKeeper ? s.saves * 3 : 0);
      if (pts > bestPts) {
        bestPts = pts;
        best = p;
      }
    }
    const why = [];
    if (best) {
      const g = s.goalsBy.get(best) || 0;
      const sk = s.skills.get(best) || 0;
      const tk = s.tackles.get(best) || 0;
      if (g) why.push(`${g} goal${g > 1 ? 's' : ''}`);
      if (best.isKeeper && s.saves) why.push(`${s.saves} save${s.saves > 1 ? 's' : ''}`);
      if (tk) why.push(`${tk} tackle${tk > 1 ? 's' : ''} won`);
      if (sk) why.push(`${sk} skill move${sk > 1 ? 's' : ''}`);
    }
    const r = this.record;
    r.played++;
    if (w === u) r.won++;
    else if (w < 0) r.drawn++;
    else r.lost++;
    if (!shootout) r.goals += mine;
    const starsWon = stars.filter((x) => x.lit).length;
    r.stars += starsWon;
    save(KEY_REC, JSON.stringify(r));
    const out = { stars, starsWon, potm: bestPts > 0 ? { player: best, why: why.join(', ') } : null, scorers: s.scorers, newTrophies: s.newTrophies };
    this.m = null;
    return out;
  }
}
