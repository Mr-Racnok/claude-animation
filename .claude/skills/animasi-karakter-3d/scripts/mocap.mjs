// Jalur Mocap Video (MediaPipe 33 world landmarks -> klip JSON 50 tulang pada FBX maupun GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/mocap.mjs [pose3d.json | --demo] [--model ...] [--bone-map ...] [--rig-limits ...] [--out-dir ...] [--name mocap] [--loop]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2), { positionalIsInput: true });
const inputPath = !cli.demo && cli.positional.length > 0 ? cli.positional[0] : null;
const clipName = cli.name || 'mocap';

const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, leg, setClavicle, setHandBlend, wp, m } = rig;
const { cm, unitToCm: uCm, legLen, UA_LEN, FA_LEN, ankleY: ankleYRest, hipSocketDrop } = m;
const armS = m.armScale * cm;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

class OneEuro1D {
  constructor(minCutoff = 1.6, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.xPrev = null; this.dxPrev = 0; this.tPrev = null;
  }
  alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / Math.max(dt, 1e-4)); }
  filter(x, t) {
    if (this.xPrev === null) { this.xPrev = x; this.tPrev = t; return x; }
    const dt = Math.max(t - this.tPrev, 1e-4), dx = (x - this.xPrev) / dt;
    const dxHat = this.alpha(this.dCutoff, dt) * dx + (1 - this.alpha(this.dCutoff, dt)) * this.dxPrev;
    const ax = this.alpha(this.minCutoff + this.beta * Math.abs(dxHat), dt);
    const xHat = ax * x + (1 - ax) * this.xPrev;
    this.xPrev = xHat; this.dxPrev = dxHat; this.tPrev = t;
    return xHat;
  }
}

const MP = {
  NOSE: 0, L_EAR: 7, R_EAR: 8,
  L_SH: 11, R_SH: 12, L_EL: 13, R_EL: 14, L_WR: 15, R_WR: 16,
  L_PNK: 17, R_PNK: 18, L_IDX: 19, R_IDX: 20, L_THM: 21, R_THM: 22,
  L_HIP: 23, R_HIP: 24, L_KN: 25, R_KN: 26, L_AN: 27, R_AN: 28,
  L_HEEL: 29, R_HEEL: 30, L_TOE: 31, R_TOE: 32,
};

function makeDemoMediaPipeData() {
  const fps = 30, dur = 4.0, n = Math.round(dur * fps);
  let seed = 4219;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1; };
  const frames = [];
  for (let i = 0; i <= n; i++) {
    const t = i / fps;
    const waveEnv = smooth((t - 0.5) / 0.55) * (1 - smooth((t - 3.0) / 0.65));
    const waveOsc = Math.sin(2 * Math.PI * 1.6 * (t - 0.9)) * waveEnv;
    const swayX = 0.045 * waveEnv, leanZ = 0.02 * waveEnv;
    const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.99 }));
    const setPt = (idx, x, y, z, jitter = 0.008) => {
      const j = (i === 0 || i === n) ? 0 : jitter;
      lm[idx] = { x: +(x + j * rand()).toFixed(4), y: +(-(y + j * rand())).toFixed(4), z: +(-(z + j * rand())).toFixed(4), visibility: 0.98 };
    };
    const hipY = 0.995 - 0.006 * waveEnv;
    setPt(MP.L_HIP, swayX + 0.09, hipY, leanZ, 0.004);
    setPt(MP.R_HIP, swayX - 0.09, hipY - 0.008 * waveEnv, leanZ, 0.004);
    setPt(MP.L_KN, swayX * 0.5 + 0.11, 0.55, 0.02, 0.005);
    setPt(MP.R_KN, swayX * 0.4 - 0.11, 0.55, 0.025 + 0.02 * waveEnv, 0.005);
    setPt(MP.L_AN, 0.12, 0.10, 0.0, 0.004);
    setPt(MP.R_AN, -0.12, 0.10, 0.01, 0.004);
    setPt(MP.L_HEEL, 0.12, 0.03, -0.05, 0.004);
    setPt(MP.R_HEEL, -0.12, 0.03, -0.04, 0.004);
    setPt(MP.L_TOE, 0.13, 0.01, 0.14, 0.004);
    setPt(MP.R_TOE, -0.13, 0.01, 0.15, 0.004);

    const shY = hipY + 0.47, tiltX = -0.03 * waveEnv;
    setPt(MP.L_SH, swayX + tiltX + 0.19, shY - 0.015 * waveEnv, leanZ - 0.01, 0.005);
    setPt(MP.R_SH, swayX + tiltX - 0.19, shY + 0.025 * waveEnv, leanZ + 0.02 * waveEnv, 0.005);
    const hdX = swayX + tiltX * 1.2;
    setPt(MP.NOSE, hdX - 0.02 * waveOsc, shY + 0.20, leanZ + 0.11, 0.005);
    setPt(MP.L_EAR, hdX + 0.08, shY + 0.21, leanZ - 0.01, 0.005);
    setPt(MP.R_EAR, hdX - 0.08, shY + 0.21, leanZ - 0.01, 0.005);

    setPt(MP.L_EL, swayX + tiltX + 0.24, shY - 0.26, leanZ - 0.02, 0.006);
    setPt(MP.L_WR, swayX + tiltX + 0.26, shY - 0.50, leanZ + 0.04, 0.006);
    setPt(MP.L_IDX, swayX + tiltX + 0.25, shY - 0.60, leanZ + 0.06, 0.006);
    setPt(MP.L_PNK, swayX + tiltX + 0.26, shY - 0.60, leanZ + 0.01, 0.006);
    setPt(MP.L_THM, swayX + tiltX + 0.24, shY - 0.55, leanZ + 0.08, 0.006);

    const rElX = lerp(swayX - 0.24, swayX - 0.42, waveEnv);
    const rElY = lerp(shY - 0.26, shY + 0.06, waveEnv);
    const rElZ = lerp(leanZ - 0.02, leanZ + 0.12, waveEnv);
    const rWrX = lerp(swayX - 0.26, swayX - 0.46 - 0.14 * waveOsc, waveEnv);
    const rWrY = lerp(shY - 0.50, shY + 0.30 - 0.03 * Math.abs(waveOsc), waveEnv);
    const rWrZ = lerp(leanZ + 0.04, leanZ + 0.18, waveEnv);
    setPt(MP.R_EL, rElX, rElY, rElZ, 0.008);
    setPt(MP.R_WR, rWrX, rWrY, rWrZ, 0.010);
    setPt(MP.R_IDX, rWrX - 0.02 * waveEnv - 0.03 * waveOsc, rWrY + (waveEnv > 0.3 ? 0.10 : -0.10), rWrZ + 0.02, 0.008);
    setPt(MP.R_PNK, rWrX - 0.06 * waveEnv - 0.03 * waveOsc, rWrY + (waveEnv > 0.3 ? 0.09 : -0.10), rWrZ - 0.02, 0.008);
    setPt(MP.R_THM, rWrX + 0.03 * waveEnv, rWrY + (waveEnv > 0.3 ? 0.05 : -0.05), rWrZ + 0.03, 0.008);
    frames.push({ t: +t.toFixed(4), worldLandmarks: lm });
  }
  return { fps, name: clipName, loop: true, source: 'demo-mediapipe-wave', frames };
}

const rawData = inputPath ? JSON.parse(readFileSync(inputPath, 'utf8')) : makeDemoMediaPipeData();
const FPS = rawData.fps || 30, rawFrames = rawData.frames || [];
if (rawFrames.length < 2) throw new Error('File mocap harus berisi minimal 2 frame dengan worldLandmarks (33 titik).');
const N = rawFrames.length - 1, DUR = +(rawFrames[N].t - rawFrames[0].t).toFixed(4);
const isLoop = cli.loop || !!rawData.loop;

const rawPts = rawFrames.map(fr => (fr.worldLandmarks || fr.landmarks).map(p => V(p.x, -p.y, -p.z)));
let legLenSum = 0;
for (const pts of rawPts) {
  legLenSum += 0.5 * (pts[MP.L_HIP].distanceTo(pts[MP.L_KN]) + pts[MP.L_KN].distanceTo(pts[MP.L_AN]) +
    pts[MP.R_HIP].distanceTo(pts[MP.R_KN]) + pts[MP.R_KN].distanceTo(pts[MP.R_AN]));
}
const SCALE = legLen / Math.max(legLenSum / rawPts.length, 0.1);

const measureAccel = (seq, idx) => {
  let sum = 0;
  for (let i = 1; i < seq.length - 1; i++) sum += seq[i + 1][idx].clone().add(seq[i - 1][idx]).addScaledVector(seq[i][idx], -2).length();
  return sum / Math.max(seq.length - 2, 1);
};
const scaledRaw = rawPts.map(pts => pts.map(p => p.clone().multiplyScalar(SCALE)));
const rawJitterCm = measureAccel(scaledRaw, MP.R_WR) * uCm;

const filters = Array.from({ length: 33 }, () => [new OneEuro1D(1.5, 0.05), new OneEuro1D(1.5, 0.05), new OneEuro1D(1.5, 0.05)]);
const smoothPts = scaledRaw.map((pts, i) => {
  const t = rawFrames[i].t;
  return pts.map((p, j) => V(filters[j][0].filter(p.x, t), filters[j][1].filter(p.y, t), filters[j][2].filter(p.z, t)));
});
if (isLoop) {
  for (let j = 0; j < 33; j++) smoothPts[N][j].copy(smoothPts[0][j]);
  for (let d = 1; d <= 3 && N - d > 0; d++) {
    const w = (1 - d / 4) * 0.5;
    for (let j = 0; j < 33; j++) smoothPts[N - d][j].lerp(smoothPts[0][j], w);
  }
}
const filteredJitterCm = measureAccel(smoothPts, MP.R_WR) * uCm;

const plantedPos = { left: null, right: null }, footLocked = { left: [], right: [] };
let minRawAnkleY = 1e9;
for (const pts of smoothPts) minRawAnkleY = Math.min(minRawAnkleY, pts[MP.L_AN].y, pts[MP.R_AN].y);
const groundOffsetY = ankleYRest - minRawAnkleY;

for (let i = 0; i <= N; i++) {
  const pts = smoothPts[i], prevPts = smoothPts[Math.max(i - 1, 0)];
  for (const [side, idx] of [['left', MP.L_AN], ['right', MP.R_AN]]) {
    const cur = pts[idx].clone(); cur.y += groundOffsetY;
    const prev = prevPts[idx].clone(); prev.y += groundOffsetY;
    const horizSpeed = Math.hypot(cur.x - prev.x, cur.z - prev.z) * FPS;
    if (cur.y <= ankleYRest + 4.5 * cm && horizSpeed < 35 * cm) {
      if (!plantedPos[side]) plantedPos[side] = V(cur.x, ankleYRest, cur.z);
      footLocked[side].push({ pos: plantedPos[side].clone(), planted: true });
    } else {
      plantedPos[side] = null; cur.y = Math.max(cur.y, ankleYRest);
      footLocked[side].push({ pos: cur, planted: false });
    }
  }
}

function basisFromLeftUp(leftVec, upVec) {
  const u = upVec.clone().normalize(), l = leftVec.clone().addScaledVector(u, -leftVec.dot(u)).normalize();
  const f = l.clone().cross(u).normalize(), l2 = u.clone().cross(f).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(l2, u, f));
}

function retargetArm(side, sx, elWorld, wrWorld, idxWorld, pnkWorld, torsoLeft) {
  const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
  const sh = wp(U), outDir = torsoLeft.clone().multiplyScalar(sx).normalize();
  const elAdj = elWorld.clone(), wrAdj = wrWorld.clone();
  if (elAdj.y < sh.y + 4 * armS) {
    // Jarak lateral aman dihitung dari lebar pinggul/paha aktual vs bahu agar tangan besar/pinggul lebar tidak menembus panggul!
    const hipExcess = Math.max(0, (m.hipHalfW + m.thighHalfW) - m.shoulderHalfW);
    const elOut = elAdj.clone().sub(sh).dot(outDir), minElOut = Math.max(13.0 * cm, hipExcess + 13.0 * cm);
    if (elOut < minElOut) elAdj.addScaledVector(outDir, minElOut - elOut);
    const wrOut = wrAdj.clone().sub(sh).dot(outDir), minWrOut = Math.max(12.5 * cm, hipExcess + 15.5 * cm);
    if (wrOut < minWrOut && wrAdj.z < sh.z + 18 * cm) wrAdj.addScaledVector(outDir, minWrOut - wrOut);
  }
  const diff = wrAdj.clone().sub(sh);
  const len = clamp(diff.length(), Math.abs(UA_LEN - FA_LEN) + 2 * armS, (UA_LEN + FA_LEN) * 0.994);
  const dir = diff.clone().normalize();
  const poleRaw = elAdj.clone().sub(sh);
  const pole = poleRaw.addScaledVector(dir, -poleRaw.dot(dir));
  if (pole.lengthSq() < 1e-6) pole.set(sx * 0.3, -0.7, -0.6);
  pole.normalize();

  const cosA = clamp((UA_LEN ** 2 + len ** 2 - FA_LEN ** 2) / (2 * UA_LEN * len), -1, 1);
  const ang = Math.acos(cosA);
  const elbowPos = sh.clone().addScaledVector(dir, UA_LEN * Math.cos(ang)).addScaledVector(pole, UA_LEN * Math.sin(ang));
  const wristPos = sh.clone().addScaledVector(dir, len);
  const uDir = elbowPos.clone().sub(sh).normalize(), fDir = wristPos.clone().sub(elbowPos).normalize();

  let hinge = uDir.clone().cross(fDir).multiplyScalar(sx);
  if (hinge.lengthSq() < 1e-4) hinge = uDir.clone().cross(pole).multiplyScalar(-sx);
  hinge.normalize();
  const uX = uDir.clone().cross(hinge).normalize(), uZ = uX.clone().cross(uDir).normalize();
  setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, uDir, uZ)));
  const fX = fDir.clone().cross(hinge).normalize(), fZ = fX.clone().cross(fDir).normalize();
  const qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, fDir, fZ));
  setWorld(E, qF);

  const handDir = idxWorld.clone().add(pnkWorld).multiplyScalar(0.5).sub(wrWorld);
  if (handDir.lengthSq() > (2 * cm) ** 2) {
    handDir.normalize();
    const hX = handDir.clone().cross(hinge).normalize(), hZ = hX.clone().cross(handDir).normalize();
    setWorld(H, qF.clone().slerp(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(hX, handDir, hZ)), 0.55));
  } else setWorld(H, qF);
  setHandBlend(side, 'relaxed', 'openReach', smooth((wrWorld.y - sh.y + 10 * armS) / (30 * armS)) * 0.85);
}

const rec = recorder(rig, FPS);
let maxSlip = 0, maxIkMiss = 0, minMeshY = 1e9, clampCount = 0;
const prevPlanted = { left: null, right: null }, frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));

for (let i = 0; i <= N; i++) {
  const pts = smoothPts[i].map(p => V(p.x, p.y + groundOffsetY, p.z));
  reset();
  const hipMid = pts[MP.L_HIP].clone().add(pts[MP.R_HIP]).multiplyScalar(0.5);
  const shMid = pts[MP.L_SH].clone().add(pts[MP.R_SH]).multiplyScalar(0.5);
  const hipLeft = pts[MP.L_HIP].clone().sub(pts[MP.R_HIP]);
  const spineUp = shMid.clone().sub(hipMid);
  const qPelvis = basisFromLeftUp(hipLeft, spineUp);

  let hipY = hipMid.y + hipSocketDrop;
  B.hips.position.copy(B.hips.parent.worldToLocal(V(hipMid.x, hipY, hipMid.z)));
  setWorld('hips', qPelvis.clone().multiply(rest.hips.wq));
  rig.obj.updateMatrixWorld(true);
  for (const side of ['left', 'right']) {
    const h = wp(side + 'UpperLeg'), ft = footLocked[side][i].pos, maxR = legLen * 0.994;
    const flat = Math.hypot(ft.x - h.x, ft.z - h.z);
    hipY = Math.min(hipY, hipY - (h.y - ft.y - Math.sqrt(Math.max(maxR * maxR - flat * flat, 0))));
  }
  B.hips.position.copy(B.hips.parent.worldToLocal(V(hipMid.x, hipY, hipMid.z)));
  setWorld('hips', qPelvis.clone().multiply(rest.hips.wq));

  const shLeft = pts[MP.L_SH].clone().sub(pts[MP.R_SH]);
  const qChest = basisFromLeftUp(shLeft, spineUp), qDeltaChest = qPelvis.clone().invert().multiply(qChest), qId = new THREE.Quaternion();
  setWorld('spine', qPelvis.clone().multiply(qId.clone().slerp(qDeltaChest, 0.30)).multiply(rest.spine.wq));
  setWorld('spine1', qPelvis.clone().multiply(qId.clone().slerp(qDeltaChest, 0.65)).multiply(rest.spine1.wq));
  setWorld('spine2', qChest.clone().multiply(rest.spine2.wq));

  const earMid = pts[MP.L_EAR].clone().add(pts[MP.R_EAR]).multiplyScalar(0.5);
  const headFwd = pts[MP.NOSE].clone().sub(earMid).normalize(), headLeft = pts[MP.L_EAR].clone().sub(pts[MP.R_EAR]).normalize();
  const qHead = basisFromLeftUp(headLeft, headFwd.clone().cross(headLeft).normalize());
  setWorld('neck', qChest.clone().slerp(qHead, 0.45).multiply(rest.neck.wq));
  setWorld('head', qHead.multiply(rest.head.wq));

  for (const [side, sx, shIdx, elIdx, wrIdx, idIdx, pkIdx] of [
    ['left', 1, MP.L_SH, MP.L_EL, MP.L_WR, MP.L_IDX, MP.L_PNK],
    ['right', -1, MP.R_SH, MP.R_EL, MP.R_WR, MP.R_IDX, MP.R_PNK],
  ]) {
    const relY = clamp((pts[elIdx].y - pts[shIdx].y) / (25 * armS), -1, 1);
    const relZ = clamp((pts[elIdx].z - pts[shIdx].z) / (25 * armS), -1, 1);
    setClavicle(side, 2 + 8 * Math.max(relY, 0), 5 * relZ);
    retargetArm(side, sx, pts[elIdx], pts[wrIdx], pts[idIdx], pts[pkIdx], shLeft);
  }

  for (const [side, knIdx, heelIdx, toeIdx] of [['left', MP.L_KN, MP.L_HEEL, MP.L_TOE], ['right', MP.R_KN, MP.R_HEEL, MP.R_TOE]]) {
    const fl = footLocked[side][i], h = wp(side + 'UpperLeg');
    const kneePole = pts[knIdx].clone().sub(h.clone().add(fl.pos).multiplyScalar(0.5));
    if (kneePole.lengthSq() < (1 * cm) ** 2) kneePole.copy(Z);
    maxIkMiss = Math.max(maxIkMiss, leg(side, fl.pos, kneePole.normalize()));
    const fDir = pts[toeIdx].clone().sub(pts[heelIdx]); fDir.y = 0;
    const yawDeg = fDir.lengthSq() > (1 * cm) ** 2 ? deg(Math.atan2(fDir.x, fDir.z)) : 0;
    setWorld(side + 'Foot', qAxis(Y, clamp(yawDeg, -45, 45)).multiply(rest[side + 'Foot'].wq));
    if (fl.planted) {
      const actual = wp(side + 'Foot');
      if (prevPlanted[side]) maxSlip = Math.max(maxSlip, actual.distanceTo(prevPlanted[side]));
      prevPlanted[side] = actual;
    } else prevPlanted[side] = null;
  }

  clampCount += rig.clampToLimits(['hips', 'spine', 'spine2', 'neck', 'head']);
  rec.push(i);

  const isShot = i < N && shotIndices.includes(i);
  if (i % 6 === 0 || isShot) {
    minMeshY = Math.min(minMeshY, rig.minMeshY());
    if (isShot && !cli.noFrames) frames.push({ tris: rig.mesh(), cz: hipMid.z, t: +(rawFrames[i].t - rawFrames[0].t).toFixed(2), label: `F${i}` });
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
const contacts = [
  { part: 'leftFoot', collider: 'floor', t0: 0, t1: DUR },
  { part: 'rightFoot', collider: 'floor', t0: 0, t1: DUR },
];
const clipOut = cli.clipPath(clipName);
rec.save(clipOut, {
  name: clipName, duration: DUR, loop: isLoop,
  params: { source: rawData.source || inputPath || 'mediapipe', filter: 'OneEuro(1.5Hz, beta=0.05)', scaleFactor: +SCALE.toFixed(4), speedCmPerS: 0 },
  colliders, contacts,
});

const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = !isLoop || saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model, source: rawData.source || inputPath, frames: rawFrames.length, durationS: DUR,
  rawJitterCm: +rawJitterCm.toFixed(3), filteredJitterCm: +filteredJitterCm.toFixed(3),
  jitterReductionPct: rawJitterCm > 1e-4 ? +((1 - filteredJitterCm / rawJitterCm) * 100).toFixed(1) : 0,
  maxSlipCmPerFrame: +(maxSlip * uCm).toFixed(3), maxIkMissCm: +(maxIkMiss * uCm).toFixed(2),
  lowestMeshCm: +(minMeshY * uCm).toFixed(2), rigLimitsClampedEvents: clampCount, loopClosed,
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.loopClosed;
mkdirSync(dirname(cli.reportPath(clipName)), { recursive: true });
writeFileSync(cli.reportPath(clipName), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, views: ['front34', 'side'], frames }));
