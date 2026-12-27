import { CanvasRecorder, CLIP_FPS, clipCaption, clipFileName, clipSeconds, clipSize, container, drawOverlay, photoStep, recordingType, replayStepAt, toImage } from '../game/clip.js';

const $ = (s) => document.querySelector(s);

// The "share this goal" card. `stage` is the game: it can show any replay frame at a given size.
export class ShareCard {
  constructor(stage) {
    this.stage = stage; // { quality, isPortrait(), begin(goal, w, h), draw(step, dt) -> canvas, end() }
    this.canvas = $('#share-canvas');
    this.video = $('#share-video');
    this.status = $('#share-status');
    this.progress = $('#share-progress');
    this.run = 0; // goes up on every open and close, so late results of an old clip are dropped
    this.job = null;
    this.failed = new Set(); // video containers that did not work on this device
    $('#btn-share-send').addEventListener('click', () => this.send());
    $('#btn-share-save').addEventListener('click', () => this.save(this.file));
    $('#btn-share-photo').addEventListener('click', () => this.save(this.photo));
    $('#btn-share-close').addEventListener('click', () => this.close());
    document.addEventListener('visibilitychange', () => {
      // a hidden page stops drawing, which would leave a frozen video: use the picture instead
      if (document.hidden && this.job) this.finish(false);
    });
  }

  get open() {
    return !$('#share').classList.contains('hidden');
  }

  show(goal, onClose) {
    this.goal = goal;
    this.onClose = onClose;
    this.file = this.photo = null;
    this.run++;
    const { w, h } = clipSize(this.stage.isPortrait(), this.stage.quality);
    this.canvas.width = w;
    this.canvas.height = h;
    this.g = this.canvas.getContext('2d', { alpha: false });
    for (const el of [this.canvas, this.video]) el.classList.toggle('tall', h > w);
    this.canvas.classList.remove('hidden');
    this.video.classList.add('hidden');
    for (const id of ['#btn-share-send', '#btn-share-save', '#btn-share-photo']) $(id).classList.add('hidden');
    $('#share-who').textContent = clipCaption(goal);
    this.progress.style.width = '0%';
    $('#share').classList.remove('hidden');
    this.make();
  }

  // Play the replay once and record it, or go straight to the picture if nothing here can record.
  make() {
    const { goal, canvas } = this;
    this.stage.begin(goal, canvas.width, canvas.height);
    this.job = { opened: performance.now(), start: 0, drawn: 0, total: clipSeconds(goal.frames.length), recorder: null };
    const type = recordingType(this.failed);
    if (type) {
      this.paint(0, 1 / CLIP_FPS);
      try {
        this.job.recorder = new CanvasRecorder(canvas, type);
        this.status.textContent = 'Making your clip...';
      } catch (e) {
        console.info('Clip recording is not available here, making a picture instead', e);
      }
    }
    if (!this.job.recorder) this.finish(false);
  }

  paint(step, dt) {
    const { width: w, height: h } = this.canvas;
    this.g.drawImage(this.stage.draw(step, dt), 0, 0, w, h);
    drawOverlay(this.g, w, h, this.goal);
  }

  // Called from the game loop while a clip is being made. The recorder runs on real time, so the
  // clip does too: a slow device drops frames instead of making a longer, slower video.
  update(now = performance.now()) {
    const j = this.job;
    if (!j) return;
    if (j.recorder.failed) return void this.finish(true);
    if (!j.start) {
      // the encoder can take most of a second to get going: hold the first frame, briefly
      if (!j.recorder.started && now - j.opened < 500) return this.paint(0, 1 / CLIP_FPS);
      j.start = j.drawn = now;
    }
    const t = (now - j.start) / 1000;
    if (t >= j.total) return void this.finish(true);
    const since = (now - j.drawn) / 1000;
    if (since < 1 / CLIP_FPS - 0.004) return;
    this.paint(replayStepAt(t, this.goal.frames.length), Math.min(since, 0.1));
    j.drawn = now;
    this.progress.style.width = `${Math.round((t / j.total) * 100)}%`;
  }

  async finish(complete) {
    const { recorder } = this.job;
    const run = this.run;
    this.job = null;
    const recorded = recorder ? recorder.stop() : null;
    // three long steps let the camera settle on the picture
    for (let i = 0; i < 3; i++) this.paint(photoStep(this.goal.frames.length), 1);
    this.stage.end();
    const picture = toImage(this.canvas);
    let video = null;
    if (recorded && complete) {
      try {
        video = await recorded;
      } catch (e) {
        console.info(`Recording ${recorder.type} failed`, e);
        this.failed.add(container(recorder.type));
        if (run !== this.run) return;
        if (recordingType(this.failed)) return this.make(); // once more in another format
      }
    }
    const photo = await picture;
    if (run !== this.run) return;
    const asFile = (blob) => new File([blob], clipFileName(this.goal, blob.type), { type: blob.type });
    this.photo = photo && asFile(photo);
    this.file = video ? asFile(video) : this.photo;
    this.progress.style.width = '100%';
    if (!this.file) {
      this.status.textContent = 'Sorry, this browser could not save the goal.';
      return;
    }
    if (video) {
      this.url = URL.createObjectURL(video);
      this.video.src = this.url;
      this.video.classList.remove('hidden');
      this.canvas.classList.add('hidden');
      this.video.play().catch(() => {});
      this.status.textContent = 'Your clip is ready.';
    } else this.status.textContent = recorder ? 'The video did not work this time, but here is a picture.' : 'This browser cannot record video, so here is a picture.';
    const canShare = !!navigator.canShare && navigator.canShare({ files: [this.file] });
    $('#btn-share-send').classList.toggle('hidden', !canShare);
    $('#btn-share-save').textContent = video ? 'Save video' : 'Save picture';
    $('#btn-share-save').className = canShare ? 'secondary' : 'cta';
    $('#btn-share-photo').classList.toggle('hidden', !video || !this.photo);
  }

  async send() {
    try {
      await navigator.share({ files: [this.file], title: 'Kickstorm goal', text: 'My goal in Kickstorm. Play free in your browser: https://mohitkale.github.io/kickstorm/' });
    } catch (e) {
      if (e.name !== 'AbortError') this.status.textContent = 'Sharing did not work here. Save it instead.';
    }
  }

  save(file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  close() {
    this.run++;
    if (this.job) {
      if (this.job.recorder) this.job.recorder.stop();
      this.job = null;
      this.stage.end();
    }
    this.video.pause();
    this.video.removeAttribute('src');
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    $('#share').classList.add('hidden');
    if (this.onClose) this.onClose();
  }
}
