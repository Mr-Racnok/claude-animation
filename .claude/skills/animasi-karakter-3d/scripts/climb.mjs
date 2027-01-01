// Memanjat tangga vertikal (climb) looping — proporsi lengan/tungkai/telapak & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/climb.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, bendWrist, setHandBlend, wp, m } = rig;
const { cm, unitToCm: uCm, ankleY, toeJointY, L1, L2, legLen, UA_LEN, FA_LEN, armLen, hipHalfW, shoulderHalfW } = m;
const ls = m.legScale * cm, armS = m.armScale * cm;
const pDec = uCm > 10 ? 4 : 2;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// Selaraskan STANCE & LIMB_OFF tepat ke frame 60fps (N = 84, T = 1.40s) agar semua kontak anak tangga bebas jitter sub-frame!
const FPS = 60, N = 84, T = N / FPS, STANCE_F = 54, STANCE = STANCE_F / N;
// Jarak antar anak tangga & geometri tangga dihitung dari panjang lengan & tungkai model aktual!
const RUNG = clamp(0.24 * (rest.leftUpperArm.wp.y - ankleY), 0.64 * armLen, 0.377 * legLen);
const SPEED_Y = (2 * RUNG) / T;
const WALL_Z = m.hipZ + 0.715 * armLen;
const LADDER_HALF_W = Math.max(shoulderHalfW * 1.285, 24 * ls);
const RUNG_R = 1.9 * armS;

const railW = 4.5 * armS, railH = 620 * ls, railD = 6.5 * armS;
// Posisi X genggaman tangan memperhitungkan lebar telapak tangan (~0.32 * handLen) agar tepi luar tangan bebas dari tiang samping tangga!
const HAND_X = Math.min(LADDER_HALF_W - railW * 0.5 - 0.32 * m.handLen, shoulderHalfW * 0.80);
const FOOT_X = Math.min(LADDER_HALF_W - 11.5 * cm, Math.max(hipHalfW * 1.12, 10.2 * ls));
const HIP_Y_BASE = m.hipY + 9.2 * ls;
// Jarak pinggul dari tangga memperhitungkan panjang paha + tebal lutut agar tulang kering tidak menyentuh palang!
const HIP_Z_BASE = WALL_Z - Math.max(0.97 * armLen, L1 + m.kneeThick - 1.0 * cm);

const LIMB_OFF = { leftHand: 0, rightFoot: 80 / N, rightHand: 42 / N, leftFoot: 38 / N };
// Ketinggian pendaratan tangan di atas bahu & kaki di bawah pinggul sesuai proporsi torso aktual (cukup rendah agar jangkauan lengan 0 miss!)
const shBaseY = rest.leftUpperArm.wp.y + (HIP_Y_BASE - m.hipY);
const HAND_TOP_Y = shBaseY + 0.58 * armLen;
const Y0 = HAND_TOP_Y - 5 * RUNG;
// Tepat di posisi anak tangga rung_3 pada frame 4 (t = 4/60 -> turun 8/84 * RUNG) & rung_4 pada frame 46!
const FOOT_TOP_Y = Y0 + 1 * RUNG - (8 / N) * RUNG;

const BALL_Z = m.ballFwd;
const BALL_Y = toeJointY - ankleY;
// Offset awal bola kaki di atas sumbu palang (akan dikalibrasi eksak langsung dari mesh kulit telapak!)
let FOOT_SOLE_CLEAR = RUNG_R + Math.max(0.55 * cm, (m.soleDrop - (-BALL_Y)) + 0.25 * cm);
const ARM_MAX = (UA_LEN + FA_LEN) * 0.994;

const Q_GRIP_HAND = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(X.clone(), V(0, 0.28, 0.96).normalize(), V(0, -0.96, 0.28).normalize())
);
const RUNG_GRIP = {
  index: [28, 58, 52], middle: [30, 60, 54], ring: [26, 54, 48], pinky: [18, 44, 40],
  spread: 1.5,
  thumb: { opp: 20, curl1: -18, curl2: 18, curl3: 16, roll: -32 },
};

function evalHandWaypoints(u, pts) {
  if (u <= pts[0][0]) return pts[0];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (u <= b[0]) {
      const w = smooth((u - a[0]) / (b[0] - a[0]));
      return [u, lerp(a[1], b[1], w), lerp(a[2], b[2], w), lerp(a[3], b[3], w), lerp(a[4], b[4], w)];
    }
  }
  return pts[pts.length - 1];
}

// Offset pergelangan dari sumbu palang dikalibrasi eksak terhadap kulit tangan ter-skinning agar menempel +0.10 cm (0 tembus, 0 melayang!)
const HAND_GRAB_Z_BASE = WALL_Z - (m.knuckleDist * 0.786);
let HAND_GRAB_Z = HAND_GRAB_Z_BASE;
const HAND_GRAB_Y_TOP = HAND_TOP_Y + 1.8 * armS;
// Tarik mundur ayunan diukur dari referensi stabil HAND_GRAB_Z_BASE agar tetap bebas dari palang tengah
const HAND_PULLBACK = Math.min(Math.max(14.5 * armS, m.handLen * 0.56), 0.34 * armLen);

function handTraj(q) {
  if (q <= STANCE + 1e-6) return { y: HAND_GRAB_Y_TOP - SPEED_Y * T * q, z: HAND_GRAB_Z, xOut: 0, stance: true, u: 0, openW: 0, wristExt: 0 };
  const u = (q - STANCE) / (1 - STANCE);
  const y0 = HAND_GRAB_Y_TOP - SPEED_Y * T * STANCE, y1 = HAND_GRAB_Y_TOP;
  const wpList = [
    [0.00, y0,                      HAND_GRAB_Z,                            0.00,   0],
    [0.14, y0 + 5.5 * armS,         HAND_GRAB_Z_BASE - 4.0 * armS,          0.85, -24],
    [0.32, lerp(y0, y1, 0.30),      HAND_GRAB_Z_BASE - HAND_PULLBACK,       1.00, -24],
    [0.74, y1 + 8.0 * armS,         HAND_GRAB_Z_BASE - HAND_PULLBACK * 0.9, 1.00, -24],
    [0.90, y1 + 6.0 * armS,         HAND_GRAB_Z_BASE - 2.5 * armS,          0.75, -22],
    [1.00, y1,                      HAND_GRAB_Z,                            0.00,   0],
  ];
  const [, y, z, openW, wristExt] = evalHandWaypoints(u, wpList);
  return { y, z, xOut: 0, stance: false, u, openW, wristExt };
}

const FOOT_PULLBACK = Math.max(14.5 * ls, (m.toeTipFwd - m.ballFwd) + RUNG_R + 6.0 * cm);
function footTraj(q) {
  function ankleFromBall(rungY, pitchDeg) {
    const a = rad(pitchDeg), y = -BALL_Y, z = -BALL_Z;
    const topY = rungY + FOOT_SOLE_CLEAR;
    return { y: topY + y * Math.cos(a) + z * Math.sin(a), z: WALL_Z + z * Math.cos(a) - y * Math.sin(a), pitch: pitchDeg };
  }
  if (q <= STANCE + 1e-6) {
    const rungY = FOOT_TOP_Y - SPEED_Y * T * q;
    const pushU = clamp((q - STANCE * 0.82) / (STANCE * 0.18), 0, 1);
    return { ...ankleFromBall(rungY, -8 * smooth(pushU)), rungY, stance: true, u: 0 };
  }
  const u = (q - STANCE) / (1 - STANCE);
  const a0 = ankleFromBall(FOOT_TOP_Y - SPEED_Y * T * STANCE, -8);
  const a1 = ankleFromBall(FOOT_TOP_Y, 0);
  const uVert = smooth(clamp((u - 0.16) / 0.62, 0, 1));
  const y = lerp(a0.y, a1.y, uVert) + 6.5 * ls * Math.sin(Math.PI * u) ** 0.65;
  const z = lerp(a0.z, a1.z, smooth(u)) - FOOT_PULLBACK * Math.sin(Math.PI * u) ** 0.50;
  const pitch = lerp(-8, 6, Math.sin(Math.PI * u)) * (1 - smooth(clamp((u - 0.72) / 0.28, 0, 1)));
  return { y, z, pitch, rungY: null, stance: false, u };
}

function solveClimbArm(side, sx, wristWorld, tr) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U);
  const uLen = sh.distanceTo(wp(E)), fLen = wp(E).distanceTo(wp(H));
  const diff = wristWorld.clone().sub(sh), dist = diff.length();
  const len = clamp(dist, Math.abs(uLen - fLen) + 2 * armS, (uLen + fLen) * 0.994);
  const dir = diff.clone().normalize();
  const poleDir = V(sx * 0.62, -0.62, -0.48).normalize();
  const cosA = clamp((uLen * uLen + len * len - fLen * fLen) / (2 * uLen * len), -1, 1);
  const ang = Math.acos(cosA);
  const pole = poleDir.clone().addScaledVector(dir, -poleDir.dot(dir)).normalize();

  const elbowPos = sh.clone().addScaledVector(dir, uLen * Math.cos(ang)).addScaledVector(pole, uLen * Math.sin(ang));
  const wristClamped = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize(), fDir = wristClamped.clone().sub(elbowPos).normalize();
  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  hinge.normalize();

  const uX = uDir.clone().cross(hinge).normalize(), uZ = uX.clone().cross(uDir).normalize();
  setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));
  rig.aim(U, E, elbowPos.clone().sub(sh));
  const desiredPalm = V(0, -0.45, 0.89).normalize();
  const fX = fDir.clone().cross(desiredPalm).normalize(), fZ = fX.clone().cross(fDir).normalize();
  setWorld(E, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ)));
  rig.aim(E, H, wristClamped.clone().sub(wp(E)));

  setWorld(H, Q_GRIP_HAND);
  if (Math.abs(tr.wristExt) > 1e-4) bendWrist(side, tr.wristExt, -4 * tr.openW, 0);
  // Jari menekuk longgar (softFist ringan) saat tangan melintas di depan palang tengah agar ujung jari panjang tidak menyenggol palang!
  setHandBlend(side, RUNG_GRIP, 'softFist', tr.openW * 0.72);
  return { miss: wp(H).distanceTo(wristWorld), elbowDeg: deg(uDir.angleTo(fDir)) };
}

function setTorso(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p), s = Math.sin(2 * Math.PI * p);
  const swayX = -0.27 * hipHalfW * Math.sin(2 * Math.PI * (p - 0.08));
  const heaveZ = HIP_Z_BASE - 1.2 * ls * Math.cos(4 * Math.PI * p);
  B.hips.position.copy(B.hips.parent.worldToLocal(V(swayX, hipY, heaveZ)));
  rig.obj.updateMatrixWorld(true);

  const hipYaw = 6.5 * c, hipRoll = -4.5 * s;
  turn('hips', X, 3.0); turn('hips', Y, hipYaw); turn('hips', Z, hipRoll);
  const shoulderCounterYaw = -12.0 * c, chestRoll = 7.5 * s;
  turn('spine', X, 2.5);  turn('spine', Y, shoulderCounterYaw * 0.30);  turn('spine', Z, chestRoll * 0.30);
  turn('spine1', X, 2.0); turn('spine1', Y, shoulderCounterYaw * 0.35); turn('spine1', Z, chestRoll * 0.35);
  turn('spine2', X, 1.5); turn('spine2', Y, shoulderCounterYaw * 0.35); turn('spine2', Z, chestRoll * 0.35);

  const headYaw = -(hipYaw + shoulderCounterYaw) * 0.45 - 6.0 * c;
  turn('neck', X, -16); turn('neck', Y, headYaw * 0.45);
  turn('head', X, -18); turn('head', Y, headYaw * 0.55);

  for (const [side, key] of [['left', 'leftHand'], ['right', 'rightHand']]) {
    const tr = handTraj(mod(p + LIMB_OFF[key]));
    const hNorm = clamp((tr.y - (HAND_TOP_Y - 22 * armS)) / (22 * armS), -1, 1);
    setClavicle(side, 4.0 + 10.0 * hNorm, 2.5 + 5.5 * hNorm);
  }
  rig.obj.updateMatrixWorld(true);
}

function buildHipYArr() {
  let arr = [], handMinArr = [], legMaxArr = [];
  for (let i = 0; i < N; i++) {
    const p = i / N;
    let y = HIP_Y_BASE + 1.8 * ls * Math.sin(4 * Math.PI * (p - 0.15));
    setTorso(p, y);
    let maxLegY = 1e9;
    for (const [side, sx, key] of [['left', 1, 'leftFoot'], ['right', -1, 'rightFoot']]) {
      const tr = footTraj(mod(p + LIMB_OFF[key])), ft = V(sx * FOOT_X, tr.y, tr.z), h = wp(side + 'UpperLeg');
      const maxR = (L1 + L2) * 0.992, flat = Math.hypot(ft.x - h.x, ft.z - h.z);
      const lim = y - (h.y - ft.y - Math.sqrt(Math.max(maxR * maxR - flat * flat, 0)));
      if (tr.stance) maxLegY = Math.min(maxLegY, lim);
      y = Math.min(y, lim);
    }
    setTorso(p, y);
    let minHandY = -1e9;
    for (const [side, sx, key] of [['left', 1, 'leftHand'], ['right', -1, 'rightHand']]) {
      const tr = handTraj(mod(p + LIMB_OFF[key])), ht = V(sx * HAND_X, tr.y, tr.z), sh = wp(side + 'UpperArm');
      const flat = Math.hypot(ht.x - sh.x, ht.z - sh.z);
      const req = y + (ht.y - sh.y - Math.sqrt(Math.max(ARM_MAX * ARM_MAX - flat * flat, 0)));
      if (tr.stance) minHandY = Math.max(minHandY, req);
      y = Math.max(y, req);
    }
    arr.push(y);
    handMinArr.push(minHandY);
    legMaxArr.push(maxLegY);
  }
  for (let pass = 0; pass < 3; pass++) arr = arr.map((_, i) => (arr[(i + N - 1) % N] + 2 * arr[i] + arr[(i + 1) % N]) / 4);
  return arr.map((y, i) => Math.max(Math.min(y, legMaxArr[i]), handMinArr[i]));
}

// Kalibrasi eksak HAND_GRAB_Z & FOOT_SOLE_CLEAR langsung dari kulit tangan & telapak ter-skinning agar menempel +0.10 cm di palang (0 tembus, 0 melayang!)
let hipYArr = buildHipYArr();
const rungSignedDist = (pts, rungY) => {
  let minSd = 1e9;
  for (let kIdx = 0; kIdx < pts.length; kIdx += 3) {
    const x = pts[kIdx], y = pts[kIdx + 1], z = pts[kIdx + 2];
    const ox = Math.max(0, Math.abs(x) - LADDER_HALF_W);
    const dr = Math.hypot(y - rungY, z - WALL_Z) - RUNG_R;
    const sd = (ox === 0 && dr < 0) ? dr : Math.hypot(ox, Math.max(0, dr));
    if (sd < minSd) minSd = sd;
  }
  return minSd;
};
for (let cal = 0; cal < 4; cal++) {
  let worstHandMin = 1e9, worstFootMin = 1e9;
  for (const fi of [0, 14, 28, 42, 54]) {
    const p = fi / N;
    setTorso(p, hipYArr[fi]);
    const trH = handTraj(mod(p + LIMB_OFF.leftHand));
    solveClimbArm('left', 1, V(HAND_X, trH.y, trH.z), trH);
    const rungY = HAND_TOP_Y - SPEED_Y * (fi / FPS);
    worstHandMin = Math.min(worstHandMin, rungSignedDist(rig.samplePartVerts(/LeftHand/), rungY));
  }
  for (const fi of [4, 20, 38, 54]) {
    const p = fi / N;
    setTorso(p, hipYArr[fi]);
    const trF = footTraj(mod(p + LIMB_OFF.rightFoot));
    leg('right', V(-FOOT_X, trF.y, trF.z), V(-0.14, 0.12, 0.98).normalize());
    setWorld('rightFoot', qAxis(X, -trF.pitch).multiply(rest.rightFoot.wq));
    if (trF.pitch < 0 && trF.stance) { rig.obj.updateMatrixWorld(true); setWorld('rightToes', rest.rightToes.wq); }
    worstFootMin = Math.min(worstFootMin, rungSignedDist(rig.samplePartVerts(/Right(Foot|Toe)/), trF.rungY));
  }
  const errH = worstHandMin - 0.10 * cm;
  const errF = worstFootMin - 0.10 * cm;
  if (Math.abs(errH) < 0.03 * cm && Math.abs(errF) < 0.03 * cm) break;
  HAND_GRAB_Z += errH * 0.85;
  FOOT_SOLE_CLEAR -= errF * 0.85;
  hipYArr = buildHipYArr();
}

const rec = recorder(rig, FPS);
const contact = { leftHand: [], rightHand: [], leftFoot: [], rightFoot: [] };
const knees = [], elbows = [], frames = [];
let maxArmMiss = 0, maxLegMiss = 0, maxKneeZ = -1e9;
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));
const shotLabels = ['LH-GRAB', 'RF-STEP', 'RH-REACH', 'LF-LIFT', 'RH-GRAB', 'LF-STEP', 'LH-REACH', 'RF-LIFT'];

for (let i = 0; i <= N; i++) {
  const p = mod(i / N);
  setTorso(p, hipYArr[i % N]);
  for (const [side, sx, key] of [['left', 1, 'leftHand'], ['right', -1, 'rightHand']]) {
    const q = mod(p + LIMB_OFF[key]), tr = handTraj(q);
    const res = solveClimbArm(side, sx, V(sx * (HAND_X + (tr.xOut || 0)), tr.y, tr.z), tr);
    maxArmMiss = Math.max(maxArmMiss, res.miss); elbows.push(res.elbowDeg);
    const actual = wp(side + 'Hand');
    contact[key].push({ q, y: actual.y, z: actual.z, stance: tr.stance });
  }
  for (const [side, sx, key] of [['left', 1, 'leftFoot'], ['right', -1, 'rightFoot']]) {
    const q = mod(p + LIMB_OFF[key]), tr = footTraj(q);
    // Pole lutut sempit alami di dalam bidang tiang tangga agar lutut/betis bebas dari rail samping maupun palang!
    const kneePole = V(sx * 0.14, 0.12, 0.98).normalize();
    maxLegMiss = Math.max(maxLegMiss, leg(side, V(sx * FOOT_X, tr.y, tr.z), kneePole));
    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -tr.pitch).multiply(rest[F].wq));
    if (tr.pitch < 0 && tr.stance) { rig.obj.updateMatrixWorld(true); setWorld(toe, rest[toe].wq); }
    rig.obj.updateMatrixWorld(true);
    const h = wp(side + 'UpperLeg'), kn = wp(side + 'LowerLeg'), an = wp(F);
    knees.push(deg(kn.clone().sub(h).angleTo(an.clone().sub(kn))));
    maxKneeZ = Math.max(maxKneeZ, kn.z);
    const localBall = V(0, BALL_Y, BALL_Z).applyQuaternion(rest[F].wq.clone().invert());
    const ballWorld = B[F].localToWorld(localBall.divide(B[F].getWorldScale(V())));
    contact[key].push({ q, y: ballWorld.y, z: ballWorld.z, stance: tr.stance });
  }
  rec.push(i);
  if (i < N && shotIndices.includes(i) && !cli.noFrames) {
    frames.push({ tris: rig.mesh(), cz: 0.08 * rig.height, t: +(i / FPS).toFixed(2), label: shotLabels[shotIndices.indexOf(i)] });
  }
}

const ladder = { z: +WALL_Z.toFixed(pDec), rungSpacing: +RUNG.toFixed(pDec), halfWidth: +LADDER_HALF_W.toFixed(pDec), y0: +Y0.toFixed(pDec) };
const colliders = [
  { id: 'rail_left', type: 'box', center: [+LADDER_HALF_W.toFixed(pDec), +(120 * ls).toFixed(pDec), +WALL_Z.toFixed(pDec)], size: [+railW.toFixed(pDec), +railH.toFixed(pDec), +railD.toFixed(pDec)], color: '#a67340' },
  { id: 'rail_right', type: 'box', center: [+(-LADDER_HALF_W).toFixed(pDec), +(120 * ls).toFixed(pDec), +WALL_Z.toFixed(pDec)], size: [+railW.toFixed(pDec), +railH.toFixed(pDec), +railD.toFixed(pDec)], color: '#a67340' },
];
// Setiap anak tangga bergerak kontinu -2*RUNG sepanjang 1 siklus penuh [0, T] via keys -> tidak ada lompatan wrap di tengah genggaman!
for (let mIdx = -2; mIdx <= 10; mIdx++) {
  const id = `rung_${mIdx + 2}`;
  const yStart = Y0 + mIdx * RUNG;
  const yEnd = yStart - 2 * RUNG;
  colliders.push({
    id, type: 'cylinder',
    center: [0, +yStart.toFixed(pDec), +WALL_Z.toFixed(pDec)],
    radius: +RUNG_R.toFixed(pDec), height: +(LADDER_HALF_W * 2).toFixed(pDec),
    axis: 'x', color: '#c9965b',
    keys: [
      { t: 0, p: [0, +yStart.toFixed(pDec), +WALL_Z.toFixed(pDec)] },
      { t: +T.toFixed(4), p: [0, +yEnd.toFixed(pDec), +WALL_Z.toFixed(pDec)] },
    ],
  });
}
// Deklarasi kontak eksak 1-ke-1 antara setiap tangan/kaki dengan anak tangga spesifik yang digenggam/dipijak!
const tf = f => +(f / FPS).toFixed(4);
const contacts = [
  { part: 'leftHand',  collider: 'rung_7', t0: 0,      t1: tf(STANCE_F) },
  { part: 'leftHand',  collider: 'rung_9', t0: tf(N),  t1: tf(N) },
  { part: 'rightHand', collider: 'rung_6', t0: 0,      t1: tf(STANCE_F - 42) },
  { part: 'rightHand', collider: 'rung_8', t0: tf(42), t1: tf(N) },
  { part: 'rightFoot', collider: 'rung_3', t0: tf(4),  t1: tf(4 + STANCE_F) },
  { part: 'leftFoot',  collider: 'rung_2', t0: 0,      t1: tf(STANCE_F - 38) },
  { part: 'leftFoot',  collider: 'rung_4', t0: tf(46), t1: tf(N) },
];
const clipOut = cli.clipPath('climb');
rec.save(clipOut, {
  name: 'climb', duration: +T.toFixed(4), loop: true,
  params: { speedCmPerS: 0, climbSpeedCmPerS: +(SPEED_Y * uCm).toFixed(1), rungSpacingCm: +(RUNG * uCm).toFixed(1), stance: STANCE },
  props: { ladder }, colliders, contacts,
});

let maxHandSlip = 0, maxFootSlip = 0;
for (const key of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot']) {
  for (let i = 1; i <= N; i++) {
    const a = contact[key][i - 1], b = contact[key][i];
    if (a.stance && b.stance && a.q < b.q) {
      const sl = Math.abs(b.y - a.y + SPEED_Y / FPS);
      if (key.endsWith('Hand')) maxHandSlip = Math.max(maxHandSlip, sl);
      else maxFootSlip = Math.max(maxFootSlip, sl);
    }
  }
}
const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model, climbSpeedMps: +(SPEED_Y * uCm / 100).toFixed(2), rungSpacingCm: +(RUNG * uCm).toFixed(1),
  maxHandSlipCmPerFrame: +(maxHandSlip * uCm).toFixed(3), maxFootSlipCmPerFrame: +(maxFootSlip * uCm).toFixed(3),
  maxArmIkMissCm: +(maxArmMiss * uCm).toFixed(2), maxLegIkMissCm: +(maxLegMiss * uCm).toFixed(2),
  kneeClearanceFromLadderCm: +((WALL_Z - maxKneeZ) * uCm).toFixed(1),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  loopClosed,
};
report.pass = report.maxHandSlipCmPerFrame < 1 && report.maxFootSlipCmPerFrame < 1 && report.maxArmIkMissCm < 1 && report.maxLegIkMissCm < 1 && report.kneeClearanceFromLadderCm > -1.0 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('climb')), { recursive: true });
writeFileSync(cli.reportPath('climb'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, ladder, climbSpeed: +(SPEED_Y * uCm).toFixed(2), layout: 'tall', views: ['side', 'back34'], frames }));
