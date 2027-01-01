// Loncat di tempat (jump) looping — proporsi & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/jump.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandBlend, wp, wq, m } = rig;
const { k, cm, unitToCm: uCm, ankleY, toeJointY, hipZ: hipZRest, hipY, hipHalfW } = m;
const ls = m.legScale * cm;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

const FPS = 60, N = 96, T = N / FPS;
// Selaraskan T_TAKEOFF (39/60 = 0.65) & T_LAND (63/60 = 1.05) tepat di keyframe 60fps agar sub-frame pendaratan tidak melayang!
const T_CROUCH_START = 0.14, T_CROUCH_LOW = 0.49, T_TAKEOFF = 0.65, T_LAND = 1.05, T_RECOVER_LOW = 1.24, T_RECOVER_END = 1.46;
const FOOT_X = Math.max(hipHalfW * 1.35, 11.2 * k);
const BALL = { y: toeJointY - ankleY, z: m.ballFwd };
const hipYStand = hipY - 0.3 * ls;
const JUMP_H = 39 * ls;
const footClearY = rig.makeFootClearLUT(-50, 10, 5);

function rollBall(pitchDeg) {
  const a = rad(pitchDeg), y = -BALL.y, z = -BALL.z;
  return { z: hipZRest + BALL.z + z * Math.cos(a) - y * Math.sin(a), y: footClearY(pitchDeg) + 0.10 * cm, pitch: pitchDeg };
}
function evalCurve(t, pts) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i], [t1, v1] = pts[i + 1];
    if (t <= t1) return lerp(v0, v1, smooth((t - t0) / (t1 - t0)));
  }
  return pts[pts.length - 1][1];
}

function hipTargetAt(t) {
  let dy = 0, dz = 0;
  if (t < T_TAKEOFF) {
    dy = evalCurve(t, [[0, 0], [T_CROUCH_START, 0], [T_CROUCH_LOW, -26.5 * ls], [T_TAKEOFF, 5.5 * ls]]);
    dz = evalCurve(t, [[0, 0], [T_CROUCH_START, 0], [T_CROUCH_LOW, -7.5 * ls], [T_TAKEOFF, 0.5 * ls]]);
  } else if (t <= T_LAND) {
    const u = (t - T_TAKEOFF) / (T_LAND - T_TAKEOFF);
    const parab = 4 * u * (1 - u);
    const hangArc = 0.78 * parab + 0.22 * Math.sin(Math.PI * u) ** 0.75;
    dy = lerp(5.5 * ls, 2.0 * ls, u) + JUMP_H * hangArc;
    dz = lerp(0.5 * ls, -1.5 * ls, u) - 2.0 * ls * parab;
  } else {
    dy = evalCurve(t, [[T_LAND, 2.0 * ls], [T_RECOVER_LOW, -13.5 * ls], [T_RECOVER_END, 0.5 * ls], [T, 0]]);
    dz = evalCurve(t, [[T_LAND, -1.5 * ls], [T_RECOVER_LOW, -5.0 * ls], [T_RECOVER_END, 0], [T, 0]]);
  }
  return { y: hipYStand + dy, z: hipZRest + dz };
}

function footAt(t) {
  if (t <= T_TAKEOFF + 1e-6) {
    const pushU = clamp((t - 0.56) / (T_TAKEOFF - 0.56), 0, 1);
    return { ...rollBall(-40 * smooth(pushU)), grounded: true };
  }
  if (t < T_LAND - 1e-6) {
    const u = (t - T_TAKEOFF) / (T_LAND - T_TAKEOFF);
    const r0 = rollBall(-40), r1 = rollBall(-24);
    const parab = 4 * u * (1 - u);
    const hangArc = 0.78 * parab + 0.22 * Math.sin(Math.PI * u) ** 0.75;
    const tuck = Math.sin(Math.PI * clamp((u - 0.08) / 0.80, 0, 1)) ** 1.6;
    const y = lerp(r0.y, r1.y, u) + (JUMP_H + 11 * ls) * hangArc + 5 * ls * tuck;
    const z = lerp(r0.z, r1.z, u) - 8 * ls * tuck;
    const pitch = evalCurve(u, [[0, -40], [0.25, -48], [0.65, -36], [1, -24]]);
    return { y, z, pitch, grounded: false };
  }
  const landU = clamp((t - T_LAND) / 0.08, 0, 1);
  return { ...rollBall(-24 * (1 - smooth(landU))), grounded: true };
}

function setArm(side, sx, swingDeg, elbowDeg, outDeg, wristFlex, wristRad, handA, handB, handAlpha) {
  const sw = rad(swingDeg), el = rad(elbowDeg), out = rad(outDeg);
  setArmDirs(side, V(sx * Math.sin(out), -Math.cos(sw), Math.sin(sw)).normalize(),
    V(sx * Math.sin(out) * 0.55, -Math.cos(sw + el), Math.sin(sw + el)).normalize(), 0);
  bendWrist(side, wristFlex, wristRad, 0);
  setHandBlend(side, handA, handB, handAlpha);
}

function setUpper(t, hY, hZ) {
  reset();
  B.hips.position.copy(B.hips.parent.worldToLocal(V(rest.hips.wp.x, hY, hZ)));
  rig.obj.updateMatrixWorld(true);

  const lean = evalCurve(t, [[0, 1], [T_CROUCH_START, 1], [T_CROUCH_LOW, 28], [T_TAKEOFF, -4], [0.86, 5], [T_LAND, 8], [T_RECOVER_LOW, 19], [T_RECOVER_END, 1], [T, 1]]);
  turn('hips', X, lean * 0.25); turn('spine', X, lean * 0.30); turn('spine1', X, lean * 0.25); turn('spine2', X, lean * 0.20);
  const headPitch = -lean * 0.82 - evalCurve(t, [[0.55, 0], [0.78, 6], [1.05, 0], [T, 0]]);
  turn('neck', X, headPitch * 0.45); turn('head', X, headPitch * 0.55);

  const armSwing = evalCurve(t, [[0, 2], [T_CROUCH_START, 2], [T_CROUCH_LOW, -54], [T_TAKEOFF, 118], [0.79, 134], [0.95, 72], [T_LAND, 24], [T_RECOVER_LOW, -24], [T_RECOVER_END, 4], [T, 2]]);
  const elbowFlex = evalCurve(t, [[0, 14], [T_CROUCH_START, 14], [T_CROUCH_LOW, 24], [0.57, 68], [T_TAKEOFF, 34], [0.86, 48], [T_LAND, 32], [T_RECOVER_LOW, 44], [T_RECOVER_END, 16], [T, 14]]);
  const armOut = evalCurve(t, [[0, 10], [T_CROUCH_LOW, 15], [T_TAKEOFF, 17], [0.86, 20], [T_RECOVER_LOW, 16], [T, 10]]);
  const clavElev = evalCurve(t, [[0, -1], [T_CROUCH_START, -1], [T_CROUCH_LOW, -3], [T_TAKEOFF, 14], [0.80, 16], [0.98, 5], [T_LAND, 1], [T_RECOVER_LOW, -2], [T, -1]]);
  const clavProtract = evalCurve(t, [[0, 0], [T_CROUCH_LOW, -8], [T_TAKEOFF, 7], [0.85, 5], [T_RECOVER_LOW, -5], [T, 0]]);
  setClavicle('left', clavElev, clavProtract); setClavicle('right', clavElev, clavProtract);

  const wristFlex = evalCurve(t, [[0, 4], [T_CROUCH_LOW, -10], [0.58, -18], [0.74, 14], [0.96, 12], [T_LAND, -8], [T_RECOVER_LOW, 14], [T_RECOVER_END, 5], [T, 4]]);
  const wristRad = evalCurve(t, [[0, -6], [T_CROUCH_LOW, -10], [T_TAKEOFF, 6], [0.85, 4], [T_RECOVER_LOW, -8], [T, -6]]);
  let handA = 'relaxed', handB = 'relaxed', handAlpha = 0;
  if (t < T_CROUCH_LOW) { handA = 'relaxed'; handB = 'softFist'; handAlpha = 0.78 * smooth((t - T_CROUCH_START) / (T_CROUCH_LOW - T_CROUCH_START)); }
  else if (t < 0.72) { handA = 'softFist'; handB = 'openReach'; handAlpha = smooth((t - T_CROUCH_LOW) / (0.72 - T_CROUCH_LOW)); }
  else if (t < 1.04) { handA = 'openReach'; handB = 'relaxed'; handAlpha = smooth((t - 0.86) / (1.04 - 0.86)); }

  setArm('left', 1, armSwing, elbowFlex, armOut, wristFlex, wristRad, handA, handB, handAlpha);
  setArm('right', -1, armSwing, elbowFlex, armOut, wristFlex, wristRad, handA, handB, handAlpha);
  rig.obj.updateMatrixWorld(true);
}

const hipTrack = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS, ht = hipTargetAt(t), f = footAt(t);
  let y = ht.y;
  if (f.grounded) {
    setUpper(t, y, ht.z);
    for (const [side, sx] of [['left', 1], ['right', -1]]) {
      const h = wp(side + 'UpperLeg'), ft = V(sx * FOOT_X, f.y, f.z), maxR = (rig.L1 + rig.L2) * 0.994;
      const flat = Math.hypot(ft.x - h.x, ft.z - h.z);
      y = Math.min(y, y - (h.y - ft.y - Math.sqrt(Math.max(maxR * maxR - flat * flat, 0))));
    }
  }
  hipTrack.push({ y, z: ht.z });
}

const rec = recorder(rig, FPS);
let maxIkMiss = 0, maxSlip = 0, minMeshY = 1e9, maxAirMinMeshY = 0;
let standKnee = 0, crouchMaxKnee = 0, landMaxKnee = 0, hangFrames = 0;
const prevContact = { left: null, right: null };
const frames = [];
const shotTimes = [0.00, 0.48, 0.64, 0.76, 0.86, 1.04, 1.23, 1.46];
const shotLabels = ['STAND', 'CROUCH', 'TAKEOFF', 'ASCENT', 'APEX-HANG', 'PRE-LAND', 'LAND-REC', 'UPRIGHT'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const t = i / FPS, ht = hipTrack[i], f = footAt(t);
  setUpper(t, ht.y, ht.z);
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const targetAnkle = V(sx * FOOT_X, f.y, f.z);
    maxIkMiss = Math.max(maxIkMiss, leg(side, targetAnkle, V(sx * 0.10, 0, 1).normalize()));
    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -f.pitch).multiply(rest[F].wq));
    if (f.pitch < 0) {
      let w = 0;
      if (f.grounded) w = 1;
      else if (t - T_TAKEOFF < 0.08) w = 1 - smooth((t - T_TAKEOFF) / 0.08);
      else if (T_LAND - t < 0.07) w = 1 - smooth((T_LAND - t) / 0.07);
      if (w > 0) { rig.obj.updateMatrixWorld(true); setWorld(toe, wq(toe).slerp(rest[toe].wq, w)); }
    }
    rig.obj.updateMatrixWorld(true);

    const knAngle = deg(wp(side + 'LowerLeg').sub(wp(side + 'UpperLeg')).angleTo(wp(F).sub(wp(side + 'LowerLeg'))));
    if (i === 0 && side === 'left') standKnee = knAngle;
    if (t >= 0.35 && t <= 0.55) crouchMaxKnee = Math.max(crouchMaxKnee, knAngle);
    if (t >= T_LAND && t <= 1.35) landMaxKnee = Math.max(landMaxKnee, knAngle);

    if (f.grounded) {
      const localBall = V(0, BALL.y, BALL.z).applyQuaternion(rest[F].wq.clone().invert());
      const c = B[F].localToWorld(localBall.divide(B[F].getWorldScale(V())));
      if (prevContact[side]) maxSlip = Math.max(maxSlip, c.distanceTo(prevContact[side]));
      prevContact[side] = c;
    } else prevContact[side] = null;
  }
  rec.push(i);

  const isShot = shotIndices.includes(i);
  if (i % 2 === 0 || isShot || (!f.grounded && i < N)) {
    const fMinY = rig.minMeshY();
    minMeshY = Math.min(minMeshY, fMinY);
    if (!f.grounded) {
      maxAirMinMeshY = Math.max(maxAirMinMeshY, fMinY);
      if (fMinY >= 36 * ls) hangFrames++;
    }
    if (isShot && !cli.noFrames) {
      frames.push({ tris: rig.mesh(), cz: hipZRest, t: +t.toFixed(2), label: shotLabels[shotIndices.indexOf(i)], minY: +(fMinY * uCm).toFixed(1) });
    }
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
const contacts = [
  { part: 'leftFoot', collider: 'floor', t0: 0, t1: T_TAKEOFF },
  { part: 'rightFoot', collider: 'floor', t0: 0, t1: T_TAKEOFF },
  { part: 'leftFoot', collider: 'floor', t0: T_LAND, t1: T },
  { part: 'rightFoot', collider: 'floor', t0: T_LAND, t1: T },
];
const clipOut = cli.clipPath('jump');
rec.save(clipOut, {
  name: 'jump', duration: +T.toFixed(4), loop: true,
  params: { speedCmPerS: 0, jumpHeightCm: +(JUMP_H * uCm).toFixed(1), anticipationS: +(T_CROUCH_LOW - T_CROUCH_START).toFixed(2), flightDurationS: +(T_LAND - T_TAKEOFF).toFixed(2), landingRecoveryS: +(T_RECOVER_END - T_LAND).toFixed(2) },
  colliders, contacts,
});

const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model,
  durationS: +T.toFixed(2), anticipationS: +(T_CROUCH_LOW - T_CROUCH_START).toFixed(2),
  flightDurationS: +(T_LAND - T_TAKEOFF).toFixed(2), apexHangTimeS: +(hangFrames / FPS).toFixed(2),
  peakAirClearanceCm: +(maxAirMinMeshY * uCm).toFixed(1), standingKneeDeg: Math.round(standKnee),
  crouchMaxKneeDeg: Math.round(crouchMaxKnee), landingMaxKneeDeg: Math.round(landMaxKnee),
  maxSlipCmPerFrame: +(maxSlip * uCm).toFixed(3), maxIkMissCm: +(maxIkMiss * uCm).toFixed(2),
  lowestMeshCm: +(minMeshY * uCm).toFixed(2), loopClosed,
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.standingKneeDeg < 25 && report.crouchMaxKneeDeg >= 75 && report.crouchMaxKneeDeg <= 108 && report.landingMaxKneeDeg >= 48 && report.peakAirClearanceCm >= 32 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('jump')), { recursive: true });
writeFileSync(cli.reportPath('jump'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, layout: 'tall', views: ['side', 'front34'], frames }));
