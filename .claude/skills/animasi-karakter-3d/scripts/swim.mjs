// Berenang gaya bebas (freestyle / front crawl) looping:
// - Posisi tubuh telungkup sejajar permukaan air (waterY) menghadap +Z
// - Body roll sumbu panjang (+Z) sinkron dengan fase recovery & pull
// - IK 2-tulang lengan dengan orientasi basis ortonormal (zero twist): entry -> catch (EVF) -> pull -> push -> high-elbow aerial recovery
// - Tendangan flutter 6-beat dengan gelombang fase pinggul -> lutut -> pergelangan kaki plantarflexi (ujung jari lurus)
// - Putaran kepala napas (breathing turn) ke kanan sekali per siklus sambil menjaga stabilitas kepala di fase lain
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/swim.mjs [model.fbx]
// Output: clips/swim.json, report-swim.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, setClavicle, bendWrist, setHandBlend, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// ---------- parameter berenang gaya bebas ----------
const FPS = 60;
const N = 84;                  // 84 frame @ 60 fps = 1.40 dtk/siklus (42.9 siklus/menit), habis dibagi 3 untuk 6-beat kick
const T = N / FPS;             // 1.40 dtk
const SPEED = 148 * k;         // cm/dtk (~1.48 m/s gaya bebas atletis)
const WATER_Y = 96 * k;        // tinggi permukaan air (pas di tengah kamera viewer.html)
const BODY_Y = WATER_Y - 12 * k; // pinggul terendam nyaman di bawah permukaan air
const BODY_PITCH = 83.0;       // derajat dari vertikal (+83° = kepala/punggung atas di permukaan, kaki terendam siap menendang)

// Panjang segmen lengan untuk IK 2-tulang
const UA_LEN = rest.leftLowerArm.p.length() * B.leftLowerArm.parent.getWorldScale(V()).y;
const FA_LEN = rest.leftHand.p.length() * B.leftHand.parent.getWorldScale(V()).y;
const ARM_MAX = (UA_LEN + FA_LEN) * 0.996;

// Spline Catmull-Rom periodik (mulus C1 & otomatis tertutup di u=0/1)
function samplePeriodic(pts, u) {
  const n = pts.length;
  const q = mod(u);
  let i1 = 0;
  for (let i = 0; i < n; i++) {
    const u0 = pts[i].u;
    const u1 = i + 1 < n ? pts[i + 1].u : 1;
    if (q >= u0 && q < u1) { i1 = i; break; }
  }
  const i0 = (i1 - 1 + n) % n, i2 = (i1 + 1) % n, i3 = (i1 + 2) % n;
  const p0 = pts[i0], p1 = pts[i1], p2 = pts[i2], p3 = pts[i3];
  const du1 = (i1 + 1 < n ? p2.u : 1) - p1.u;
  const t = clamp((q - p1.u) / du1, 0, 1);
  const t2 = t * t, t3 = t2 * t;
  const catmull = (v0, v1, v2, v3) =>
    0.5 * ((2 * v1) + (-v0 + v2) * t + (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 + (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
  return {
    x: catmull(p0.x, p1.x, p2.x, p3.x),
    y: catmull(p0.y, p1.y, p2.y, p3.y),
    z: catmull(p0.z, p1.z, p2.z, p3.z),
    px: catmull(p0.px, p1.px, p2.px, p3.px),
    py: catmull(p0.py, p1.py, p2.py, p3.py),
    pz: catmull(p0.pz, p1.pz, p2.pz, p3.pz),
    wFlex: catmull(p0.wFlex, p1.wFlex, p2.wFlex, p3.wFlex),
  };
}

// Waypoint pergelangan tangan (koordinat sisi KIRI, sx = +1; sisi kanan dicerminkan pada sumbu X)
// y relatif terhadap WATER_Y, z relatif terhadap pusat bahu (shoulderZ)
// Rentang jarak bahu-pergelangan dijaga 34..48 cm agar siku melengkung atletis (~15° saat glide, ~65°-85° saat pull & recovery)
const STROKE_PTS = [
  // u=0.00: Entry & Glide — lengan terjulur panjang & streamlined lurus ke depan sedikit di bawah permukaan
  { u: 0.00, x: 16 * k, y: -6 * k,  z: 46 * k,  px: 0.65, py: 0.72, pz: 0.10, wFlex: 2 },
  // u=0.14: Catch (EVF) — tangan mulai menekan ke bawah dengan siku tinggi & lebar di luar bahu
  { u: 0.14, x: 24 * k, y: -24 * k, z: 38 * k,  px: 0.90, py: 0.35, pz: 0.12, wFlex: 10 },
  // u=0.31: Mid-Pull — tarikan bertenaga di bawah dada (siku ~75°-85° ke samping, bebas tabrak tubuh)
  { u: 0.31, x: 16 * k, y: -44 * k, z: 4 * k,   px: 0.96, py: 0.18, pz: 0.00, wFlex: 14 },
  // u=0.49: Finish / Push — dorongan penuh lurus ke belakang melewati paha sebelum keluar air
  { u: 0.49, x: 23 * k, y: -18 * k, z: -40 * k, px: 0.85, py: 0.45, pz: -0.15, wFlex: 6 },
  // u=0.61: Exit — siku terangkat memimpin tangan keluar dari air di belakang pinggul
  { u: 0.61, x: 34 * k, y: 5 * k,   z: -29 * k, px: 0.68, py: 0.72, pz: -0.10, wFlex: -8 },
  // u=0.76: Mid Aerial Recovery — lengan mengayun lebar & rileks di atas air dengan high-elbow alami (tidak runcing)
  { u: 0.76, x: 40 * k, y: 11 * k,  z: 6 * k,   px: 0.65, py: 0.76, pz: 0.00, wFlex: -10 },
  // u=0.90: Pre-Entry Reach — tangan menjangkau panjang ke depan di atas air siap menusuk masuk
  { u: 0.90, x: 26 * k, y: 6 * k,   z: 40 * k,  px: 0.65, py: 0.75, pz: 0.10, wFlex: -2 },
];

// IK 2-tulang lengan dengan basis ortonormal eksplisit (sumbu Y = arah tulang, sumbu Z = engsel siku/telapak)
function solveArmIK(side, sx, wristWorld, poleDir, wristFlexDeg) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U);
  const diff = wristWorld.clone().sub(sh);
  const dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * k, ARM_MAX);
  const dir = diff.clone().normalize();

  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir));
  if (pole.lengthSq() < 1e-6) pole.set(sx, 1, 0).addScaledVector(dir, -dir.x * sx - dir.y);
  pole.normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize();
  const fDir = wristClamped.clone().sub(elbowPos).normalize();

  // Sumbu engsel siku (hinge = +Z lokal lengan pada Mixamo): sx * (uDir x fDir)
  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) {
    // Saat lengan hampir lurus (entry/glide), turunkan hinge dari pole agar kontinyu tanpa flip
    hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  }
  hinge.normalize();

  // Basis ortonormal UpperArm: Y = uDir, Z = hinge, X = Y x Z
  const uX = uDir.clone().cross(hinge).normalize();
  const uZ = uX.clone().cross(uDir).normalize();
  const qU = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ));
  setWorld(U, qU);

  // Basis ortonormal LowerArm: Y = fDir, Z = hinge, X = Y x Z
  const fX = fDir.clone().cross(hinge).normalize();
  const fZ = fX.clone().cross(fDir).normalize();
  const qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ));
  setWorld(E, qF);

  // Tangan sejajar lengan bawah + fleksi pergelangan alami (cupping saat tarikan bawah air, rileks saat recovery di udara)
  setWorld(H, qF);
  bendWrist(side, wristFlexDeg, 0, 0);

  return { miss: wp(H).distanceTo(wristWorld), elbowPos, wristPos: wp(H), elbowDeg: deg(uDir.angleTo(fDir)) };
}

// Fase napas (breathing turn) ke kanan saat bahu kanan terangkat di p ≈ 0.25
function breathEnvelope(p) {
  // Smooth bell curve di p ∈ [0.08, 0.44], puncak di p = 0.26
  const start = 0.08, peak = 0.26, end = 0.44;
  if (p <= start || p >= end) return 0;
  if (p < peak) return smooth((p - start) / (peak - start));
  return 1 - smooth((p - peak) / (end - peak));
}

function pose(p) {
  reset();
  // Gelombang body roll: -1 di p=0.25 (bahu KANAN naik, kiri pull), +1 di p=0.75 (bahu KIRI naik, kanan pull)
  const rollWave = -Math.sin(2 * Math.PI * p);
  const heave = 1.4 * k * Math.cos(4 * Math.PI * p);        // ayunan vertikal halus mengikuti dorongan
  const swayX = 1.2 * k * Math.sin(2 * Math.PI * p);        // geser lateral halus menjaga keseimbangan

  // Posisikan pinggul telungkup di bawah garis air
  const hipWorld = V(swayX, BODY_Y + heave, 0);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Orientasi dasar pinggul: telungkup (+BODY_PITCH° sekitar +X) + hip roll (±22° sekitar +Z) + sedikit hip yaw
  const hipRoll = 22 * rollWave;
  const spineRoll = 20 * rollWave; // total bahu roll = ±42° (decoupling pinggul-bahu realistis!)
  const hipYaw = -3.0 * rollWave;  // goyangan pinggul kecil yang teredam

  const qProne = qAxis(Z, hipRoll).multiply(qAxis(Y, hipYaw)).multiply(qAxis(X, BODY_PITCH));
  setWorld('hips', qProne.multiply(rest.hips.wq));

  // Spine lurus streamlined dengan sedikit ekstensi dada + tambahan shoulder roll
  turn('spine', Z, spineRoll * 0.30);  turn('spine', X, -1.5);
  turn('spine1', Z, spineRoll * 0.35); turn('spine1', X, -1.0);
  turn('spine2', Z, spineRoll * 0.35); turn('spine2', X, -1.0);

  // Kepala: posisi streamlined (pandangan ke bawah-depan), lalu memutar jelas ke kanan saat p ≈ 0.25 untuk napas
  const breath = breathEnvelope(p);
  const totalTorsoRoll = hipRoll + spineRoll;
  const headCounterRoll = -totalTorsoRoll * (1 - breath) - 32 * breath; // saat napas: total roll kepala ≈ -74° menghadap kanan
  turn('neck', Z, headCounterRoll * 0.45); turn('neck', X, -4 - 4 * breath);
  turn('head', Z, headCounterRoll * 0.55); turn('head', X, -4 - 4 * breath);

  rig.obj.updateMatrixWorld(true);

  // ---------- 6-beat flutter kick (3 siklus tendangan per 1 siklus lengan, tepat di permukaan air) ----------
  const hipRollAxis = X.clone().applyQuaternion(qAxis(Z, hipRoll));
  const kneeAngles = [], footYs = [];
  for (const [side, sx, kOff] of [['left', 1, 0], ['right', -1, 0.5]]) {
    const phi = 6 * Math.PI * p + kOff * 2 * Math.PI; // 3 siklus penuh per p ∈ [0, 1)
    // Bias -9° menenggelamkan tungkai sedikit di bawah permukaan sehingga tumit hanya menyentuh/memecah garis air
    const hipKick = -9 + 10.5 * Math.sin(phi);        // -19.5° (downbeat dalam) s/d +1.5° (upbeat di permukaan)
    const kneeFlex = 13 + 9 * Math.sin(phi - 0.95);   // 4° (cambuk lurus di akhir downbeat) s/d 22° (tekuk halus awal downbeat)
    const anklePlantar = 42 + 8 * Math.sin(phi - 1.5); // 34°–50° ujung kaki lurus fleksibel seperti sirip tanpa over-curl

    const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot', T_BONE = side + 'Toes';
    // Mulai dari posisi lurus sejajar pinggul, rapatkan sedikit ke garis tengah (adduksi 4°)
    turn(U, Y, sx * 3.5);
    turn(U, hipRollAxis, hipKick);
    turn(K, hipRollAxis, kneeFlex);
    turn(F, hipRollAxis, anklePlantar);
    turn(T_BONE, hipRollAxis, 5);
    rig.obj.updateMatrixWorld(true);

    const h = wp(U), kn = wp(K), ft = wp(F);
    kneeAngles.push(deg(kn.clone().sub(h).angleTo(ft.clone().sub(kn))));
    footYs.push(ft.y);
  }

  // ---------- Lengan gaya bebas (clavicle reach + IK 2-tulang + jari paddleCup bawah air <-> relaxed atas air) ----------
  const shoulderMidZ = (wp('leftUpperArm').z + wp('rightUpperArm').z) * 0.5;
  const armResults = {};
  for (const [side, sx, aOff] of [['left', 1, 0], ['right', -1, 0.5]]) {
    const q = mod(p + aOff);
    // Gerak clavicle bahu: memanjang ke arah kepala (+elev) saat entry/glide (q≈0), mundur saat push (q≈0.5), terangkat saat recovery (q≈0.75)
    const clavElev = 5 + 8 * Math.cos(2 * Math.PI * q) + 3 * Math.sin(2 * Math.PI * (q - 0.5));
    const clavProtract = 4 + 6 * Math.cos(2 * Math.PI * (q - 0.08));
    setClavicle(side, clavElev, clavProtract);

    const sp = samplePeriodic(STROKE_PTS, q);
    const wristTarget = V(sx * sp.x, WATER_Y + sp.y, shoulderMidZ + sp.z);
    const poleDir = V(sx * sp.px, sp.py, sp.pz).normalize();
    armResults[side] = solveArmIK(side, sx, wristTarget, poleDir, sp.wFlex);

    // Blending jari dinamis: paddleCup rapat di bawah air (q ∈ [0, 0.54]) <-> relaxed di atas air (q ∈ [0.58, 0.92])
    let recovAlpha = 0;
    if (q > 0.52 && q < 0.95) {
      const inEdge = smooth((q - 0.52) / 0.10);
      const outEdge = smooth((0.95 - q) / 0.10);
      recovAlpha = Math.min(inEdge, outEdge);
    }
    setHandBlend(side, 'paddleCup', 'relaxed', recovAlpha);
  }
  rig.obj.updateMatrixWorld(true);

  return { hipRoll, shoulderRoll: totalTorsoRoll, breath, kneeAngles, footYs, armResults };
}

// ---------- rekam klip + verifikasi biomekanik ----------
const rec = recorder(rig, FPS);
let maxArmIkMiss = 0, minWristY = 1e9, maxWristY = -1e9, maxElbowY = -1e9;
let maxRollDeg = 0, maxBreathHeadRoll = 0, minFootY = 1e9, maxFootY = -1e9;
const knees = [], elbows = [];
const frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));

for (let i = 0; i <= N; i++) {
  const p = mod(i / N);
  const res = pose(p);
  rec.push(i);

  maxRollDeg = Math.max(maxRollDeg, Math.abs(res.shoulderRoll));
  if (res.breath > 0.5) {
    // Cek sudut normal wajah terhadap horizontal (menghadap samping saat napas)
    const faceDir = Z.clone().applyQuaternion(wq('head').multiply(rest.head.wq.clone().invert()));
    maxBreathHeadRoll = Math.max(maxBreathHeadRoll, Math.abs(deg(Math.atan2(-faceDir.x, -faceDir.y))));
  }
  knees.push(...res.kneeAngles);
  for (const fy of res.footYs) { minFootY = Math.min(minFootY, fy); maxFootY = Math.max(maxFootY, fy); }
  for (const side of ['left', 'right']) {
    const ar = res.armResults[side];
    maxArmIkMiss = Math.max(maxArmIkMiss, ar.miss);
    minWristY = Math.min(minWristY, ar.wristPos.y);
    maxWristY = Math.max(maxWristY, ar.wristPos.y);
    maxElbowY = Math.max(maxElbowY, ar.elbowPos.y);
    elbows.push(ar.elbowDeg);
  }

  if (i < N && shotIndices.includes(i)) {
    const m = rig.mesh();
    const labels = ['L-ENTRY', 'L-CATCH', 'L-PULL/BREATH', 'L-PUSH', 'R-ENTRY', 'R-CATCH', 'R-PULL', 'L-RECOV'];
    const label = labels[shotIndices.indexOf(i)] || '';
    frames.push({ tris: m, cz: 15 * k, t: +(i / FPS).toFixed(2), label });
  }
}

rec.save('clips/swim.json', {
  name: 'swim',
  duration: +T.toFixed(4),
  loop: true,
  params: {
    speedCmPerS: +SPEED.toFixed(1),
    strokeRateCpm: +(60 / T).toFixed(1),
    kickBeatsPerCycle: 6,
    shoulderRollDeg: +maxRollDeg.toFixed(1),
  },
  props: {
    water: { y: +WATER_Y.toFixed(1) },
  },
});

const saved = JSON.parse(readFileSync('clips/swim.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());

const report = {
  strokeRateCpm: +(60 / T).toFixed(1),
  speedMps: +(SPEED / 100).toFixed(2),
  waterYCm: +WATER_Y.toFixed(1),
  shoulderRollDeg: +maxRollDeg.toFixed(1),
  breathTurnDeg: +maxBreathHeadRoll.toFixed(1),
  maxArmIkMissCm: +maxArmIkMiss.toFixed(2),
  wristDepthBelowWaterCm: +(WATER_Y - minWristY).toFixed(1),
  wristPeakAboveWaterCm: +(maxWristY - WATER_Y).toFixed(1),
  elbowPeakAboveWaterCm: +(maxElbowY - WATER_Y).toFixed(1),
  kickAnkleRangeRelWaterCm: [+(minFootY - WATER_Y).toFixed(1), +(maxFootY - WATER_Y).toFixed(1)],
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  loopClosed,
};
report.pass =
  report.maxArmIkMissCm < 1.0 &&
  report.wristDepthBelowWaterCm >= 25 &&
  report.elbowPeakAboveWaterCm >= 12 &&
  report.shoulderRollDeg >= 30 &&
  report.breathTurnDeg >= 35 &&
  report.loopClosed;

writeFileSync('report-swim.json', JSON.stringify(report, null, 2));
console.log(report);
writeFileSync('frames.json', JSON.stringify({ bench: null, waterY: +WATER_Y.toFixed(1), views: ['side', 'swim34'], frames }));
