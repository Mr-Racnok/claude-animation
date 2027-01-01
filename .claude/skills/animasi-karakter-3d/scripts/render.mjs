// Render frames jadi PNG (pure Node + pngjs, z-buffer + 2x supersampling, unit-independent untuk model cm maupun meter!):
// - Merender benda padat langsung dari daftar colliders (box, cylinder, capsule, mesh) -> 1 sumber kebenaran dengan collision.mjs & viewer!
// - Menandai titik tembus / tabrakan (violations) dengan titik merah terang (RGB 235,22,22) + label HIT di semua sudut pandang!
// - Mendukung fr.trisFlat (Float32Array cepat untuk mesh 391k segitiga) maupun fr.tris klasik!
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/render.mjs [output.png] [frames.json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import * as THREE from 'three';
import { PNG } from 'pngjs';
import { updateColliderAtTime } from './collision.mjs';

function hexToRgb(hex, def = [150, 110, 75]) {
  if (!hex || typeof hex !== 'string') return def;
  const s = hex.replace('#', '');
  if (s.length !== 6) return def;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

const _qAxisX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const _qAxisZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
function buildColliderMeshTris(colDef, t) {
  if (colDef.visual === false || colDef.type === 'plane') return [];
  const c = { ...colDef };
  c._basePos = new THREE.Vector3(...(c.center || [0, 0, 0]));
  let qBase = c.quat ? new THREE.Quaternion(...c.quat) : new THREE.Quaternion();
  if (c.type === 'cylinder') {
    if (c.axis === 'x') qBase = qBase.clone().multiply(_qAxisX);
    else if (c.axis === 'z') qBase = qBase.clone().multiply(_qAxisZ);
  }
  c._baseQuat = qBase;
  c._curPos = new THREE.Vector3(); c._curQuat = new THREE.Quaternion(); c._invQuat = new THREE.Quaternion(); c._aabb = new THREE.Box3();
  if (c.type === 'box') { c._hx = c.size[0] / 2; c._hy = c.size[1] / 2; c._hz = c.size[2] / 2; }
  else if (c.type === 'cylinder') { c._r = c.radius; c._hh = c.height / 2; }
  else if (c.type === 'capsule') { c._a = new THREE.Vector3(...c.a); c._b = new THREE.Vector3(...c.b); c._r = c.radius; }
  else if (c.type === 'mesh') {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.positions), 3));
    if (c.indices) g.setIndex(c.indices);
    g.computeBoundingBox(); c._localBox = g.boundingBox;
  }
  updateColliderAtTime(c, t);

  let geom;
  if (c.type === 'box') geom = new THREE.BoxGeometry(c.size[0], c.size[1], c.size[2]);
  else if (c.type === 'cylinder') geom = new THREE.CylinderGeometry(c.radius, c.radius, c.height, 14);
  else if (c.type === 'capsule') {
    const len = c._a.distanceTo(c._b);
    geom = new THREE.CapsuleGeometry(c.radius, len, 4, 10);
    const dir = c._b.clone().sub(c._a).normalize();
    c._curPos.copy(c._a).add(c._b).multiplyScalar(0.5).applyQuaternion(c._curQuat).add(c._curPos);
    c._curQuat.multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  } else if (c.type === 'mesh') {
    geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.positions), 3));
    if (c.indices) geom.setIndex(c.indices);
  }
  if (!geom) return [];

  const pos = geom.attributes.position, ix = geom.index ? geom.index.array : null;
  const pts = [];
  const tv = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    tv.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyQuaternion(c._curQuat).add(c._curPos);
    pts.push([tv.x, tv.y, tv.z]);
  }
  const color = hexToRgb(c.color);
  const tris = [];
  const nIdx = ix ? ix.length : pos.count;
  for (let i = 0; i < nIdx; i += 3) {
    tris.push({ a: pts[ix ? ix[i] : i], b: pts[ix ? ix[i + 1] : i + 1], c: pts[ix ? ix[i + 2] : i + 2], color });
  }
  geom.dispose();
  return tris;
}

export function renderFramesData(D, outPath) {
  const F = D.frames;
  const bench = D.bench || null;
  const waterY = D.waterY ?? null;
  const ladder = D.ladder || null;
  const stairs = D.stairs || null;
  const colliders = D.colliders || null;
  const layout = D.layout || null;
  const views = D.views || ['side'];
  // Normalisasi skala proyeksi dari tinggi model aktual -> ukuran layar identik untuk model 177 cm maupun 1.90 m!
  const unitScale = 177 / (D.height || 177);
  const waterYScaled = waterY != null ? waterY * unitScale : null;

  const S = 2;
  const multiView = views.length > 1;
  const isSwim = waterY != null;
  const isWide = isSwim || layout === 'low';
  const isTall = layout === 'tall';
  const COLS = isWide ? Math.min(4, F.length) : (multiView ? F.length : Math.min(6, F.length));
  const ROWS = isWide ? Math.ceil(F.length / COLS) * views.length : (multiView ? views.length : Math.ceil(F.length / COLS));
  const CW = isWide ? 310 : (multiView ? 210 : 230);
  const CH = isWide ? 190 : (isTall ? 300 : (multiView ? 250 : 230));
  const W = COLS * CW, H = ROWS * CH;
  const SW = W * S, SH = H * S;

  const rgb = new Uint8Array(SW * SH * 3);
  rgb.fill(245);
  const zbuf = new Float32Array(SW * SH);
  zbuf.fill(-1e9);

  function setPx(x, y, r, g, b) {
    if (x < 0 || y < 0 || x >= SW || y >= SH) return;
    const i = (y * SW + x) * 3;
    rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
  }
  function drawLine(x0, y0, x1, y1, r, g, b, thickness = 1) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + (x1 - x0) * i / steps);
      const y = Math.round(y0 + (y1 - y0) * i / steps);
      for (let oy = -thickness + 1; oy < thickness; oy++)
        for (let ox = -thickness + 1; ox < thickness; ox++) setPx(x + ox, y + oy, r, g, b);
    }
  }
  function drawRect(x0, y0, x1, y1, r, g, b) {
    const xa = Math.max(0, Math.round(Math.min(x0, x1))), xb = Math.min(SW - 1, Math.round(Math.max(x0, x1)));
    const ya = Math.max(0, Math.round(Math.min(y0, y1))), yb = Math.min(SH - 1, Math.round(Math.max(y0, y1)));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) setPx(x, y, r, g, b);
  }
  function drawDot(cx, cy, radPx, r, g, b, clipX0, clipY0, clipX1, clipY1) {
    const x0 = Math.max(clipX0, Math.floor(cx - radPx)), x1 = Math.min(clipX1, Math.ceil(cx + radPx));
    const y0 = Math.max(clipY0, Math.floor(cy - radPx)), y1 = Math.min(clipY1, Math.ceil(cy + radPx));
    const r2 = radPx * radPx;
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      if ((px - cx) ** 2 + (py - cy) ** 2 <= r2) setPx(px, py, r, g, b);
    }
  }

  const FONT = {
    '0':[0x0e,0x11,0x13,0x15,0x19,0x11,0x0e],'1':[0x04,0x0c,0x04,0x04,0x04,0x04,0x0e],
    '2':[0x0e,0x11,0x01,0x02,0x04,0x08,0x1f],'3':[0x1f,0x02,0x04,0x02,0x01,0x11,0x0e],
    '4':[0x02,0x06,0x0a,0x12,0x1f,0x02,0x02],'5':[0x1f,0x10,0x1e,0x01,0x01,0x11,0x0e],
    '6':[0x06,0x08,0x10,0x1e,0x11,0x11,0x0e],'7':[0x1f,0x01,0x02,0x04,0x08,0x08,0x08],
    '8':[0x0e,0x11,0x11,0x0e,0x11,0x11,0x0e],'9':[0x0e,0x11,0x11,0x0f,0x01,0x02,0x0c],
    'A':[0x0e,0x11,0x11,0x1f,0x11,0x11,0x11],'B':[0x1e,0x11,0x11,0x1e,0x11,0x11,0x1e],
    'C':[0x0e,0x11,0x10,0x10,0x10,0x11,0x0e],'D':[0x1c,0x12,0x11,0x11,0x11,0x12,0x1c],
    'E':[0x1f,0x10,0x10,0x1e,0x10,0x10,0x1f],'F':[0x1f,0x10,0x10,0x1e,0x10,0x10,0x10],
    'G':[0x0e,0x11,0x10,0x17,0x11,0x11,0x0f],'H':[0x11,0x11,0x11,0x1f,0x11,0x11,0x11],
    'I':[0x0e,0x04,0x04,0x04,0x04,0x04,0x0e],'J':[0x07,0x02,0x02,0x02,0x12,0x12,0x0c],
    'K':[0x11,0x12,0x14,0x18,0x14,0x12,0x11],'L':[0x10,0x10,0x10,0x10,0x10,0x10,0x1f],
    'M':[0x11,0x1b,0x15,0x15,0x11,0x11,0x11],'N':[0x11,0x19,0x15,0x13,0x11,0x11,0x11],
    'O':[0x0e,0x11,0x11,0x11,0x11,0x11,0x0e],'P':[0x1e,0x11,0x11,0x1e,0x10,0x10,0x10],
    'Q':[0x0e,0x11,0x11,0x11,0x15,0x12,0x0d],'R':[0x1e,0x11,0x11,0x1e,0x14,0x12,0x11],
    'S':[0x0f,0x10,0x10,0x0e,0x01,0x01,0x1e],'T':[0x1f,0x04,0x04,0x04,0x04,0x04,0x04],
    'U':[0x11,0x11,0x11,0x11,0x11,0x11,0x0e],'V':[0x11,0x11,0x11,0x11,0x11,0x0a,0x04],
    'W':[0x11,0x11,0x11,0x15,0x15,0x1b,0x11],'X':[0x11,0x11,0x0a,0x04,0x0a,0x11,0x11],
    'Y':[0x11,0x11,0x0a,0x04,0x04,0x04,0x04],'Z':[0x1f,0x01,0x02,0x04,0x08,0x10,0x1f],
    '.':[0x00,0x00,0x00,0x00,0x00,0x0c,0x0c],'-':[0x00,0x00,0x00,0x1f,0x00,0x00,0x00],
    ' ':[0x00,0x00,0x00,0x00,0x00,0x00,0x00],'/':[0x01,0x02,0x02,0x04,0x08,0x08,0x10],
  };
  function drawText(x, y, text, r, g, b, scale = 2) {
    let cx = Math.round(x);
    for (const ch of text.toUpperCase()) {
      const gly = FONT[ch] || FONT[' '];
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++)
          if ((gly[row] >> (4 - col)) & 1)
            for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) setPx(cx + col * scale + sx, Math.round(y) + row * scale + sy, r, g, b);
      cx += 6 * scale;
    }
  }
  function fillTri(x0, y0, z0, x1, y1, z1, x2, y2, z2, r, g, b, clipX0, clipY0, clipX1, clipY1) {
    const minX = Math.max(clipX0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(clipX1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(clipY0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(clipY1, Math.ceil(Math.max(y0, y1, y2)));
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-4) return;
    const inv = 1 / area;
    for (let py = minY; py <= maxY; py++) {
      const y = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const x = px + 0.5;
        const w0 = ((x1 - x) * (y2 - y) - (y1 - y) * (x2 - x)) * inv;
        const w1 = ((x2 - x) * (y0 - y) - (y2 - y) * (x0 - x)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          const z = w0 * z0 + w1 * z1 + w2 * z2;
          const zi = py * SW + px;
          if (z > zbuf[zi]) { zbuf[zi] = z; const ci = zi * 3; rgb[ci] = r; rgb[ci + 1] = g; rgb[ci + 2] = b; }
        }
      }
    }
  }

  const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function projectXYZ(px, py, pz, cz, view, ox, oy) {
    const x = px * unitScale, y = py * unitScale, z = (pz - cz) * unitScale;
    if (view === 'side') {
      if (isSwim) {
        const cy = oy - CH * 0.55;
        return { sx: (ox + CW / 2 + z * 1.02) * S, sy: (cy - (y - waterYScaled) * 1.08) * S, depth: x };
      }
      if (layout === 'low') return { sx: (ox + CW / 2 + z * 1.25) * S, sy: (oy - y * 1.45) * S, depth: x };
      if (isTall) {
        const sc = stairs ? 0.80 : 0.96;
        return { sx: (ox + CW / 2 + z * sc) * S, sy: (oy - y * sc) * S, depth: x };
      }
      return { sx: (ox + CW / 2 + z * 1.12) * S, sy: (oy - y * 1.12) * S, depth: x };
    }
    if (view === 'low34') {
      const yaw = -36 * Math.PI / 180, pitch = 18 * Math.PI / 180;
      const rx = x * Math.cos(yaw) - z * Math.sin(yaw), rz = x * Math.sin(yaw) + z * Math.cos(yaw);
      const y2 = y * Math.cos(pitch) - rz * Math.sin(pitch), z2 = y * Math.sin(pitch) + rz * Math.cos(pitch);
      return { sx: (ox + CW / 2 + rx * 1.15) * S, sy: (oy - 14 - y2 * 1.32) * S, depth: z2 };
    }
    if (view === 'swim34') {
      const yaw = -34 * Math.PI / 180, pitch = 30 * Math.PI / 180;
      const rx = x * Math.cos(yaw) - z * Math.sin(yaw), rz = x * Math.sin(yaw) + z * Math.cos(yaw);
      const dy = y - (waterYScaled - 8);
      const y2 = dy * Math.cos(pitch) - rz * Math.sin(pitch), z2 = dy * Math.sin(pitch) + rz * Math.cos(pitch);
      return { sx: (ox + CW / 2 + rx * 0.96) * S, sy: (oy - CH * 0.52 - y2 * 0.96) * S, depth: z2 };
    }
    if (view === 'back34') {
      const yaw = -148 * Math.PI / 180;
      const rx = x * Math.cos(yaw) - z * Math.sin(yaw), rz = x * Math.sin(yaw) + z * Math.cos(yaw);
      return { sx: (ox + CW / 2 + rx * 0.96) * S, sy: (oy - y * 0.96) * S, depth: rz };
    }
    const yaw = -28 * Math.PI / 180;
    const rx = x * Math.cos(yaw) - z * Math.sin(yaw), rz = x * Math.sin(yaw) + z * Math.cos(yaw);
    const sc = isTall ? 0.96 : 1.08, scY = isTall ? 0.96 : 1.12;
    return { sx: (ox + CW / 2 + rx * sc) * S, sy: (oy - y * scY) * S, depth: rz };
  }

  function shadeNormal(nx, ny, nz, view, avgY, baseRgb = null) {
    const l = view === 'side' ? [0.75, 0.50, 0.43] : [0.35, 0.65, 0.68];
    const ll = Math.hypot(...l);
    const diff = Math.max(0, Math.abs((nx * l[0] + ny * l[1] + nz * l[2]) / ll));
    const hemi = 0.5 + 0.5 * ny;
    const lit = clampVal(0.42 + 0.58 * (0.72 * diff + 0.28 * hemi), 0.38, 1.0);
    if (baseRgb) return [Math.round(baseRgb[0] * lit), Math.round(baseRgb[1] * lit), Math.round(baseRgb[2] * lit)];
    const base = Math.round(clampVal(85 + 125 * (0.72 * diff + 0.28 * hemi), 75, 228));
    if (isSwim && avgY * unitScale < waterYScaled) return [Math.max(55, base - 18), Math.max(70, base - 4), Math.min(248, base + 22)];
    return [base, base, Math.min(base + 14, 245)];
  }

  const renderList = [];
  if (isWide) {
    const blocks = Math.ceil(F.length / COLS);
    for (let b = 0; b < blocks; b++)
      for (let vIdx = 0; vIdx < views.length; vIdx++) {
        const row = b * views.length + vIdx;
        for (let col = 0; col < COLS; col++) {
          const fi = b * COLS + col;
          if (fi < F.length) renderList.push({ fr: F[fi], view: views[vIdx], row, col, isFirstView: vIdx === 0 });
        }
      }
  } else if (multiView) {
    views.forEach((view, row) => F.forEach((fr, col) => renderList.push({ fr, view, row, col, isFirstView: row === 0 })));
  } else {
    F.forEach((fr, i) => renderList.push({ fr, view: views[0], row: Math.floor(i / COLS), col: i % COLS, isFirstView: true }));
  }

  for (const { fr, view, row, col, isFirstView } of renderList) {
    const ox = col * CW;
    const oy = (row + 1) * CH - (isSwim ? 0 : 18);
    const cx0 = ox * S, cy0 = row * CH * S, cx1 = (ox + CW) * S - 1, cy1 = (row + 1) * CH * S - 1;

    if (isSwim && view === 'side') drawRect(cx0, Math.round((oy - CH * 0.55) * S), cx1, cy1, 224, 240, 251);
    else if (isSwim && view === 'swim34') drawRect(cx0, cy0, cx1, cy1, 232, 243, 250);

    drawLine(cx0, cy0, cx1, cy0, 212, 218, 225, 1);
    drawLine(cx0, cy0, cx0, cy1, 212, 218, 225, 1);

    // 1. Render semua collider benda padat langsung dari D.colliders
    if (colliders?.length) {
      for (const colDef of colliders) {
        const cTris = buildColliderMeshTris(colDef, fr.t);
        for (const ct of cTris) {
          const { a, b, c: cc, color } = ct;
          const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
          const vx = cc[0] - a[0], vy = cc[1] - a[1], vz = cc[2] - a[2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const nl = Math.hypot(nx, ny, nz) || 1;
          const [r, g, bl] = shadeNormal(nx / nl, ny / nl, nz / nl, view, (a[1] + b[1] + cc[1]) / 3, color);
          const p0 = projectXYZ(a[0], a[1], a[2], fr.cz, view, ox, oy);
          const p1 = projectXYZ(b[0], b[1], b[2], fr.cz, view, ox, oy);
          const p2 = projectXYZ(cc[0], cc[1], cc[2], fr.cz, view, ox, oy);
          fillTri(p0.sx, p0.sy, p0.depth, p1.sx, p1.sy, p1.depth, p2.sx, p2.sy, p2.depth, r, g, bl, cx0, cy0, cx1, cy1);
        }
      }
    } else if (bench && fr.t >= 2.4 && view === 'side') {
      const pA = projectXYZ(0, bench.top, bench.z0, fr.cz, view, ox, oy);
      const pB = projectXYZ(0, bench.top - 6 / unitScale, bench.z1, fr.cz, view, ox, oy);
      drawRect(pA.sx, pA.sy, pB.sx, pB.sy, 150, 100, 60);
    }

    // 2. Render mesh karakter (jalur Float32Array cepat atau array klasik)
    if (fr.trisFlat) {
      const tf = fr.trisFlat;
      for (let i = 0; i < tf.length; i += 9) {
        const ax = tf[i], ay = tf[i + 1], az = tf[i + 2];
        const bx = tf[i + 3], by = tf[i + 4], bz = tf[i + 5];
        const cx = tf[i + 6], cy = tf[i + 7], czp = tf[i + 8];
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = czp - az;
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const [r, g, bl] = shadeNormal(nx / nl, ny / nl, nz / nl, view, (ay + by + cy) / 3);
        const p0 = projectXYZ(ax, ay, az, fr.cz, view, ox, oy);
        const p1 = projectXYZ(bx, by, bz, fr.cz, view, ox, oy);
        const p2 = projectXYZ(cx, cy, czp, fr.cz, view, ox, oy);
        fillTri(p0.sx, p0.sy, p0.depth, p1.sx, p1.sy, p1.depth, p2.sx, p2.sy, p2.depth, r, g, bl, cx0, cy0, cx1, cy1);
      }
    } else if (fr.tris) {
      for (const tri of fr.tris) {
        const [a, b, c] = tri;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const [r, g, bl] = shadeNormal(nx / nl, ny / nl, nz / nl, view, (a[1] + b[1] + c[1]) / 3);
        const p0 = projectXYZ(a[0], a[1], a[2], fr.cz, view, ox, oy);
        const p1 = projectXYZ(b[0], b[1], b[2], fr.cz, view, ox, oy);
        const p2 = projectXYZ(c[0], c[1], c[2], fr.cz, view, ox, oy);
        fillTri(p0.sx, p0.sy, p0.depth, p1.sx, p1.sy, p1.depth, p2.sx, p2.sy, p2.depth, r, g, bl, cx0, cy0, cx1, cy1);
      }
    }

    // 3. Tandai titik tembus / tabrakan dengan WARNA MERAH TERANG
    if (fr.violations?.length) {
      for (const pt of fr.violations) {
        const pv = projectXYZ(pt[0], pt[1], pt[2], fr.cz, view, ox, oy);
        drawDot(pv.sx, pv.sy, 5, 235, 22, 22, cx0, cy0, cx1, cy1);
      }
    }

    if (isSwim && view === 'side') drawLine(cx0, Math.round((oy - CH * 0.55) * S), cx1, Math.round((oy - CH * 0.55) * S), 45, 145, 215, 2);
    else if (!isSwim && !ladder && view !== 'low34') drawLine(cx0, oy * S, cx1, oy * S, 205, 75, 75, 2);

    if (isFirstView) {
      const warn = fr.violations?.length ? ' HIT' : '';
      const txt = `${fr.t.toFixed(2)}S ${fr.label || ''}${warn}`.trim();
      drawText(cx0 + 10, cy0 + 10, txt, fr.violations?.length ? 210 : 55, fr.violations?.length ? 25 : 65, fr.violations?.length ? 25 : 80, 2);
    } else if (col === 0) {
      const vLabel = view === 'swim34' ? '3/4 TOP-FRONT' : (view === 'back34' ? '3/4 BACK' : (view === 'side' ? 'SIDE' : '3/4 FRONT'));
      drawText(cx0 + 10, cy0 + 10, vLabel, 55, 65, 80, 2);
    }
  }

  const png = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
      const si = ((y * S + dy) * SW + (x * S + dx)) * 3;
      r += rgb[si]; g += rgb[si + 1]; b += rgb[si + 2];
    }
    const di = (y * W + x) * 4;
    png.data[di] = r >> 2; png.data[di + 1] = g >> 2; png.data[di + 2] = b >> 2; png.data[di + 3] = 255;
  }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, PNG.sync.write(png));
  console.log(`Rendered ${outPath} (${W}x${H}, ${F.length} frames x ${views.length} view)`);
}

if (process.argv[1] && process.argv[1].endsWith('render.mjs')) {
  const outPath = process.argv[2] || 'preview.png';
  const inPath = process.argv[3] || 'frames.json';
  const D = JSON.parse(readFileSync(inPath, 'utf8'));
  renderFramesData(D, outPath);
}
