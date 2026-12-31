// Jalan (walk) v3 via rig.mjs: rotasi ruang dunia, IK 2-tulang, kaki berguling tumit -> datar -> ujung,
// plus clavicle bahu, wrist follow-through, dan 30 tulang jari rileks alami.
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/walk.mjs [model.fbx]
// Output: clips/walk.json, report-walk.json, frames.json
import { writeFileSync, readFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';

const rig = loadRig(process.argv[2] || 'model.fbx');
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq } = rig;
const k = rig.height / 177;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const mod = x => ((x % 1) + 1) % 1;

// ---------- parameter jalan (patokan SKILL.md §10) ----------
const T = 1.05, FPS = 60, N = Math.round(T * FPS), STANCE = 0.6;
const STEP = 0.4 * rig.height, SPEED = 2 * STEP / T; // cm, cm/dtk (~1.35 m/s)
const ankleY = rest.leftFoot.wp.y;
const toeJointY = rest.leftToes.wp.y;
const HEEL = { y: -ankleY, z: -6 * k };
const BALL = { y: toeJointY - ankleY, z: rest.leftToes.wp.z - rest.leftFoot.wp.z };
const FRONT = 36 * k;
const hipZ = rest.hips.wp.z;

function roll(flatZ, pitch, pivot) { // pitch + = ujung kaki naik
  const a = rad(pitch), y = -pivot.y, z = -pivot.z;
  return {
    z: flatZ + pivot.z + z * Math.cos(a) - y * Math.sin(a),
    y: ankleY + pivot.y + y * Math.cos(a) + z * Math.sin(a),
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
  const m = -SPEED * T * (1 - STANCE);
  const u2 = u * u, u3 = u2 * u;
  const z = (2 * u3 - 3 * u2 + 1) * a.z + (u3 - 2 * u2 + u) * m + (-2 * u3 + 3 * u2) * b.z + (u3 - u2) * m;
  return { z, y: lerp(a.y, b.y, smooth(u)) + 7 * k * Math.sin(Math.PI * u) ** 2, pitch: lerp(a.pitch, b.pitch, smooth(u)) };
}

const SIDES = [['left', 1, 0], ['right', -1, 0.5]];

function upper(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p), s = Math.sin(2 * Math.PI * p);
  const hipWorld = V(rest.hips.wp.x + 2.5 * k * s, hipY, hipZ);
  B.hips.position.copy(B.hips.parent.worldToLocal(hipWorld));
  rig.obj.updateMatrixWorld(true);

  turn('hips', Y, -5 * c);
  turn('spine', X, 3);
  turn('spine1', Y, 5 * c);
  turn('spine2', Y, 5 * c);
  turn('neck', Y, -3 * c);
  turn('head', Y, -2 * c); turn('head', X, -2);

  for (const [side, sx, off] of SIDES) {
    const q = 2 * Math.PI * (p + off);
    // Gerak bahu (clavicle) halus mengikuti ayunan lengan maju/mundur
    setClavicle(side, -1.5 + 1.2 * Math.sin(q), -3.5 * Math.cos(q - 0.15));

    const swing = rad(3 - 20 * Math.cos(q - 0.15));
    const elbow = rad(22 - 10 * Math.cos(q - 0.6));
    const out = rad(10);
    const uDir = V(sx * Math.sin(out), -Math.cos(swing), Math.sin(swing));
    const fDir = V(sx * Math.sin(out) * 0.85, -Math.cos(swing + elbow), Math.sin(swing + elbow));
    setArmDirs(side, uDir, fDir, 0);

    // Wrist follow-through tertinggal ~0.1 dtk dari ayunan lengan + sedikit ulnar droop rileks
    const wristFlex = 4 - 8 * Math.sin(q - 0.65);
    const wristRad = -7 + 4 * Math.cos(q - 0.55);
    bendWrist(side, wristFlex, wristRad, 0);

    // 15 tulang jari rileks alami dengan sedikit perubahan ketegangan halus mengikuti fase ayunan
    setHandPose(side, 'relaxed', { curlScale: 0.94 + 0.14 * (-Math.cos(q - 0.35)) });
  }
}

const target = (sx, off, p) => {
  const f = foot(mod(p + off));
  return { f, v: V(rest[sx > 0 ? 'leftFoot' : 'rightFoot'].wp.x, f.y, hipZ + f.z) };
};

// ---------- tinggi pinggul adaptif agar kedua kaki 100% terjangkau ----------
let hip = [];
for (let i = 0; i < N; i++) {
  const p = i / N;
  let y = rest.hips.wp.y - 1.5 * k - 2.2 * k * (1 + Math.cos(4 * Math.PI * p)) / 2;
  upper(p, y);
  for (const [side, sx, off] of SIDES) {
    const h = wp(side + 'UpperLeg'), t = target(sx, off, p).v, max = (rig.L1 + rig.L2) * 0.995;
    const flat = Math.hypot(t.x - h.x, t.z - h.z), room = Math.sqrt(Math.max(max * max - flat * flat, 0));
    y = Math.min(y, y - (h.y - t.y - room));
  }
  hip.push(y);
}
const raw = [...hip];
for (let pass = 0; pass < 3; pass++) hip = hip.map((_, i) => (hip[(i + N - 1) % N] + 2 * hip[i] + hip[(i + 1) % N]) / 4);
hip = hip.map((y, i) => Math.min(y, raw[i] + 0.4 * k));

// ---------- pose + rekam + verifikasi ----------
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
    maxIkMiss = Math.max(maxIkMiss, leg(side, v, Z));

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
    contact[side].push({ q, z: c.z, y: c.y - (q < 0.1 ? 0 : toeJointY) });
  }
  rec.push(i);

  const isShot = i < N && shotIndices.includes(i);
  if (i % 3 === 0 || isShot) {
    const m = rig.mesh();
    let fMinY = 1e9;
    for (const tri of m) for (const pt of tri) fMinY = Math.min(fMinY, pt[1]);
    minMeshY = Math.min(minMeshY, fMinY);
    if (isShot) {
      const idx = shotIndices.indexOf(i);
      const labels = ['L-STRIKE', 'L-STANCE', 'L-PASS', 'L-PUSH', 'R-STRIKE', 'R-STANCE', 'R-PASS', 'R-PUSH'];
      frames.push({ tris: m, cz: hipZ, t: +(i / FPS).toFixed(2), label: labels[idx] });
    }
  }
}

rec.save('clips/walk.json', {
  name: 'walk', duration: T, loop: true,
  params: { speedCmPerS: +SPEED.toFixed(1), stepLengthCm: +STEP.toFixed(1), stance: STANCE },
});

let slip = 0, err = 0;
for (const side in contact) for (let i = 1; i <= N; i++) {
  const a = contact[side][i - 1], b = contact[side][i];
  const same = (a.q < 0.1 && b.q < 0.1) || (a.q >= 0.1 && b.q >= 0.1 && b.q < STANCE && a.q < b.q);
  if (same) { slip = Math.max(slip, Math.abs(b.z - a.z + SPEED / FPS)); err = Math.max(err, Math.abs(b.y)); }
}
const saved = JSON.parse(readFileSync('clips/walk.json', 'utf8'));
const loopClosed = saved.tracks.every(tr => tr.keys[0].v.join() === tr.keys[N].v.join());
const report = {
  stepCm: +STEP.toFixed(1), speedMps: +(SPEED / 100).toFixed(2),
  maxSlipCmPerFrame: +slip.toFixed(3), maxContactHeightErrorCm: +err.toFixed(2), maxIkMissCm: +maxIkMiss.toFixed(2),
  lowestMeshCm: +minMeshY.toFixed(2), kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round),
  hipBobCm: +(Math.max(...hip) - Math.min(...hip)).toFixed(1),
  loopClosed,
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.loopClosed;
writeFileSync('report-walk.json', JSON.stringify(report, null, 2));
console.log(report);
writeFileSync('frames.json', JSON.stringify({ bench: null, views: ['side', 'front34'], frames }));
