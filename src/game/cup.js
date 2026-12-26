// Four-team knockout cup: semi-final, then the final. Draws go to penalties.
import { TEAMS } from '../core/constants.js';

export class Cup {
  constructor(userTeamIndex) {
    const others = TEAMS.map((_, i) => i).filter((i) => i !== userTeamIndex);
    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }
    this.user = userTeamIndex;
    this.semis = [
      { a: userTeamIndex, b: others[0], score: null, pens: null, winner: null },
      { a: others[1], b: others[2], score: null, pens: null, winner: null },
    ];
    this.final = { a: null, b: null, score: null, pens: null, winner: null };
    this.stage = 'semi'; // semi | final | won | out
  }

  get nextOpponent() {
    return this.stage === 'semi' ? this.semis[0].b : this.final.b;
  }

  get stageName() {
    return this.stage === 'semi' ? 'Semi-final' : 'Final';
  }

  // Record the user's match. score = [user, opponent], pens = [user, opponent] or null
  record(score, pens) {
    const tie = this.stage === 'semi' ? this.semis[0] : this.final;
    tie.score = score;
    tie.pens = pens;
    const userWon = score[0] > score[1] || (score[0] === score[1] && pens && pens[0] > pens[1]);
    tie.winner = userWon ? tie.a : tie.b;
    if (this.stage === 'semi') {
      // the other semi is played off screen
      const s = this.semis[1];
      const ga = Math.floor(Math.random() * 4);
      const gb = Math.floor(Math.random() * 4);
      s.score = [ga, gb];
      if (ga === gb) {
        const pa = 3 + Math.floor(Math.random() * 3);
        const pb = pa + (Math.random() < 0.5 ? 1 : -1);
        s.pens = [pa, Math.max(0, pb)];
      }
      s.winner = ga > gb || (ga === gb && s.pens[0] > s.pens[1]) ? s.a : s.b;
      if (userWon) {
        this.final.a = this.user;
        this.final.b = s.winner;
        this.stage = 'final';
      } else this.stage = 'out';
    } else this.stage = userWon ? 'won' : 'out';
    return userWon;
  }
}
