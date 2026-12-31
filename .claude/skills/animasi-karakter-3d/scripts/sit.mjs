// Jalan -> berhenti -> putar 180 -> duduk. Telapak dikunci per jejak, pinggul mengikuti kaki.
// Pakai: node sit.mjs [model.fbx]
import { writeFileSync } from 'node:fs';
import { THREE, V, rad, deg, clamp, lerp, smooth, qAxis, loadRig, recorder } from './rig.mjs';
const rig = loadRig(process.argv[2]); const { B, rest, reset, setWorld, turn, leg, setClavicle, setArmDirs, bendWrist, setHandPose, wp, wq } = rig;
const k = rig.height / 177, FPS = 30, DUR = 8, N = DUR * FPS, Y = V(0, 1, 0);
const fwd = a => V(Math.sin(rad(a)), 0, Math.cos(rad(a))), lft = a => V(Math.cos(rad(a)), 0, -Math.sin(rad(a)));
const ankleY = rest.leftFoot.wp.y, TURNZ = 180 * k, SEAT = 47 * k;
const HEEL = V(0, -ankleY, -6 * k), BALL = V(0, -ankleY, rest.leftToes.wp.z - rest.leftFoot.wp.z);
const around = (side, a) => lft(a).multiplyScalar((side === 'left' ? 10 : -10) * k).add(V(0, 0, TURNZ));
const at = (side, z) => V((side === 'left' ? 9 : -9) * k, 0, z * k);
// [kaki, mulai, selesai, posisi tujuan, arah hadap tujuan]
const STEPS = [
  ['right', .35, .80, at('right', 55), 0], ['left', .90, 1.35, at('left', 120), 0],
  ['right', 1.45, 1.90, at('right', 180), 0], ['left', 2.00, 2.40, around('left', 0), 0],
  ['left', 2.55, 2.90, around('left', 60), 60], ['right', 3.00, 3.40, around('right', 105), 105],
  ['left', 3.50, 3.85, around('left', 150), 150], ['right', 3.95, 4.30, around('right', 180), 180],
  ['left', 4.40, 4.70, around('left', 180), 180],
];
const start = { left: { p: at('left', 0), a: 0 }, right: { p: at('right', 0), a: 0 } };
function roll(base, a, pitch, pivot) { // pergelangan saat berguling; titik tumpu tetap diam
  const q = qAxis(Y, a), o = pivot.clone().negate().applyAxisAngle(V(1, 0, 0), rad(-pitch));
  return base.clone().add(V(0, ankleY, 0)).add(pivot.clone().add(o).applyQuaternion(q));
}
function footAt(side, t) {
  let prev = start[side];
  for (const [s, t0, t1, p, a] of STEPS) {
    if (s !== side) continue;
    const amp = clamp(p.distanceTo(prev.p) / (100 * k), 0, 1), up = -35 * amp, down = 18 * amp;
    if (t < t0 - .15) break;
    if (t < t0) { const pitch = up * smooth((t - t0 + .15) / .15); return { pos: roll(prev.p, prev.a, pitch, BALL), a: prev.a, pitch, plant: 'ball', ground: prev.p }; }
    if (t < t1) { const u = smooth((t - t0) / (t1 - t0)), a2 = lerp(prev.a, a, u);
      const pos = roll(prev.p, prev.a, up, BALL).lerp(roll(p, a, down, HEEL), u); pos.y += 8 * k * Math.sin(Math.PI * u);
      return { pos, a: a2, pitch: lerp(up, down, u), plant: null, ground: prev.p.clone().lerp(p, u) }; }
    if (t < t1 + .1) { const pitch = down * (1 - smooth((t - t1) / .1)); return { pos: roll(p, a, pitch, HEEL), a, pitch, plant: 'heel', ground: p }; }
    prev = { p, a };
  }
  return { pos: prev.p.clone().add(V(0, ankleY, 0)), a: prev.a, pitch: 0, plant: 'ball', ground: prev.p };
}
// lintasan badan: rata-rata kedua kaki, lalu dihaluskan
let body = [], head = [];
for (let i = 0; i <= N; i++) { const l = footAt('left', i / FPS), r = footAt('right', i / FPS);
  body.push(l.ground.clone().add(r.ground).multiplyScalar(.5)); head.push((l.a + r.a) / 2); }
const blur = (arr, mix) => { for (let n = 0; n < 20; n++) arr = arr.map((v, i) => mix(arr[Math.max(i - 1, 0)], v, arr[Math.min(i + 1, arr.length - 1)])); return arr; };
body = blur(body, (a, b, c) => a.clone().add(b).add(b).add(c).multiplyScalar(.25));
head = blur(head, (a, b, c) => (a + 2 * b + c) / 4);
// saat berjalan pinggul maju dengan kecepatan stabil (bukan berhenti di tiap jejak)
const ramp = (t, t0, t1, r) => { const v = 1 / (t1 - t0 - r), x = clamp(t - t0, 0, t1 - t0), e = t1 - t0 - x;
  return x < r ? v * x * x / (2 * r) : e < r ? 1 - v * e * e / (2 * r) : v * (x - r / 2); };
body.forEach((b, i) => { if (i / FPS <= 2.4) b.z = TURNZ * ramp(i / FPS, .3, 2.3, .4); });
const sitAt = t => smooth((t - 4.9) / 1.6);
function pose(i, hipY) {
  const t = i / FPS, s = sitAt(t), a = head[i], F = fwd(a), L = lft(a);
  const feet = { left: footAt('left', t), right: footAt('right', t) };
  reset();
  const world = body[i].clone().addScaledVector(F, -40 * k * s); world.y = lerp(hipY, SEAT + 15 * k, s);
  B.hips.position.copy(B.hips.parent.worldToLocal(world)); rig.obj.updateMatrixWorld(true);
  setWorld('hips', qAxis(Y, a).multiply(rest.hips.wq));
  const lean = 3 + 38 * Math.sin(Math.PI * s) + 3 * s + 0.8 * s * Math.sin(2 * Math.PI * t / 4);
  turn('spine', L, lean * .5); turn('spine1', L, lean * .3); turn('spine2', L, lean * .2);
  turn('neck', L, -lean * .35); turn('head', L, -lean * .35);
  const zf = side => feet[side].pos.clone().sub(body[i]).dot(F);
  for (const [side, sx, other] of [['left', 1, 'right'], ['right', -1, 'left']]) {
    const swing = clamp((zf(other) - zf(side)) * .3 / k, -22, 22) * (1 - s);
    // Bahu ikut lembut saat berjalan lalu turun santai saat duduk di bangku
    setClavicle(side, lerp(-1.2, -3.0, s), swing * 0.22 + 3.5 * s);

    const dir = (sw, out) => L.clone().multiplyScalar(sx * Math.sin(rad(out))).addScaledVector(Y, -Math.cos(rad(sw))).addScaledVector(F, Math.sin(rad(sw)));
    const uDir = dir(lerp(3 + swing, 28, s), 10);
    const fDir = dir(lerp(20 + swing, 66, s), lerp(7, 2, s));
    // Saat duduk (s -> 1), lengan bawah terpronasi +72° agar telapak tangan menumpu lembut ke bawah di atas paha!
    setArmDirs(side, uDir, fDir, 72 * s);

    // Pergelangan tangan follow-through saat berjalan, lalu melengkung lembut menumpu kontur paha saat duduk
    const walkVel = i > 0 ? clamp(((body[i].z - body[i - 1].z) * FPS / (100 * k)), 0, 1.5) : 0;
    const wristFlex = lerp(3 - 6 * Math.sin(rad(swing * 2.5)) * walkVel, 14, s);
    const wristRad = lerp(-7, -3, s);
    bendWrist(side, wristFlex, wristRad, 0);
    // Jari rileks saat berjalan & melengkung lembut di atas paha saat duduk
    setHandPose(side, 'relaxed', { curlScale: lerp(1.0, 0.86, s) });
  }
  let miss = 0;
  for (const side of ['left', 'right']) {
    const f = feet[side];
    miss = Math.max(miss, leg(side, f.pos, fwd(f.a)));
    setWorld(side + 'Foot', qAxis(Y, f.a).multiply(qAxis(V(1, 0, 0), -f.pitch)).multiply(rest[side + 'Foot'].wq));
    if (f.pitch < 0) setWorld(side + 'Toes', qAxis(Y, f.a).multiply(rest[side + 'Toes'].wq));
  }
  return { feet, miss };
}
// tinggi pinggul: turunkan sampai kedua kaki terjangkau (langkah tidak diperpendek)
let hip = [];
for (let i = 0; i <= N; i++) {
  let y = rest.hips.wp.y - .8 * k; pose(i, y);
  if (sitAt(i / FPS) === 0) for (const side of ['left', 'right']) {
    const h = wp(side + 'UpperLeg'), f = footAt(side, i / FPS).pos, flat = Math.hypot(f.x - h.x, f.z - h.z), max = (rig.L1 + rig.L2) * .995;
    y = Math.min(y, y - (h.y - f.y - Math.sqrt(Math.max(max * max - flat * flat, 0))));
  }
  hip.push(y);
}
const raw = [...hip]; for (let n = 0; n < 3; n++) hip = hip.map((v, i) => (hip[Math.max(i - 1, 0)] + 2 * v + hip[Math.min(i + 1, N)]) / 4);
hip = hip.map((v, i) => Math.min(v, raw[i] + .5));
// rekam + cek
const rec = recorder(rig, FPS), pivot = {}; let standKnee = 0; let slip = 0, miss = 0, minY = 1e9; const frames = [], shots = [0, .55, 1.15, 1.7, 2.35, 2.75, 3.25, 3.7, 4.6, 5.45, 5.95, 7.5].map(t => Math.round(t * FPS));
for (let i = 0; i <= N; i++) {
  const r = pose(i, hip[i]); rec.push(i); miss = Math.max(miss, r.miss);
  if (i === 0) standKnee = deg(wp('leftLowerLeg').sub(wp('leftUpperLeg')).angleTo(wp('leftFoot').sub(wp('leftLowerLeg'))));
  for (const side of ['left', 'right']) { const f = r.feet[side];
    if (!f.plant) { delete pivot[side]; continue; }
    const P = f.plant === 'ball' ? BALL : HEEL;
    const c = wp(side + 'Foot').add(P.clone().applyAxisAngle(V(1, 0, 0), rad(-f.pitch)).applyQuaternion(qAxis(Y, f.a)));
    if (pivot[side]?.plant === f.plant) slip = Math.max(slip, c.distanceTo(pivot[side].c));
    pivot[side] = { c, plant: f.plant };
  }
  if (i % 5 === 0 || shots.includes(i)) { const m = rig.mesh(); for (const t of m) for (const v of t) minY = Math.min(minY, v[1]);
    if (shots.includes(i)) frames.push({ tris: m, cz: wp('hips').z, t: i / FPS }); }
}
const bench = { z0: body[N].z + 27 * k, z1: body[N].z + 70 * k, top: SEAT, half: 45 * k };
rec.save('clips/sit.json', { name: 'sit', duration: DUR, loop: false, props: { bench } });
const report = { maxSlipCmPerFrame: +slip.toFixed(2), maxIkMissCm: +miss.toFixed(2), lowestMeshCm: +minY.toFixed(2), standingKneeDeg: Math.round(standKnee), meanWalkHipDropCm: +(rest.hips.wp.y - hip.slice(10, 70).reduce((a, b) => a + b) / 60).toFixed(1) };
report.pass = report.maxSlipCmPerFrame < 1 && report.maxIkMissCm < 1 && report.lowestMeshCm > -0.5 && report.standingKneeDeg < 25 && report.meanWalkHipDropCm < 8;
writeFileSync('report-sit.json', JSON.stringify(report, null, 1)); console.log(report);
writeFileSync('frames.json', JSON.stringify({ frames, bench }));
