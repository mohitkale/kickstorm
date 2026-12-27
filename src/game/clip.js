// Turns the stored replay of a goal into something to share: a short video where the browser
// can record a canvas, and always a still picture. Everything happens on the device.

const RECORD_HZ = 30; // replay snapshots per second of play
const SLOWMO = 0.5;
const SLOWMO_SECONDS = 2; // the last two seconds of play run in slow motion
const HOLD = 1; // seconds to rest on the ball in the net

export const CLIP_FPS = 30;

// MP4 first: it opens everywhere, chat apps included. WebM is for browsers that cannot write MP4.
export const VIDEO_TYPES = ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export function pickVideoType(isSupported) {
  return VIDEO_TYPES.find((t) => isSupported(t)) || null;
}

// The type to record with here, or null if this browser cannot record a canvas. `failed` holds
// containers that said they were supported and then did not work, such as a busy MP4 encoder.
export function recordingType(failed = new Set()) {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return null;
  return pickVideoType((t) => !failed.has(container(t)) && MediaRecorder.isTypeSupported(t));
}

export const container = (type) => type.split(';')[0];

export function clipSeconds(frameCount) {
  const play = Math.max(0, frameCount - 1) / RECORD_HZ;
  const slow = Math.min(SLOWMO_SECONDS, play);
  return play - slow + slow / SLOWMO + HOLD;
}

// Which replay snapshot to show t seconds into the clip.
export function replayStepAt(t, frameCount) {
  const play = Math.max(0, frameCount - 1) / RECORD_HZ;
  const fast = Math.max(0, play - SLOWMO_SECONDS);
  const s = t < fast ? t : fast + (t - fast) * SLOWMO;
  return Math.min(play, Math.max(0, s)) * RECORD_HZ;
}

// The still: a moment before the ball crosses the line, with the shot and the net both in view.
export const photoStep = (frameCount) => Math.max(0, frameCount - 1 - 9);

// 16:9 on a wide screen, 9:16 on a phone held upright.
export function clipSize(portrait, quality) {
  const [long, short] = quality === 'low' ? [960, 540] : [1280, 720];
  return portrait ? { w: short, h: long } : { w: long, h: short };
}

export function clipFileName(goal, type) {
  const ext = type.startsWith('image/') ? (type === 'image/png' ? 'png' : 'jpg') : type.startsWith('video/mp4') ? 'mp4' : 'webm';
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `kickstorm-${slug(goal.home.short)}-${goal.score[0]}-${goal.score[1]}-${slug(goal.away.short)}.${ext}`;
}

export function clipCaption(goal) {
  const who = goal.ownGoal ? 'OWN GOAL' : `#${goal.number} ${goal.team.name.toUpperCase()}`;
  return goal.clock ? `${who}  ${goal.clock}` : who;
}

// The match graphics are page elements, which a canvas recording cannot see, so draw our own.
export function drawOverlay(g, w, h, goal) {
  const u = Math.min(w, h) / 720;
  const font = (px) => `italic 900 ${Math.round(px * u)}px Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  g.save();
  g.textBaseline = 'middle';
  const shade = g.createLinearGradient(0, h - 170 * u, 0, h);
  shade.addColorStop(0, 'rgba(5,6,15,0)');
  shade.addColorStop(1, 'rgba(5,6,15,.85)');
  g.fillStyle = shade;
  g.fillRect(0, h - 170 * u, w, 170 * u);

  // score bug
  const y = 28 * u;
  const bh = 52 * u;
  let x = 28 * u;
  g.font = font(26);
  const block = (text, bg, fg, stripe) => {
    const bw = g.measureText(text).width + 32 * u + (stripe ? 8 * u : 0);
    g.fillStyle = bg;
    g.fillRect(x, y, bw, bh);
    if (stripe) {
      g.fillStyle = stripe;
      g.fillRect(x, y, 8 * u, bh);
    }
    g.fillStyle = fg;
    g.textAlign = 'left';
    g.fillText(text, x + 16 * u + (stripe ? 8 * u : 0), y + bh / 2 + u);
    x += bw;
  };
  block(goal.home.short, '#0a0e22', '#fff', goal.home.kit);
  block(`${goal.score[0]} - ${goal.score[1]}`, '#fff', '#0b0f24');
  block(goal.away.short, '#0a0e22', '#fff', goal.away.kit);

  // who scored, and where to play
  const pad = 28 * u;
  g.textAlign = 'left';
  g.fillStyle = '#ffd23f';
  g.font = font(34);
  g.fillText(clipCaption(goal), pad, h - 84 * u, w - pad * 2);
  g.fillStyle = '#fff';
  g.font = font(24);
  g.fillText('KICKSTORM', pad, h - 40 * u);
  const nameW = g.measureText('KICKSTORM').width;
  g.font = `600 ${Math.round(20 * u)}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  g.globalAlpha = 0.85;
  g.fillText('mohitkale.github.io/kickstorm', pad + nameW + 16 * u, h - 40 * u);
  g.restore();
}

export const toImage = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));

// Records what is drawn on a canvas until stop() is called.
export class CanvasRecorder {
  constructor(canvas, type) {
    this.type = type;
    this.started = this.failed = false;
    this.stream = canvas.captureStream(CLIP_FPS);
    this.recorder = new MediaRecorder(this.stream, { mimeType: this.type, videoBitsPerSecond: canvas.width * canvas.height > 6e5 ? 6e6 : 3.5e6 });
    this.chunks = [];
    this.done = new Promise((resolve, reject) => {
      this.recorder.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
      this.recorder.onstart = () => (this.started = true);
      this.recorder.onerror = (e) => {
        this.failed = true;
        reject(e.error || new Error('recording failed'));
      };
      this.recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: container(this.type) });
        if (blob.size) resolve(blob);
        else reject(new Error('the recording is empty'));
      };
    });
    this.done.catch(() => {}); // handled by whoever awaits it; a cancelled clip has nobody waiting
    this.recorder.start();
  }

  // resolves with the video
  stop() {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
    for (const t of this.stream.getTracks()) t.stop();
    return this.done;
  }
}
