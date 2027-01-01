// Jalan -> berhenti -> putar 180 -> duduk — proporsi & satuan otomatis dari rig (FBX & GLB):
// Pakai: node .claude/skills/animasi-karakter-3d/scripts/sit.mjs [--model model.fbx] [--bone-map ...] [--rig-limits ...] [--out-dir ...]
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder, parseCliArgs } from './rig.mjs';

const cli = parseCliArgs(process.argv.slice(2));
const rig = await loadRig(cli.model, { boneMap: cli.boneMap, rigLimits: cli.rigLimits });
const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, m } = rig;
const { k, cm, unitToCm: uCm, ankleY, toeJointY, L1, L2, hipHalfW } = m;
const ls = m.legScale * cm;
const pDec = uCm > 10 ? 4 : 2;
const FPS = 30, DUR = 8, N = DUR * FPS, Y = V(0, 1, 0);
const fwd = a => V(Math.sin(rad(a)), 0, Math.cos(rad(a))), lft = a => V(Math.cos(rad(a)), 0, -Math.sin(rad(a)));

const TURNZ = 180 * ls;
const SEAT = 0.903 * (L2 + ankleY); // tinggi bangku ergonomis sesuai panjang betis + pergelangan aktual
const HEEL = V(0, -m.soleDrop, -m.heelBack);
const BALL = V(0, toeJointY - ankleY, m.ballFwd);
const TURN_R = Math.max(hipHalfW * 1.67, 13.5 * ls);
const WALK_X = Math.max(hipHalfW * 1.15, 9 * ls);
// Jarak ruang putar di depan bangku agar betis tidak menyenggol bibir bangku saat berputar 180°
const TURN_CLEAR = Math.max(0, (TURN_R + m.kneeThick + 4.5 * cm) - 0.63 * L1);
const around = (side, a) => lft(a).multiplyScalar((side === 'left' ? TURN_R : -TURN_R)).add(V(0, 0, TURNZ - TURN_CLEAR));
const at = (side, z) => V((side === 'left' ? WALK_X : -WALK_X), 0, z * ls);

const STEPS = [
  ['right', 0.30, 0.80, at('right', 55), 0],
  ['left',  0.90, 1.30, at('left', 120), 0],
  ['right', 1.40, 1.90, V(-WALK_X, 0, TURNZ - TURN_CLEAR), 0],
  ['left',  2.00, 2.40, around('left', 0), 0],
  ['left',  2.50, 2.80, around('left', 50), 50],
  ['right', 2.80, 3.10, around('right', 85), 85],
  ['left',  3.20, 3.50, around('left', 120), 120],
  ['right', 3.60, 3.90, around('right', 155), 155],
  ['left',  4.00, 4.30, around('left', 180), 180],
  ['right', 4.40, 4.70, around('right', 180), 180],
];
const start = { left: { p: at('left', 0), a: 0 }, right: { p: at('right', 0), a: 0 } };
const footClearY = rig.makeFootClearLUT(-40, 25, 5);

function roll(base, a, pitch, pivot) {
  const q = qAxis(Y, a), o = pivot.clone().negate().applyAxisAngle(V(1, 0, 0), rad(-pitch));
  const pos = base.clone().add(V(0, ankleY, 0)).add(pivot.clone().add(o).applyQuaternion(q));
  pos.y = footClearY(pitch) + 0.10 * cm;
  return pos;
}
function footAt(side, t) {
  let prev = start[side];
  for (const [s, t0, t1, p, a] of STEPS) {
    if (s !== side) continue;
    const amp = clamp(p.distanceTo(prev.p) / (100 * ls), 0, 1), up = -35 * amp, down = 18 * amp;
    if (t < t0 - 0.15) break;
    if (t <= t0 + 1e-6) { const pitch = up * smooth((t - t0 + 0.15) / 0.15); return { pos: roll(prev.p, prev.a, pitch, BALL), a: prev.a, pitch, plant: 'ball', ground: prev.p }; }
    if (t < t1 - 1e-6) {
      const u = smooth((t - t0) / (t1 - t0)), a2 = lerp(prev.a, a, u);
      const pos = roll(prev.p, prev.a, up, BALL).lerp(roll(p, a, down, HEEL), u);
      pos.y += 8 * ls * Math.sin(Math.PI * u);
      if (Math.abs(a - prev.a) > 1) pos.addScaledVector(lft(a2), (side === 'left' ? 1 : -1) * 3.5 * ls * Math.sin(Math.PI * u));
      return { pos, a: a2, pitch: lerp(up, down, u), plant: null, ground: prev.p.clone().lerp(p, u) };
    }
    if (t < t1 + 0.10) { const pitch = down * (1 - smooth((t - t1) / 0.10)); return { pos: roll(p, a, pitch, HEEL), a, pitch, plant: 'heel', ground: p }; }
    prev = { p, a };
  }
  return { pos: prev.p.clone().add(V(0, footClearY(0) + 0.10 * cm, 0)), a: prev.a, pitch: 0, plant: 'ball', ground: prev.p };
}

let body = [], head = [];
for (let i = 0; i <= N; i++) {
  const l = footAt('left', i / FPS), r = footAt('right', i / FPS);
  body.push(l.ground.clone().add(r.ground).multiplyScalar(.5));
  head.push((l.a + r.a) / 2);
}
const blur = (arr, mix) => { for (let n = 0; n < 20; n++) arr = arr.map((v, i) => mix(arr[Math.max(i - 1, 0)], v, arr[Math.min(i + 1, arr.length - 1)])); return arr; };
body = blur(body, (a, b, c) => a.clone().add(b).add(b).add(c).multiplyScalar(.25));
head = blur(head, (a, b, c) => (a + 2 * b + c) / 4);
const ramp = (t, t0, t1, r) => {
  const v = 1 / (t1 - t0 - r), x = clamp(t - t0, 0, t1 - t0), e = t1 - t0 - x;
  return x < r ? v * x * x / (2 * r) : e < r ? 1 - v * e * e / (2 * r) : v * (x - r / 2);
};
body.forEach((b, i) => { if (i / FPS <= 2.4) b.z = (TURNZ - TURN_CLEAR) * ramp(i / FPS, .3, 2.3, .4); });
const sitAt = t => smooth((t - 4.9) / 1.6);

// Tinggi pinggul saat duduk dikalibrasi langsung dari kulit pantat & paha ter-skinning agar menempel +0.10 cm di atas bangku (0 melayang, 0 tembus!)
let SIT_HIP_Y = SEAT + m.buttBottomDrop + 1.0 * cm;
const SIT_BACK = 0.935 * L1 + TURN_CLEAR;
const bench = { z0: +(TURNZ + 0.63 * L1).toFixed(pDec), z1: +(TURNZ + 1.64 * L1).toFixed(pDec), top: +SEAT.toFixed(pDec), half: +(45 * ls).toFixed(pDec) };

function pose(i, hipY) {
  const t = i / FPS, s = sitAt(t), a = head[i], F = fwd(a), L = lft(a);
  const feet = { left: footAt('left', t), right: footAt('right', t) };
  reset();
  const world = body[i].clone().addScaledVector(F, -SIT_BACK * s);
  world.y = lerp(hipY, SIT_HIP_Y, s);
  B.hips.position.copy(B.hips.parent.worldToLocal(world));
  rig.obj.updateMatrixWorld(true);
  setWorld('hips', qAxis(Y, a).multiply(rest.hips.wq));
  const lean = 3 + 38 * Math.sin(Math.PI * s) + 3 * s + 0.8 * s * Math.sin(2 * Math.PI * t / 4);
  turn('spine', L, lean * .5); turn('spine1', L, lean * .3); turn('spine2', L, lean * .2);
  turn('neck', L, -lean * .35); turn('head', L, -lean * .35);

  const zf = side => feet[side].pos.clone().sub(body[i]).dot(F);
  for (const [side, sx, other] of [['left', 1, 'right'], ['right', -1, 'left']]) {
    const swing = clamp((zf(other) - zf(side)) * .3 / ls, -22, 22) * (1 - s);
    setClavicle(side, lerp(-1.2, -3.0, s), swing * 0.22 + 3.5 * s);
    const dir = (sw, out) => L.clone().multiplyScalar(sx * Math.sin(rad(out))).addScaledVector(Y, -Math.cos(rad(sw))).addScaledVector(F, Math.sin(rad(sw)));
    setArmDirs(side, dir(lerp(3 + swing, 28, s), 10.5), dir(lerp(20 + swing, 66, s), lerp(7.5, 2.5, s)), 72 * s);
    const walkVel = i > 0 ? clamp(((body[i].z - body[i - 1].z) * FPS / (100 * ls)), 0, 1.5) : 0;
    bendWrist(side, lerp(3 - 6 * Math.sin(rad(swing * 2.5)) * walkVel, 14, s), lerp(-7, -3, s), 0);
    setHandPose(side, 'relaxed', { curlScale: lerp(1.0, 0.86, s) });
  }
  let miss = 0;
  for (const [side, sx] of [['left', 1], ['right', -1]]) {
    const f = feet[side];
    const pole = fwd(f.a).clone().addScaledVector(lft(f.a), sx * 0.14).normalize();
    miss = Math.max(miss, leg(side, f.pos, pole));
    setWorld(side + 'Foot', qAxis(Y, f.a).multiply(qAxis(V(1, 0, 0), -f.pitch)).multiply(rest[side + 'Foot'].wq));
    if (f.pitch < 0) setWorld(side + 'Toes', qAxis(Y, f.a).multiply(rest[side + 'Toes'].wq));
  }
  return { feet, miss };
}

// Kalibrasi eksak SIT_HIP_Y langsung dari mesh kulit pantat/paha yang berada di atas permukaan bangku saat duduk penuh (i = N)
for (let cal = 0; cal < 3; cal++) {
  pose(N, rest.hips.wp.y);
  const pts = rig.samplePartVerts(/Hips|LeftUpLeg|RightUpLeg/);
  let minSeatY = 1e9;
  for (let kIdx = 0; kIdx < pts.length; kIdx += 3) {
    const x = pts[kIdx], y = pts[kIdx + 1], z = pts[kIdx + 2];
    if (Math.abs(x) <= bench.half && z >= bench.z0 && z <= bench.z1 && y < minSeatY) minSeatY = y;
  }
  if (minSeatY < 1e8) SIT_HIP_Y -= (minSeatY - (SEAT + 0.10 * cm));
}

let hip = [];
for (let i = 0; i <= N; i++) {
  let y = rest.hips.wp.y - .8 * ls; pose(i, y);
  if (sitAt(i / FPS) === 0) for (const side of ['left', 'right']) {
    const h = wp(side + 'UpperLeg'), f = footAt(side, i / FPS).pos, flat = Math.hypot(f.x - h.x, f.z - h.z), max = (L1 + L2) * .995;
    y = Math.min(y, y - (h.y - f.y - Math.sqrt(Math.max(max * max - flat * flat, 0))));
  }
  hip.push(y);
}
const raw = [...hip];
for (let n = 0; n < 3; n++) hip = hip.map((v, i) => (hip[Math.max(i - 1, 0)] + 2 * v + hip[Math.min(i + 1, N)]) / 4);
hip = hip.map((v, i) => Math.min(v, raw[i] + .5 * cm));

// Cari waktu eksak pertama kali pantat/paha menempel <= 0.35 cm di atas bangku saat turun duduk
let benchTouchT = 6.5;
for (let i = Math.round(5.8 * FPS); i <= N; i++) {
  pose(i, hip[i]);
  const pts = rig.samplePartVerts(/Hips|LeftUpLeg|RightUpLeg/);
  let minGap = 1e9;
  for (let kIdx = 0; kIdx < pts.length; kIdx += 3) {
    const x = pts[kIdx], y = pts[kIdx + 1], z = pts[kIdx + 2];
    const ox = Math.max(0, Math.abs(x) - bench.half);
    const oy = Math.max(0, y - SEAT);
    const oz = z < bench.z0 ? bench.z0 - z : (z > bench.z1 ? z - bench.z1 : 0);
    const g = Math.hypot(ox, oy, oz);
    if (g < minGap) minGap = g;
  }
  if (minGap <= 0.35 * cm) { benchTouchT = +(i / FPS).toFixed(4); break; }
}

const rec = recorder(rig, FPS), pivot = {};
let standKnee = 0, slip = 0, miss = 0, minY = 1e9;
const frames = [], shots = [0, .55, 1.15, 1.7, 2.35, 2.75, 3.25, 3.7, 4.6, 5.45, 5.95, 7.5].map(t => Math.round(t * FPS));
for (let i = 0; i <= N; i++) {
  const r = pose(i, hip[i]); rec.push(i); miss = Math.max(miss, r.miss);
  if (i === 0) standKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  for (const side of ['left', 'right']) {
    const f = r.feet[side];
    if (!f.plant) { delete pivot[side]; continue; }
    const P = f.plant === 'ball' ? BALL : HEEL;
    const c = wp(side + 'Foot').add(P.clone().applyAxisAngle(V(1, 0, 0), rad(-f.pitch)).applyQuaternion(qAxis(Y, f.a)));
    if (pivot[side]?.plant === f.plant) slip = Math.max(slip, c.distanceTo(pivot[side].c));
    pivot[side] = { c, plant: f.plant };
  }
  if (i % 5 === 0 || shots.includes(i)) {
    minY = Math.min(minY, rig.minMeshY());
    if (shots.includes(i) && !cli.noFrames) frames.push({ tris: rig.mesh(), cz: wp('hips').z, t: i / FPS });
  }
}

const slabH = 6 * ls, legW = 4 * ls, inset = 5 * ls, benchLegH = bench.top - slabH;
const colliders = [
  { id: 'floor', type: 'plane', normal: [0, 1, 0], d: 0, visual: false },
  { id: 'bench_top', type: 'box', center: [0, +(bench.top - slabH / 2).toFixed(pDec), +((bench.z0 + bench.z1) / 2).toFixed(pDec)], size: [+(bench.half * 2).toFixed(pDec), +slabH.toFixed(pDec), +(bench.z1 - bench.z0).toFixed(pDec)], color: '#96643c' },
  { id: 'bench_leg_fl', type: 'box', center: [+(-bench.half + inset).toFixed(pDec), +(benchLegH / 2).toFixed(pDec), +(bench.z0 + inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +benchLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#825532' },
  { id: 'bench_leg_fr', type: 'box', center: [+(bench.half - inset).toFixed(pDec), +(benchLegH / 2).toFixed(pDec), +(bench.z0 + inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +benchLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#825532' },
  { id: 'bench_leg_bl', type: 'box', center: [+(-bench.half + inset).toFixed(pDec), +(benchLegH / 2).toFixed(pDec), +(bench.z1 - inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +benchLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#825532' },
  { id: 'bench_leg_br', type: 'box', center: [+(bench.half - inset).toFixed(pDec), +(benchLegH / 2).toFixed(pDec), +(bench.z1 - inset).toFixed(pDec)], size: [+legW.toFixed(pDec), +benchLegH.toFixed(pDec), +legW.toFixed(pDec)], color: '#825532' },
];
// Bangun jendela kontak kaki-lantai persis di luar fase ayun STEPS + kontak pantat-bangku sejak benar-benar menyentuh bangku
const contacts = [];
for (const side of ['left', 'right']) {
  const part = side + 'Foot';
  let cur = 0;
  for (const [s, t0, t1] of STEPS) {
    if (s !== side) continue;
    if (t0 > cur + 1e-4) contacts.push({ part, collider: 'floor', t0: +cur.toFixed(4), t1: +t0.toFixed(4) });
    cur = t1;
  }
  if (DUR > cur + 1e-4) contacts.push({ part, collider: 'floor', t0: +cur.toFixed(4), t1: DUR });
}
contacts.push({ parts: ['torso', 'leftThigh', 'rightThigh'], collider: 'bench_top', t0: benchTouchT, t1: DUR });
rec.save(cli.clipPath('sit'), { name: 'sit', duration: DUR, loop: false, props: { bench }, colliders, contacts });
const report = {
  model: cli.model,
  maxSlipCmPerFrame: +(slip * uCm).toFixed(2),
  maxIkMissCm: +(miss * uCm).toFixed(2),
  lowestMeshCm: +(minY * uCm).toFixed(2),
  standingKneeDeg: Math.round(standKnee),
  meanWalkHipDropCm: +((rest.hips.wp.y - hip.slice(10, 70).reduce((a, b) => a + b) / 60) * uCm).toFixed(1),
};
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.standingKneeDeg < 25 && report.meanWalkHipDropCm < 8;
mkdirSync(dirname(cli.reportPath('sit')), { recursive: true });
writeFileSync(cli.reportPath('sit'), JSON.stringify(report, null, 2));
console.log(report);
if (!cli.noFrames) writeFileSync(cli.framesPath(), JSON.stringify({ height: rig.height, colliders, frames, bench }));
