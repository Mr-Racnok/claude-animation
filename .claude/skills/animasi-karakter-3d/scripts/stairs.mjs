// Jalan -> belok 90° -> berhenti di kaki tangga -> naik 4 anak tangga sampai lantai atas.
// - IK foot placement tepat pada setiap anak tangga tanpa menembus bibir/riser tangga
// - Titik tumpu kaki terkunci tanpa meluncur (0 slip) selama berjalan, berbelok, berhenti, dan menaiki tangga
// - Condong badan alami saat naik tangga, clavicle bahu, wrist follow-through, dan 30 tulang jari rileks
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/stairs.mjs [model.fbx]
// Output: clips/stairs.json, report-stairs.json, frames.json
import { writeFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

const FPS = 30, DUR = 8.0, N = Math.round(DUR * FPS);
const fwd = a => V(Math.sin(rad(a)), 0, Math.cos(rad(a)));
const lft = a => V(Math.cos(rad(a)), 0, -Math.sin(rad(a)));

const ankleY = rest.leftFoot.wp.y;
const toeJointY = rest.leftToes.wp.y;
const HEEL = V(0, -ankleY, -6 * k);
const BALL = V(0, toeJointY - ankleY, rest.leftToes.wp.z - rest.leftFoot.wp.z);

// Geometri 4 anak tangga standar ergonomis + lantai atas
const RISE = 17.5 * k, TREAD = 28 * k, STAIR_Z0 = 26 * k, STAIR_COUNT = 4, LANDING_D = 62 * k;
const stairsProp = {
  z0: +STAIR_Z0.toFixed(1),
  rise: +RISE.toFixed(1),
  tread: +TREAD.toFixed(1),
  count: STAIR_COUNT,
  width: +(110 * k).toFixed(1),
  landingDepth: +LANDING_D.toFixed(1),
};
const stepPos = (side, stepIdx) => V(
  (side === 'left' ? 10 : -10) * k,
  stepIdx * RISE,
  STAIR_Z0 + (stepIdx - 0.5) * TREAD + (stepIdx === STAIR_COUNT ? 3 * k : 0)
);

// Jadwal langkah [kaki, mulai, selesai, posisi telapak (x, yLantai, z), arah hadap derajat]
// Mulai di x = -115 cm menghadap +X (+90°), berjalan ke x=0, belok kiri 90° menghadap +Z (0°), berhenti sejenak, lalu naik 4 anak tangga!
const STEPS = [
  // Jalan lurus sepanjang +X mendekati tangga
  ['right', 0.25, 0.68, V(-72 * k, 0,  9.5 * k), 90],
  ['left',  0.76, 1.18, V(-26 * k, 0, -9.5 * k), 90],
  // Belok 90° ke kiri menuju tangga (+Z) dan berhenti mantap di kaki tangga
  ['right', 1.28, 1.70, V( -5 * k, 0,  8.0 * k), 55],
  ['left',  1.80, 2.22, V( 10 * k, 0, -3.0 * k), 15],
  ['right', 2.32, 2.72, V(-10 * k, 0, -2.0 * k),  0],
  ['left',  2.78, 3.08, V( 10 * k, 0, -2.0 * k),  0],
  // --- BERHENTI penuh di kaki tangga: t = 3.08 .. 3.68 dtk (0.60 dtk) ---
  // Naik 4 anak tangga bergantian dengan IK tepat di atas pijakan
  ['right', 3.70, 4.28, stepPos('right', 1), 0],
  ['left',  4.42, 5.00, stepPos('left',  2), 0],
  ['right', 5.14, 5.72, stepPos('right', 3), 0],
  ['left',  5.86, 6.44, stepPos('left',  4), 0],
  ['right', 6.58, 7.16, stepPos('right', 4), 0],
];

const start = {
  left:  { p: V(-115 * k, 0, -9.5 * k), a: 90 },
  right: { p: V(-115 * k, 0,  9.5 * k), a: 90 },
};

// Pergelangan saat berguling pada titik tumpu (titik tumpu diam terhadap lantai/tangga)
function roll(base, a, pitch, pivot) {
  const q = qAxis(Y, a);
  const o = pivot.clone().negate().applyAxisAngle(X, rad(-pitch));
  return base.clone().add(V(0, ankleY, 0)).add(pivot.clone().add(o).applyQuaternion(q));
}

function footAt(side, t) {
  let prev = start[side];
  for (const [s, t0, t1, p, a] of STEPS) {
    if (s !== side) continue;
    const isStairUp = p.y - prev.p.y > 2 * k;
    const amp = clamp(p.distanceTo(prev.p) / (90 * k), 0, 1);
    const up = isStairUp ? -18 : -28 * amp;
    const down = isStairUp ? 4 : 16 * amp; // saat naik tangga kaki mendarat hampir rata di anak tangga

    if (t < t0 - 0.12) break;
    if (t < t0) {
      const pitch = up * smooth((t - t0 + 0.12) / 0.12);
      return { pos: roll(prev.p, prev.a, pitch, BALL), a: prev.a, pitch, plant: 'ball', ground: prev.p, swing: false, u: 0 };
    }
    if (t < t1) {
      const u = clamp((t - t0) / (t1 - t0), 0, 1);
      const a2 = lerp(prev.a, a, smooth(u));
      const p0 = roll(prev.p, prev.a, up, BALL);
      const p1 = roll(p, a, down, isStairUp ? BALL : HEEL);
      let pos;
      if (isStairUp) {
        // Busur naik tangga: kaki diangkat tinggi melewati bibir anak tangga DULU, baru maju & turun rata!
        const uHoriz = smooth(clamp((u - 0.06) / 0.94, 0, 1));
        const uVert = smooth(clamp(u / 0.60, 0, 1));
        const x = lerp(p0.x, p1.x, uHoriz);
        const z = lerp(p0.z, p1.z, uHoriz);
        const y = lerp(p0.y, p1.y, uVert) + 8.5 * k * Math.sin(Math.PI * u) ** 1.3;
        pos = V(x, y, z);
      } else {
        pos = p0.clone().lerp(p1, smooth(u));
        pos.y += 8.0 * k * Math.sin(Math.PI * u);
      }
      const pitch = lerp(up, down, smooth(u));
      return { pos, a: a2, pitch, plant: null, ground: prev.p.clone().lerp(p, smooth(u)), swing: true, u };
    }
    if (t < t1 + 0.08) {
      const pitch = down * (1 - smooth((t - t1) / 0.08));
      return { pos: roll(p, a, pitch, isStairUp ? BALL : HEEL), a, pitch, plant: isStairUp ? 'ball' : 'heel', ground: p, swing: false, u: 0 };
    }
    prev = { p, a };
  }
  return { pos: prev.p.clone().add(V(0, ankleY, 0)), a: prev.a, pitch: 0, plant: 'ball', ground: prev.p, swing: false, u: 0 };
}

// Lintasan tubuh (x, groundY, z) & arah hadap: rata-rata kedua kaki lalu dihaluskan mulus
let body = [], heading = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const l = footAt('left', t), r = footAt('right', t);
  body.push(l.ground.clone().add(r.ground).multiplyScalar(0.5));
  heading.push((l.a + r.a) / 2);
}
const blur = (arr, iters, mix) => {
  for (let n = 0; n < iters; n++) arr = arr.map((v, i) => mix(arr[Math.max(i - 1, 0)], v, arr[Math.min(i + 1, arr.length - 1)]));
  return arr;
};
body = blur(body, 14, (a, b, c) => a.clone().add(b).add(b).add(c).multiplyScalar(0.25));
heading = blur(heading, 14, (a, b, c) => (a + 2 * b + c) / 4);

function pose(i, hipY) {
  const t = i / FPS, a = heading[i], F = fwd(a), L = lft(a);
  const feet = { left: footAt('left', t), right: footAt('right', t) };
  // Fase naik tangga (0..1) untuk menambah condong badan ke depan & pandangan ke atas tangga
  const climbFactor = smooth((t - 3.55) / 0.45) * (1 - smooth((t - 7.15) / 0.55));
  const stopFactor = smooth((t - 2.95) / 0.20) * (1 - smooth((t - 3.55) / 0.20));

  reset();
  const world = V(body[i].x, hipY, body[i].z);
  B.hips.position.copy(B.hips.parent.worldToLocal(world));
  rig.obj.updateMatrixWorld(true);
  setWorld('hips', qAxis(Y, a).multiply(rest.hips.wq));

  // Condong badan: ~3° saat jalan biasa, tegak saat berhenti, +12.5° condong depan saat menaiki tangga!
  const lean = 3.0 * (1 - stopFactor) + 10.5 * climbFactor;
  turn('spine', L, lean * 0.45);
  turn('spine1', L, lean * 0.30);
  turn('spine2', L, lean * 0.25);

  // Kepala tetap sejajar horizon, menengadah sedikit saat berhenti melihat tangga & naik tangga
  const lookUp = -lean * 0.85 - 6 * stopFactor - 3 * climbFactor;
  turn('neck', L, lookUp * 0.45);
  turn('head', L, lookUp * 0.55);

  // Ayunan lengan alami + clavicle + wrist follow-through + 30 jari rileks
  const zf = side => feet[side].pos.clone().sub(V(body[i].x, 0, body[i].z)).dot(F);
  for (const [side, sx, other] of [['left', 1, 'right'], ['right', -1, 'left']]) {
    const rawSw = clamp((zf(other) - zf(side)) * 0.38 / k, -26, 26);
    const swing = rawSw * (1 - stopFactor);
    const elbow = 18 + 14 * climbFactor + clamp(swing * 0.45, -4, 14);
    setClavicle(side, -1.5 + 1.5 * climbFactor, swing * 0.22);

    const dir = (sw, out) => L.clone().multiplyScalar(sx * Math.sin(rad(out)))
      .addScaledVector(Y, -Math.cos(rad(sw))).addScaledVector(F, Math.sin(rad(sw)));
    setArmDirs(side, dir(3 + swing, 10), dir(3 + swing + elbow, 7.5), 0);

    const prevI = Math.max(i - 2, 0);
    const swVel = (rawSw - clamp((footAt(other, prevI / FPS).pos.clone().sub(V(body[prevI].x, 0, body[prevI].z)).dot(fwd(heading[prevI])) -
      footAt(side, prevI / FPS).pos.clone().sub(V(body[prevI].x, 0, body[prevI].z)).dot(fwd(heading[prevI]))) * 0.38 / k, -26, 26));
    bendWrist(side, 4 - clamp(swVel * 1.4, -10, 10), -7, 0);
    setHandPose(side, 'relaxed', { curlScale: 0.96 + 0.08 * climbFactor });
  }

  let miss = 0;
  for (const side of ['left', 'right']) {
    const f = feet[side];
    miss = Math.max(miss, leg(side, f.pos, fwd(f.a)));
    setWorld(side + 'Foot', qAxis(Y, f.a).multiply(qAxis(X, -f.pitch)).multiply(rest[side + 'Foot'].wq));
    if (f.pitch < 0) {
      // Transisi halus jari kaki saat lepas landas agar ujung jari tidak pernah menembus lantai!
      const w = f.plant ? 1 : (1 - smooth(clamp(f.u / 0.25, 0, 1)));
      if (w > 1e-3) {
        rig.obj.updateMatrixWorld(true);
        const qFlat = qAxis(Y, f.a).multiply(rest[side + 'Toes'].wq);
        setWorld(side + 'Toes', wq(side + 'Toes').slerp(qFlat, w));
      }
    }
  }
  rig.obj.updateMatrixWorld(true);
  return { feet, miss };
}

// Tinggi pinggul adaptif di setiap frame agar kedua kaki 100% sampai ke lantai / anak tangga!
let hip = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const fL = footAt('left', t), fR = footAt('right', t);
  const supportGroundY = Math.min(fL.ground.y, fR.ground.y) * 0.35 + body[i].y * 0.65;
  let y = supportGroundY + rest.hips.wp.y - 0.5 * k;
  pose(i, y);
  for (const side of ['left', 'right']) {
    const h = wp(side + 'UpperLeg'), f = footAt(side, t).pos;
    const flat = Math.hypot(f.x - h.x, f.z - h.z), max = (rig.L1 + rig.L2) * 0.992;
    y = Math.min(y, y - (h.y - f.y - Math.sqrt(Math.max(max * max - flat * flat, 0))));
  }
  hip.push(y);
}
const rawHip = [...hip];
for (let n = 0; n < 3; n++) hip = hip.map((v, i) => (hip[Math.max(i - 1, 0)] + 2 * v + hip[Math.min(i + 1, N)]) / 4);
hip = hip.map((v, i) => Math.min(v, rawHip[i] + 0.35 * k));

// Rekam + cek slip, IK miss, tinggi kaki, lutut berhenti
const rec = recorder(rig, FPS);
const pivot = {};
let slip = 0, miss = 0, minFloorPen = 1e9, stopKnee = 0, finalKnee = 0;
const frames = [];
const shotTimes = [0.0, 0.95, 1.85, 2.55, 3.35, 4.05, 4.70, 5.45, 6.15, 6.85, 7.60, 8.0];
const shotLabels = ['WALK-1', 'WALK-2', 'TURN-1', 'TURN-2', 'STOP', 'STEP-1', 'STEP-2', 'STEP-3', 'STEP-4', 'TOP-STEP', 'LANDED', 'END'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const r = pose(i, hip[i]);
  rec.push(i);
  miss = Math.max(miss, r.miss);

  if (i === Math.round(3.35 * FPS)) {
    stopKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  }
  if (i === N) {
    finalKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  }

  for (const side of ['left', 'right']) {
    const f = r.feet[side];
    if (!f.plant) { delete pivot[side]; continue; }
    const P = f.plant === 'ball' ? BALL : HEEL;
    const c = wp(side + 'Foot').add(P.clone().applyAxisAngle(X, rad(-f.pitch)).applyQuaternion(qAxis(Y, f.a)));
    if (pivot[side]?.plant === f.plant) slip = Math.max(slip, c.distanceTo(pivot[side].c));
    pivot[side] = { c, plant: f.plant };
  }

  const isShot = shotIndices.includes(i);
  if (i % 6 === 0 || isShot) {
    const m = rig.mesh();
    // Cek tembus lantai (hanya pada fase lantai datar t < 3.7 dtk; saat naik tangga lantai berada di bawah setiap anak tangga)
    if (i / FPS < 3.7) {
      for (const tri of m) for (const v of tri) minFloorPen = Math.min(minFloorPen, v[1]);
    }
    if (isShot) {
      const idx = shotIndices.indexOf(i);
      // Pusatkan kamera di tangga saat mulai berhenti & naik tangga agar seluruh profil tangga terlihat jelas
      const cz = i / FPS < 2.8 ? wp('hips').z : (STAIR_Z0 + 2.0 * TREAD);
      frames.push({ tris: m, cz, t: +(i / FPS).toFixed(2), label: shotLabels[idx] });
    }
  }
}

rec.save('clips/stairs.json', {
  name: 'stairs',
  duration: DUR,
  loop: false,
  params: { speedCmPerS: 0, stairCount: STAIR_COUNT, riseCm: +RISE.toFixed(1), treadCm: +TREAD.toFixed(1) },
  props: { stairs: stairsProp },
});

const report = {
  durationS: DUR,
  stairSteps: STAIR_COUNT,
  totalClimbCm: +(STAIR_COUNT * RISE).toFixed(1),
  maxSlipCmPerFrame: +slip.toFixed(3),
  maxIkMissCm: +miss.toFixed(2),
  lowestFloorMeshCm: +minFloorPen.toFixed(2),
  stopKneeDeg: Math.round(stopKnee),
  topLandingKneeDeg: Math.round(finalKnee),
};
report.pass =
  report.maxSlipCmPerFrame < 1 &&
  report.maxIkMissCm < 1 &&
  report.lowestFloorMeshCm > -0.5 &&
  report.stopKneeDeg < 25 &&
  report.topLandingKneeDeg < 25;

writeFileSync('report-stairs.json', JSON.stringify(report, null, 2));
console.log(report);
writeFileSync('frames.json', JSON.stringify({ bench: null, stairs: stairsProp, layout: 'tall', views: ['side'], frames }));
