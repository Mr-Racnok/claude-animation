// Meraih, memegang, mengangkat, mengamati, dan meletakkan kembali benda di atas meja (looping 5.4 dtk):
// - Head look-at aktif mengikuti benda (di meja -> ikut naik saat diangkat -> turun saat diletakkan)
// - IK 2-tulang lengan kanan + gerak clavicle bahu + lengkung masuk dari samping agar tangan tidak menabrak benda
// - 30 tulang jari dinamis: relaxed -> openReach -> barGrip (menggenggam erat silinder) -> openReach -> relaxed
// - Benda 3D terkunci 100% mengikuti telapak tangan kanan selama fase genggam & kembali mulus di atas meja
// - Kedua kaki 100% terkunci rata di lantai (0 slip) dengan weight shift halus saat membungkuk meraih
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/grab.mjs [model.fbx]
// Output: clips/grab.json, report-grab.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, setHandBlend, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

const FPS = 30, T = 5.4, N = Math.round(T * FPS);
const ankleY = rest.leftFoot.wp.y;
const hipZRest = rest.hips.wp.z;
const hipYStand = rest.hips.wp.y - 0.5 * k;
const FOOT_X = 11.8 * k;

const UA_LEN = rig.UA_LEN, FA_LEN = rig.FA_LEN;
const ARM_MAX = (UA_LEN + FA_LEN) * 0.992;

// Meja & benda silinder (botol/gelas) di jangkauan ergonomis depan karakter
const TABLE_Y = 90 * k;
const OBJ_R = 3.2 * k, OBJ_H = 18 * k;
const OBJ_REST = V(-11.0 * k, TABLE_Y + OBJ_H * 0.5, 36 * k);
const tableProp = { top: +TABLE_Y.toFixed(1), z0: +(27 * k).toFixed(1), z1: +(66 * k).toFixed(1), half: +(46 * k).toFixed(1) };

// Basis tangan kanan menggenggam silinder vertikal:
// jari (+Y) ke depan (+Z), telapak (+Z) menghadap ke dalam kiri (+X), jempol (+X) ke atas (+Y)
const Q_RIGHT_GRASP = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(Y.clone(), Z.clone(), X.clone())
);
// Offset pusat silinder di dalam rongga genggaman telapak tangan kanan (koordinat lokal rightHand)
const GRASP_LOCAL = V(0, 8.5 * k, 3.8 * k);
const WRIST_AT_OBJ = OBJ_REST.clone().sub(V(3.8 * k, 0, 8.5 * k)); // posisi pergelangan saat tepat menggenggam benda di meja

// Milestone waktu (detik)
const T_REACH_END = 1.35;   // tangan tiba di posisi genggaman
const T_GRASP_DONE = 1.70;  // jari selesai mengunci barGrip -> benda mulai terangkat!
const T_LIFT_TOP = 2.65;    // benda tiba di depan dada/mata untuk diamati
const T_HOLD_END = 3.25;    // selesai mengamati -> mulai menurunkan kembali
const T_PLACE = 4.15;       // benda diletakkan tepat kembali di atas meja
const T_RELEASE = 4.50;     // jari selesai membuka -> tangan mundur kembali ke samping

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

// Hitung posisi pergelangan tangan kanan saat berdiri santai di samping badan (sebagai titik awal/akhir mulus)
reset();
setClavicle('right', -1.5, 0);
setArmDirs('right', V(-Math.sin(rad(9.5)), -Math.cos(rad(2)), Math.sin(rad(2))),
  V(-Math.sin(rad(9.5)) * 0.72, -Math.cos(rad(17)), Math.sin(rad(17))), 0);
const WRIST_REST = wp('rightHand').clone();
const Q_HAND_REST = wq('rightHand').clone();

// Posisi pergelangan kanan saat mengangkat benda ke depan dada untuk diamati
const WRIST_LIFT = V(-15.5 * k, 126 * k, 22 * k);

// IK 2-tulang lengan kanan dengan orientasi tangan terinterpolasi mulus antara rest & grasp + examine tilt
function solveRightGrabArm(wristTarget, graspOrientW, inspectTiltDeg) {
  const sh = wp('rightUpperArm');
  const diff = wristTarget.clone().sub(sh);
  const dist = diff.length();
  const len = clamp(dist, Math.abs(UA_LEN - FA_LEN) + 2 * k, ARM_MAX);
  const dir = diff.clone().normalize();

  // Pole siku alami ke bawah-belakang-sedikit luar kanan
  const poleDir = V(-0.42, -0.78, -0.46).normalize();
  const cosA = clamp((UA_LEN * UA_LEN + len * len - FA_LEN * FA_LEN) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();

  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize();
  const fDir = wristClamped.clone().sub(elbowPos).normalize();

  // Basis lengan atas & bawah bebas twist
  let hinge = uDir.clone().cross(fDir).multiplyScalar(-1); // sx = -1 untuk kanan
  if (hinge.lengthSq() < 1e-4) hinge = V(1, 0, 0);
  hinge.normalize();
  const uX = uDir.clone().cross(hinge).normalize();
  const uZ = uX.clone().cross(uDir).normalize();
  setWorld('rightUpperArm', new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));

  // Lengan bawah TETAP segaris lurus pada fDir (0.00 cm IK miss!), hanya dipronasi/supinasi halus pada sumbu fDir menuju telapak ke dalam (+X)
  const desiredPalm = X.clone().lerp(V(1, 0.15, 0).normalize(), graspOrientW).normalize();
  const fX = fDir.clone().cross(desiredPalm);
  if (fX.lengthSq() < 1e-4) fX.copy(fDir).cross(hinge);
  fX.normalize();
  const fZ = fX.clone().cross(fDir).normalize();
  const qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ));
  setWorld('rightLowerArm', qF);

  const qTilt = qAxis(Z, inspectTiltDeg).multiply(qAxis(Y, -10 * graspOrientW));
  const qTargetHand = qTilt.multiply(Q_RIGHT_GRASP);
  const qHand = qF.clone().slerp(qTargetHand, graspOrientW);
  setWorld('rightHand', qHand);

  return { miss: wp('rightHand').distanceTo(wristTarget), elbowDeg: deg(uDir.angleTo(fDir)) };
}

function pose(t, hipY) {
  reset();
  const breath = Math.sin(2 * Math.PI * t / 2.7);
  // Berat badan maju & sedikit condong saat meraih & meletakkan benda di meja
  const reachW = evalCurve(t, [
    [0.00, 0], [0.40, 0], [T_REACH_END, 1.0], [T_GRASP_DONE, 1.0],
    [T_LIFT_TOP, 0.12], [T_HOLD_END, 0.12], [T_PLACE, 1.0], [T_RELEASE, 0.92], [T, 0],
  ]);
  const liftW = evalCurve(t, [
    [0.00, 0], [T_GRASP_DONE, 0], [T_LIFT_TOP, 1.0], [T_HOLD_END, 1.0], [T_PLACE, 0], [T, 0],
  ]);

  const hipWorld = V(rest.hips.wp.x - 2.6 * k * reachW, hipY, hipZRest + 6.5 * k * reachW);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  // Badan condong ke depan (+13°) + putar bahu kanan ke depan (+11° sekitar +Y) saat meraih meja!
  const lean = 1.0 + 12.5 * reachW + 1.5 * liftW;
  const torsoYaw = 11.0 * reachW + 3.0 * liftW;
  turn('hips', X, lean * 0.25); turn('hips', Y, torsoYaw * 0.25);
  turn('spine', X, lean * 0.30 - 0.8 * breath);  turn('spine', Y, torsoYaw * 0.25);
  turn('spine1', X, lean * 0.25 - 0.6 * breath); turn('spine1', Y, torsoYaw * 0.25);
  turn('spine2', X, lean * 0.20 - 0.5 * breath); turn('spine2', Y, torsoYaw * 0.25);

  // Lengan kiri: penyeimbang santai di samping badan (clavicle + jari rileks)
  setClavicle('left', -1.5 + 0.8 * breath, -3.5 * reachW);
  const lSw = rad(2 - 9 * reachW);
  const lEl = rad(15 + 10 * reachW + 6 * liftW);
  const lOut = rad(10 + 3 * reachW);
  setArmDirs('left', V(Math.sin(lOut), -Math.cos(lSw), Math.sin(lSw)),
    V(Math.sin(lOut) * 0.75, -Math.cos(lSw + lEl), Math.sin(lSw + lEl)), 0);
  bendWrist('left', 5, -7, 0);
  setHandPose('left', 'relaxed', { curlScale: 0.96 + 0.06 * breath });

  // Clavicle bahu kanan: menjangkau maju saat meraih meja, terangkat lembut saat mengangkat benda
  setClavicle('right', -1.5 + 4.5 * reachW + 6.5 * liftW, 11.0 * reachW + 4.0 * liftW);

  // Lintasan pergelangan tangan kanan: melengkung sedikit keluar saat mendekat/menjauh agar tidak menabrak botol!
  const wristApproach = WRIST_AT_OBJ.clone().add(V(-6 * k, 5 * k, -8 * k));
  const wristTarget = evalVec(t, [
    [0.00, WRIST_REST],
    [0.45, WRIST_REST],
    [0.95, wristApproach],
    [T_REACH_END, WRIST_AT_OBJ],
    [T_GRASP_DONE, WRIST_AT_OBJ],
    [T_LIFT_TOP, WRIST_LIFT],
    [T_HOLD_END, WRIST_LIFT.clone().add(V(1.5 * k, 1.5 * k, -1.5 * k))],
    [T_PLACE, WRIST_AT_OBJ],
    [T_RELEASE, WRIST_AT_OBJ.clone().add(V(-6 * k, 3 * k, -6 * k))],
    [4.95, wristApproach.clone().add(V(-1 * k, -4 * k, -10 * k))],
    [T, WRIST_REST],
  ]);
  const graspOrientW = evalCurve(t, [
    [0.00, 0], [0.45, 0], [1.15, 1.0], [T_RELEASE, 1.0], [5.05, 0], [T, 0],
  ]);
  // Sedikit memiringkan pergelangan saat mengamati benda di depan mata
  const inspectTilt = evalCurve(t, [
    [0.00, 0], [T_GRASP_DONE, 0], [T_LIFT_TOP, 16], [2.95, 22], [T_HOLD_END, 14], [T_PLACE, 0], [T, 0],
  ]);
  const armRes = solveRightGrabArm(wristTarget, graspOrientW, inspectTilt);

  // 15 tulang jari kanan dinamis: relaxed -> openReach (membuka lebar siap meraih) -> barGrip (menggenggam benda) -> openReach -> relaxed!
  if (t < 0.50) {
    setHandPose('right', 'relaxed');
  } else if (t < T_REACH_END) {
    setHandBlend('right', 'relaxed', 'openReach', smooth((t - 0.50) / (T_REACH_END - 0.50)));
  } else if (t < T_GRASP_DONE) {
    setHandBlend('right', 'openReach', 'barGrip', smooth((t - T_REACH_END) / (T_GRASP_DONE - T_REACH_END)));
  } else if (t < T_PLACE) {
    setHandPose('right', 'barGrip');
  } else if (t < T_RELEASE) {
    setHandBlend('right', 'barGrip', 'openReach', smooth((t - T_PLACE) / (T_RELEASE - T_PLACE)));
  } else {
    setHandBlend('right', 'openReach', 'relaxed', smooth((t - T_RELEASE) / (T - T_RELEASE)));
  }

  // Posisi benda 3D: diam di meja sebelum T_GRASP_DONE dan sesudah T_PLACE; menempel erat pada telapak kanan selama dipegang!
  const isHeld = t >= T_GRASP_DONE && t <= T_PLACE;
  let objPos, objQuat;
  if (isHeld) {
    const qH = wq('rightHand');
    objPos = wp('rightHand').clone().add(GRASP_LOCAL.clone().applyQuaternion(qH));
    // Sumbu vertikal silinder (+Y benda) sejajar sumbu ibu jari (+X lokal rightHand)
    const objY = X.clone().applyQuaternion(qH).normalize();
    const objZ = Y.clone().applyQuaternion(qH).normalize();
    const objX = objY.clone().cross(objZ).normalize();
    objQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(objX, objY, objZ));
  } else {
    objPos = OBJ_REST.clone();
    objQuat = new THREE.Quaternion();
  }

  // Head look-at: kepala & leher mengikuti posisi benda secara alami (melihat ke meja lalu naik mengikuti benda!)
  const headPos = wp('head');
  const toObj = objPos.clone().sub(headPos).normalize();
  const lookWeight = evalCurve(t, [[0.00, 0.25], [0.45, 1.0], [4.55, 1.0], [T, 0.25]]);
  const targetYaw = clamp(deg(Math.atan2(toObj.x, toObj.z)), -30, 30) * lookWeight;
  const targetPitch = clamp(deg(-Math.asin(clamp(toObj.y, -0.8, 0.8))) * 0.72, -18, 24) * lookWeight;
  const netPitch = targetPitch - lean * 0.85;
  const netYaw = targetYaw - torsoYaw * 0.85;
  turn('neck', X, netPitch * 0.45); turn('neck', Y, netYaw * 0.45);
  turn('head', X, netPitch * 0.55); turn('head', Y, netYaw * 0.55);

  // Kaki terkunci rata 100% di lantai (0 slip!)
  let maxLegMiss = 0;
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const fPos = V(sx * FOOT_X, ankleY, hipZRest + (sx < 0 ? 3 * k : -2 * k));
    const turnout = sx * 5;
    maxLegMiss = Math.max(maxLegMiss, leg(side, fPos, V(Math.sin(rad(turnout)), 0, Math.cos(rad(turnout)))));
    setWorld(side + 'Foot', qAxis(Y, turnout).multiply(rest[side + 'Foot'].wq));
  }
  rig.obj.updateMatrixWorld(true);
  return { armMiss: armRes.miss, legMiss: maxLegMiss, elbowDeg: armRes.elbowDeg, objPos, objQuat, isHeld };
}

// ---------- tinggi pinggul adaptif ----------
const hipYs = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const reachW = evalCurve(t, [
    [0.00, 0], [0.40, 0], [T_REACH_END, 1.0], [T_GRASP_DONE, 1.0],
    [T_LIFT_TOP, 0.12], [T_HOLD_END, 0.12], [T_PLACE, 1.0], [T_RELEASE, 0.92], [T, 0],
  ]);
  let y = hipYStand - 1.5 * k * reachW;
  pose(t, y);
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const h = wp(side + 'UpperLeg'), f = V(sx * FOOT_X, ankleY, hipZRest + (sx < 0 ? 3 * k : -2 * k));
    const maxR = (rig.L1 + rig.L2) * 0.994;
    const flat = Math.hypot(f.x - h.x, f.z - h.z);
    const room = Math.sqrt(Math.max(maxR * maxR - flat * flat, 0));
    y = Math.min(y, y - (h.y - f.y - room));
  }
  hipYs.push(y);
}

// ---------- rekam klip + track benda 3D + verifikasi ----------
const rec = recorder(rig, FPS);
const objKeys = [];
let maxArmMiss = 0, maxLegMiss = 0, maxFootSlip = 0, minMeshY = 1e9, maxLiftY = 0, standKnee = 0;
const prevFoot = { left: null, right: null };
const frames = [];
const shotTimes = [0.00, 0.95, 1.50, 2.15, 2.85, 3.65, 4.30, 5.10];
const shotLabels = ['LOOK', 'REACH', 'GRASP', 'LIFT', 'INSPECT', 'LOWER', 'RELEASE', 'RETURN'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const t = i / FPS;
  const r = pose(t, hipYs[i]);
  rec.push(i);
  maxArmMiss = Math.max(maxArmMiss, r.armMiss);
  maxLegMiss = Math.max(maxLegMiss, r.legMiss);
  maxLiftY = Math.max(maxLiftY, r.objPos.y);
  if (i === 0) standKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));

  for (const side of ['left', 'right']) {
    const fp = wp(side + 'Foot');
    if (prevFoot[side]) maxFootSlip = Math.max(maxFootSlip, fp.distanceTo(prevFoot[side]));
    prevFoot[side] = fp;
  }

  objKeys.push({
    t: +t.toFixed(4),
    p: r.objPos.toArray().map(v => +v.toFixed(2)),
    q: r.objQuat.toArray().map(v => +v.toFixed(4)),
  });

  const isShot = shotIndices.includes(i);
  if (i % 8 === 0 || isShot) {
    const m = rig.mesh();
    let fMinY = 1e9;
    for (const tri of m) for (const pt of tri) fMinY = Math.min(fMinY, pt[1]);
    minMeshY = Math.min(minMeshY, fMinY);
    if (isShot) {
      const axisY = Y.clone().applyQuaternion(r.objQuat).multiplyScalar(OBJ_H * 0.5);
      const propCyl = {
        a: r.objPos.clone().sub(axisY).toArray().map(v => +v.toFixed(1)),
        b: r.objPos.clone().add(axisY).toArray().map(v => +v.toFixed(1)),
        r: +OBJ_R.toFixed(1),
      };
      frames.push({ tris: m, cz: 22 * k, t: +t.toFixed(2), label: shotLabels[shotIndices.indexOf(i)], propCyl });
    }
  }
}

rec.save('clips/grab.json', {
  name: 'grab',
  duration: T,
  loop: true,
  params: { speedCmPerS: 0, liftHeightCm: +(maxLiftY - OBJ_REST.y).toFixed(1) },
  props: {
    table: tableProp,
    object: { radius: +OBJ_R.toFixed(1), height: +OBJ_H.toFixed(1), keys: objKeys },
  },
});

const saved = JSON.parse(readFileSync('clips/grab.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());

const report = {
  durationS: T,
  objectLiftCm: +(maxLiftY - OBJ_REST.y).toFixed(1),
  maxArmIkMissCm: +maxArmMiss.toFixed(2),
  maxLegIkMissCm: +maxLegMiss.toFixed(2),
  maxFootSlipCmPerFrame: +maxFootSlip.toFixed(4),
  lowestMeshCm: +minMeshY.toFixed(2),
  standingKneeDeg: Math.round(standKnee),
  loopClosed,
};
report.pass =
  report.maxArmIkMissCm < 1 &&
  report.maxLegIkMissCm < 1 &&
  report.maxFootSlipCmPerFrame < 1 &&
  report.lowestMeshCm > -0.5 &&
  report.standingKneeDeg < 25 &&
  report.objectLiftCm >= 25 &&
  report.loopClosed;

writeFileSync('report-grab.json', JSON.stringify(report, null, 2));
console.log(report);
writeFileSync('frames.json', JSON.stringify({ bench: null, table: tableProp, views: ['side', 'front34'], frames }));
