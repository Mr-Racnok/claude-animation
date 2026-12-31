// Lari (run) looping: rotasi ruang dunia, IK 2-tulang, fase melayang (flight), kaki berguling tumit/midfoot -> datar -> dorong ujung.
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/run.mjs [model.fbx]
// Output: clips/run.json, report-run.json, frames.json
import { writeFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// ---------- parameter lari (patokan SKILL.md §10: 160-180 spm, lean 5-10°, siku ~90°, flight ~0.1 dtk) ----------
const FPS = 60;
const N = 42;                 // 42 frame @ 60 fps = 0.70 dtk/siklus -> 171.4 langkah/menit
const T = N / FPS;            // 0.70 dtk
const STANCE = 0.32;          // 32% tapak per kaki -> flight kedua kaki = (0.5 - 0.32) * 0.70 = 0.126 dtk (~0.1 dtk)
const SPEED = 325 * k;        // cm/dtk (~3.25 m/s = 11.7 km/jam, lari atletis natural)
const STEP = SPEED * T / 2;   // ~114 cm per langkah
const FRONT = 24 * k;         // posisi pergelangan di depan pinggul saat mendarat (midfoot, tidak overstride)
const FOOT_X = 6.8 * k;       // jalur kaki lebih sempit saat lari dibanding berdiri

const ankleY = rest.leftFoot.wp.y;
const toeJointY = rest.leftToes.wp.y; // tinggi sendi pangkal jari (MTP) di atas lantai (~0.75 cm)
const HEEL = { y: -ankleY, z: -7.5 * k };
const BALL = { y: toeJointY - ankleY, z: rest.leftToes.wp.z - rest.leftFoot.wp.z };
const hipZ = rest.hips.wp.z;

// Posisi pergelangan relatif pinggul saat kaki berguling pada titik tumpu (titik tumpu diam terhadap tanah)
function roll(flatZ, pitch, pivot) { // pitch + = ujung kaki naik (dorsifleksi)
  const a = rad(pitch), y = -pivot.y, z = -pivot.z;
  return {
    z: flatZ + pivot.z + z * Math.cos(a) - y * Math.sin(a),
    y: ankleY + pivot.y + y * Math.cos(a) + z * Math.sin(a),
    pitch,
  };
}

function stanceFoot(p) {
  const flatZ = FRONT - SPEED * T * p;
  if (p < 0.05) return roll(flatZ, lerp(9, 0, smooth(p / 0.05)), HEEL);          // midfoot/light-heel landing
  if (p < 0.15) return roll(flatZ, 0, BALL);                                     // mid-stance datar penuh
  return roll(flatZ, -46 * smooth((p - 0.15) / (STANCE - 0.15)), BALL);          // dorong kuat dari bola kaki (push-off)
}

// Spline Hermite kubik untuk fase ayun (swing): C1-kontinu di toe-off & touchdown + heel-kick tinggi + knee-drive + pawback
function hermite(u, p0, m0, p1, m1) {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
}

const SWING_DUR = 1 - STANCE;
const eps = 1e-4;
const a0 = stanceFoot(STANCE - eps), a1 = stanceFoot(STANCE - 2 * eps);
const b0 = stanceFoot(0), b1 = stanceFoot(eps);
// Turunan terhadap u ∈ [0, 1] agar kecepatan sambungan mulus tanpa sentakan
const dz0 = ((a0.z - a1.z) / eps) * SWING_DUR;
const dy0 = Math.max(((a0.y - a1.y) / eps) * SWING_DUR, 90 * k); // tolakan ke atas cepat lepas dari lantai saat liftoff
const dz1 = ((b1.z - b0.z) / eps) * SWING_DUR;
const dy1 = ((b1.y - b0.y) / eps) * SWING_DUR;

// Waypoints ayun [u, z, y, vz, vy, pitch] dalam koordinat relatif pinggul (cm)
const SW_PTS = [
  { u: 0.00, z: a0.z,     y: a0.y,     vz: dz0,      vy: dy0,      pitch: a0.pitch }, // toe-off
  { u: 0.12, z: -43 * k,  y: 30 * k,   vz: -20 * k,  vy: 130 * k,  pitch: -30 },      // lepas lantai cepat (aerial clearance)
  { u: 0.30, z: -42 * k,  y: 47 * k,   vz: 55 * k,   vy: 20 * k,   pitch: -18 },      // heel-kick tinggi di belakang
  { u: 0.58, z: -1 * k,   y: 40 * k,   vz: 155 * k,  vy: -38 * k,  pitch: -4 },       // lutut melesat maju di bawah pinggul
  { u: 0.82, z: 27 * k,   y: 23 * k,   vz: 40 * k,   vy: -65 * k,  pitch: 12 },       // puncak knee-drive sebelum pawback
  { u: 1.00, z: b0.z,     y: b0.y,     vz: dz1,      vy: dy1,      pitch: b0.pitch }, // pawback -> mendarat
];

function swingFoot(p) {
  const u = clamp((p - STANCE) / SWING_DUR, 0, 1);
  let idx = 0;
  while (idx < SW_PTS.length - 2 && u > SW_PTS[idx + 1].u) idx++;
  const s0 = SW_PTS[idx], s1 = SW_PTS[idx + 1];
  const du = s1.u - s0.u, t = (u - s0.u) / du;
  return {
    z: hermite(t, s0.z, s0.vz * du, s1.z, s1.vz * du),
    y: hermite(t, s0.y, s0.vy * du, s1.y, s1.vy * du),
    pitch: lerp(s0.pitch, s1.pitch, smooth(t)),
  };
}

function foot(p) {
  return p < STANCE ? stanceFoot(p) : swingFoot(p);
}

const SIDES = [['left', 1, 0], ['right', -1, 0.5]];

function upper(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p);
  const s = Math.sin(2 * Math.PI * p);
  // Posisi pinggul (sedikit geser lateral ke kaki tumpu saat mid-stance)
  const hipWorld = V(rest.hips.wp.x + 1.5 * k * Math.sin(2 * Math.PI * (p + 0.05)), hipY, hipZ);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Condong badan atletis ke depan (~9° world setelah kompensasi -4° rest spine), counter-rotation pinggul vs bahu
  turn('hips', X, 3.5);
  turn('hips', Y, -7.5 * c);
  turn('hips', Z, 3.0 * s);

  turn('spine', X, 4.0);   turn('spine', Y, 3.0 * c);
  turn('spine1', X, 3.0);  turn('spine1', Y, 5.8 * c);
  turn('spine2', X, 2.5);  turn('spine2', Y, 5.8 * c);
  // Kepala & leher stabil memandang lurus ke depan
  turn('neck', X, -5.0);   turn('neck', Y, -3.5 * c);
  turn('head', X, -6.0);   turn('head', Y, -3.5 * c);

  // Ayunan lengan atletis (clavicle aktif + siku ~90° + wrist follow-through + kepalan longgar softFist)
  for (const [side, sx, off] of SIDES) {
    const q = 2 * Math.PI * (p + off);
    // Bahu mendorong maju saat lengan mengayun ke depan & menarik ke belakang saat backswing
    setClavicle(side, 2.0 - 2.5 * Math.cos(q - 0.12), -6.5 * Math.cos(q - 0.12));

    const swing = rad(-12 - 36 * Math.cos(q - 0.12));       // -48° (siku dorong belakang) s/d +24° (lengan atas maju)
    const elbow = rad(92 - 8 * Math.cos(q - 0.18));         // 84° (belakang) s/d 100° (ayun depan, tangan setinggi dada)
    const outArm = rad(12);                                 // jaga siku bebas dari rusuk
    const fwdFactor = clamp((deg(swing) + 12) / 36, 0, 1);
    const outFore = rad(lerp(9, -4, fwdFactor));            // tangan sedikit mengarah ke dada tanpa menutupi wajah
    const uDir = V(sx * Math.sin(outArm), -Math.cos(swing), Math.sin(swing)).normalize();
    const fDir = V(sx * Math.sin(outFore), -Math.cos(swing + elbow), Math.sin(swing + elbow)).normalize();
    setArmDirs(side, uDir, fDir, 0);

    // Pergelangan tangan kokoh namun bernapas (sedikit follow-through tertinggal dari pompa lengan)
    bendWrist(side, 3 - 6 * Math.sin(q - 0.45), 2 + 4 * Math.cos(q - 0.35), 0);
    // Kepalan longgar (softFist) atletis — sedikit lebih rapat saat dorongan maju, sedikit lebih rileks saat belakang
    setHandPose(side, 'softFist', { curlScale: 0.94 + 0.08 * (-Math.cos(q - 0.15)) });
  }
}

const target = (sx, off, p) => {
  const f = foot(mod(p + off));
  return { f, v: V(sx * FOOT_X, f.y, hipZ + f.z) };
};

// ---------- tinggi pinggul spring-mass: TERENDAH di mid-stance (p≈0.16, 0.66), TERTINGGI di mid-flight (p≈0.41, 0.91) ----------
let hip = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  const bounce = Math.cos(4 * Math.PI * (p - 0.16)); // +1 di mid-stance (turun), -1 di mid-flight (naik melayang)
  let y = rest.hips.wp.y - 1.2 * k - 4.8 * k * bounce; // rentang -6.0 cm (serap hentakan) s/d +3.6 cm (melayang)
  upper(p, y);
  // Pastikan IK selalu terjangkau (SKILL.md §17: turunkan pinggul, jangan memperpendek langkah)
  for (const [side, sx, off] of SIDES) {
    const h = wp(side + 'UpperLeg'), t = target(sx, off, p).v, max = (rig.L1 + rig.L2) * 0.992;
    const flat = Math.hypot(t.x - h.x, t.z - h.z);
    const room = Math.sqrt(Math.max(max * max - flat * flat, 0));
    y = Math.min(y, y - (h.y - t.y - room));
  }
  hip.push(y);
}
const rawHip = [...hip];
for (let pass = 0; pass < 3; pass++) {
  hip = hip.map((_, i) => (hip[(i + N - 1) % N] + 2 * hip[i] + hip[(i + 1) % N]) / 4);
}
hip = hip.map((y, i) => Math.min(y, rawHip[i] + 0.35 * k));

// ---------- pose + rekam + verifikasi ----------
const rec = recorder(rig, FPS);
const knees = [], elbows = [], contact = { left: [], right: [] };
let maxIkMiss = 0, minMeshY = 1e9, flightFrames = 0, maxFlightFootY = 0;
let counterRotSamples = 0, counterRotOkCount = 0;
const frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));

for (let i = 0; i <= N; i++) {
  const p = mod(i / N);
  upper(p, hip[i % N]);

  // Cek counter-rotation: arah yaw dada vs pinggul
  if (Math.abs(Math.cos(2 * Math.PI * p)) > 0.3) {
    const hipFwd = Z.clone().applyQuaternion(wq('hips').multiply(rest.hips.wq.clone().invert()));
    const chestFwd = Z.clone().applyQuaternion(wq('spine2').multiply(rest.spine2.wq.clone().invert()));
    counterRotSamples++;
    if (hipFwd.x * chestFwd.x < 0) counterRotOkCount++;
  }

  let anyStance = false;
  let minAnkleThisFrame = 1e9;
  for (const [side, sx, off] of SIDES) {
    const { f, v } = target(sx, off, p);
    const miss = leg(side, v, Z);
    maxIkMiss = Math.max(maxIkMiss, miss);

    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -f.pitch).multiply(rest[F].wq));
    if (f.pitch < 0) {
      const q = mod(p + off);
      const w = q < STANCE ? 1 : 1 - smooth(clamp((q - STANCE) / 0.10, 0, 1));
      rig.obj.updateMatrixWorld(true);
      setWorld(toe, wq(toe).slerp(rest[toe].wq, w));
    }
    rig.obj.updateMatrixWorld(true);

    const h = wp(side + 'UpperLeg'), kn = wp(side + 'LowerLeg'), ft = wp(F);
    knees.push(deg(kn.clone().sub(h).angleTo(ft.clone().sub(kn))));
    const sh = wp(side + 'UpperArm'), el = wp(side + 'LowerArm'), hd = wp(side + 'Hand');
    elbows.push(deg(el.clone().sub(sh).angleTo(hd.clone().sub(el))));

    const q = mod(p + off);
    if (q < STANCE) anyStance = true;
    minAnkleThisFrame = Math.min(minAnkleThisFrame, ft.y);

    const pt = q < 0.05 ? HEEL : BALL;
    const local = V(0, pt.y, pt.z).applyQuaternion(rest[F].wq.clone().invert());
    const c = B[F].localToWorld(local.divide(B[F].getWorldScale(V())));
    contact[side].push({ q, z: c.z, y: c.y - (q < 0.05 ? 0 : toeJointY) });
  }

  if (i < N && !anyStance) {
    flightFrames++;
    maxFlightFootY = Math.max(maxFlightFootY, minAnkleThisFrame);
  }

  rec.push(i);

  // Periksa mesh terendah (tiap frame agar tidak ada satu frame pun terlewat)
  const isShot = i < N && shotIndices.includes(i);
  const m = rig.mesh();
  let frameMinY = 1e9;
  for (const tri of m) for (const pt of tri) frameMinY = Math.min(frameMinY, pt[1]);
  minMeshY = Math.min(minMeshY, frameMinY);
  if (isShot) {
    const tag = p < 0.08 ? 'L-CONTACT' : p < 0.22 ? 'L-STANCE' : p < STANCE ? 'L-PUSH' : p < 0.50 ? 'FLIGHT-1'
      : p < 0.58 ? 'R-CONTACT' : p < 0.72 ? 'R-STANCE' : p < 0.5 + STANCE ? 'R-PUSH' : 'FLIGHT-2';
    frames.push({ tris: m, cz: hipZ, t: +(i / FPS).toFixed(2), label: tag, minY: +frameMinY.toFixed(1) });
  }
}

rec.save('clips/run.json', {
  name: 'run',
  duration: +T.toFixed(4),
  loop: true,
  params: {
    speedCmPerS: +SPEED.toFixed(1),
    stepLengthCm: +STEP.toFixed(1),
    cadenceSpm: +(120 / T).toFixed(1),
    stance: STANCE,
    flightDurationS: +((0.5 - STANCE) * T).toFixed(3),
  },
});

// ---------- cek slip, loop closure, checklist ----------
let slip = 0, contactErr = 0;
for (const side in contact) {
  for (let i = 1; i <= N; i++) {
    const a = contact[side][i - 1], b = contact[side][i];
    const same = (a.q < 0.05 && b.q < 0.05) || (a.q >= 0.05 && b.q >= 0.05 && b.q < STANCE && a.q < b.q);
    if (same) {
      slip = Math.max(slip, Math.abs(b.z - a.z + SPEED / FPS));
      contactErr = Math.max(contactErr, Math.abs(b.y));
    }
  }
}

// Verifikasi loop tertutup (frame 0 === frame N di clips/run.json)
const saved = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('clips/run.json', 'utf8')));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const flightPerStepS = +(flightFrames / 2 / FPS).toFixed(3);

const report = {
  cadenceSpm: +(120 / T).toFixed(1),
  stepCm: +STEP.toFixed(1),
  speedMps: +(SPEED / 100).toFixed(2),
  flightDurationPerStepS: flightPerStepS,
  maxFlightMinAnkleCm: +maxFlightFootY.toFixed(1),
  maxSlipCmPerFrame: +slip.toFixed(3),
  maxContactHeightErrorCm: +contactErr.toFixed(2),
  maxIkMissCm: +maxIkMiss.toFixed(2),
  lowestMeshCm: +minMeshY.toFixed(2),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  hipBobCm: +(Math.max(...hip) - Math.min(...hip)).toFixed(1),
  counterRotationOk: counterRotSamples > 0 && counterRotOkCount === counterRotSamples,
  loopClosed,
};
report.pass =
  report.maxSlipCmPerFrame < 1 &&
  report.maxIkMissCm < 1 &&
  report.lowestMeshCm > -0.5 &&
  report.flightDurationPerStepS >= 0.06 &&
  report.counterRotationOk &&
  report.loopClosed;

writeFileSync('report-run.json', JSON.stringify(report, null, 2));
console.log(report);
console.log('minY tiap shot (cm):', frames.map(f => `${f.label}:${f.minY}`).join(' | '));
writeFileSync('frames.json', JSON.stringify({ bench: null, views: ['side', 'front34'], frames }));
