// Merangkak (crawl) looping — proporsi paha/lengan/tulang belakang & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/crawl.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, setClavicle, bendWrist, setHandBlend, wp, m } = rig;
const { k, cm, unitToCm: uCm, L1, L2, UA_LEN, FA_LEN, hipHalfW: HIP_HALF_W } = m;
const armS = m.armScale * cm;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

const FPS = 60, N = 66, T = N / FPS;
const KNEE_STANCE = 0.56, HAND_STANCE = 0.62;
const KNEE_TRAVEL = Math.min(0.724 * L1, 0.63 * m.armLen); // serasi dengan panjang paha & lengan aktual!
const SPEED = KNEE_TRAVEL / (T * KNEE_STANCE);
const HAND_TRAVEL = SPEED * T * HAND_STANCE;

// Kompensasi otomatis sudut spine pose rest agar punggung selalu datar horizontal di atas lantai!
const BODY_PITCH = 92.0 - m.spineRestTiltDeg;
const KNEE_GROUND_Y = Math.max(m.kneeThick - 0.8 * cm, 5.8 * cm);
const WRIST_GROUND_Y = Math.max(m.palmThick + 0.3 * cm, 5.2 * cm);

const KNEE_FRONT = KNEE_TRAVEL * 0.5;
const HAND_FRONT = HAND_TRAVEL * 0.54;
const KNEE_X = Math.max(HIP_HALF_W * 1.38, 11.2 * k);
const HAND_X = Math.max(m.shoulderHalfW * 0.84, 15.5 * k);
const HAND_LIFT = Math.max(10.0 * armS, m.handLen * 0.56); // angkat cukup tinggi agar jari panjang tidak menyeret lantai!
const ARM_MAX = (UA_LEN + FA_LEN) * 0.994;

const Q_FLAT_HAND = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(X.clone(), Z.clone(), Y.clone().negate())
);
const LIMB_OFF = { leftHand: 0.00, rightKnee: 0.95, rightHand: 0.50, leftKnee: 0.45 };

function limbTraj(q, stanceFrac, frontZ, groundY, liftH) {
  if (q < stanceFrac) return { z: frontZ - SPEED * T * q, y: groundY, stance: true, u: 0 };
  const u = (q - stanceFrac) / (1 - stanceFrac);
  const z0 = frontZ - SPEED * T * stanceFrac, z1 = frontZ;
  const mSlope = -SPEED * T * (1 - stanceFrac), u2 = u * u, u3 = u2 * u;
  const z = (2 * u3 - 3 * u2 + 1) * z0 + (u3 - 2 * u2 + u) * mSlope + (-2 * u3 + 3 * u2) * z1 + (u3 - u2) * mSlope;
  return { z, y: groundY + liftH * Math.sin(Math.PI * u) ** 1.4, stance: false, u };
}

const MIN_L1_SQ = (0.08 * L1) ** 2, MIN_L2_SQ = (0.08 * L2) ** 2;
function requiredHipSocketY(dx, dz, kneeY) {
  return kneeY + Math.sqrt(Math.max(L1 * L1 - (dx * dx + dz * dz), MIN_L1_SQ));
}

function solveCrawlArm(side, sx, wristWorld, tr) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U), diff = wristWorld.clone().sub(sh), dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * armS, ARM_MAX);
  const dir = diff.clone().normalize();
  const poleDir = V(sx * 0.34, 0.12, -0.93).normalize();
  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize(), fDir = wristClamped.clone().sub(elbowPos).normalize();
  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  hinge.normalize();

  const uX = uDir.clone().cross(hinge).normalize(), uZ = uX.clone().cross(uDir).normalize();
  setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));

  const desiredPalm = V(0, -0.5, -0.86).normalize();
  const fX = fDir.clone().cross(desiredPalm).normalize(), fZ = fX.clone().cross(fDir).normalize();
  setWorld(E, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ)));

  const swingAlpha = tr.stance ? 0 : Math.sin(Math.PI * tr.u);
  setWorld(H, Q_FLAT_HAND);
  if (swingAlpha > 1e-4) bendWrist(side, 12 * swingAlpha, -5 * swingAlpha, 0);
  setHandBlend(side, 'flatSpread', 'relaxed', smooth(swingAlpha));
  return { miss: wp(H).distanceTo(wristWorld), elbowDeg: deg(uDir.angleTo(fDir)) };
}

function solveCrawlLeg(side, sx, kneeTarget, tr) {
  const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot', TB = side + 'Toes';
  const h = wp(U);
  let targetPos = kneeTarget.clone();
  if (!tr.stance) {
    const dx = targetPos.x - h.x, dz = targetPos.z - h.z;
    const sphereY = h.y - Math.sqrt(Math.max(L1 * L1 - dx * dx - dz * dz, MIN_L1_SQ));
    targetPos.y = Math.max(sphereY, targetPos.y);
    targetPos = h.clone().add(targetPos.sub(h).normalize().multiplyScalar(L1));
  }
  const uDir = targetPos.clone().sub(h).normalize();
  const rightRef = V(-1, 0, 0);
  const uX = rightRef.clone().addScaledVector(uDir, -rightRef.dot(uDir)).normalize();
  const uZ = uX.clone().cross(uDir).normalize();
  setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));

  const kn = wp(K), miss = tr.stance ? kn.distanceTo(kneeTarget) : 0;
  // Tinggi pergelangan kaki belakang memperhitungkan panjang ujung jari (toeTipFwd) agar punggung kaki tidak menembus lantai!
  const footFloorClear = Math.max(10.5 * cm, m.toeTipFwd * 0.62);
  const ankleMinY = Math.max(kn.y + 3.2 * cm, tr.stance ? footFloorClear : footFloorClear + 8.5 * cm * Math.sin(Math.PI * tr.u));
  const dy = clamp(ankleMinY - kn.y, -L2 * 0.6, L2 * 0.6);
  const dz = -Math.sqrt(Math.max(L2 * L2 - dy * dy, MIN_L2_SQ));
  const sDir = V(-sx * 2.5 * cm, dy, dz).normalize();
  const sX = rightRef.clone().addScaledVector(sDir, -rightRef.dot(sDir)).normalize();
  const sZ = sX.clone().cross(sDir).normalize();
  const qK = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(sX, sDir, sZ));
  setWorld(K, qK);

  const footPlantar = tr.stance ? 48 : 42;
  setWorld(F, qAxis(X, footPlantar).multiply(qK).multiply(rest[K].wq.clone().invert()).multiply(rest[F].wq));
  turn(TB, X, 6);
  rig.obj.updateMatrixWorld(true);
  return { miss, kneePos: kn, kneeDeg: deg(uDir.angleTo(sDir)) };
}

function setTorso(p, hipY, hipRollExtra = 0) {
  reset();
  const s = Math.sin(2 * Math.PI * p), c = Math.cos(2 * Math.PI * p);
  B.hips.position.copy(B.hips.parent.worldToLocal(V(-0.24 * HIP_HALF_W * Math.sin(2 * Math.PI * (p - 0.12)), hipY, 0)));
  rig.obj.updateMatrixWorld(true);

  const hipYaw = 6.0 * c, hipRoll = hipRollExtra;
  setWorld('hips', qAxis(Y, hipYaw).multiply(qAxis(Z, hipRoll)).multiply(qAxis(X, BODY_PITCH)).multiply(rest.hips.wq));

  const shoulderCounterYaw = -10.5 * c, chestRoll = -hipRoll * 0.75 + 5.5 * s;
  turn('spine', Y, shoulderCounterYaw * 0.30);  turn('spine', Z, chestRoll * 0.30);  turn('spine', X, -2.5);
  turn('spine1', Y, shoulderCounterYaw * 0.35); turn('spine1', Z, chestRoll * 0.35); turn('spine1', X, -2.5);
  turn('spine2', Y, shoulderCounterYaw * 0.35); turn('spine2', Z, chestRoll * 0.35); turn('spine2', X, -2.0);

  const headCounterYaw = -(hipYaw + shoulderCounterYaw) * 0.85, netTorsoRoll = hipRoll + chestRoll;
  turn('neck', X, -29); turn('neck', Y, headCounterYaw * 0.45); turn('neck', Z, -netTorsoRoll * 0.45);
  turn('head', X, -33); turn('head', Y, headCounterYaw * 0.55); turn('head', Z, -netTorsoRoll * 0.55);

  for (const [side, key] of [['left', 'leftHand'], ['right', 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = limbTraj(q, HAND_STANCE, HAND_FRONT, WRIST_GROUND_Y, HAND_LIFT);
    const reachNorm = clamp(tr.z / Math.max(HAND_FRONT, 1e-4), -1, 1);
    setClavicle(side, 2.0 + 4.0 * reachNorm + (tr.stance ? 0 : 4.5 * Math.sin(Math.PI * tr.u)), 6.0 * reachNorm);
  }
  rig.obj.updateMatrixWorld(true);
}

const hipState = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  const trL = limbTraj(mod(p + LIMB_OFF.leftKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 0.19 * L1);
  const trR = limbTraj(mod(p + LIMB_OFF.rightKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 0.19 * L1);
  const ktL = V(KNEE_X, trL.y, trL.z), ktR = V(-KNEE_X, trR.y, trR.z);
  let y = L1 + KNEE_GROUND_Y, rollDeg = 0;
  for (let it = 0; it < 5; it++) {
    setTorso(p, y, rollDeg);
    const hL = wp('leftUpperLeg'), hR = wp('rightUpperLeg');
    const errL = requiredHipSocketY(ktL.x - hL.x, ktL.z - hL.z, ktL.y) - hL.y;
    const errR = requiredHipSocketY(ktR.x - hR.x, ktR.z - hR.z, ktR.y) - hR.y;
    if (trL.stance && trR.stance) { y += (errL + errR) * 0.5; rollDeg += deg(Math.atan2(errL - errR, 2 * HIP_HALF_W)); }
    else if (trL.stance) { rollDeg = lerp(rollDeg, -3.0 * Math.sin(Math.PI * trR.u), 0.7); setTorso(p, y, rollDeg); const hL2 = wp('leftUpperLeg'); y += requiredHipSocketY(ktL.x - hL2.x, ktL.z - hL2.z, ktL.y) - hL2.y; }
    else if (trR.stance) { rollDeg = lerp(rollDeg, 3.0 * Math.sin(Math.PI * trL.u), 0.7); setTorso(p, y, rollDeg); const hR2 = wp('rightUpperLeg'); y += requiredHipSocketY(ktR.x - hR2.x, ktR.z - hR2.z, ktR.y) - hR2.y; }
  }
  hipState.push({ y, rollDeg });
}
for (let pass = 0; pass < 2; pass++) {
  const prev = hipState.map(s => ({ ...s }));
  for (let i = 0; i < N; i++) {
    const a = prev[(i + N - 1) % N], b = prev[i], c = prev[(i + 1) % N];
    hipState[i].rollDeg = (a.rollDeg + 2 * b.rollDeg + c.rollDeg) / 4;
    hipState[i].y = (a.y + 2 * b.y + c.y) / 4;
  }
}
for (let i = 0; i < N; i++) {
  const p = i / N;
  const trL = limbTraj(mod(p + LIMB_OFF.leftKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 0.19 * L1);
  const trR = limbTraj(mod(p + LIMB_OFF.rightKnee), KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 0.19 * L1);
  const ktL = V(KNEE_X, trL.y, trL.z), ktR = V(-KNEE_X, trR.y, trR.z);
  for (let it = 0; it < 4; it++) {
    setTorso(p, hipState[i].y, hipState[i].rollDeg);
    const hL = wp('leftUpperLeg'), hR = wp('rightUpperLeg');
    const errL = requiredHipSocketY(ktL.x - hL.x, ktL.z - hL.z, ktL.y) - hL.y;
    const errR = requiredHipSocketY(ktR.x - hR.x, ktR.z - hR.z, ktR.y) - hR.y;
    if (trL.stance && trR.stance) { hipState[i].y += (errL + errR) * 0.5; hipState[i].rollDeg += deg(Math.atan2(errL - errR, 2 * HIP_HALF_W)); }
    else if (trL.stance) hipState[i].y += errL;
    else if (trR.stance) hipState[i].y += errR;
  }
}

setTorso(0, hipState[0].y, hipState[0].rollDeg);
const SHOULDER_REF_Z = (wp('leftUpperArm').z + wp('rightUpperArm').z) * 0.5;

const rec = recorder(rig, FPS);
const contact = { leftHand: [], rightHand: [], leftKnee: [], rightKnee: [] };
const knees = [], elbows = [], frames = [];
let maxArmMiss = 0, maxKneeMiss = 0, minMeshY = 1e9;
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));
const shotLabels = ['LH-PLANT', 'RK-SUPPORT', 'RH-SWING', 'RH-REACH', 'RH-PLANT', 'LK-SUPPORT', 'LH-SWING', 'LH-REACH'];

for (let i = 0; i <= N; i++) {
  const p = mod(i / N), st = hipState[i % N];
  setTorso(p, st.y, st.rollDeg);

  for (const [side, sx, key] of [['left', 1, 'leftHand'], ['right', -1, 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = limbTraj(q, HAND_STANCE, HAND_FRONT, WRIST_GROUND_Y, HAND_LIFT);
    const res = solveCrawlArm(side, sx, V(sx * HAND_X, tr.y, SHOULDER_REF_Z + tr.z), tr);
    maxArmMiss = Math.max(maxArmMiss, res.miss); elbows.push(res.elbowDeg);
    const actual = wp(side + 'Hand');
    contact[key].push({ q, z: actual.z, y: actual.y - WRIST_GROUND_Y, stance: tr.stance });
  }
  for (const [side, sx, key] of [['left', 1, 'leftKnee'], ['right', -1, 'rightKnee']]) {
    const q = mod(p + LIMB_OFF[key]);
    const tr = limbTraj(q, KNEE_STANCE, KNEE_FRONT, KNEE_GROUND_Y, 0.19 * L1);
    const res = solveCrawlLeg(side, sx, V(sx * KNEE_X, tr.y, tr.z), tr);
    maxKneeMiss = Math.max(maxKneeMiss, res.miss); knees.push(res.kneeDeg);
    contact[key].push({ q, z: res.kneePos.z, y: res.kneePos.y - KNEE_GROUND_Y, stance: tr.stance });
  }
  rec.push(i);

  const isShot = i < N && shotIndices.includes(i);
  if (i % 2 === 0 || isShot) {
    const fMinY = rig.minMeshY();
    minMeshY = Math.min(minMeshY, fMinY);
    if (isShot && !cli.noFrames) {
      frames.push({ tris: rig.mesh(), cz: 0.055 * rig.height, t: +(i / FPS).toFixed(2), label: shotLabels[shotIndices.indexOf(i)], minY: +(fMinY * uCm).toFixed(1) });
    }
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
const contacts = [
  { parts: ['leftHand', 'rightHand', 'leftThigh', 'rightThigh', 'leftShin', 'rightShin', 'leftFoot', 'rightFoot'], collider: 'floor', t0: 0, t1: +T.toFixed(4) },
];
const clipOut = cli.clipPath('crawl');
rec.save(clipOut, {
  name: 'crawl', duration: +T.toFixed(4), loop: true,
  params: { speedCmPerS: +(SPEED * uCm).toFixed(1), strideCm: +(SPEED * T * uCm).toFixed(1), kneeStance: KNEE_STANCE, handStance: HAND_STANCE, gait: 'diagonal-hands-and-knees' },
  colliders, contacts,
});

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
const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const ys = hipState.map(s => s.y * uCm);
const report = {
  model: cli.model,
  speedMps: +(SPEED * uCm / 100).toFixed(2), strideCm: +(SPEED * T * uCm).toFixed(1),
  maxHandSlipCmPerFrame: +(maxHandSlip * uCm).toFixed(3), maxKneeSlipCmPerFrame: +(maxKneeSlip * uCm).toFixed(3),
  maxArmIkMissCm: +(maxArmMiss * uCm).toFixed(2), maxKneeIkMissCm: +(maxKneeMiss * uCm).toFixed(2),
  lowestMeshCm: +(minMeshY * uCm).toFixed(2),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  hipHeightRangeCm: [Math.min(...ys), Math.max(...ys)].map(v => +v.toFixed(1)),
  loopClosed,
};
report.pass = report.maxHandSlipCmPerFrame < 1 && report.maxKneeSlipCmPerFrame < 1 && report.maxArmIkMissCm < 1 && report.maxKneeIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('crawl')), { recursive: true });
writeFileSync(cli.reportPath('crawl'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, layout: 'low', views: ['side', 'low34'], frames }));
