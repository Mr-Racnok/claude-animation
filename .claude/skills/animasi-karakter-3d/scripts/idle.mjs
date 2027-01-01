// Diam / Idle looping (8 detik) — unit- & proporsi-independen (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/idle.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, m } = rig;
const { k, cm, unitToCm: uCm, ankleY, hipZ: hipZRest, hipY, hipHalfW } = m;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

const FPS = 30, T = 8.0, N = Math.round(T * FPS), BREATH_CYCLES = 2;
const FOOT_X = Math.max(hipHalfW * 1.40, 12.2 * k);
const hipYStand = hipY - 0.6 * k;
const shiftLat = 0.65 * hipHalfW; // pindah beban proporsional lebar pinggul
const armOutBase = 9.5 + Math.max(0, (m.torsoHalfW / Math.max(m.shoulderHalfW, 1e-4) - 0.88) * 14);

function pNoise(p, seed = 0) {
  const w = 2 * Math.PI * p;
  return 0.50 * Math.sin(w + seed) + 0.30 * Math.sin(2 * w + seed * 2.3 + 1.1) +
    0.15 * Math.sin(3 * w + seed * 3.7 + 2.4) + 0.05 * Math.sin(5 * w + seed * 1.7 + 0.6);
}
function evalCurve(t, pts) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
    if (t <= t1) return lerp(v0, v1, smooth((t - t0) / (t1 - t0)));
  }
  return pts[pts.length - 1][1];
}
const weightShiftAt = t => evalCurve(t, [
  [0.0, 0.0], [0.9, 0.0], [2.3, 1.0], [3.3, 1.0], [4.6, 0.0], [6.0, -1.0], [7.0, -1.0], [8.0, 0.0],
]);

function pose(i, hY) {
  const p = (i % N) / N, t = p * T;
  const shift = weightShiftAt(t);
  const breath = Math.sin(2 * Math.PI * BREATH_CYCLES * p - 0.5);
  const breathLag = Math.sin(2 * Math.PI * BREATH_CYCLES * p - 0.85);
  const nPitch = 0.5 * pNoise(p, 0.4), nYaw = 0.55 * pNoise(p, 2.1), nRoll = 0.45 * pNoise(p, 4.3);

  reset();
  const hipX = rest.hips.wp.x + shiftLat * shift + 0.35 * k * pNoise(p, 5.2);
  const hipZ = hipZRest + 0.5 * k * pNoise(p, 1.5) - 0.6 * k * Math.abs(shift);
  B.hips.position.copy(B.hips.parent.worldToLocal(V(hipX, hY, hipZ)));
  rig.obj.updateMatrixWorld(true);

  turn('hips', Z, 3.2 * shift + nRoll * 0.4);
  turn('hips', Y, -3.8 * shift + nYaw * 0.5);
  turn('hips', X, 0.8 + nPitch * 0.4);

  const chestBreath = 1.5 * breath, spineCounterRoll = -3.6 * shift + nRoll * 0.5;
  turn('spine', Z, spineCounterRoll * 0.40);  turn('spine', Y, 1.8 * shift + nYaw * 0.4); turn('spine', X, -chestBreath * 0.25 + nPitch * 0.4);
  turn('spine1', Z, spineCounterRoll * 0.35); turn('spine1', Y, 1.4 * shift);             turn('spine1', X, -chestBreath * 0.45);
  turn('spine2', Z, spineCounterRoll * 0.25); turn('spine2', Y, 1.0 * shift);             turn('spine2', X, -chestBreath * 0.50);

  const headYaw = 5.5 * shift + 1.8 * pNoise(p, 3.3);
  const headPitch = -1.2 + 0.6 * breathLag + 0.9 * pNoise(p, 6.1);
  turn('neck', Y, headYaw * 0.45); turn('neck', X, headPitch * 0.45); turn('neck', Z, -0.6 * shift);
  turn('head', Y, headYaw * 0.55); turn('head', X, headPitch * 0.55); turn('head', Z, -0.6 * shift);

  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    setClavicle(side, -1.5 + 1.3 * breathLag - 1.2 * sx * shift, 0.5 - 0.8 * breathLag + 1.2 * sx * shift);
    const out = rad(armOutBase + 0.9 * breathLag + 1.4 * sx * shift + 0.4 * pNoise(p, sx * 2.5));
    const swing = rad(1.5 - 1.2 * sx * shift + 0.8 * pNoise(p, sx * 1.2));
    const elbow = rad(14.5 + 2.0 * breathLag - 1.5 * sx * shift);
    setArmDirs(side, V(sx * Math.sin(out), -Math.cos(swing), Math.sin(swing)),
      V(sx * Math.sin(out) * 0.72, -Math.cos(swing + elbow), Math.sin(swing + elbow)), 0);
    bendWrist(side, 5 + 2.5 * breathLag, -7 + 1.5 * pNoise(p, sx * 4.0), 0);
    setHandPose(side, 'relaxed', { curlScale: 0.96 + 0.08 * breathLag });
  }

  let maxMiss = 0;
  const kneeAngles = [];
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const footPos = V(sx * FOOT_X, ankleY, hipZRest + (sx > 0 ? 1.0 : -1.0) * k);
    const turnout = sx * 6;
    maxMiss = Math.max(maxMiss, leg(side, footPos, V(Math.sin(rad(turnout)), 0, Math.cos(rad(turnout)))));
    setWorld(side + 'Foot', qAxis(Y, turnout).multiply(rest[side + 'Foot'].wq));
    rig.obj.updateMatrixWorld(true);
    kneeAngles.push(deg(wp(side + 'LowerLeg').sub(wp(side + 'UpperLeg')).angleTo(wp(side + 'Foot').sub(wp(side + 'LowerLeg')))));
  }
  return { maxMiss, kneeAngles };
}

const hipYs = [];
for (let i = 0; i < N; i++) {
  const sh = weightShiftAt((i / N) * T);
  let y = hipYStand - 0.9 * k * Math.abs(sh);
  pose(i, y);
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const h = wp(side + 'UpperLeg'), f = V(sx * FOOT_X, ankleY, hipZRest + (sx > 0 ? 1.0 : -1.0) * k);
    const maxR = (rig.L1 + rig.L2) * 0.994;
    const flat = Math.hypot(f.x - h.x, f.z - h.z);
    y = Math.min(y, y - (h.y - f.y - Math.sqrt(Math.max(maxR * maxR - flat * flat, 0))));
  }
  hipYs.push(y);
}

const rec = recorder(rig, FPS);
let maxIkMiss = 0, maxSlip = 0, minMeshY = 1e9, maxKnee = 0, minKnee = 1e9;
const prevFoot = { left: null, right: null };
const frames = [];
const shotTimes = [0.0, 1.0, 2.3, 3.3, 4.6, 6.0, 7.0, 7.8];
const shotLabels = ['CENTER', 'INHALE', 'SHIFT-L', 'HOLD-L', 'CENTER-2', 'SHIFT-R', 'HOLD-R', 'RETURN'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const r = pose(i, hipYs[i % N]);
  rec.push(i);
  maxIkMiss = Math.max(maxIkMiss, r.maxMiss);
  for (const ka of r.kneeAngles) { maxKnee = Math.max(maxKnee, ka); minKnee = Math.min(minKnee, ka); }
  for (const side of ['left', 'right']) {
    const fp = wp(side + 'Foot');
    if (prevFoot[side]) maxSlip = Math.max(maxSlip, fp.distanceTo(prevFoot[side]));
    prevFoot[side] = fp;
  }
  const isShot = i < N && shotIndices.includes(i);
  if (i % 10 === 0 || isShot) {
    minMeshY = Math.min(minMeshY, rig.minMeshY());
    if (isShot && !cli.noFrames) {
      frames.push({ tris: rig.mesh(), cz: hipZRest, t: +(i / FPS).toFixed(2), label: shotLabels[shotIndices.indexOf(i)] });
    }
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
const contacts = [
  { part: 'leftFoot', collider: 'floor', t0: 0, t1: T },
  { part: 'rightFoot', collider: 'floor', t0: 0, t1: T },
];
const clipOut = cli.clipPath('idle');
rec.save(clipOut, {
  name: 'idle', duration: T, loop: true,
  params: { speedCmPerS: 0, breathsPerMin: +(BREATH_CYCLES * 60 / T).toFixed(1), weightShiftCm: +(shiftLat * uCm).toFixed(1) },
  colliders, contacts,
});

const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model,
  durationS: T,
  breathsPerMin: +(BREATH_CYCLES * 60 / T).toFixed(1),
  weightShiftLateralCm: +(shiftLat * uCm).toFixed(1),
  maxSlipCmPerFrame: +(maxSlip * uCm).toFixed(4),
  maxIkMissCm: +(maxIkMiss * uCm).toFixed(3),
  lowestMeshCm: +(minMeshY * uCm).toFixed(2),
  kneeDeg: [Math.round(minKnee), Math.round(maxKnee)],
  loopClosed,
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.kneeDeg[1] < 25 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('idle')), { recursive: true });
writeFileSync(cli.reportPath('idle'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, views: ['front34', 'side'], frames }));
