// Render frames.json jadi PNG (pure Node + pngjs, z-buffer + 2x supersampling, tanpa Python/PIL).
// Mendukung animasi darat (walk, run, sit) maupun air (swim dengan waterY + tampak atas-depan 3/4).
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/render.mjs [output.png]
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const outPath = process.argv[2] || 'preview.png';
const D = JSON.parse(readFileSync('frames.json', 'utf8'));
const F = D.frames;
const bench = D.bench || null;
const waterY = D.waterY ?? null;
const ladder = D.ladder || null;
const stairs = D.stairs || null;
const table = D.table || null;
const climbSpeed = D.climbSpeed || 0;
const layout = D.layout || null; // 'low' merangkak, 'tall' lompat/memanjat/tangga (agar ruang vertikal luas)
const views = D.views || ['side']; // ['side', 'front34'] walk/run/jump, ['side', 'swim34'] swim, ['side', 'low34'] crawl, ['side', 'back34'] climb

const S = 2; // 2x supersampling untuk tepi tajam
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
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const steps = Math.max(dx, dy, 1);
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

// Font bitmap 5x7 minimal untuk label waktu & fase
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
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if ((gly[row] >> (4 - col)) & 1) {
          for (let sy = 0; sy < scale; sy++)
            for (let sx = 0; sx < scale; sx++) setPx(cx + col * scale + sx, Math.round(y) + row * scale + sy, r, g, b);
        }
      }
    }
    cx += 6 * scale;
  }
}

// Rasterizer segitiga dengan z-buffer per piksel
function fillTri(x0, y0, z0, x1, y1, z1, x2, y2, z2, r, g, b, clipX0, clipY0, clipX1, clipY1) {
  const minX = Math.max(clipX0, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(clipX1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(clipY0, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(clipY1, Math.ceil(Math.max(y0, y1, y2)));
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
        if (z > zbuf[zi]) {
          zbuf[zi] = z;
          const ci = zi * 3;
          rgb[ci] = r; rgb[ci + 1] = g; rgb[ci + 2] = b;
        }
      }
    }
  }
}

const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function projectPoint(p, cz, view, ox, oy) {
  const x = p[0], y = p[1], z = p[2] - cz;
  if (view === 'side') {
    if (isSwim) {
      const cy = oy - CH * 0.55;
      return { sx: (ox + CW / 2 + z * 1.02) * S, sy: (cy - (y - waterY) * 1.08) * S, depth: x };
    }
    if (layout === 'low') {
      return { sx: (ox + CW / 2 + z * 1.25) * S, sy: (oy - y * 1.45) * S, depth: x };
    }
    if (isTall) {
      const sc = stairs ? 0.80 : 0.96;
      return { sx: (ox + CW / 2 + z * sc) * S, sy: (oy - y * sc) * S, depth: x };
    }
    return { sx: (ox + CW / 2 + z * 1.12) * S, sy: (oy - y * 1.12) * S, depth: x };
  }
  if (view === 'low34') {
    // Tampak 3/4 depan-agak-atas untuk animasi rendah (merangkak)
    const yaw = -36 * Math.PI / 180, pitch = 18 * Math.PI / 180;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const py = y * cp - rz * sp;
    const pz = y * sp + rz * cp;
    return { sx: (ox + CW / 2 + rx * 1.15) * S, sy: (oy - 14 - py * 1.32) * S, depth: pz };
  }
  if (view === 'swim34') {
    // Tampak 3/4 depan-atas (yaw -34°, pitch +30°): memperlihatkan body roll, rentang siku, napas, dan flutter kick
    const yaw = -34 * Math.PI / 180, pitch = 30 * Math.PI / 180;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const dy = y - (waterY - 8);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const py = dy * cp - rz * sp;
    const pz = dy * sp + rz * cp;
    return { sx: (ox + CW / 2 + rx * 0.96) * S, sy: (oy - CH * 0.52 - py * 0.96) * S, depth: pz };
  }
  if (view === 'back34') {
    // Tampak 3/4 belakang-samping untuk memanjat tangga (memperlihatkan kedua tangan, kaki, pijakan anak tangga, & weight shift)
    const yaw = -148 * Math.PI / 180;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    return { sx: (ox + CW / 2 + rx * 0.96) * S, sy: (oy - y * 0.96) * S, depth: rz };
  }
  // Tampak 3/4 depan standar (walk/run/jump)
  const yaw = -28 * Math.PI / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const rx = x * cy - z * sy;
  const rz = x * sy + z * cy;
  const sc = isTall ? 0.96 : 1.08;
  const scY = isTall ? 0.96 : 1.12;
  return { sx: (ox + CW / 2 + rx * sc) * S, sy: (oy - y * scY) * S, depth: rz };
}

function shadeNormal(n, view, avgY) {
  const l = view === 'side' ? [0.75, 0.50, 0.43] : [0.35, 0.65, 0.68];
  const ll = Math.hypot(...l);
  const ndl = (n[0] * l[0] + n[1] * l[1] + n[2] * l[2]) / ll;
  const diff = Math.max(0, Math.abs(ndl));
  const hemi = 0.5 + 0.5 * n[1];
  const base = Math.round(clampVal(85 + 125 * (0.72 * diff + 0.28 * hemi), 75, 228));
  if (isSwim && avgY < waterY) {
    // Sedikit nuansa biru dingin untuk bagian tubuh di bawah permukaan air
    return [Math.max(55, base - 18), Math.max(70, base - 4), Math.min(248, base + 22)];
  }
  return [base, base, Math.min(base + 14, 245)];
}

// Susun grid sel: untuk wide (swim/crawl, 4 kolom), tiap 4 frame punya 1 baris side + 1 baris 3/4 agar lebar & jelas!
const renderList = [];
if (isWide) {
  const blocks = Math.ceil(F.length / COLS);
  for (let b = 0; b < blocks; b++) {
    for (let vIdx = 0; vIdx < views.length; vIdx++) {
      const row = b * views.length + vIdx;
      for (let col = 0; col < COLS; col++) {
        const fi = b * COLS + col;
        if (fi < F.length) renderList.push({ fr: F[fi], view: views[vIdx], row, col, isFirstView: vIdx === 0 });
      }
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

  // Latar air untuk tampilan samping renang
  if (isSwim && view === 'side') {
    const wyScreen = Math.round((oy - CH * 0.55) * S);
    drawRect(cx0, wyScreen, cx1, cy1, 224, 240, 251);
  } else if (isSwim && view === 'swim34') {
    drawRect(cx0, cy0, cx1, cy1, 232, 243, 250);
  }

  // Border sel tipis
  drawLine(cx0, cy0, cx1, cy0, 212, 218, 225, 1);
  drawLine(cx0, cy0, cx0, cy1, 212, 218, 225, 1);

  // Tangga undak (stairs) opsional (kompatibel dengan stairs.mjs)
  if (stairs && view === 'side') {
    for (let s = 0; s < stairs.count; s++) {
      const zA = stairs.z0 + s * stairs.tread;
      const zB = s < stairs.count - 1 ? zA + stairs.tread : zA + stairs.landingDepth;
      const yTop = (s + 1) * stairs.rise;
      const pA = projectPoint([0, yTop, zA], fr.cz, view, ox, oy);
      const pB = projectPoint([0, 0, zB], fr.cz, view, ox, oy);
      const xa = Math.max(cx0, Math.min(pA.sx, pB.sx)), xb = Math.min(cx1, Math.max(pA.sx, pB.sx));
      const ya = Math.max(cy0, Math.min(pA.sy, pB.sy)), yb = Math.min(cy1, Math.max(pA.sy, pB.sy));
      if (xb > xa && yb > ya) {
        drawRect(xa, ya, xb, yb, 178, 172, 162);
        drawLine(xa, ya, xb, ya, 115, 110, 102, 2);
        drawLine(xa, ya, xa, yb, 115, 110, 102, 2);
      }
    }
  }

  // Meja opsional (kompatibel dengan grab.mjs)
  if (table && view === 'side') {
    const pA = projectPoint([0, table.top, table.z0], fr.cz, view, ox, oy);
    const pB = projectPoint([0, table.top - 5, table.z1], fr.cz, view, ox, oy);
    drawRect(Math.max(cx0, pA.sx), pA.sy, Math.min(cx1, pB.sx), pB.sy, 150, 106, 68);
    for (const lz of [table.z0 + 4, table.z1 - 8]) {
      const lA = projectPoint([0, table.top - 5, lz], fr.cz, view, ox, oy);
      const lB = projectPoint([0, 0, lz + 4], fr.cz, view, ox, oy);
      drawRect(lA.sx, lA.sy, lB.sx, lB.sy, 130, 88, 52);
    }
  }
  // Bangku opsional (kompatibel dengan sit.mjs — dudukan + dua kaki bangku)
  if (bench && fr.t >= 2.4 && view === 'side') {
    const pA = projectPoint([0, bench.top, bench.z0], fr.cz, view, ox, oy);
    const pB = projectPoint([0, bench.top - 6, bench.z1], fr.cz, view, ox, oy);
    drawRect(pA.sx, pA.sy, pB.sx, pB.sy, 150, 100, 60);
    for (const lz of [bench.z0 + 3, bench.z1 - 7]) {
      const lA = projectPoint([0, bench.top - 6, lz], fr.cz, view, ox, oy);
      const lB = projectPoint([0, 0, lz + 4], fr.cz, view, ox, oy);
      drawRect(lA.sx, lA.sy, lB.sx, lB.sy, 150, 100, 60);
    }
  }

  // Tangga vertikal opsional (kompatibel dengan climb.mjs) — digambar di belakang/samping sesuai z
  if (ladder) {
    const shift = (climbSpeed * fr.t) % ladder.rungSpacing;
    if (view === 'side') {
      // Tiang samping tangga
      const pTop = projectPoint([0, 260, ladder.z], fr.cz, view, ox, oy);
      const pBot = projectPoint([0, -10, ladder.z], fr.cz, view, ox, oy);
      drawLine(pTop.sx, Math.max(cy0, pTop.sy), pBot.sx, Math.min(cy1, pBot.sy), 155, 110, 65, 3);
      // Anak tangga (rungs) bergerak turun persis secepat climbSpeed!
      for (let ry = ladder.y0 - shift - ladder.rungSpacing; ry <= 255; ry += ladder.rungSpacing) {
        if (ry < -5) continue;
        const rp = projectPoint([0, ry, ladder.z], fr.cz, view, ox, oy);
        if (rp.sy >= cy0 && rp.sy <= cy1) drawRect(rp.sx - 6, rp.sy - 4, rp.sx + 6, rp.sy + 4, 110, 72, 38);
      }
    } else if (view === 'back34') {
      // Dua tiang vertikal kiri & kanan + anak tangga horizontal di depan pemanjat (di latar belakang dari tampak belakang)
      for (const sxRail of [-ladder.halfWidth, ladder.halfWidth]) {
        const pTop = projectPoint([sxRail, 260, ladder.z], fr.cz, view, ox, oy);
        const pBot = projectPoint([sxRail, -10, ladder.z], fr.cz, view, ox, oy);
        drawLine(pTop.sx, Math.max(cy0, pTop.sy), pBot.sx, Math.min(cy1, pBot.sy), 160, 116, 72, 3);
      }
      for (let ry = ladder.y0 - shift - ladder.rungSpacing; ry <= 255; ry += ladder.rungSpacing) {
        if (ry < -5) continue;
        const pL = projectPoint([ladder.halfWidth, ry, ladder.z], fr.cz, view, ox, oy);
        const pR = projectPoint([-ladder.halfWidth, ry, ladder.z], fr.cz, view, ox, oy);
        if (pL.sy >= cy0 && pL.sy <= cy1) drawLine(pL.sx, pL.sy, pR.sx, pR.sy, 125, 86, 48, 3);
      }
    }
  }

  // Gambar mesh dengan z-buffer
  for (const tri of fr.tris) {
    const [a, b, c] = tri;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const avgY = (a[1] + b[1] + c[1]) / 3;
    const [r, g, bl] = shadeNormal([nx / nl, ny / nl, nz / nl], view, avgY);
    const p0 = projectPoint(a, fr.cz, view, ox, oy);
    const p1 = projectPoint(b, fr.cz, view, ox, oy);
    const p2 = projectPoint(c, fr.cz, view, ox, oy);
    fillTri(p0.sx, p0.sy, p0.depth, p1.sx, p1.sy, p1.depth, p2.sx, p2.sy, p2.depth, r, g, bl, cx0, cy0, cx1, cy1);
  }

  // Garis acuan: permukaan air biru (renang) atau garis lantai merah (darat, kecuali tangga vertikal)
  if (fr.propCyl) {
    const pc = fr.propCyl;
    const p0 = projectPoint(pc.a, fr.cz, view, ox, oy);
    const p1 = projectPoint(pc.b, fr.cz, view, ox, oy);
    drawLine(p0.sx, p0.sy, p1.sx, p1.sy, 42, 138, 198, Math.round(pc.r * 2.0));
  }
  if (isSwim && view === 'side') {
    const wyScreen = Math.round((oy - CH * 0.55) * S);
    drawLine(cx0, wyScreen, cx1, wyScreen, 45, 145, 215, 2);
  } else if (!isSwim && !ladder && view !== 'low34') {
    drawLine(cx0, oy * S, cx1, oy * S, 205, 75, 75, 2);
  }

  // Label timestamp & fase di sudut kiri atas tiap sel
  if (isFirstView) {
    const txt = `${fr.t.toFixed(2)}S ${fr.label || ''}`.trim();
    drawText(cx0 + 10, cy0 + 10, txt, 55, 65, 80, 2);
  } else if (col === 0) {
    const vLabel = view === 'swim34' ? '3/4 TOP-FRONT' : (view === 'back34' ? '3/4 BACK' : (view === 'side' ? 'SIDE' : '3/4 FRONT'));
    drawText(cx0 + 10, cy0 + 10, vLabel, 55, 65, 80, 2);
  }
}

// Downsample 2x2 box filter ke resolusi akhir W x H
const png = new PNG({ width: W, height: H });
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < S; dy++) {
      for (let dx = 0; dx < S; dx++) {
        const si = ((y * S + dy) * SW + (x * S + dx)) * 3;
        r += rgb[si]; g += rgb[si + 1]; b += rgb[si + 2];
      }
    }
    const di = (y * W + x) * 4;
    png.data[di] = r >> 2;
    png.data[di + 1] = g >> 2;
    png.data[di + 2] = b >> 2;
    png.data[di + 3] = 255;
  }
}
writeFileSync(outPath, PNG.sync.write(png));
console.log(`Rendered ${outPath} (${W}x${H}, ${F.length} frames x ${views.length} view)`);
