import * as THREE from 'three';
import { PITCH } from '../core/constants.js';

const MARGIN_X = 7;
const MARGIN_Z = 7;

// Draws mowing stripes, subtle noise and every pitch marking on one canvas.
function makePitchCanvas() {
  const totalL = PITCH.length + MARGIN_X * 2;
  const totalW = PITCH.width + MARGIN_Z * 2;
  const W = 2048;
  const H = Math.round((W * totalW) / totalL);
  const ppm = W / totalL;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');

  // base
  g.fillStyle = '#2f8a3a';
  g.fillRect(0, 0, W, H);

  // stripes along the length (cut pattern)
  const stripes = 18;
  const sw = W / stripes;
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.06)';
    g.fillRect(i * sw, 0, sw, H);
  }
  // faint cross stripes for a checkered cut
  const cs = 10;
  for (let i = 0; i < cs; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.025)';
    g.fillRect(0, (i * H) / cs, W, H / cs);
  }

  // grain noise
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 16;
    d[i] += n * 0.6;
    d[i + 1] += n;
    d[i + 2] += n * 0.5;
  }
  g.putImageData(img, 0, 0);

  // wear patches in the goalmouths and centre circle
  const wear = (x, z, r, a) => {
    const px = (x + totalL / 2) * ppm;
    const pz = (z + totalW / 2) * ppm;
    const grad = g.createRadialGradient(px, pz, 0, px, pz, r * ppm);
    grad.addColorStop(0, `rgba(120,110,60,${a})`);
    grad.addColorStop(1, 'rgba(120,110,60,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(px, pz, r * ppm, 0, Math.PI * 2);
    g.fill();
  };
  wear(-PITCH.halfL + 3, 0, 4, 0.22);
  wear(PITCH.halfL - 3, 0, 4, 0.22);
  wear(0, 0, 3, 0.12);

  // markings
  const X = (x) => (x + totalL / 2) * ppm;
  const Z = (z) => (z + totalW / 2) * ppm;
  g.strokeStyle = 'rgba(255,255,255,0.92)';
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.lineWidth = 0.13 * ppm;
  const L = PITCH.halfL;
  const Wd = PITCH.halfW;
  g.strokeRect(X(-L), Z(-Wd), PITCH.length * ppm, PITCH.width * ppm);
  g.beginPath();
  g.moveTo(X(0), Z(-Wd));
  g.lineTo(X(0), Z(Wd));
  g.stroke();
  g.beginPath();
  g.arc(X(0), Z(0), PITCH.centerRadius * ppm, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(X(0), Z(0), 0.25 * ppm, 0, Math.PI * 2);
  g.fill();

  for (const s of [-1, 1]) {
    const gx = s * L;
    // penalty box
    g.strokeRect(
      Math.min(X(gx), X(gx - s * PITCH.boxDepth)),
      Z(-PITCH.boxWidth / 2),
      PITCH.boxDepth * ppm,
      PITCH.boxWidth * ppm,
    );
    // six-yard box
    g.strokeRect(
      Math.min(X(gx), X(gx - s * PITCH.sixDepth)),
      Z(-PITCH.sixWidth / 2),
      PITCH.sixDepth * ppm,
      PITCH.sixWidth * ppm,
    );
    // spot
    g.beginPath();
    g.arc(X(gx - s * PITCH.penaltySpot), Z(0), 0.22 * ppm, 0, Math.PI * 2);
    g.fill();
    // D arc
    const sx = X(gx - s * PITCH.penaltySpot);
    const r = 8 * ppm;
    const edge = PITCH.boxDepth - PITCH.penaltySpot; // 5m
    const ang = Math.acos(edge / 8);
    g.beginPath();
    if (s > 0) g.arc(sx, Z(0), r, Math.PI - ang, Math.PI + ang);
    else g.arc(sx, Z(0), r, -ang, ang);
    g.stroke();
    // corner arcs
    for (const t of [-1, 1]) {
      g.beginPath();
      const cx = X(gx);
      const cz = Z(t * Wd);
      const start = s > 0 ? (t > 0 ? Math.PI : Math.PI / 2) : t > 0 ? -Math.PI / 2 : 0;
      g.arc(cx, cz, 1 * ppm, start, start + Math.PI / 2);
      g.stroke();
    }
  }
  return { canvas: c, totalL, totalW };
}

export function buildPitch(scene, renderer) {
  const { canvas, totalL, totalW } = makePitchCanvas();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;

  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0 });
  const geo = new THREE.PlaneGeometry(totalL, totalW);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  scene.add(mesh);

  // outer ground ring (track / concrete) so the stadium never floats
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(totalL + 60, totalW + 60),
    new THREE.MeshStandardMaterial({ color: 0x1d5a2a, roughness: 1 }),
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.02;
  scene.add(outer);

  // corner flags
  const poleGeo = new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  const flagGeo = new THREE.PlaneGeometry(0.4, 0.3);
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xff3b30, side: THREE.DoubleSide, roughness: 0.8 });
  const flags = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(sx * PITCH.halfL, 0.75, sz * PITCH.halfW);
      scene.add(pole);
      const flag = new THREE.Mesh(flagGeo, flagMat);
      flag.position.set(sx * PITCH.halfL, 1.35, sz * PITCH.halfW + 0.2);
      flag.rotation.y = Math.PI / 2;
      scene.add(flag);
      flags.push(flag);
    }
  }
  return {
    update(t) {
      for (let i = 0; i < flags.length; i++) flags[i].rotation.x = Math.sin(t * 3 + i) * 0.25;
    },
  };
}
