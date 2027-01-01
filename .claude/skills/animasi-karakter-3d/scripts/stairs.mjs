// Jalan -> belok 90° -> berhenti -> naik 4 anak tangga — proporsi kaki/tungkai & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/stairs.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq, m } = rig;
const { k, cm, unitToCm: uCm, ankleY, toeJointY, legLen, hipHalfW } = m;
const ls = m.legScale * cm;
const pDec = uCm > 10 ? 4 : 2;
const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);

const FPS = 30, DUR = 8.0, N = Math.round(DUR * FPS);
const fwd = a => V(Math.sin(rad(a)), 0, Math.cos(rad(a)));
const lft = a => V(Math.cos(rad(a)), 0, -Math.sin(rad(a)));

const HEEL = V(0, -m.soleDrop, -m.heelBack);
const BALL = V(0, toeJointY - ankleY, m.ballFwd);

// Geometri 4 anak tangga proporsional terhadap panjang tungkai & panjang telapak kaki model aktual!
const RISE = 0.206 * legLen;
const TREAD = Math.max(28 * ls, m.footLen + 2.3 * cm); // selalu >= panjang kaki aktual + 2.3 cm margin bebas riser!
const STAIR_Z0 = Math.max(26 * ls, m.toeTipFwd + 6.0 * cm);
const STAIR_COUNT = 4, LANDING_D = 62 * ls, STAIR_W = 110 * ls;
const stairsProp = {
  z0: +STAIR_Z0.toFixed(pDec), rise: +RISE.toFixed(pDec), tread: +TREAD.toFixed(pDec),
  count: STAIR_COUNT, width: +STAIR_W.toFixed(pDec), landingDepth: +LANDING_D.toFixed(pDec),
};

const STEP_X = Math.max(hipHalfW * 1.30, 10.5 * ls);
const WALK_Z = Math.max(hipHalfW * 1.36, 11.0 * ls);
const ANKLE_ON_TREAD = m.heelBack + 0.65 * cm; // tumit aman di dalam bibir depan, ujung jari aman di depan riser berikutnya!
const stepPos = (side, stepIdx) => V(
  side === 'left' ? STEP_X : -STEP_X,
  stepIdx * RISE,
  STAIR_Z0 + (stepIdx - 1) * TREAD + (stepIdx === STAIR_COUNT ? m.heelBack + 8.2 * ls : ANKLE_ON_TREAD)
);

// Selaraskan seluruh waktu angkat & pijak langkah ke keyframe 30fps eksak (kelipatan 1/30 dtk) agar transisi tidak jatuh di tengah sub-frame!
const qf = t => +(Math.round(t * FPS) / FPS).toFixed(4);
const STEPS = [
  ['right', qf(0.25), qf(0.68), V(-72 * ls, 0,  WALK_Z), 90, 'floor'],
  ['left',  qf(0.76), qf(1.18), V(-28 * ls, 0, -WALK_Z), 90, 'floor'],
  ['right', qf(1.28), qf(1.70), V(-14 * ls, 0,   6.0 * ls), 45, 'floor'],
  ['left',  qf(1.80), qf(2.22), V( 11 * ls, 0,  -8.0 * ls), 15, 'floor'],
  ['right', qf(2.32), qf(2.72), V(-STEP_X,  0,  -4.0 * ls),  0, 'floor'],
  ['left',  qf(2.78), qf(3.08), V( STEP_X,  0,  -4.0 * ls),  0, 'floor'],
  ['right', qf(3.70), qf(4.28), stepPos('right', 1), 0, 'step_1'],
  ['left',  qf(4.42), qf(5.00), stepPos('left',  2), 0, 'step_2'],
  ['right', qf(5.14), qf(5.72), stepPos('right', 3), 0, 'step_3'],
  ['left',  qf(5.86), qf(6.44), stepPos('left',  4), 0, 'step_4'],
  ['right', qf(6.58), qf(7.16), stepPos('right', 4), 0, 'step_4'],
];
const start = {
  left:  { p: V(-115 * ls, 0, -WALK_Z), a: 90 },
  right: { p: V(-115 * ls, 0,  WALK_Z), a: 90 },
};
const footClearY = rig.makeFootClearLUT(-35, 25, 5);

function roll(base, a, pitch, pivot) {
  const q = qAxis(Y, a), o = pivot.clone().negate().applyAxisAngle(X, rad(-pitch));
  const pos = base.clone().add(V(0, ankleY, 0)).add(pivot.clone().add(o).applyQuaternion(q));
  pos.y = base.y + footClearY(pitch) + 0.10 * cm;
  return pos;
}

function footAt(side, t) {
  let prev = start[side];
  for (const [s, t0, t1, p, a] of STEPS) {
    if (s !== side) continue;
    const isStairUp = p.y - prev.p.y > 2 * cm;
    const amp = clamp(p.distanceTo(prev.p) / (90 * ls), 0, 1);
    const up = isStairUp ? -8 : -28 * amp;
    const down = isStairUp ? 0 : 16 * amp;
    if (t < t0 - 0.12) break;
    if (t <= t0 + 1e-6) {
      const pitch = up * smooth((t - t0 + 0.12) / 0.12);
      return { pos: roll(prev.p, prev.a, pitch, BALL), a: prev.a, pitch, plant: 'ball', ground: prev.p, swing: false, u: 0 };
    }
    if (t < t1 - 1e-6) {
      const u = clamp((t - t0) / (t1 - t0), 0, 1), a2 = lerp(prev.a, a, smooth(u));
      const p0 = roll(prev.p, prev.a, up, BALL), p1 = roll(p, a, down, isStairUp ? BALL : HEEL);
      let pos;
      if (isStairUp) {
        const uHoriz = smooth(clamp((u - 0.28) / 0.72, 0, 1));
        const uVert = smooth(clamp(u / 0.48, 0, 1));
        const pullBack = -2.2 * ls * Math.sin(Math.PI * clamp(u / 0.35, 0, 1));
        pos = V(lerp(p0.x, p1.x, uHoriz), lerp(p0.y, p1.y, uVert) + 0.60 * RISE * Math.sin(Math.PI * u) ** 1.15, lerp(p0.z, p1.z, uHoriz) + pullBack);
      } else {
        pos = p0.clone().lerp(p1, smooth(u));
        pos.y += 8.0 * ls * Math.sin(Math.PI * u);
      }
      const pitch = isStairUp ? lerp(up, 8, smooth(clamp(u / 0.35, 0, 1))) * (1 - smooth(clamp((u - 0.65) / 0.35, 0, 1)))
        : lerp(up, down, smooth(u));
      return { pos, a: a2, pitch, plant: null, ground: prev.p.clone().lerp(p, smooth(u)), swing: true, u };
    }
    if (t < t1 + 0.08) {
      const pitch = down * (1 - smooth((t - t1) / 0.08));
      return { pos: roll(p, a, pitch, isStairUp ? BALL : HEEL), a, pitch, plant: isStairUp ? 'ball' : 'heel', ground: p, swing: false, u: 0 };
    }
    prev = { p, a };
  }
  return { pos: prev.p.clone().add(V(0, footClearY(0) + 0.10 * cm, 0)), a: prev.a, pitch: 0, plant: 'ball', ground: prev.p, swing: false, u: 0 };
}

let body = [], heading = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS, l = footAt('left', t), r = footAt('right', t);
  body.push(l.ground.clone().add(r.ground).multiplyScalar(0.5));
  heading.push((l.a + r.a) / 2);
}
const blur = (arr, iters, mix) => { for (let n = 0; n < iters; n++) arr = arr.map((v, i) => mix(arr[Math.max(i - 1, 0)], v, arr[Math.min(i + 1, arr.length - 1)])); return arr; };
body = blur(body, 14, (a, b, c) => a.clone().add(b).add(b).add(c).multiplyScalar(0.25));
heading = blur(heading, 14, (a, b, c) => (a + 2 * b + c) / 4);

function pose(i, hipY) {
  const t = i / FPS, a = heading[i], F = fwd(a), L = lft(a);
  const feet = { left: footAt('left', t), right: footAt('right', t) };
  const climbFactor = smooth((t - 3.55) / 0.45) * (1 - smooth((t - 7.15) / 0.55));
  const stopFactor = smooth((t - 2.95) / 0.20) * (1 - smooth((t - 3.55) / 0.20));

  reset();
  B.hips.position.copy(B.hips.parent.worldToLocal(V(body[i].x, hipY, body[i].z)));
  rig.obj.updateMatrixWorld(true);
  setWorld('hips', qAxis(Y, a).multiply(rest.hips.wq));

  const lean = 3.0 * (1 - stopFactor) + 10.5 * climbFactor;
  turn('spine', L, lean * 0.45); turn('spine1', L, lean * 0.30); turn('spine2', L, lean * 0.25);
  const lookUp = -lean * 0.85 - 6 * stopFactor - 3 * climbFactor;
  turn('neck', L, lookUp * 0.45); turn('head', L, lookUp * 0.55);

  const zf = side => feet[side].pos.clone().sub(V(body[i].x, 0, body[i].z)).dot(F);
  for (const [side, sx, other] of [['left', 1, 'right'], ['right', -1, 'left']]) {
    const rawSw = clamp((zf(other) - zf(side)) * 0.38 / ls, -26, 26);
    const swing = rawSw * (1 - stopFactor), elbow = 18 + 14 * climbFactor + clamp(swing * 0.45, -4, 14);
    setClavicle(side, -1.5 + 1.5 * climbFactor, swing * 0.22);
    const dir = (sw, out) => L.clone().multiplyScalar(sx * Math.sin(rad(out))).addScaledVector(Y, -Math.cos(rad(sw))).addScaledVector(F, Math.sin(rad(sw)));
    setArmDirs(side, dir(3 + swing, 10.5), dir(3 + swing + elbow, 7.5), 0);
    const prevI = Math.max(i - 2, 0);
    const swVel = rawSw - clamp((footAt(other, prevI / FPS).pos.clone().sub(V(body[prevI].x, 0, body[prevI].z)).dot(fwd(heading[prevI])) -
      footAt(side, prevI / FPS).pos.clone().sub(V(body[prevI].x, 0, body[prevI].z)).dot(fwd(heading[prevI]))) * 0.38 / ls, -26, 26);
    bendWrist(side, 4 - clamp(swVel * 1.4, -10, 10), -7, 0);
    setHandPose(side, 'relaxed', { curlScale: 0.96 + 0.08 * climbFactor });
  }

  let miss = 0;
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const f = feet[side];
    const pole = fwd(f.a).clone().addScaledVector(lft(f.a), sx * 0.14).normalize();
    miss = Math.max(miss, leg(side, f.pos, pole));
    setWorld(side + 'Foot', qAxis(Y, f.a).multiply(qAxis(X, -f.pitch)).multiply(rest[side + 'Foot'].wq));
    if (f.pitch < 0) {
      const w = f.plant ? 1 : (1 - smooth(clamp(f.u / 0.25, 0, 1)));
      if (w > 1e-3) { rig.obj.updateMatrixWorld(true); setWorld(side + 'Toes', wq(side + 'Toes').slerp(qAxis(Y, f.a).multiply(rest[side + 'Toes'].wq), w)); }
    }
  }
  rig.obj.updateMatrixWorld(true);
  return { feet, miss };
}

let hip = [];
for (let i = 0; i <= N; i++) {
  const t = i / FPS, fL = footAt('left', t), fR = footAt('right', t);
  const supportGroundY = Math.min(fL.ground.y, fR.ground.y) * 0.35 + body[i].y * 0.65;
  let y = supportGroundY + rest.hips.wp.y - 0.5 * ls;
  pose(i, y);
  for (const side of ['left', 'right']) {
    const h = wp(side + 'UpperLeg'), f = footAt(side, t).pos, max = (rig.L1 + rig.L2) * 0.992;
    const flat = Math.hypot(f.x - h.x, f.z - h.z);
    y = Math.min(y, y - (h.y - f.y - Math.sqrt(Math.max(max * max - flat * flat, 0))));
  }
  hip.push(y);
}
const rawHip = [...hip];
for (let n = 0; n < 3; n++) hip = hip.map((v, i) => (hip[Math.max(i - 1, 0)] + 2 * v + hip[Math.min(i + 1, N)]) / 4);
hip = hip.map((v, i) => Math.min(v, rawHip[i] + 0.35 * cm));

const rec = recorder(rig, FPS), pivot = {};
let slip = 0, miss = 0, minFloorPen = 1e9, stopKnee = 0, finalKnee = 0;
const frames = [];
const shotTimes = [0.0, 0.95, 1.85, 2.55, 3.35, 4.05, 4.70, 5.45, 6.15, 6.85, 7.60, 8.0];
const shotLabels = ['WALK-1', 'WALK-2', 'TURN-1', 'TURN-2', 'STOP', 'STEP-1', 'STEP-2', 'STEP-3', 'STEP-4', 'TOP-STEP', 'LANDED', 'END'];
const shotIndices = shotTimes.map(t => Math.round(t * FPS));

for (let i = 0; i <= N; i++) {
  const r = pose(i, hip[i]); rec.push(i); miss = Math.max(miss, r.miss);
  if (i === Math.round(3.35 * FPS)) stopKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  if (i === N) finalKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  for (const side of ['left', 'right']) {
    const f = r.feet[side];
    if (!f.plant) { delete pivot[side]; continue; }
    const P = f.plant === 'ball' ? BALL : HEEL;
    const c = wp(side + 'Foot').add(P.clone().applyAxisAngle(X, rad(-f.pitch)).applyQuaternion(qAxis(Y, f.a)));
    if (pivot[side]?.plant === f.plant) slip = Math.max(slip, c.distanceTo(pivot[side].c));
    pivot[side] = { c, plant: f.plant };
  }
  const isShot = shotIndices.includes(i);
  if (i % 6 === 0 || isShot) {
    if (i / FPS < 3.7) minFloorPen = Math.min(minFloorPen, rig.minMeshY());
    if (isShot && !cli.noFrames) {
      const cz = i / FPS < 2.8 ? wp('hips').z : (STAIR_Z0 + 2.0 * TREAD);
      frames.push({ tris: rig.mesh(), cz, t: +(i / FPS).toFixed(2), label: shotLabels[shotIndices.indexOf(i)] });
    }
  }
}

const colliders = [{ id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false }];
for (let s = 0; s < STAIR_COUNT; s++) {
  const depth = s < STAIR_COUNT - 1 ? TREAD : LANDING_D, h = (s + 1) * RISE, zc = STAIR_Z0 + s * TREAD + depth / 2;
  colliders.push({
    id: `step_${s + 1}`, type: 'box',
    center: [0, +(h / 2).toFixed(pDec), +zc.toFixed(pDec)],
    size: [+STAIR_W.toFixed(pDec), +h.toFixed(pDec), +depth.toFixed(pDec)], color: '#9b958a',
  });
}
// Bangun deklarasi kontak kaki persis pada rentang pijakan lantai & tiap anak tangga (tanpa tumpang tindih fase ayun!)
const contacts = [];
for (const side of ['left', 'right']) {
  const part = side + 'Foot';
  let curCol = 'floor', curT = 0;
  for (const [s, t0, t1, , , targetCol] of STEPS) {
    if (s !== side) continue;
    if (t0 > curT + 1e-4) contacts.push({ part, collider: curCol, t0: +curT.toFixed(4), t1: +t0.toFixed(4) });
    curCol = targetCol;
    curT = t1;
  }
  if (DUR > curT + 1e-4) contacts.push({ part, collider: curCol, t0: +curT.toFixed(4), t1: DUR });
}
rec.save(cli.clipPath('stairs'), {
  name: 'stairs', duration: DUR, loop: false,
  params: { speedCmPerS: 0, stairCount: STAIR_COUNT, riseCm: +(RISE * uCm).toFixed(1), treadCm: +(TREAD * uCm).toFixed(1) },
  props: { stairs: stairsProp }, colliders, contacts,
});

const report = {
  model: cli.model, durationS: DUR, stairSteps: STAIR_COUNT, totalClimbCm: +(STAIR_COUNT * RISE * uCm).toFixed(1),
  maxSlipCmPerFrame: +(slip * uCm).toFixed(3), maxIkMissCm: +(miss * uCm).toFixed(2),
  lowestFloorMeshCm: +(minFloorPen * uCm).toFixed(2), stopKneeDeg: Math.round(stopKnee), topLandingKneeDeg: Math.round(finalKnee),
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestFloorMeshCm > -0.5 && report.stopKneeDeg < 25 && report.topLandingKneeDeg < 25;
mkdirSync(dirname(cli.reportPath('stairs')), { recursive: true });
writeFileSync(cli.reportPath('stairs'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, stairs: stairsProp, layout: 'tall', views: ['side'], frames }));
