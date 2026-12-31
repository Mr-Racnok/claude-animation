// Diam / Idle looping (8 detik):
// - Napas alami 15 kali/menit (dada ±1.5°, clavicle naik-turun lembut sedikit terlambat)
// - Pindah berat badan (weight shift contrapposto): tengah -> tumpu kiri -> tengah -> tumpu kanan -> tengah
// - Goyangan mikro organik (periodic Perlin-like harmonic noise ±0.5° pada badan, leher, kepala, tangan)
// - Kedua kaki 100% terkunci rata di lantai (0 slip), jari rileks bernapas & wrist lembut
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/idle.mjs [model.fbx]
// Output: clips/idle.json, report-idle.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

// ---------- parameter idle (patokan SKILL.md §10: napas 12-16/mnt, dada ±1-2°, pindah beban tiap 5-10 dtk, noise ±0.5°) ----------
const FPS = 30;
const T = 8.0;                  // 8.0 detik/siklus -> pindah beban penuh ~4 dtk per sisi (8 dtk siklus penuh)
const N = Math.round(T * FPS);  // 240 frame
const BREATH_CYCLES = 2;        // 2 napas per 8 dtk = 15 napas/menit (12-16/mnt)

const FOOT_X = 12.2 * k;
const ankleY = rest.leftFoot.wp.y;
const hipZRest = rest.hips.wp.z;
const hipYStand = rest.hips.wp.y - 0.6 * k;

// Noise organik periodik (tertutup persis di p=0 dan p=1, menyerupai 1D Perlin noise halus)
function pNoise(p, seed = 0) {
  const w = 2 * Math.PI * p;
  return (
    0.50 * Math.sin(w + seed) +
    0.30 * Math.sin(2 * w + seed * 2.3 + 1.1) +
    0.15 * Math.sin(3 * w + seed * 3.7 + 2.4) +
    0.05 * Math.sin(5 * w + seed * 1.7 + 0.6)
  );
}

// Kurva mulus pindah berat badan: 0 -> +1 (tumpu kiri) -> 0 -> -1 (tumpu kanan) -> 0
function evalCurve(t, pts) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
    if (t <= t1) return lerp(v0, v1, smooth((t - t0) / (t1 - t0)));
  }
  return pts[pts.length - 1][1];
}

function weightShiftAt(t) {
  return evalCurve(t, [
    [0.0, 0.0],
    [0.9, 0.0],
    [2.3, 1.0],   // pindah beban ke kaki KIRI (+X)
    [3.3, 1.0],   // tahan sejenak rileks di kiri
    [4.6, 0.0],   // kembali lewat tengah
    [6.0, -1.0],  // pindah beban ke kaki KANAN (-X)
    [7.0, -1.0],  // tahan sejenak rileks di kanan
    [8.0, 0.0],
  ]);
}

function pose(i, hipY) {
  const p = (i % N) / N, t = p * T;
  const shift = weightShiftAt(t); // +1 = beban di kiri, -1 = beban di kanan
  const breath = Math.sin(2 * Math.PI * BREATH_CYCLES * p - 0.5);       // -1..+1 (tarik napas)
  const breathLag = Math.sin(2 * Math.PI * BREATH_CYCLES * p - 0.85);   // sedikit terlambat untuk bahu/lengan

  // Noise halus ±0.5°
  const nPitch = 0.5 * pNoise(p, 0.4);
  const nYaw = 0.55 * pNoise(p, 2.1);
  const nRoll = 0.45 * pNoise(p, 4.3);

  reset();
  // Pinggul bergeser ke sisi kaki penopang (+5.4 cm ke kiri atau kanan) + sedikit goyangan z
  const hipX = rest.hips.wp.x + 5.4 * k * shift + 0.35 * k * pNoise(p, 5.2);
  const hipZ = hipZRest + 0.5 * k * pNoise(p, 1.5) - 0.6 * k * Math.abs(shift);
  const hipWorld = V(hipX, hipY, hipZ);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Contrapposto alami: sisi pinggul penopang sedikit naik, tulang belakang menyeimbangkan agar kepala tetap tegak
  const hipRoll = 3.2 * shift + nRoll * 0.4;
  const hipYaw = -3.8 * shift + nYaw * 0.5;
  turn('hips', Z, hipRoll);
  turn('hips', Y, hipYaw);
  turn('hips', X, 0.8 + nPitch * 0.4);

  // Dada mengembang saat tarik napas (±1.5° sesuai SKILL.md §10) + counter-tilt contrapposto
  const chestBreath = 1.5 * breath;
  const spineCounterRoll = -3.6 * shift + nRoll * 0.5;
  turn('spine', Z, spineCounterRoll * 0.40);  turn('spine', Y, 1.8 * shift + nYaw * 0.4);  turn('spine', X, -chestBreath * 0.25 + nPitch * 0.4);
  turn('spine1', Z, spineCounterRoll * 0.35); turn('spine1', Y, 1.4 * shift);              turn('spine1', X, -chestBreath * 0.45);
  turn('spine2', Z, spineCounterRoll * 0.25); turn('spine2', Y, 1.0 * shift);              turn('spine2', X, -chestBreath * 0.50);

  // Leher & kepala: tetap stabil + tengokan observasi santai mengikuti perpindahan berat badan
  const headYaw = 5.5 * shift + 1.8 * pNoise(p, 3.3);
  const headPitch = -1.2 + 0.6 * breathLag + 0.9 * pNoise(p, 6.1);
  turn('neck', Y, headYaw * 0.45); turn('neck', X, headPitch * 0.45); turn('neck', Z, -0.6 * shift);
  turn('head', Y, headYaw * 0.55); turn('head', X, headPitch * 0.55); turn('head', Z, -0.6 * shift);

  // Lengan, bahu (clavicle), pergelangan, dan 30 jari rileks mengikuti napas & contrapposto
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    // Bahu naik perlahan saat tarik napas (+1.3°) & sisi berlawanan dengan beban sedikit lebih rileks turun
    const clavElev = -1.5 + 1.3 * breathLag - 1.2 * sx * shift;
    const clavProt = 0.5 - 0.8 * breathLag + 1.2 * sx * shift;
    setClavicle(side, clavElev, clavProt);

    const out = rad(9.5 + 0.9 * breathLag + 1.4 * sx * shift + 0.4 * pNoise(p, sx * 2.5));
    const swing = rad(1.5 - 1.2 * sx * shift + 0.8 * pNoise(p, sx * 1.2));
    const elbow = rad(14.5 + 2.0 * breathLag - 1.5 * sx * shift);
    const uDir = V(sx * Math.sin(out), -Math.cos(swing), Math.sin(swing));
    const fDir = V(sx * Math.sin(out) * 0.72, -Math.cos(swing + elbow), Math.sin(swing + elbow));
    setArmDirs(side, uDir, fDir, 0);

    bendWrist(side, 5 + 2.5 * breathLag, -7 + 1.5 * pNoise(p, sx * 4.0), 0);
    setHandPose(side, 'relaxed', { curlScale: 0.96 + 0.08 * breathLag });
  }

  // Kaki terkunci rata 100% di lantai (sedikit terbuka alami ±6°), lutut sisi ringan sedikit lebih rileks
  let maxMiss = 0;
  const kneeAngles = [];
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const footPos = V(sx * FOOT_X, ankleY, hipZRest + (sx > 0 ? 1.0 : -1.0) * k);
    const turnout = sx * 6;
    const kneeFwd = V(Math.sin(rad(turnout)), 0, Math.cos(rad(turnout)));
    maxMiss = Math.max(maxMiss, leg(side, footPos, kneeFwd));
    setWorld(side + 'Foot', qAxis(Y, turnout).multiply(rest[side + 'Foot'].wq));
    rig.obj.updateMatrixWorld(true);
    kneeAngles.push(deg(wp(side + 'LowerLeg').sub(wp(side + 'UpperLeg')).angleTo(wp(side + 'Foot').sub(wp(side + 'LowerLeg')))));
  }

  return { shift, breath, maxMiss, kneeAngles };
}

// ---------- tinggi pinggul agar kedua kaki selalu terjangkau tanpa lutut mengunci ----------
const hipYs = [];
for (let i = 0; i < N; i++) {
  const t = (i / N) * T;
  const sh = weightShiftAt(t);
  let y = hipYStand - 0.9 * k * Math.abs(sh);
  pose(i, y);
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const h = wp(side + 'UpperLeg');
    const f = V(sx * FOOT_X, ankleY, hipZRest + (sx > 0 ? 1.0 : -1.0) * k);
    const maxR = (rig.L1 + rig.L2) * 0.994;
    const flat = Math.hypot(f.x - h.x, f.z - h.z);
    const room = Math.sqrt(Math.max(maxR * maxR - flat * flat, 0));
    y = Math.min(y, y - (h.y - f.y - room));
  }
  hipYs.push(y);
}

// ---------- rekam klip + verifikasi ----------
const rec = recorder(rig, FPS);
let maxIkMiss = 0, maxSlip = 0, minMeshY = 1e9, maxKnee = 0, minKnee = 1e9;
const prevFoot = { left: null, right: null };
const frames = [];
const shotTimes = [0.0, 1.0, 2.3, 3.3, 4.6, 6.0, 7.0, 7.8];
const shotLabels = ['CENTER', 'INHALE', 'SHIFT-L', 'HOLD-L', 'CENTER-2', 'SHIFT-R', 'HOLD-R', 'RETURN'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const r = pose(i, hipYs[i % N]);
  rec.push(i);
  maxIkMiss = Math.max(maxIkMiss, r.maxMiss);
  for (const ka of r.kneeAngles) { maxKnee = Math.max(maxKnee, ka); minKnee = Math.min(minKnee, ka); }
  for (const side of ['left', 'right']) {
    const fp = wp(side + 'Foot');
    if (prevFoot[side]) maxSlip = Math.max(maxSlip, fp.distanceTo(prevFoot[side]));
    prevFoot[side] = fp;
  }

  const isShot = i < N && shotIndices.includes(i);
  if (i % 10 === 0 || isShot) {
    const m = rig.mesh();
    let fMinY = 1e9;
    for (const tri of m) for (const pt of tri) fMinY = Math.min(fMinY, pt[1]);
    minMeshY = Math.min(minMeshY, fMinY);
    if (isShot) {
      frames.push({ tris: m, cz: hipZRest, t: +(i / FPS).toFixed(2), label: shotLabels[shotIndices.indexOf(i)] });
    }
  }
}

rec.save('clips/idle.json', {
  name: 'idle',
  duration: T,
  loop: true,
  params: {
    speedCmPerS: 0,
    breathsPerMin: +(BREATH_CYCLES * 60 / T).toFixed(1),
    weightShiftCm: +(5.4 * k).toFixed(1),
  },
});

const saved = JSON.parse(readFileSync('clips/idle.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());

const report = {
  durationS: T,
  breathsPerMin: +(BREATH_CYCLES * 60 / T).toFixed(1),
  weightShiftLateralCm: +(5.4 * k).toFixed(1),
  maxSlipCmPerFrame: +maxSlip.toFixed(4),
  maxIkMissCm: +maxIkMiss.toFixed(3),
  lowestMeshCm: +minMeshY.toFixed(2),
  kneeDeg: [Math.round(minKnee), Math.round(maxKnee)],
  loopClosed,
};
report.pass =
  report.maxSlipCmPerFrame < 1 &&
  report.maxIkMissCm < 1 &&
  report.lowestMeshCm > -0.5 &&
  report.kneeDeg[1] < 25 &&
  report.loopClosed;

writeFileSync('report-idle.json', JSON.stringify(report, null, 2));
console.log(report);
writeFileSync('frames.json', JSON.stringify({ bench: null, views: ['front34', 'side'], frames }));
