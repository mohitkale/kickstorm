import * as THREE from 'three';
import { PITCH } from '../core/constants.js';

// A goal frame plus a springy net made of line segments that bulges when the ball hits it.
export class Goal {
  constructor(scene, side) {
    this.side = side; // -1 left goal, +1 right goal
    const gx = side * PITCH.halfL;
    const hw = PITCH.goalWidth / 2;
    const h = PITCH.goalHeight;
    const depth = PITCH.goalDepth;
    this.x = gx;
    this.group = new THREE.Group();
    scene.add(this.group);

    const frameMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1, emissive: 0x222222 });
    const r = 0.06;
    const post = new THREE.CylinderGeometry(r, r, h, 12);
    for (const z of [-hw, hw]) {
      const m = new THREE.Mesh(post, frameMat);
      m.position.set(gx, h / 2, z);
      this.group.add(m);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, PITCH.goalWidth + r * 2, 12), frameMat);
    bar.rotation.x = Math.PI / 2;
    bar.position.set(gx, h, 0);
    this.group.add(bar);

    // back stanchions (thin, darker)
    const backMat = new THREE.MeshStandardMaterial({ color: 0xcfd6df, roughness: 0.6 });
    const bx = gx + side * depth;
    const stan = new THREE.CylinderGeometry(0.03, 0.03, 1, 6);
    const addRod = (a, b) => {
      const m = new THREE.Mesh(stan, backMat);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      m.position.copy(mid);
      const dir = b.clone().sub(a);
      m.scale.y = dir.length();
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      this.group.add(m);
    };
    const topBackH = h * 0.85;
    for (const z of [-hw, hw]) {
      addRod(new THREE.Vector3(gx, h, z), new THREE.Vector3(bx, topBackH, z));
      addRod(new THREE.Vector3(bx, topBackH, z), new THREE.Vector3(bx, 0, z));
      addRod(new THREE.Vector3(gx, 0.02, z), new THREE.Vector3(bx, 0.02, z));
    }
    addRod(new THREE.Vector3(bx, 0.02, -hw), new THREE.Vector3(bx, 0.02, hw));
    addRod(new THREE.Vector3(bx, topBackH, -hw), new THREE.Vector3(bx, topBackH, hw));

    this._buildNet(gx, bx, hw, h, topBackH);
  }

  _buildNet(gx, bx, hw, h, topBackH) {
    // A single grid that wraps: left side -> back -> right side, plus a roof grid.
    // Each vertex has a rest position, a displacement and a velocity.
    const cell = 0.28;
    const pts = [];
    const idx = [];
    const add = (p) => {
      pts.push(p);
      return pts.length - 1;
    };
    const grid = (corner, u, v, nu, nv, pinEdges) => {
      const ids = [];
      for (let j = 0; j <= nv; j++) {
        const row = [];
        for (let i = 0; i <= nu; i++) {
          const p = corner.clone().addScaledVector(u, i / nu).addScaledVector(v, j / nv);
          const pinned = pinEdges(i, j, nu, nv);
          row.push(add({ rest: p, pinned }));
        }
        ids.push(row);
      }
      for (let j = 0; j <= nv; j++)
        for (let i = 0; i <= nu; i++) {
          if (i < nu) idx.push(ids[j][i], ids[j][i + 1]);
          if (j < nv) idx.push(ids[j][i], ids[j + 1][i]);
        }
    };
    const edgePin = (i, j, nu, nv) => i === 0 || j === 0 || i === nu || j === nv;
    const depth = bx - gx;
    // back
    grid(new THREE.Vector3(bx, 0, -hw), new THREE.Vector3(0, 0, 2 * hw), new THREE.Vector3(0, topBackH, 0), Math.round((2 * hw) / cell), Math.round(topBackH / cell), edgePin);
    // roof (sloping from crossbar to back top)
    grid(new THREE.Vector3(gx, h, -hw), new THREE.Vector3(0, 0, 2 * hw), new THREE.Vector3(depth, topBackH - h, 0), Math.round((2 * hw) / cell), Math.max(3, Math.round(Math.abs(depth) / cell)), edgePin);
    // sides
    for (const z of [-hw, hw]) {
      grid(new THREE.Vector3(gx, 0, z), new THREE.Vector3(depth, 0, 0), new THREE.Vector3(0, h, 0), Math.max(3, Math.round(Math.abs(depth) / cell)), Math.round(h / cell), edgePin);
    }

    this.netPts = pts;
    const n = pts.length;
    this.netPos = new Float32Array(n * 3);
    this.netDisp = new Float32Array(n * 3);
    this.netVel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = pts[i].rest;
      this.netPos[i * 3] = p.x;
      this.netPos[i * 3 + 1] = p.y;
      this.netPos[i * 3 + 2] = p.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.netPos, 3));
    geo.setIndex(idx);
    const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 });
    this.net = new THREE.LineSegments(geo, mat);
    this.net.frustumCulled = false;
    this.group.add(this.net);
    this.netActive = 0;
  }

  // Push the net where the ball is, with an impulse along the ball's velocity.
  impact(px, py, pz, vx, vy, vz, strength = 1) {
    const pts = this.netPts;
    const R = 1.3;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].pinned) continue;
      const r = pts[i].rest;
      const dx = r.x - px;
      const dy = r.y - py;
      const dz = r.z - pz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > R) continue;
      const f = (1 - d / R) ** 2 * strength * 0.9;
      this.netVel[i * 3] += vx * f;
      this.netVel[i * 3 + 1] += vy * f * 0.5;
      this.netVel[i * 3 + 2] += vz * f;
    }
    this.netActive = 3.5;
  }

  update(dt) {
    if (this.netActive <= 0) return;
    this.netActive -= dt;
    const k = 120;
    const c = 7;
    const pts = this.netPts;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].pinned) continue;
      for (let a = 0; a < 3; a++) {
        const j = i * 3 + a;
        const acc = -k * this.netDisp[j] - c * this.netVel[j];
        this.netVel[j] += acc * dt;
        this.netDisp[j] += this.netVel[j] * dt;
        if (this.netDisp[j] > 1.2) this.netDisp[j] = 1.2;
        if (this.netDisp[j] < -1.2) this.netDisp[j] = -1.2;
      }
      const r = pts[i].rest;
      this.netPos[i * 3] = r.x + this.netDisp[i * 3];
      this.netPos[i * 3 + 1] = r.y + this.netDisp[i * 3 + 1];
      this.netPos[i * 3 + 2] = r.z + this.netDisp[i * 3 + 2];
    }
    this.net.geometry.attributes.position.needsUpdate = true;
  }
}
