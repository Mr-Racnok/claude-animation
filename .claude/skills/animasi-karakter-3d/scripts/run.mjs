// Lari (run) looping — proporsi & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/run.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq, m } = rig;
const { k, cm, unitToCm: uCm, ankleY, toeJointY, hipZ, legLen, hipHalfW } = m;
const ls = m.legScale * cm; // 1.0 pada model.fbx (cm), 0.00936 pada pria-remaja (m)
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// STANCE = 13/42 (~0.3095) tepat di keyframe 13 & 34 (60fps) sehingga transisi stance->flight tidak jatuh di tengah sub-frame!
const FPS = 60, N = 42, T = N / FPS, STANCE_FRAMES = 13, STANCE = STANCE_FRAMES / N;
const SPEED = 325 * ls;
const STEP = SPEED * T / 2;
const FRONT = 24 * ls;
const FOOT_X = Math.max(hipHalfW * 1.10, 8.6 * k);
const HEEL = { y: -m.soleDrop, z: -m.heelBack };
const BALL = { y: toeJointY - ankleY, z: m.ballFwd };

// Kalibrasi tabel kontur telapak kaki tiap 5° (-50°..+15°) langsung dari mesh kulit ter-skinning!
const footClearY = rig.makeFootClearLUT(-50, 15, 5);

function roll(flatZ, pitch, pivot) {
  const a = rad(pitch), y = -pivot.y, z = -pivot.z;
  return { z: flatZ + pivot.z + z * Math.cos(a) - y * Math.sin(a), y: footClearY(pitch) + 0.10 * cm, pitch };
}
function stanceFoot(p) {
  const flatZ = FRONT - SPEED * T * p;
  if (p < 0.05) return roll(flatZ, lerp(9, 0, smooth(p / 0.05)), HEEL);
  if (p < 0.15) return roll(flatZ, 0, BALL);
  return roll(flatZ, -46 * smooth((p - 0.15) / (STANCE - 0.15)), BALL);
}
function hermite(u, p0, m0, p1, m1) {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
}

const SWING_DUR = 1 - STANCE, eps = 1e-4;
const a0 = stanceFoot(STANCE - eps), a1 = stanceFoot(STANCE - 2 * eps);
const b0 = stanceFoot(0), b1 = stanceFoot(eps);
const dz0 = ((a0.z - a1.z) / eps) * SWING_DUR;
const dy0 = Math.max(((a0.y - a1.y) / eps) * SWING_DUR, 90 * ls);
const dz1 = ((b1.z - b0.z) / eps) * SWING_DUR;
const dy1 = ((b1.y - b0.y) / eps) * SWING_DUR;

const SW_PTS = [
  { u: 0.00, z: a0.z,     y: a0.y,     vz: dz0,      vy: dy0,      pitch: a0.pitch },
  { u: 0.12, z: -43 * ls, y: 30 * ls,  vz: -20 * ls, vy: 130 * ls, pitch: -30 },
  { u: 0.30, z: -42 * ls, y: 47 * ls,  vz: 55 * ls,  vy: 20 * ls,  pitch: -18 },
  { u: 0.58, z: -1 * ls,  y: 40 * ls,  vz: 155 * ls, vy: -38 * ls, pitch: -4 },
  { u: 0.82, z: 27 * ls,  y: 23 * ls,  vz: 40 * ls,  vy: -65 * ls, pitch: 12 },
  { u: 1.00, z: b0.z,     y: b0.y,     vz: dz1,      vy: dy1,      pitch: b0.pitch },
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
const foot = p => (p < STANCE ? stanceFoot(p) : swingFoot(p));
const SIDES = [['left', 1, 0], ['right', -1, 0.5]];

function upper(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p), s = Math.sin(2 * Math.PI * p);
  B.hips.position.copy(B.hips.parent.worldToLocal(V(rest.hips.wp.x + 1.5 * ls * Math.sin(2 * Math.PI * (p + 0.05)), hipY, hipZ)));
  rig.obj.updateMatrixWorld(true);

  turn('hips', X, 3.5); turn('hips', Y, -7.5 * c); turn('hips', Z, 3.0 * s);
  turn('spine', X, 4.0); turn('spine', Y, 3.0 * c);
  turn('spine1', X, 3.0); turn('spine1', Y, 5.8 * c);
  turn('spine2', X, 2.5); turn('spine2', Y, 5.8 * c);
  turn('neck', X, -5.0); turn('neck', Y, -3.5 * c);
  turn('head', X, -6.0); turn('head', Y, -3.5 * c);

  for (const [side, sx, off] of SIDES) {
    const q = 2 * Math.PI * (p + off);
    setClavicle(side, 2.0 - 2.5 * Math.cos(q - 0.12), -6.5 * Math.cos(q - 0.12));
    const swing = rad(-12 - 36 * Math.cos(q - 0.12));
    const elbow = rad(92 - 8 * Math.cos(q - 0.18));
    const outArm = rad(12.5);
    const fwdFactor = clamp((deg(swing) + 12) / 36, 0, 1);
    const outFore = rad(lerp(9, -3, fwdFactor));
    setArmDirs(side, V(sx * Math.sin(outArm), -Math.cos(swing), Math.sin(swing)).normalize(),
      V(sx * Math.sin(outFore), -Math.cos(swing + elbow), Math.sin(swing + elbow)).normalize(), 0);
    bendWrist(side, 3 - 6 * Math.sin(q - 0.45), 2 + 4 * Math.cos(q - 0.35), 0);
    setHandPose(side, 'softFist', { curlScale: 0.94 + 0.08 * (-Math.cos(q - 0.15)) });
  }
}

const target = (sx, off, p) => {
  const f = foot(mod(p + off));
  return { f, v: V(sx * FOOT_X, f.y, hipZ + f.z) };
};

let hip = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  const bounce = Math.cos(4 * Math.PI * (p - 0.16));
  let y = rest.hips.wp.y - 1.2 * ls - 4.8 * ls * bounce;
  upper(p, y);
  for (const [side, sx, off] of SIDES) {
    const h = wp(side + 'UpperLeg'), t = target(sx, off, p).v, max = (rig.L1 + rig.L2) * 0.992;
    const flat = Math.hypot(t.x - h.x, t.z - h.z);
    y = Math.min(y, y - (h.y - t.y - Math.sqrt(Math.max(max * max - flat * flat, 0))));
  }
  hip.push(y);
}
const rawHip = [...hip];
for (let pass = 0; pass < 3; pass++) hip = hip.map((_, i) => (hip[(i + N - 1) % N] + 2 * hip[i] + hip[(i + 1) % N]) / 4);
hip = hip.map((y, i) => Math.min(y, rawHip[i] + 0.35 * cm));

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
  if (Math.abs(Math.cos(2 * Math.PI * p)) > 0.3) {
    const hipFwd = Z.clone().applyQuaternion(wq('hips').multiply(rest.hips.wq.clone().invert()));
    const chestFwd = Z.clone().applyQuaternion(wq('spine2').multiply(rest.spine2.wq.clone().invert()));
    counterRotSamples++;
    if (hipFwd.x * chestFwd.x < 0) counterRotOkCount++;
  }
  let anyStance = false, minAnkleThisFrame = 1e9;
  for (const [side, sx, off] of SIDES) {
    const { f, v } = target(sx, off, p);
    maxIkMiss = Math.max(maxIkMiss, leg(side, v, V(sx * 0.12, 0, 1).normalize()));
    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -f.pitch).multiply(rest[F].wq));
    if (f.pitch < 0) {
      const q = mod(p + off), w = q < STANCE ? 1 : 1 - smooth(clamp((q - STANCE) / 0.10, 0, 1));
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
    contact[side].push({ q, z: c.z, y: c.y - (q < 0.05 ? m.footMinY : toeJointY) });
  }
  if (i < N && !anyStance) { flightFrames++; maxFlightFootY = Math.max(maxFlightFootY, minAnkleThisFrame); }
  rec.push(i);

  const isShot = i < N && shotIndices.includes(i);
  const fMinY = rig.minMeshY();
  minMeshY = Math.min(minMeshY, fMinY);
  if (isShot && !cli.noFrames) {
    const tag = p < 0.08 ? 'L-CONTACT' : p < 0.22 ? 'L-STANCE' : p < STANCE ? 'L-PUSH' : p < 0.50 ? 'FLIGHT-1'
      : p < 0.58 ? 'R-CONTACT' : p < 0.72 ? 'R-STANCE' : p < 0.5 + STANCE ? 'R-PUSH' : 'FLIGHT-2';
    frames.push({ tris: rig.mesh(), cz: hipZ, t: +(i / FPS).toFixed(2), label: tag, minY: +(fMinY * uCm).toFixed(1) });
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
const contacts = [
  { part: 'leftFoot', collider: 'floor', t0: 0, t1: +(STANCE_FRAMES / FPS).toFixed(4) },
  { part: 'leftFoot', collider: 'floor', t0: +T.toFixed(4), t1: +T.toFixed(4) },
  { part: 'rightFoot', collider: 'floor', t0: +(0.5 * T).toFixed(4), t1: +((N / 2 + STANCE_FRAMES) / FPS).toFixed(4) },
];
const clipOut = cli.clipPath('run');
rec.save(clipOut, {
  name: 'run', duration: +T.toFixed(4), loop: true,
  params: { speedCmPerS: +(SPEED * uCm).toFixed(1), stepLengthCm: +(STEP * uCm).toFixed(1), cadenceSpm: +(120 / T).toFixed(1), stance: STANCE, flightDurationS: +((0.5 - STANCE) * T).toFixed(3) },
  colliders, contacts,
});

let slip = 0, contactErr = 0;
for (const side in contact) for (let i = 1; i <= N; i++) {
  const a = contact[side][i - 1], b = contact[side][i];
  const same = (a.q < 0.05 && b.q < 0.05) || (a.q >= 0.05 && b.q >= 0.05 && b.q < STANCE && a.q < b.q);
  if (same) { slip = Math.max(slip, Math.abs(b.z - a.z + SPEED / FPS)); contactErr = Math.max(contactErr, Math.abs(b.y)); }
}
const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const flightPerStepS = +(flightFrames / 2 / FPS).toFixed(3);

const report = {
  model: cli.model,
  cadenceSpm: +(120 / T).toFixed(1), stepCm: +(STEP * uCm).toFixed(1), speedMps: +(SPEED * uCm / 100).toFixed(2),
  flightDurationPerStepS: flightPerStepS, maxFlightMinAnkleCm: +(maxFlightFootY * uCm).toFixed(1),
  maxSlipCmPerFrame: +(slip * uCm).toFixed(3), maxContactHeightErrorCm: +(contactErr * uCm).toFixed(2),
  maxIkMissCm: +(maxIkMiss * uCm).toFixed(2), lowestMeshCm: +(minMeshY * uCm).toFixed(2),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  elbowDeg: [Math.min(...elbows), Math.max(...elbows)].map(Math.round),
  hipBobCm: +((Math.max(...hip) - Math.min(...hip)) * uCm).toFixed(1),
  counterRotationOk: counterRotSamples > 0 && counterRotOkCount === counterRotSamples,
  loopClosed,
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.flightDurationPerStepS >= 0.06 && report.counterRotationOk && report.loopClosed;
mkdirSync(dirname(cli.reportPath('run')), { recursive: true });
writeFileSync(cli.reportPath('run'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, views: ['side', 'front34'], frames }));
