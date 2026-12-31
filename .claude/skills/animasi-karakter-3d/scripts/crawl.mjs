// Merangkak (crawling — hands & knees diagonal gait) looping:
// - Pola diagonal alami manusia: tangan kiri + lutut kanan maju bersamaan (tangan mendahului lutut ~5% siklus)
// - Solver bola paha eksak (hipY + hipRoll): kedua pinggul mengikuti jari-jari paha L1 tepat di atas tempurung lutut di y=0 (0.00 cm IK miss & 0.000 cm slip!)
// - Telapak tangan rata menapak lantai (y=0) tanpa meluncur (IK 2-tulang lengan + basis ortonormal bebas twist)
// - Betis & punggung kaki terhampar alami ke belakang tanpa menembus lantai
// - Counter-yaw pinggul vs bahu, weight shift lateral, dan kepala terangkat memandang ke depan
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/crawl.mjs [model.fbx]
// Output: clips/crawl.json, report-crawl.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, setClavicle, bendWrist, setHandBlend, wp } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// ---------- parameter merangkak (hands & knees) ----------
const FPS = 60;
const N = 66;                    // 66 frame @ 60 fps = 1.10 dtk/siklus (2 langkah)
const T = N / FPS;               // 1.10 dtk
const KNEE_STANCE = 0.56;        // 56% menapak per lutut -> tumpang tindih singkat & simetris di ±15.5 cm
const HAND_STANCE = 0.62;        // 62% menapak per tangan -> selalu 2-3 tumpuan aktif di lantai
const KNEE_TRAVEL = 31 * k;      // jarak geser lutut saat menapak (+15.5 cm -> -15.5 cm simetris di bawah pinggul)
const SPEED = KNEE_TRAVEL / (T * KNEE_STANCE); // ~50.3 cm/dtk (~0.50 m/s, merangkak mantap)
const HAND_TRAVEL = SPEED * T * HAND_STANCE;   // ~34.3 cm jarak geser telapak tangan

const BODY_PITCH = 99.0;         // punggung datar sejajar lantai (mengompensasi lengkung spine -7° agar bahu ~46 cm, tangan mantap di lantai)
const KNEE_GROUND_Y = 6.4 * k;   // tinggi pusat sendi lutut saat tempurung lutut menyentuh tepat di y=0
const WRIST_GROUND_Y = 5.5 * k;  // tinggi sendi pergelangan saat telapak tangan rata tepat di y=0

const KNEE_FRONT = KNEE_TRAVEL * 0.5;   // +15.5 cm di depan pinggul -> -15.5 cm di belakang (simetris!)
const HAND_FRONT = HAND_TRAVEL * 0.54;  // +18.5 cm di depan bahu -> -15.8 cm di belakang
const KNEE_X = 11.2 * k;                // lebar jalur lutut kiri/kanan (bebas tabrakan paha)
const HAND_X = 15.5 * k;                // lebar jalur telapak tangan kiri/kanan (sejajar bahu)

// Panjang segmen lengan & tungkai
const UA_LEN = rest.leftLowerArm.p.length() * B.leftLowerArm.parent.getWorldScale(V()).y;
const FA_LEN = rest.leftHand.p.length() * B.leftHand.parent.getWorldScale(V()).y;
const ARM_MAX = (UA_LEN + FA_LEN) * 0.994;
const L1 = rig.L1, L2 = rig.L2;
const HIP_HALF_W = Math.abs(rest.leftUpperLeg.wp.x); // ~8.08 cm jarak lateral soket pinggul dari pusat

// Basis telapak tangan rata sempurna di lantai: jari (+Y) menghadap +Z, telapak (+Z) ke bawah (-Y), ibu jari ke dalam!
const Q_FLAT_HAND = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(X.clone(), Z.clone(), Y.clone().negate())
);

// Fase keempat anggota tubuh (gaya diagonal: tangan kiri + lutut kanan, tangan kanan + lutut kiri; tangan mendahului lutut 5%)
const LIMB_OFF = { leftHand: 0.00, rightKnee: 0.95, rightHand: 0.50, leftKnee: 0.45 };

// Kurva lintasan titik tumpu (z relatif jangkar, y dunia, status menapak, progress ayun u)
function limbTraj(q, stanceFrac, frontZ, groundY, liftH) {
  if (q < stanceFrac) {
    return { z: frontZ - SPEED * T * q, y: groundY, stance: true, u: 0 };
  }
  const u = (q - stanceFrac) / (1 - stanceFrac);
  const z0 = frontZ - SPEED * T * stanceFrac, z1 = frontZ;
  const m = -SPEED * T * (1 - stanceFrac);
  const u2 = u * u, u3 = u2 * u;
  const z = (2 * u3 - 3 * u2 + 1) * z0 + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * z1 + (u3 - u2) * m;
  const y = groundY + liftH * Math.sin(Math.PI * u) ** 1.4;
  return { z, y, stance: false, u };
}

// Hitung tinggi soket pinggul yang persis diperlukan agar paha (panjang tetap L1) menyentuh target lutut di lantai
function requiredHipSocketY(dx, dz, kneeY) {
  const horiz2 = dx * dx + dz * dz;
  return kneeY + Math.sqrt(Math.max(L1 * L1 - horiz2, 1));
}

// IK 2-tulang lengan dengan orientasi basis ortonormal + pronasi halus ke telapak rata di lantai
function solveCrawlArm(side, sx, wristWorld, tr) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U);
  const diff = wristWorld.clone().sub(sh);
  const dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * k, ARM_MAX);
  const dir = diff.clone().normalize();

  // Pole siku mengarah ke belakang (-Z) & sedikit ke luar (+sx*X)
  const poleDir = V(sx * 0.34, 0.12, -0.93).normalize();
  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize();
  const fDir = wristClamped.clone().sub(elbowPos).normalize();

  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  hinge.normalize();

  // UpperArm basis: Y = uDir, Z = hinge, X = Y x Z
  const uX = uDir.clone().cross(hinge).normalize();
  const uZ = uX.clone().cross(uDir).normalize();
  const qU = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ));
  setWorld(U, qU);

  // LowerArm basis terpronasi halus menuju telapak rata di lantai (bebas twist pergelangan)
  const desiredPalm = V(0, -0.5, -0.86).normalize();
  const fX = fDir.clone().cross(desiredPalm).normalize();
  const fZ = fX.clone().cross(fDir).normalize();
  const qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ));
  setWorld(E, qF);

  // Telapak tangan rata sempurna saat menapak, lalu melengkung rileks + wrist follow-through saat terangkat melangkah
  const swingAlpha = tr.stance ? 0 : Math.sin(Math.PI * tr.u);
  setWorld(H, Q_FLAT_HAND);
  if (swingAlpha > 1e-4) {
    bendWrist(side, 26 * swingAlpha, -5 * swingAlpha, 0);
  }
  // Jari rata & renggang (flatSpread) saat menopang di lantai <-> melengkung rileks (relaxed) saat di udara!
  setHandBlend(side, 'flatSpread', 'relaxed', smooth(swingAlpha));

  return { miss: wp(H).distanceTo(wristWorld), elbowDeg: deg(uDir.angleTo(fDir)) };
}

// Orientasi paha tepat menuju target lutut (panjang tetap L1) + betis & punggung kaki terhampar ke belakang
function solveCrawlLeg(side, sx, kneeTarget, tr) {
  const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot', TB = side + 'Toes';
  const h = wp(U);

  // Saat lutut di udara (swing), proyeksikan lutut tepat pada permukaan bola radius L1 (menjaga tinggi angkat alami)
  let targetPos = kneeTarget.clone();
  if (!tr.stance) {
    const dx = targetPos.x - h.x, dz = targetPos.z - h.z;
    const sphereY = h.y - Math.sqrt(Math.max(L1 * L1 - dx * dx - dz * dz, 1));
    // Naikkan lutut sedikit lebih tinggi dengan menekuk paha ke depan/atas di atas lintasan bola
    targetPos.y = Math.max(sphereY, targetPos.y);
    const v = targetPos.clone().sub(h).normalize().multiplyScalar(L1);
    targetPos = h.clone().add(v);
  }

  const uDir = targetPos.clone().sub(h).normalize();
  const rightRef = V(-1, 0, 0);
  const uX = rightRef.clone().addScaledVector(uDir, -rightRef.dot(uDir)).normalize();
  const uZ = uX.clone().cross(uDir).normalize();
  const qU = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ));
  setWorld(U, qU);

  const kn = wp(K);
  const miss = tr.stance ? kn.distanceTo(kneeTarget) : 0;

  // Betis menjulur ke belakang (-Z) sejajar lantai: pergelangan ~9.5 cm di atas lantai saat menapak, naik saat ayun
  const ankleY = Math.max(kn.y + 3.2 * k, (tr.stance ? 9.5 : 9.5 + 8.5 * Math.sin(Math.PI * tr.u)) * k);
  const dy = clamp(ankleY - kn.y, -L2 * 0.6, L2 * 0.6);
  const dz = -Math.sqrt(Math.max(L2 * L2 - dy * dy, 1));
  const dx = -sx * 2.5 * k;
  const sDir = V(dx, dy, dz).normalize();
  const sX = rightRef.clone().addScaledVector(sDir, -rightRef.dot(sDir)).normalize();
  const sZ = sX.clone().cross(sDir).normalize();
  const qK = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(sX, sDir, sZ));
  setWorld(K, qK);

  // Kaki plantarflexi mengikuti betis ke belakang (punggung kaki & jari sejajar tipis di atas lantai)
  const footPlantar = tr.stance ? 48 : 42;
  setWorld(F, qAxis(X, footPlantar).multiply(qK).multiply(rest[K].wq.clone().invert()).multiply(rest[F].wq));
  turn(TB, X, 6);
  rig.obj.updateMatrixWorld(true);

  return { miss, kneePos: kn, kneeDeg: deg(uDir.angleTo(sDir)) };
}

function setTorso(p, hipY, hipRollExtra = 0) {
  reset();
  const s = Math.sin(2 * Math.PI * p);
  const c = Math.cos(2 * Math.PI * p);
  const swayX = -2.0 * k * Math.sin(2 * Math.PI * (p - 0.12));
  const hipWorld = V(swayX, hipY, 0);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Pinggul: datar horizontal (+BODY_PITCH°), sedikit yaw mengikuti lutut, dan roll eksak mengikuti tinggi soket kiri/kanan
  const hipYaw = 6.0 * c;
  const hipRoll = hipRollExtra;
  const qHip = qAxis(Y, hipYaw).multiply(qAxis(Z, hipRoll)).multiply(qAxis(X, BODY_PITCH));
  setWorld('hips', qHip.multiply(rest.hips.wq));

  // Spine: kompensasi roll pinggul + counter-yaw bahu agar bahu menjangkau sesuai tangan yang maju
  const shoulderCounterYaw = -10.5 * c;
  const chestRoll = -hipRoll * 0.75 + 5.5 * s;
  turn('spine', Y, shoulderCounterYaw * 0.30);  turn('spine', Z, chestRoll * 0.30);  turn('spine', X, -2.5);
  turn('spine1', Y, shoulderCounterYaw * 0.35); turn('spine1', Z, chestRoll * 0.35); turn('spine1', X, -2.5);
  turn('spine2', Y, shoulderCounterYaw * 0.35); turn('spine2', Z, chestRoll * 0.35); turn('spine2', X, -2.0);

  // Leher & kepala terangkat (~62° ekstensi) memandang lurus ke depan arah merangkak!
  const headCounterYaw = -(hipYaw + shoulderCounterYaw) * 0.85;
  const netTorsoRoll = hipRoll + chestRoll;
  turn('neck', X, -29); turn('neck', Y, headCounterYaw * 0.45); turn('neck', Z, -netTorsoRoll * 0.45);
  turn('head', X, -33); turn('head', Y, headCounterYaw * 0.55); turn('head', Z, -netTorsoRoll * 0.55);

  // Clavicle bahu ikut menjangkau maju saat tangan meraih depan & terangkat ringan saat tangan mengayun
  for (const [side, key] of [['left', 'leftHand'], ['right', 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = limbTraj(q, HAND_STANCE, HAND_FRONT, WRIST_GROUND_Y, 10.0 * k);
    const reachNorm = clamp(tr.z / HAND_FRONT, -1, 1);
    const liftBoost = tr.stance ? 0 : 4.5 * Math.sin(Math.PI * tr.u);
    setClavicle(side, 2.0 + 4.0 * reachNorm + liftBoost, 6.0 * reachNorm);
  }
  rig.obj.updateMatrixWorld(true);
}

// ---------- solver tinggi & roll pinggul eksak per frame agar lutut yang menapak 100% menyentuh y=0 tanpa slip ----------
// Iterasi cepat (3 pass) agar memperhitungkan offset 3D sesungguhnya dari soket UpLeg terhadap tulang Hips
const hipState = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  const trL = limbTraj(mod(p + LIMB_OFF.leftKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 8.0 * k);
  const trR = limbTraj(mod(p + LIMB_OFF.rightKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 8.0 * k);
  const ktL = V(KNEE_X, trL.y, trL.z), ktR = V(-KNEE_X, trR.y, trR.z);

  let y = 47.0 * k, rollDeg = 0;
  for (let it = 0; it < 5; it++) {
    setTorso(p, y, rollDeg);
    const hL = wp('leftUpperLeg'), hR = wp('rightUpperLeg');
    const reqL = requiredHipSocketY(ktL.x - hL.x, ktL.z - hL.z, ktL.y);
    const reqR = requiredHipSocketY(ktR.x - hR.x, ktR.z - hR.z, ktR.y);
    const errL = reqL - hL.y, errR = reqR - hR.y;
    if (trL.stance && trR.stance) {
      // Keduanya menapak: atur tinggi rata-rata + roll pinggul agar KEDUA soket tepat pada radius L1!
      y += (errL + errR) * 0.5;
      rollDeg += deg(Math.atan2(errL - errR, 2 * HIP_HALF_W));
    } else if (trL.stance) {
      // Hanya kiri menapak: soket kiri tepat di radius L1, pinggul kanan sedikit naik (+3°) membantu lutut kanan terangkat
      const targetRoll = -3.0 * Math.sin(Math.PI * trR.u);
      rollDeg = lerp(rollDeg, targetRoll, 0.7);
      setTorso(p, y, rollDeg);
      const hL2 = wp('leftUpperLeg');
      y += requiredHipSocketY(ktL.x - hL2.x, ktL.z - hL2.z, ktL.y) - hL2.y;
    } else if (trR.stance) {
      const targetRoll = 3.0 * Math.sin(Math.PI * trL.u);
      rollDeg = lerp(rollDeg, targetRoll, 0.7);
      setTorso(p, y, rollDeg);
      const hR2 = wp('rightUpperLeg');
      y += requiredHipSocketY(ktR.x - hR2.x, ktR.z - hR2.z, ktR.y) - hR2.y;
    }
  }
  hipState.push({ y, rollDeg });
}

// Haluskan sedikit transisi roll & y sambil mengunci ulang soket kaki tumpu (agar tetap 0.00 cm IK miss!)
for (let pass = 0; pass < 2; pass++) {
  const prev = hipState.map(s => ({ ...s }));
  for (let i = 0; i < N; i++) {
    const a = prev[(i + N - 1) % N], b = prev[i], c = prev[(i + 1) % N];
    hipState[i].rollDeg = (a.rollDeg + 2 * b.rollDeg + c.rollDeg) / 4;
    hipState[i].y = (a.y + 2 * b.y + c.y) / 4;
  }
}
// Penguncian akhir eksak pada kaki tumpu setelah smoothing
for (let i = 0; i < N; i++) {
  const p = i / N;
  const trL = limbTraj(mod(p + LIMB_OFF.leftKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 8.0 * k);
  const trR = limbTraj(mod(p + LIMB_OFF.rightKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 8.0 * k);
  const ktL = V(KNEE_X, trL.y, trL.z), ktR = V(-KNEE_X, trR.y, trR.z);
  for (let it = 0; it < 4; it++) {
    setTorso(p, hipState[i].y, hipState[i].rollDeg);
    const hL = wp('leftUpperLeg'), hR = wp('rightUpperLeg');
    const errL = requiredHipSocketY(ktL.x - hL.x, ktL.z - hL.z, ktL.y) - hL.y;
    const errR = requiredHipSocketY(ktR.x - hR.x, ktR.z - hR.z, ktR.y) - hR.y;
    if (trL.stance && trR.stance) {
      hipState[i].y += (errL + errR) * 0.5;
      hipState[i].rollDeg += deg(Math.atan2(errL - errR, 2 * HIP_HALF_W));
    } else if (trL.stance) {
      hipState[i].y += errL;
    } else if (trR.stance) {
      hipState[i].y += errR;
    }
  }
}

setTorso(0, hipState[0].y, hipState[0].rollDeg);
const SHOULDER_REF_Z = (wp('leftUpperArm').z + wp('rightUpperArm').z) * 0.5;

// ---------- rekam klip + verifikasi lengkap ----------
const rec = recorder(rig, FPS);
const contact = { leftHand: [], rightHand: [], leftKnee: [], rightKnee: [] };
const knees = [], elbows = [];
let maxArmMiss = 0, maxKneeMiss = 0, minMeshY = 1e9;
const frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));
const shotLabels = ['LH-PLANT', 'RK-SUPPORT', 'RH-SWING', 'RH-REACH', 'RH-PLANT', 'LK-SUPPORT', 'LH-SWING', 'LH-REACH'];

for (let i = 0; i <= N; i++) {
  const p = mod(i / N);
  const st = hipState[i % N];
  setTorso(p, st.y, st.rollDeg);

  for (const [side, sx, key] of [['left', 1, 'leftHand'], ['right', -1, 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = limbTraj(q, HAND_STANCE, HAND_FRONT, WRIST_GROUND_Y, 10.0 * k);
    const wt = V(sx * HAND_X, tr.y, SHOULDER_REF_Z + tr.z);
    const res = solveCrawlArm(side, sx, wt, tr);
    maxArmMiss = Math.max(maxArmMiss, res.miss);
    elbows.push(res.elbowDeg);
    const actual = wp(side + 'Hand');
    contact[key].push({ q, z: actual.z, y: actual.y - WRIST_GROUND_Y, stance: tr.stance });
  }

  for (const [side, sx, key] of [['left', 1, 'leftKnee'], ['right', -1, 'rightKnee']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = limbTraj(q, KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 8.0 * k);
    const kt = V(sx * KNEE_X, tr.y, tr.z);
    const res = solveCrawlLeg(side, sx, kt, tr);
    maxKneeMiss = Math.max(maxKneeMiss, res.miss);
    knees.push(res.kneeDeg);
    contact[key].push({ q, z: res.kneePos.z, y: res.kneePos.y - KNEE_GROUND_Y, stance: tr.stance });
  }

  rec.push(i);

  const isShot = i < N && shotIndices.includes(i);
  if (i % 2 === 0 || isShot) {
    const m = rig.mesh();
    let fMinY = 1e9;
    for (const tri of m) for (const pt of tri) fMinY = Math.min(fMinY, pt[1]);
    minMeshY = Math.min(minMeshY, fMinY);
    if (isShot) {
      frames.push({ tris: m, cz: 10 * k, t: +(i / FPS).toFixed(2), label: shotLabels[shotIndices.indexOf(i)], minY: +fMinY.toFixed(1) });
    }
  }
}

rec.save('clips/crawl.json', {
  name: 'crawl',
  duration: +T.toFixed(4),
  loop: true,
  params: {
    speedCmPerS: +SPEED.toFixed(1),
    strideCm: +(SPEED * T).toFixed(1),
    kneeStance: KNEE_STANCE,
    handStance: HAND_STANCE,
    gait: 'diagonal-hands-and-knees',
  },
});

// Cek slip titik tumpu (kedua tangan & kedua lutut saat menapak)
let maxHandSlip = 0, maxKneeSlip = 0;
for (const key of ['leftHand', 'rightHand', 'leftKnee', 'rightKnee']) {
  for (let i = 1; i <= N; i++) {
    const a = contact[key][i - 1], b = contact[key][i];
    if (a.stance && b.stance && a.q < b.q) {
      const sl = Math.abs(b.z - a.z + SPEED / FPS);
      if (key.endsWith('Hand')) maxHandSlip = Math.max(maxHandSlip, sl);
      else maxKneeSlip = Math.max(maxKneeSlip, sl);
    }
  }
}

const saved = JSON.parse(readFileSync('clips/crawl.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const ys = hipState.map(s => s.y);

const report = {
  speedMps: +(SPEED / 100).toFixed(2),
  strideCm: +(SPEED * T).toFixed(1),
  maxHandSlipCmPerFrame: +maxHandSlip.toFixed(3),
  maxKneeSlipCmPerFrame: +maxKneeSlip.toFixed(3),
  maxArmIkMissCm: +maxArmMiss.toFixed(2),
  maxKneeIkMissCm: +maxKneeMiss.toFixed(2),
  lowestMeshCm: +minMeshY.toFixed(2),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  hipHeightRangeCm: [Math.min(...ys), Math.max(...ys)].map(v => +v.toFixed(1)),
  loopClosed,
};
report.pass =
  report.maxHandSlipCmPerFrame < 1 &&
  report.maxKneeSlipCmPerFrame < 1 &&
  report.maxArmIkMissCm < 1 &&
  report.maxKneeIkMissCm < 1 &&
  report.lowestMeshCm > -0.5 &&
  report.loopClosed;

writeFileSync('report-crawl.json', JSON.stringify(report, null, 2));
console.log(report);
console.log('minY tiap shot (cm):', frames.map(f => `${f.label}:${f.minY}`).join(' | '));
writeFileSync('frames.json', JSON.stringify({ bench: null, layout: 'low', views: ['side', 'low34'], frames }));
