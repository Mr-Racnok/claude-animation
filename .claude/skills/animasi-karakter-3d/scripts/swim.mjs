// Berenang gaya bebas (swim) looping — proporsi lengan/tungkai & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/swim.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, setClavicle, bendWrist, setHandBlend, wp, wq, m } = rig;
const { k, cm, unitToCm: uCm, UA_LEN, FA_LEN } = m;
const armS = m.armScale * cm; // skala jangkauan lengan sejati (1.0 pada model.fbx, 0.00828 pada pria-remaja!)
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

const FPS = 60, N = 84, T = N / FPS;
const SPEED = 148 * m.legScale * cm;
const WATER_Y = 0.544 * m.height;
const BODY_Y = WATER_Y - 12 * k;
// Kompensasi otomatis sudut tulang belakang pose rest agar torso selalu telungkup sejajar permukaan air!
const BODY_PITCH = 90.0 + m.spineRestTiltDeg;
const ARM_MAX = (UA_LEN + FA_LEN) * 0.996;

function samplePeriodic(pts, u) {
  const n = pts.length, q = mod(u);
  let i1 = 0;
  for (let i = 0; i < n; i++) {
    const u0 = pts[i].u, u1 = i + 1 < n ? pts[i + 1].u : 1;
    if (q >= u0 && q < u1) { i1 = i; break; }
  }
  const i0 = (i1 - 1 + n) % n, i2 = (i1 + 1) % n, i3 = (i1 + 2) % n;
  const p0 = pts[i0], p1 = pts[i1], p2 = pts[i2], p3 = pts[i3];
  const du1 = (i1 + 1 < n ? p2.u : 1) - p1.u;
  const t = clamp((q - p1.u) / du1, 0, 1), t2 = t * t, t3 = t2 * t;
  const catmull = (v0, v1, v2, v3) => 0.5 * ((2 * v1) + (-v0 + v2) * t + (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 + (-v0 + 3 * v1 - 3 * v2 + v3) * t3);
  return {
    x: catmull(p0.x, p1.x, p2.x, p3.x), y: catmull(p0.y, p1.y, p2.y, p3.y), z: catmull(p0.z, p1.z, p2.z, p3.z),
    px: catmull(p0.px, p1.px, p2.px, p3.px), py: catmull(p0.py, p1.py, p2.py, p3.py), pz: catmull(p0.pz, p1.pz, p2.pz, p3.pz),
    wFlex: catmull(p0.wFlex, p1.wFlex, p2.wFlex, p3.wFlex),
  };
}

// Waypoint pergelangan diskalakan terhadap armS & shoulderHalfW agar 100% terjangkau pada lengan panjang maupun pendek!
const shW = m.shoulderHalfW;
const STROKE_PTS = [
  { u: 0.00, x: Math.max(shW * 0.90, 16 * armS), y: -6 * armS,  z: 46 * armS,  px: 0.65, py: 0.72, pz: 0.10, wFlex: 2 },
  { u: 0.14, x: shW + 6 * armS,                  y: -24 * armS, z: 38 * armS,  px: 0.90, py: 0.35, pz: 0.12, wFlex: 10 },
  { u: 0.31, x: Math.max(shW * 0.92, 16 * armS), y: -44 * armS, z: 4 * armS,   px: 0.96, py: 0.18, pz: 0.00, wFlex: 14 },
  { u: 0.49, x: shW + 5 * armS,                  y: -18 * armS, z: -40 * armS, px: 0.85, py: 0.45, pz: -0.15, wFlex: 6 },
  { u: 0.61, x: shW + 15 * armS,                 y: 5 * armS,   z: -29 * armS, px: 0.68, py: 0.72, pz: -0.10, wFlex: -8 },
  { u: 0.76, x: shW + 21 * armS,                 y: 11 * armS,  z: 6 * armS,   px: 0.65, py: 0.76, pz: 0.00, wFlex: -10 },
  { u: 0.90, x: shW + 8 * armS,                  y: 6 * armS,   z: 40 * armS,  px: 0.65, py: 0.75, pz: 0.10, wFlex: -2 },
];

function solveArmIK(side, sx, wristWorld, poleDir, wristFlexDeg) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U), diff = wristWorld.clone().sub(sh), dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * armS, ARM_MAX);
  const dir = diff.clone().normalize();
  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir));
  if (pole.lengthSq() < 1e-6) pole.set(sx, 1, 0).addScaledVector(dir, -dir.x * sx - dir.y);
  pole.normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize(), fDir = wristClamped.clone().sub(elbowPos).normalize();
  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  hinge.normalize();

  const uX = uDir.clone().cross(hinge).normalize(), uZ = uX.clone().cross(uDir).normalize();
  setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));
  const fX = fDir.clone().cross(hinge).normalize(), fZ = fX.clone().cross(fDir).normalize();
  const qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ));
  setWorld(E, qF); setWorld(H, qF);
  bendWrist(side, wristFlexDeg, 0, 0);
  return { miss: wp(H).distanceTo(wristWorld), elbowPos, wristPos: wp(H), elbowDeg: deg(uDir.angleTo(fDir)) };
}

function breathEnvelope(p) {
  if (p <= 0.08 || p >= 0.44) return 0;
  return p < 0.26 ? smooth((p - 0.08) / 0.18) : 1 - smooth((p - 0.26) / 0.18);
}

function pose(p) {
  reset();
  const rollWave = -Math.sin(2 * Math.PI * p);
  const heave = 1.4 * k * Math.cos(4 * Math.PI * p), swayX = 1.2 * k * Math.sin(2 * Math.PI * p);
  B.hips.position.copy(B.hips.parent.worldToLocal(V(swayX, BODY_Y + heave, 0)));
  rig.obj.updateMatrixWorld(true);

  const hipRoll = 22 * rollWave, spineRoll = 20 * rollWave, hipYaw = -3.0 * rollWave;
  setWorld('hips', qAxis(Z, hipRoll).multiply(qAxis(Y, hipYaw)).multiply(qAxis(X, BODY_PITCH)).multiply(rest.hips.wq));
  turn('spine', Z, spineRoll * 0.30);  turn('spine', X, -1.5);
  turn('spine1', Z, spineRoll * 0.35); turn('spine1', X, -1.0);
  turn('spine2', Z, spineRoll * 0.35); turn('spine2', X, -1.0);

  const breath = breathEnvelope(p), totalTorsoRoll = hipRoll + spineRoll;
  const headCounterRoll = -totalTorsoRoll * (1 - breath) - 32 * breath;
  turn('neck', Z, headCounterRoll * 0.45); turn('neck', X, -4 - 4 * breath);
  turn('head', Z, headCounterRoll * 0.55); turn('head', X, -4 - 4 * breath);
  rig.obj.updateMatrixWorld(true);

  const hipRollAxis = X.clone().applyQuaternion(qAxis(Z, hipRoll));
  const kneeAngles = [], footYs = [];
  for (const [side, sx, kOff] of [['left', 1, 0], ['right', -1, 0.5]]) {
    const phi = 6 * Math.PI * p + kOff * 2 * Math.PI;
    const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot', TB = side + 'Toes';
    turn(U, Y, sx * 2.5);
    turn(U, hipRollAxis, -9 + 10.5 * Math.sin(phi));
    turn(K, hipRollAxis, 13 + 9 * Math.sin(phi - 0.95));
    turn(F, hipRollAxis, 42 + 8 * Math.sin(phi - 1.5));
    turn(TB, hipRollAxis, 5);
    rig.obj.updateMatrixWorld(true);
    const h = wp(U), kn = wp(K), ft = wp(F);
    kneeAngles.push(deg(kn.clone().sub(h).angleTo(ft.clone().sub(kn))));
    footYs.push(ft.y);
  }

  const shoulderMidZ = (wp('leftUpperArm').z + wp('rightUpperArm').z) * 0.5;
  const armResults = {};
  for (const [side, sx, aOff] of [['left', 1, 0], ['right', -1, 0.5]]) {
    const q = mod(p + aOff);
    setClavicle(side, 5 + 8 * Math.cos(2 * Math.PI * q) + 3 * Math.sin(2 * Math.PI * (q - 0.5)), 4 + 6 * Math.cos(2 * Math.PI * (q - 0.08)));
    const sp = samplePeriodic(STROKE_PTS, q);
    const wristTarget = V(sx * sp.x, WATER_Y + sp.y, shoulderMidZ + sp.z);
    armResults[side] = solveArmIK(side, sx, wristTarget, V(sx * sp.px, sp.py, sp.pz).normalize(), sp.wFlex);
    let recovAlpha = 0;
    if (q > 0.52 && q < 0.95) recovAlpha = Math.min(smooth((q - 0.52) / 0.10), smooth((0.95 - q) / 0.10));
    setHandBlend(side, 'paddleCup', 'relaxed', recovAlpha);
  }
  rig.obj.updateMatrixWorld(true);
  return { shoulderRoll: totalTorsoRoll, breath, kneeAngles, footYs, armResults };
}

const rec = recorder(rig, FPS);
let maxArmIkMiss = 0, minWristY = 1e9, maxWristY = -1e9, maxElbowY = -1e9;
let maxRollDeg = 0, maxBreathHeadRoll = 0, minFootY = 1e9, maxFootY = -1e9;
const knees = [], elbows = [], frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));

for (let i = 0; i <= N; i++) {
  const p = mod(i / N), res = pose(p);
  rec.push(i);
  maxRollDeg = Math.max(maxRollDeg, Math.abs(res.shoulderRoll));
  if (res.breath > 0.5) {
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
  if (i < N && shotIndices.includes(i) && !cli.noFrames) {
    const labels = ['L-ENTRY', 'L-CATCH', 'L-PULL/BREATH', 'L-PUSH', 'R-ENTRY', 'R-CATCH', 'R-PULL', 'L-RECOV'];
    frames.push({ tris: rig.mesh(), cz: 15 * k, t: +(i / FPS).toFixed(2), label: labels[shotIndices.indexOf(i)] || '' });
  }
}

const pDec = uCm > 10 ? 4 : 1;
const clipOut = cli.clipPath('swim');
rec.save(clipOut, {
  name: 'swim', duration: +T.toFixed(4), loop: true,
  params: { speedCmPerS: +(SPEED * uCm).toFixed(1), strokeRateCpm: +(60 / T).toFixed(1), kickBeatsPerCycle: 6, shoulderRollDeg: +maxRollDeg.toFixed(1) },
  props: { water: { y: +WATER_Y.toFixed(pDec) } },
  colliders: [], contacts: [],
});

const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model,
  strokeRateCpm: +(60 / T).toFixed(1), speedMps: +(SPEED * uCm / 100).toFixed(2),
  waterYCm: +(WATER_Y * uCm).toFixed(1), shoulderRollDeg: +maxRollDeg.toFixed(1),
  breathTurnDeg: +maxBreathHeadRoll.toFixed(1), maxArmIkMissCm: +(maxArmIkMiss * uCm).toFixed(2),
  wristDepthBelowWaterCm: +((WATER_Y - minWristY) * uCm).toFixed(1),
  wristPeakAboveWaterCm: +((maxWristY - WATER_Y) * uCm).toFixed(1),
  elbowPeakAboveWaterCm: +((maxElbowY - WATER_Y) * uCm).toFixed(1),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  loopClosed,
};
report.pass = report.maxArmIkMissCm < 1.0 && report.wristDepthBelowWaterCm >= 20 && report.elbowPeakAboveWaterCm >= 8 && report.shoulderRollDeg >= 30 && report.breathTurnDeg >= 35 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('swim')), { recursive: true });
writeFileSync(cli.reportPath('swim'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, waterY: +WATER_Y.toFixed(pDec), views: ['side', 'swim34'], frames }));
