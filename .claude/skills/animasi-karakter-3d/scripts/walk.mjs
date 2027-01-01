// Jalan (walk) looping — proporsi & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/walk.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq, m } = rig;
const { k, cm, unitToCm: uCm, ankleY, toeJointY, hipZ, legLen, hipHalfW } = m;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// N = 60 (genap, T = 1.00s, STANCE = 0.60) agar semua transisi tapak (0, 0.10, 0.50, 0.60, 1.00) jatuh tepat di keyframe 60fps!
const T = 1.00, FPS = 60, N = Math.round(T * FPS), STANCE = 0.6;
const STEP = 0.831 * legLen; // proporsional panjang tungkai aktual (~70.6 cm pada model.fbx, ~66.1 cm pada pria-remaja)
const SPEED = 2 * STEP / T;
const HEEL = { y: -m.soleDrop, z: -m.heelBack };
const BALL = { y: toeJointY - ankleY, z: m.ballFwd };
const FRONT = 0.424 * legLen;
const FOOT_X = Math.max(hipHalfW * 1.25, Math.abs(rest.leftFoot.wp.x));
const armOut = 10 + Math.max(0, (m.torsoHalfW / Math.max(m.shoulderHalfW, 1e-4) - 0.88) * 14);

// Kalibrasi tabel kontur telapak kaki tiap 5° (-45°..+25°) langsung dari mesh kulit ter-skinning (0 tembus, <= 0.15 cm celah!)
const footClearY = rig.makeFootClearLUT(-45, 25, 5);

function roll(flatZ, pitch, pivot) {
  const a = rad(pitch), y = -pivot.y, z = -pivot.z;
  return {
    z: flatZ + pivot.z + z * Math.cos(a) - y * Math.sin(a),
    y: footClearY(pitch) + 0.10 * cm,
    pitch,
  };
}
function stanceFoot(p) {
  const flatZ = FRONT - SPEED * T * p;
  if (p < 0.1) return roll(flatZ, lerp(20, 0, smooth(p / 0.1)), HEEL);
  if (p < 0.35) return roll(flatZ, 0, BALL);
  return roll(flatZ, -40 * smooth((p - 0.35) / 0.25), BALL);
}
function foot(p) {
  if (p < STANCE) return stanceFoot(p);
  const u = (p - STANCE) / (1 - STANCE), a = stanceFoot(STANCE - 1e-6), b = stanceFoot(0);
  const mSlope = -SPEED * T * (1 - STANCE);
  const u2 = u * u, u3 = u2 * u;
  const z = (2 * u3 - 3 * u2 + 1) * a.z + (u3 - 2 * u2 + u) * mSlope + (-2 * u3 + 3 * u2) * b.z + (u3 - u2) * mSlope;
  return { z, y: lerp(a.y, b.y, smooth(u)) + 0.088 * legLen * Math.sin(Math.PI * u) ** 1.25, pitch: lerp(a.pitch, b.pitch, smooth(u)) };
}

const SIDES = [['left', 1, 0], ['right', -1, 0.5]];

function upper(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p), s = Math.sin(2 * Math.PI * p);
  B.hips.position.copy(B.hips.parent.worldToLocal(V(rest.hips.wp.x + 0.30 * hipHalfW * s, hipY, hipZ)));
  rig.obj.updateMatrixWorld(true);

  turn('hips', Y, -5 * c);
  turn('spine', X, 3);
  turn('spine1', Y, 5 * c);
  turn('spine2', Y, 5 * c);
  turn('neck', Y, -3 * c);
  turn('head', Y, -2 * c); turn('head', X, -2);

  for (const [side, sx, off] of SIDES) {
    const q = 2 * Math.PI * (p + off);
    setClavicle(side, -1.5 + 1.2 * Math.sin(q), -3.5 * Math.cos(q - 0.15));
    const swing = rad(3 - 20 * Math.cos(q - 0.15));
    const elbow = rad(22 - 10 * Math.cos(q - 0.6));
    const out = rad(armOut);
    setArmDirs(side, V(sx * Math.sin(out), -Math.cos(swing), Math.sin(swing)),
      V(sx * Math.sin(out) * 0.85, -Math.cos(swing + elbow), Math.sin(swing + elbow)), 0);
    bendWrist(side, 4 - 8 * Math.sin(q - 0.65), -7 + 4 * Math.cos(q - 0.55), 0);
    setHandPose(side, 'relaxed', { curlScale: 0.94 + 0.14 * (-Math.cos(q - 0.35)) });
  }
}

const target = (sx, off, p) => {
  const f = foot(mod(p + off));
  return { f, v: V(sx * FOOT_X, f.y, hipZ + f.z) };
};

let hip = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  let y = rest.hips.wp.y - 0.018 * legLen - 0.026 * legLen * (1 + Math.cos(4 * Math.PI * p)) / 2;
  upper(p, y);
  for (const [side, sx, off] of SIDES) {
    const h = wp(side + 'UpperLeg'), t = target(sx, off, p).v, max = (rig.L1 + rig.L2) * 0.995;
    const flat = Math.hypot(t.x - h.x, t.z - h.z);
    y = Math.min(y, y - (h.y - t.y - Math.sqrt(Math.max(max * max - flat * flat, 0))));
  }
  hip.push(y);
}
const raw = [...hip];
for (let pass = 0; pass < 3; pass++) hip = hip.map((_, i) => (hip[(i + N - 1) % N] + 2 * hip[i] + hip[(i + 1) % N]) / 4);
hip = hip.map((y, i) => Math.min(y, raw[i] + 0.4 * cm));

const rec = recorder(rig, FPS);
const knees = [], contact = { left: [], right: [] };
let maxIkMiss = 0, minMeshY = 1e9;
const frames = [];
const shotCount = 8;
const shotIndices = Array.from({ length: shotCount }, (_, idx) => Math.round(idx * N / shotCount));

for (let i = 0; i <= N; i++) {
  const p = mod(i / N);
  upper(p, hip[i % N]);
  for (const [side, sx, off] of SIDES) {
    const { f, v } = target(sx, off, p);
    maxIkMiss = Math.max(maxIkMiss, leg(side, v, V(sx * 0.08, 0, 1).normalize()));

    const F = side + 'Foot', toe = side + 'Toes';
    setWorld(F, qAxis(X, -f.pitch).multiply(rest[F].wq));
    if (f.pitch < 0) {
      const qq = mod(p + off), w = qq < STANCE ? 1 : 1 - smooth(clamp((qq - STANCE) / 0.2, 0, 1));
      rig.obj.updateMatrixWorld(true);
      setWorld(toe, wq(toe).slerp(rest[toe].wq, w));
    }
    rig.obj.updateMatrixWorld(true);

    const h = wp(side + 'UpperLeg'), kn = wp(side + 'LowerLeg'), ft = wp(F);
    knees.push(deg(kn.clone().sub(h).angleTo(ft.clone().sub(kn))));

    const q = mod(p + off);
    const pt = q < 0.1 ? HEEL : BALL;
    const local = V(0, pt.y, pt.z).applyQuaternion(rest[F].wq.clone().invert());
    const c = B[F].localToWorld(local.divide(B[F].getWorldScale(V())));
    contact[side].push({ q, z: c.z, y: c.y - (q < 0.1 ? m.footMinY : toeJointY) });
  }
  rec.push(i);

  const isShot = i < N && shotIndices.includes(i);
  if (i % 3 === 0 || isShot) {
    minMeshY = Math.min(minMeshY, rig.minMeshY());
    if (isShot && !cli.noFrames) {
      const labels = ['L-STRIKE', 'L-STANCE', 'L-PASS', 'L-PUSH', 'R-STRIKE', 'R-STANCE', 'R-PASS', 'R-PUSH'];
      frames.push({ tris: rig.mesh(), cz: hipZ, t: +(i / FPS).toFixed(2), label: labels[shotIndices.indexOf(i)] });
    }
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
const contacts = [
  { part: 'leftFoot', collider: 'floor', t0: 0, t1: +(STANCE * T).toFixed(4) },
  { part: 'leftFoot', collider: 'floor', t0: +T.toFixed(4), t1: +T.toFixed(4) },
  { part: 'rightFoot', collider: 'floor', t0: 0, t1: +((STANCE - 0.5) * T).toFixed(4) },
  { part: 'rightFoot', collider: 'floor', t0: +(0.5 * T).toFixed(4), t1: +T.toFixed(4) },
];
const clipOut = cli.clipPath('walk');
rec.save(clipOut, {
  name: 'walk', duration: T, loop: true,
  params: { speedCmPerS: +(SPEED * uCm).toFixed(1), stepLengthCm: +(STEP * uCm).toFixed(1), stance: STANCE },
  colliders, contacts,
});

let slip = 0, err = 0;
for (const side in contact) for (let i = 1; i <= N; i++) {
  const a = contact[side][i - 1], b = contact[side][i];
  const same = (a.q < 0.1 && b.q < 0.1) || (a.q >= 0.1 && b.q >= 0.1 && b.q < STANCE && a.q < b.q);
  if (same) { slip = Math.max(slip, Math.abs(b.z - a.z + SPEED / FPS)); err = Math.max(err, Math.abs(b.y)); }
}
const saved = JSON.parse(readFileSync(clipOut, 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  model: cli.model,
  stepCm: +(STEP * uCm).toFixed(1), speedMps: +(SPEED * uCm / 100).toFixed(2),
  maxSlipCmPerFrame: +(slip * uCm).toFixed(3), maxContactHeightErrorCm: +(err * uCm).toFixed(2), maxIkMissCm: +(maxIkMiss * uCm).toFixed(2),
  lowestMeshCm: +(minMeshY * uCm).toFixed(2), kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  hipBobCm: +((Math.max(...hip) - Math.min(...hip)) * uCm).toFixed(1),
  loopClosed,
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.loopClosed;
mkdirSync(dirname(cli.reportPath('walk')), { recursive: true });
writeFileSync(cli.reportPath('walk'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, views: ['side', 'front34'], frames }));
