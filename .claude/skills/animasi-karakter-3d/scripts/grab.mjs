// Meraih, memegang, mengangkat, mengamati, dan meletakkan botol di atas meja — proporsi lengan/tangan & satuan otomatis (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/grab.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, setHandBlend, wp, wq, m } = rig;
const { cm, unitToCm: uCm, ankleY, hipZ: hipZRest, hipY, hipHalfW, UA_LEN, FA_LEN, armLen } = m;
const ls = m.legScale * cm, armS = m.armScale * cm;
const pDec = uCm > 10 ? 4 : 2;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

const FPS = 30, T = 5.4, N = Math.round(T * FPS);
const hipYStand = hipY - 0.5 * ls;
const FOOT_X = Math.max(hipHalfW * 1.45, 11.8 * ls);
const FLAT_ANKLE_Y = rig.measureFootClearY(0) + 0.10 * cm;
const ARM_MAX = (UA_LEN + FA_LEN) * 0.992;

// Meja & botol proporsional terhadap tinggi pinggul & jangkauan lengan aktual model!
const TABLE_Y = hipY - 9.8 * ls;
const OBJ_R = 3.2 * armS, OBJ_H = 18 * armS;
const OBJ_REST = V(-m.shoulderHalfW * 0.589, TABLE_Y + OBJ_H * 0.5, hipZRest + 0.674 * armLen);
const tableProp = {
  top: +TABLE_Y.toFixed(pDec),
  z0: +(OBJ_REST.z - 9 * armS).toFixed(pDec),
  z1: +(OBJ_REST.z + 30 * armS).toFixed(pDec),
  half: +(46 * armS).toFixed(pDec),
};

const Q_RIGHT_GRASP = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(Y.clone(), Z.clone(), X.clone())
);
const Q_GRASP_AT_TABLE = qAxis(Y, -10).multiply(Q_RIGHT_GRASP);
// Offset pusat silinder awal, lalu dikalibrasi eksak terhadap kulit tangan kanan ter-skinning agar menempel +0.10 cm (0 tembus, 0 melayang!)
const fingerExtra = Math.max(0, (m.handLen / Math.max(armLen, 1e-4) - 0.45) * 6.0 * cm);
const GRASP_LOCAL = V(0, m.knuckleDist * 0.74, OBJ_R + Math.max(2.6 * armS, m.palmThick * 0.52) + fingerExtra);
let WRIST_AT_OBJ = OBJ_REST.clone().sub(GRASP_LOCAL.clone().applyQuaternion(Q_GRASP_AT_TABLE));
let WRIST_PRE_GRASP = WRIST_AT_OBJ.clone().add(V(-1.6 * armS, 0, -0.6 * armS));
const BOTTLE_GRIP = {
  index: [16, 42, 46], middle: [16, 44, 46], ring: [12, 38, 40], pinky: [6, 28, 30],
  spread: 2.0,
  thumb: { opp: 22, curl1: -18, curl2: 16, curl3: 14, roll: -32 },
};

// Semua titik transisi jatuh tepat pada keyframe 30fps (kelipatan 0.10 dtk = 3 frame)!
const T_REACH_END = 1.30, T_GRASP_DONE = 1.70, T_LIFT_TOP = 2.60, T_HOLD_END = 3.20, T_PLACE = 4.20, T_RELEASE = 4.50;
function evalCurve(t, pts) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
    if (t <= t1) return lerp(v0, v1, smooth((t - t0) / (t1 - t0)));
  }
  return pts[pts.length - 1][1];
}
function evalVec(t, pts) {
  if (t <= pts[0][0]) return pts[0][1].clone();
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
    if (t <= t1) return v0.clone().lerp(v1, smooth((t - t0) / (t1 - t0)));
  }
  return pts[pts.length - 1][1].clone();
}

reset();
setClavicle('right', -1.5, 0);
setArmDirs('right', V(-Math.sin(rad(9.5)), -Math.cos(rad(2)), Math.sin(rad(2))),
  V(-Math.sin(rad(9.5)) * 0.72, -Math.cos(rad(17)), Math.sin(rad(17))), 0);
const WRIST_REST = wp('rightHand').clone();
const WRIST_LIFT = V(-m.shoulderHalfW * 0.83, rest.spine2.wp.y - 7.8 * ls, hipZRest + 0.39 * armLen);

function solveRightGrabArm(wristTarget, graspOrientW, inspectTiltDeg) {
  const sh = wp('rightUpperArm'), diff = wristTarget.clone().sub(sh), dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * armS, ARM_MAX);
  const dir = diff.clone().normalize();
  const poleDir = V(-0.80, -0.48, -0.36).normalize();
  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize(), fDir = wristClamped.clone().sub(elbowPos).normalize();
  let hinge = uDir.clone().cross(fDir).multiplyScalar(-1);
  if (hinge.lengthSq() < 1e-4) hinge = V(1, 0, 0);
  hinge.normalize();
  const uX = uDir.clone().cross(hinge).normalize(), uZ = uX.clone().cross(uDir).normalize();
  setWorld('rightUpperArm', new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));

  const desiredPalm = X.clone().lerp(V(1, 0.15, 0).normalize(), graspOrientW).normalize();
  const fX = fDir.clone().cross(desiredPalm);
  if (fX.lengthSq() < 1e-4) fX.copy(fDir).cross(hinge);
  fX.normalize();
  const fZ = fX.clone().cross(fDir).normalize();
  const qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ));
  setWorld('rightLowerArm', qF);

  const qTilt = qAxis(Z, inspectTiltDeg).multiply(qAxis(Y, -10 * graspOrientW));
  setWorld('rightHand', qF.clone().slerp(qTilt.multiply(Q_RIGHT_GRASP), graspOrientW));
  return { miss: wp('rightHand').distanceTo(wristTarget), elbowDeg: deg(uDir.angleTo(fDir)) };
}

function pose(t, hY) {
  reset();
  const breath = Math.sin(2 * Math.PI * t / 2.7);
  const reachW = evalCurve(t, [[0, 0], [0.40, 0], [T_REACH_END, 1], [T_GRASP_DONE, 1], [T_LIFT_TOP, 0.22], [T_HOLD_END, 0.22], [T_PLACE, 1], [T_RELEASE, 0.92], [T, 0]]);
  const liftW = evalCurve(t, [[0, 0], [T_GRASP_DONE, 0], [T_LIFT_TOP, 1], [T_HOLD_END, 1], [T_PLACE, 0], [T, 0]]);

  B.hips.position.copy(B.hips.parent.worldToLocal(V(rest.hips.wp.x - 2.6 * ls * reachW, hY, hipZRest + 6.5 * ls * reachW)));
  rig.obj.updateMatrixWorld(true);

  const lean = 1.0 + 12.5 * reachW + 1.5 * liftW, torsoYaw = 11.0 * reachW + 3.0 * liftW;
  turn('hips', X, lean * 0.25); turn('hips', Y, torsoYaw * 0.25);
  turn('spine', X, lean * 0.30 - 0.8 * breath); turn('spine', Y, torsoYaw * 0.25);
  turn('spine1', X, lean * 0.25 - 0.6 * breath); turn('spine1', Y, torsoYaw * 0.25);
  turn('spine2', X, lean * 0.20 - 0.5 * breath); turn('spine2', Y, torsoYaw * 0.25);

  setClavicle('left', -1.5 + 0.8 * breath, -3.5 * reachW);
  const lSw = rad(2 - 9 * reachW), lEl = rad(15 + 10 * reachW + 6 * liftW), lOut = rad(10.5 + 3 * reachW);
  setArmDirs('left', V(Math.sin(lOut), -Math.cos(lSw), Math.sin(lSw)), V(Math.sin(lOut) * 0.75, -Math.cos(lSw + lEl), Math.sin(lSw + lEl)), 0);
  bendWrist('left', 5, -7, 0);
  setHandPose('left', 'relaxed', { curlScale: 0.96 + 0.06 * breath });

  setClavicle('right', -1.5 + 4.5 * reachW + 6.5 * liftW, 11.0 * reachW + 4.0 * liftW);

  // Busur bebas tepi meja diukur dari tinggi meja + panjang tangan aktual!
  const clearZ = Math.min(tableProp.z0 - m.handLen * 0.75, WRIST_REST.z + 6 * armS);
  const wristClearTable = V(WRIST_REST.x - 4 * armS, TABLE_Y + Math.max(14 * armS, m.handLen * 0.65), clearZ);
  const wristApproach = WRIST_AT_OBJ.clone().add(V(-7 * armS, 5 * armS, -6 * armS));
  const wristLowerMid = WRIST_LIFT.clone().lerp(WRIST_AT_OBJ, 0.5).add(V(-4.0 * armS, 2.0 * armS, 3.0 * armS));
  const wristTarget = evalVec(t, [
    [0.00, WRIST_REST], [0.42, WRIST_REST], [0.78, wristClearTable], [1.08, wristApproach],
    [T_REACH_END, WRIST_PRE_GRASP], [T_GRASP_DONE, WRIST_AT_OBJ], [T_LIFT_TOP, WRIST_LIFT],
    [T_HOLD_END, WRIST_LIFT.clone().add(V(1.5 * armS, 1.5 * armS, -1.5 * armS))],
    [3.70, wristLowerMid],
    [T_PLACE, WRIST_AT_OBJ], [T_RELEASE, WRIST_AT_OBJ.clone().add(V(-7 * armS, 5 * armS, -5 * armS))],
    [4.92, wristClearTable], [T, WRIST_REST],
  ]);
  const graspOrientW = evalCurve(t, [[0, 0], [0.45, 0], [1.10, 1], [T_RELEASE, 1], [5.05, 0], [T, 0]]);
  const inspectTilt = evalCurve(t, [[0, 0], [T_GRASP_DONE, 0], [T_LIFT_TOP, 16], [2.95, 22], [T_HOLD_END, 14], [T_PLACE, 0], [T, 0]]);
  const armRes = solveRightGrabArm(wristTarget, graspOrientW, inspectTilt);

  if (t < 0.50) setHandPose('right', 'relaxed');
  else if (t < T_REACH_END) setHandBlend('right', 'relaxed', 'openReach', smooth((t - 0.50) / (T_REACH_END - 0.50)));
  else if (t < T_GRASP_DONE) setHandBlend('right', 'openReach', BOTTLE_GRIP, smooth((t - T_REACH_END) / (T_GRASP_DONE - T_REACH_END)));
  else if (t < T_PLACE) setHandPose('right', BOTTLE_GRIP);
  else if (t < T_RELEASE) setHandBlend('right', BOTTLE_GRIP, 'openReach', smooth((t - T_PLACE) / (T_RELEASE - T_PLACE)));
  else setHandBlend('right', 'openReach', 'relaxed', smooth((t - T_RELEASE) / (T - T_RELEASE)));

  const isHeld = t >= T_GRASP_DONE - 1e-6 && t <= T_PLACE + 1e-6;
  let objPos, objQuat;
  if (isHeld) {
    const qH = wq('rightHand');
    objPos = wp('rightHand').clone().add(GRASP_LOCAL.clone().applyQuaternion(qH));
    const objY = X.clone().applyQuaternion(qH).normalize(), objZ = Y.clone().applyQuaternion(qH).normalize();
    objQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(objY.clone().cross(objZ).normalize(), objY, objZ));
  } else { objPos = OBJ_REST.clone(); objQuat = new THREE.Quaternion(); }

  const toObj = objPos.clone().sub(wp('head')).normalize();
  const lookWeight = evalCurve(t, [[0, 0.25], [0.45, 1], [4.55, 1], [T, 0.25]]);
  const netPitch = clamp(deg(-Math.asin(clamp(toObj.y, -0.8, 0.8))) * 0.72, -18, 24) * lookWeight - lean * 0.85;
  const netYaw = clamp(deg(Math.atan2(toObj.x, toObj.z)), -30, 30) * lookWeight - torsoYaw * 0.85;
  turn('neck', X, netPitch * 0.45); turn('neck', Y, netYaw * 0.45);
  turn('head', X, netPitch * 0.55); turn('head', Y, netYaw * 0.55);

  let maxLegMiss = 0;
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const fPos = V(sx * FOOT_X, FLAT_ANKLE_Y, hipZRest + (sx < 0 ? 3 * ls : -2 * ls));
    const turnout = sx * 5;
    maxLegMiss = Math.max(maxLegMiss, leg(side, fPos, V(Math.sin(rad(turnout)), 0, Math.cos(rad(turnout)))));
    setWorld(side + 'Foot', qAxis(Y, turnout).multiply(rest[side + 'Foot'].wq));
  }
  rig.obj.updateMatrixWorld(true);
  return { armMiss: armRes.miss, legMiss: maxLegMiss, objPos, objQuat };
}

// Kalibrasi eksak jarak tangan kanan -> botol saat BOTTLE_GRIP (t = T_GRASP_DONE) agar menempel pas +0.08 cm (0 tembus, <= 0.15 cm celah di semua model!)
for (let cal = 0; cal < 4; cal++) {
  const r = pose(T_GRASP_DONE, hipYStand - 1.5 * ls);
  const invQ = r.objQuat.clone().invert();
  const pts = rig.samplePartVerts(/RightHand/);
  const lv = V();
  let minSigned = 1e9;
  for (let kIdx = 0; kIdx < pts.length; kIdx += 3) {
    lv.set(pts[kIdx] - r.objPos.x, pts[kIdx + 1] - r.objPos.y, pts[kIdx + 2] - r.objPos.z).applyQuaternion(invQ);
    const dr = Math.hypot(lv.x, lv.z) - OBJ_R;
    const dy = Math.abs(lv.y) - OBJ_H * 0.5;
    const sd = (dr < 0 && dy < 0) ? Math.max(dr, dy) : Math.hypot(Math.max(dr, 0), Math.max(dy, 0));
    if (sd < minSigned) minSigned = sd;
  }
  const err = minSigned - 0.08 * cm;
  if (Math.abs(err) < 0.02 * cm) break;
  GRASP_LOCAL.z -= err * 0.85;
  WRIST_AT_OBJ = OBJ_REST.clone().sub(GRASP_LOCAL.clone().applyQuaternion(Q_GRASP_AT_TABLE));
  WRIST_PRE_GRASP = WRIST_AT_OBJ.clone().add(V(-1.6 * armS, 0, -0.6 * armS));
}

const hipYs = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const reachW = evalCurve(t, [[0, 0], [0.40, 0], [T_REACH_END, 1], [T_GRASP_DONE, 1], [T_LIFT_TOP, 0.22], [T_HOLD_END, 0.22], [T_PLACE, 1], [T_RELEASE, 0.92], [T, 0]]);
  let y = hipYStand - 1.5 * ls * reachW;
  pose(t, y);
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const h = wp(side + 'UpperLeg'), f = V(sx * FOOT_X, FLAT_ANKLE_Y, hipZRest + (sx < 0 ? 3 * ls : -2 * ls)), maxR = (rig.L1 + rig.L2) * 0.994;
    const flat = Math.hypot(f.x - h.x, f.z - h.z);
    y = Math.min(y, y - (h.y - f.y - Math.sqrt(Math.max(maxR * maxR - flat * flat, 0))));
  }
  hipYs.push(y);
}

const rec = recorder(rig, FPS), objKeys = [], frames = [];
let maxArmMiss = 0, maxLegMiss = 0, maxFootSlip = 0, minMeshY = 1e9, maxLiftY = 0, standKnee = 0;
const prevFoot = { left: null, right: null };
const shotTimes = [0.00, 0.95, 1.50, 2.15, 2.85, 3.65, 4.30, 5.10];
const shotLabels = ['LOOK', 'REACH', 'GRASP', 'LIFT', 'INSPECT', 'LOWER', 'RELEASE', 'RETURN'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const t = i / FPS, r = pose(t, hipYs[i]);
  rec.push(i);
  maxArmMiss = Math.max(maxArmMiss, r.armMiss); maxLegMiss = Math.max(maxLegMiss, r.legMiss);
  maxLiftY = Math.max(maxLiftY, r.objPos.y);
  if (i === 0) standKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  for (const side of ['left', 'right']) {
    const fp = wp(side + 'Foot');
    if (prevFoot[side]) maxFootSlip = Math.max(maxFootSlip, fp.distanceTo(prevFoot[side]));
    prevFoot[side] = fp;
  }
  objKeys.push({ t: +t.toFixed(4), p: r.objPos.toArray().map(v => +v.toFixed(pDec)), q: r.objQuat.toArray().map(v => +v.toFixed(4)) });
  const isShot = shotIndices.includes(i);
  if (i % 8 === 0 || isShot) {
    minMeshY = Math.min(minMeshY, rig.minMeshY());
    if (isShot && !cli.noFrames) frames.push({ tris: rig.mesh(), cz: 0.125 * rig.height, t: +t.toFixed(2), label: shotLabels[shotIndices.indexOf(i)] });
  }
}

const slabH = 5 * armS, legW = 4.5 * armS, inset = 5 * armS, tblLegH = TABLE_Y - slabH;
const colliders = [
  { id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false },
  { id: 'table_top', type: 'box', center: [0, +(TABLE_Y - slabH / 2).toFixed(pDec), +((tableProp.z0 + tableProp.z1) / 2).toFixed(pDec)], size: [+(tableProp.half * 2).toFixed(pDec), +slabH.toFixed(pDec), +(tableProp.z1 - tableProp.z0).toFixed(pDec)], color: '#9a6d43' },
  { id: 'table_leg_fl', type: 'box', center: [+(-tableProp.half + inset).toFixed(pDec), +(tblLegH / 2).toFixed(pDec), +(tableProp.z0 + inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +tblLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#855c37' },
  { id: 'table_leg_fr', type: 'box', center: [+(tableProp.half - inset).toFixed(pDec), +(tblLegH / 2).toFixed(pDec), +(tableProp.z0 + inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +tblLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#855c37' },
  { id: 'table_leg_bl', type: 'box', center: [+(-tableProp.half + inset).toFixed(pDec), +(tblLegH / 2).toFixed(pDec), +(tableProp.z1 - inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +tblLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#855c37' },
  { id: 'table_leg_br', type: 'box', center: [+(tableProp.half - inset).toFixed(pDec), +(tblLegH / 2).toFixed(pDec), +(tableProp.z1 - inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +tblLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#855c37' },
  { id: 'bottle', type: 'cylinder', center: OBJ_REST.toArray().map(v => +v.toFixed(pDec)), radius: +OBJ_R.toFixed(pDec), height: +OBJ_H.toFixed(pDec), axis: 'y', color: '#2b8ec9', keys: objKeys },
];
const contacts = [
  { part: 'leftFoot', collider: 'floor', t0: 0, t1: T },
  { part: 'rightFoot', collider: 'floor', t0: 0, t1: T },
  { part: 'rightHand', collider: 'bottle', t0: T_GRASP_DONE, t1: T_PLACE },
];
const clipOut = cli.clipPath('grab');
rec.save(clipOut, {
  name: 'grab', duration: T, loop: true,
  params: { speedCmPerS: 0, liftHeightCm: +((maxLiftY - OBJ_REST.y) * uCm).toFixed(1) },
  props: { table: tableProp, object: { radius: +OBJ_R.toFixed(pDec), height: +OBJ_H.toFixed(pDec), keys: objKeys } },
  colliders, contacts,
});

const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model, durationS: T, objectLiftCm: +((maxLiftY - OBJ_REST.y) * uCm).toFixed(1),
  maxArmIkMissCm: +(maxArmMiss * uCm).toFixed(2), maxLegIkMissCm: +(maxLegMiss * uCm).toFixed(2),
  maxFootSlipCmPerFrame: +(maxFootSlip * uCm).toFixed(4), lowestMeshCm: +(minMeshY * uCm).toFixed(2),
  standingKneeDeg: Math.round(standKnee), loopClosed,
};
report.pass = report.maxArmIkMissCm < 1 && report.maxLegIkMissCm < 1 && report.maxFootSlipCmPerFrame < 1 && report.lowestMeshCm > -0.5 && report.standingKneeDeg < 25 && report.objectLiftCm >= 20 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('grab')), { recursive: true });
writeFileSync(cli.reportPath('grab'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, table: tableProp, views: ['side', 'front34'], frames }));
