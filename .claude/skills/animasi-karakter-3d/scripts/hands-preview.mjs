// Render close-up 6 preset tangan & jari (sisi kiri & kanan) untuk verifikasi anatomi jari dan oposisi jempol.
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/hands-preview.mjs [model.fbx]
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { loadRig, HAND_PRESETS, V } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const presets = Object.keys(HAND_PRESETS);

const S = 2, CW = 240, CH = 240;
const COLS = presets.length, ROWS = 3; // Baris 0: kiri telapak 3/4, Baris 1: kiri profil samping, Baris 2: kanan telapak 3/4
const W = COLS * CW, H = ROWS * CH, SW = W * S, SH = H * S;
const rgb = new Uint8Array(SW * SH * 3); rgb.fill(244);
const zbuf = new Float32Array(SW * SH); zbuf.fill(-1e9);

const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function setPx(x, y, r, g, b) {
  if (x < 0 || y < 0 || x >= SW || y >= SH) return;
  const i = (y * SW + x) * 3; rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
}
function drawLine(x0, y0, x1, y1, r, g, b) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i++) setPx(Math.round(x0 + (x1 - x0) * i / steps), Math.round(y0 + (y1 - y0) * i / steps), r, g, b);
}
const FONT = {
  '0':[0x0e,0x11,0x13,0x15,0x19,0x11,0x0e],'1':[0x04,0x0c,0x04,0x04,0x04,0x04,0x0e],
  'A':[0x0e,0x11,0x11,0x1f,0x11,0x11,0x11],'B':[0x1e,0x11,0x11,0x1e,0x11,0x11,0x1e],
  'C':[0x0e,0x11,0x10,0x10,0x10,0x11,0x0e],'D':[0x1c,0x12,0x11,0x11,0x11,0x12,0x1c],
  'E':[0x1f,0x10,0x10,0x1e,0x10,0x10,0x1f],'F':[0x1f,0x10,0x10,0x1e,0x10,0x10,0x10],
  'G':[0x0e,0x11,0x10,0x17,0x11,0x11,0x0f],'H':[0x11,0x11,0x11,0x1f,0x11,0x11,0x11],
  'I':[0x0e,0x04,0x04,0x04,0x04,0x04,0x0e],'L':[0x10,0x10,0x10,0x10,0x10,0x10,0x1f],
  'M':[0x11,0x1b,0x15,0x15,0x11,0x11,0x11],'N':[0x11,0x19,0x15,0x13,0x11,0x11,0x11],
  'O':[0x0e,0x11,0x11,0x11,0x11,0x11,0x0e],'P':[0x1e,0x11,0x11,0x1e,0x10,0x10,0x10],
  'R':[0x1e,0x11,0x11,0x1e,0x14,0x12,0x11],'S':[0x0f,0x10,0x10,0x0e,0x01,0x01,0x1e],
  'T':[0x1f,0x04,0x04,0x04,0x04,0x04,0x04],'U':[0x11,0x11,0x11,0x11,0x11,0x11,0x0e],
  'X':[0x11,0x11,0x0a,0x04,0x0a,0x11,0x11],'-':[0x00,0x00,0x00,0x1f,0x00,0x00,0x00],
  ' ':[0x00,0x00,0x00,0x00,0x00,0x00,0x00],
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
function fillTri(x0, y0, z0, x1, y1, z1, x2, y2, z2, r, g, b, cx0, cy0, cx1, cy1) {
  const minX = Math.max(cx0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(cx1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(cy0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(cy1, Math.ceil(Math.max(y0, y1, y2)));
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

for (let col = 0; col < presets.length; col++) {
  const name = presets[col];
  rig.reset();
  // Tangan dalam T-pose (telapak menghadap -Y, jari mengarah +X kiri / -X kanan, ibu jari ke +Z)
  rig.setHandPose('left', name);
  rig.setHandPose('right', name);
  const tris = rig.mesh();
  const cL = rig.wp('leftHand').clone().add(V(9, -2, 1));
  const cR = rig.wp('rightHand').clone().add(V(-9, -2, 1));

  // Filter hanya segitiga di sekitar masing-masing tangan (radius 24 cm) agar sangat cepat
  const near = (center) => tris.filter(t => {
    const dx = t[0][0] - center.x, dy = t[0][1] - center.y, dz = t[0][2] - center.z;
    return dx * dx + dy * dy + dz * dz < 24 * 24;
  });
  const tL = near(cL), tR = near(cR);

  const specs = [
    { row: 0, tris: tL, center: cL, mode: 'palmL', label: name },
    { row: 1, tris: tL, center: cL, mode: 'sideL', label: col === 0 ? 'L-SIDE' : '' },
    { row: 2, tris: tR, center: cR, mode: 'palmR', label: col === 0 ? 'R-PALM' : '' },
  ];

  for (const sp of specs) {
    const ox = col * CW, oy = sp.row * CH;
    const cx0 = ox * S, cy0 = oy * S, cx1 = (ox + CW) * S - 1, cy1 = (oy + CH) * S - 1;
    drawLine(cx0, cy0, cx1, cy0, 212, 212, 218);
    drawLine(cx0, cy0, cx0, cy1, 212, 212, 218);

    const proj = (p) => {
      const dx = p[0] - sp.center.x, dy = p[1] - sp.center.y, dz = p[2] - sp.center.z;
      const sc = 8.2;
      if (sp.mode === 'sideL') {
        // Profil samping dari +Z (sisi jempol) melihat jari melengkung ke bawah (-Y)
        return { sx: (ox + CW / 2 + dx * sc) * S, sy: (oy + CH / 2 - dy * sc) * S, depth: dz };
      }
      // Tampak telapak dari bawah-depan (-Y dan +Z) agar semua 5 jari & oposisi jempol terbaca sangat jelas!
      const signX = sp.mode === 'palmR' ? -1 : 1;
      const x = dx * signX;
      // Putar agar +X ke kanan, +Z ke atas, dan kamera melihat dari (-Y, +Z) sudut 35°
      const a = 35 * Math.PI / 180;
      const ry = dz * Math.cos(a) - (-dy) * Math.sin(a);
      const rz = dz * Math.sin(a) + (-dy) * Math.cos(a);
      return { sx: (ox + CW / 2 + x * sc) * S, sy: (oy + CH / 2 - ry * sc) * S, depth: rz };
    };

    for (const tri of sp.tris) {
      const [a, b, c] = tri;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const l = sp.mode === 'sideL' ? [0.3, 0.4, 0.85] : [0.25, -0.82, 0.51];
      const ndl = Math.abs((nx * l[0] + ny * l[1] + nz * l[2]) / nl);
      const base = Math.round(clampVal(80 + 135 * ndl, 70, 230));
      const p0 = proj(a), p1 = proj(b), p2 = proj(c);
      fillTri(p0.sx, p0.sy, p0.depth, p1.sx, p1.sy, p1.depth, p2.sx, p2.sy, p2.depth, base, base, Math.min(base + 14, 245), cx0, cy0, cx1, cy1);
    }
    if (sp.label) drawText(cx0 + 10, cy0 + 10, sp.label, 55, 60, 75, 2);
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
writeFileSync('preview-hands.png', PNG.sync.write(png));
console.log(`Rendered preview-hands.png (${W}x${H})`);
