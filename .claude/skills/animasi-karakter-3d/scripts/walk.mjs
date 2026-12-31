// Jalan v2: rotasi dihitung di ruang dunia, IK 2-tulang, kaki berguling tumit -> datar -> ujung.
// Output: clips/walk.json (rotasi = selisih dari rest, derajat XYZ; final = rest * delta)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
globalThis.document ||= { createElementNS: () => ({ style: {}, addEventListener() {} }) };
console.warn = () => {};
const buf = readFileSync(process.argv[2] || 'model.fbx');
const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
obj.updateMatrixWorld(true);
const B = {}, rest = {};
let P = ''; obj.traverse(o => { if (o.isBone && !P && o.name.endsWith('Hips')) P = o.name.slice(0, -4); });
obj.traverse(o => { if (o.isBone) { B[o.name.replace(P, '')] ||= o; } });
for (const [n, b] of Object.entries(B)) rest[n] = { q: b.quaternion.clone(), p: b.position.clone() };
const V = (x, y, z) => new THREE.Vector3(x, y, z), X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
const rad = THREE.MathUtils.degToRad, deg = THREE.MathUtils.radToDeg;
const wp = n => B[n].getWorldPosition(V()), wq = n => B[n].getWorldQuaternion(new THREE.Quaternion());
const restWQ = {}, restWP = {};
for (const n in B) { restWQ[n] = wq(n); restWP[n] = wp(n); }
const reset = () => { for (const n in B) { B[n].quaternion.copy(rest[n].q); B[n].position.copy(rest[n].p); } obj.updateMatrixWorld(true); };
function setWorld(n, q) { // atur orientasi dunia sebuah tulang
  const pq = B[n].parent.getWorldQuaternion(new THREE.Quaternion());
  B[n].quaternion.copy(pq.invert().multiply(q)); B[n].updateMatrixWorld(true);
}
const turn = (n, axis, a) => setWorld(n, new THREE.Quaternion().setFromAxisAngle(axis, rad(a)).multiply(wq(n)));
function aim(n, child, dir) {
  const cur = wp(child).sub(wp(n)).normalize();
  setWorld(n, new THREE.Quaternion().setFromUnitVectors(cur, dir.clone().normalize()).multiply(wq(n)));
}
// ---------- parameter ----------
const T = 1.05, FPS = 60, N = Math.round(T * FPS), STANCE = 0.6;
const HEIGHT = 177, STEP = 0.4 * HEIGHT, SPEED = 2 * STEP / T; // cm, cm/s
const L1 = rest.LeftLeg.p.length(), L2 = rest.LeftFoot.p.length();
const ankleY = restWP.LeftFoot.y;
const HEEL = { y: -ankleY, z: -6 }, BALL = { y: -ankleY, z: restWP.LeftToeBase.z - restWP.LeftFoot.z };
const FRONT = 36; // posisi pergelangan di depan pinggul saat tumit menyentuh
const smooth = x => x * x * (3 - 2 * x), lerp = (a, b, x) => a + (b - a) * x, mod = x => ((x % 1) + 1) % 1;
// posisi pergelangan (relatif badan) saat kaki berguling pada titik tumpu
function roll(flatZ, pitch, pivot) { // pitch + = ujung kaki naik
  const a = rad(pitch), y = -pivot.y, z = -pivot.z;
  return { z: flatZ + pivot.z + z * Math.cos(a) - y * Math.sin(a), y: ankleY + pivot.y + y * Math.cos(a) + z * Math.sin(a), pitch };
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
  const m = -SPEED * T * (1 - STANCE); // kecepatan sambungan sama dengan fase tapak
  const u2 = u * u, u3 = u2 * u;
  const z = (2*u3-3*u2+1)*a.z + (u3-2*u2+u)*m + (-2*u3+3*u2)*b.z + (u3-u2)*m;
  return { z, y: lerp(a.y, b.y, smooth(u)) + 7 * Math.sin(Math.PI * u) ** 2, pitch: lerp(a.pitch, b.pitch, smooth(u)) };
}
const SIDES = [['Left', 1, 0], ['Right', -1, 0.5]];
function upper(p, hipY) {
  reset();
  const c = Math.cos(2 * Math.PI * p), s = Math.sin(2 * Math.PI * p);
  B.Hips.position.set(rest.Hips.p.x + 2.5 * s, hipY, rest.Hips.p.z); obj.updateMatrixWorld(true);
  turn('Hips', Y, -5 * c); turn('Spine', X, 3); turn('Spine1', Y, 5 * c); turn('Spine2', Y, 5 * c);
  turn('Neck', Y, -3 * c); turn('Head', Y, -2 * c); turn('Head', X, -2);
  for (const [side, sx, off] of SIDES) {
    const q = 2 * Math.PI * (p + off), swing = rad(3 - 20 * Math.cos(q - 0.15));
    const elbow = rad(22 - 10 * Math.cos(q - 0.6)), out = rad(10);
    aim(side + 'Arm', side + 'ForeArm', V(sx * Math.sin(out), -Math.cos(swing), Math.sin(swing)));
    aim(side + 'ForeArm', side + 'Hand', V(sx * Math.sin(out) * 0.85, -Math.cos(swing + elbow), Math.sin(swing + elbow)));
  }
}
// ---------- tinggi pinggul: serendah yang dibutuhkan agar kedua kaki sampai ----------
const hipZ = rest.Hips.p.z;
const target = (sx, off, p) => { const f = foot(mod(p + off)); return { f, v: V(restWP[sx > 0 ? 'LeftFoot' : 'RightFoot'].x, f.y, hipZ + f.z) }; };
let hip = [];
for (let i = 0; i < N; i++) {
  const p = i / N; let y = rest.Hips.p.y - 1.5 - 2.2 * (1 + Math.cos(4 * Math.PI * p)) / 2;
  upper(p, y);
  for (const [side, sx, off] of SIDES) {
    const h = wp(side + 'UpLeg'), t = target(sx, off, p).v, max = (L1 + L2) * 0.995;
    const flat = Math.hypot(t.x - h.x, t.z - h.z), room = Math.sqrt(Math.max(max * max - flat * flat, 0));
    y = Math.min(y, y - (h.y - t.y - room));
  }
  hip.push(y);
}
const raw = [...hip];
for (let k = 0; k < 3; k++) hip = hip.map((_, i) => (hip[(i + N - 1) % N] + 2 * hip[i] + hip[(i + 1) % N]) / 4);
hip = hip.map((y, i) => Math.min(y, raw[i] + 0.4));
// ---------- pose + rekam ----------
const tracked = ['Hips','Spine','Spine1','Spine2','Neck','Head','LeftArm','RightArm','LeftForeArm','RightForeArm','LeftUpLeg','RightUpLeg','LeftLeg','RightLeg','LeftFoot','RightFoot','LeftToeBase','RightToeBase'];
const keys = Object.fromEntries(tracked.map(n => [n, []])), hipKeys = [], knees = [], contact = { Left: [], Right: [] };
let minToe = 1e9;
for (let i = 0; i <= N; i++) {
  const p = mod(i / N), t = +(i / FPS).toFixed(4);
  upper(p, hip[i % N]);
  for (const [side, sx, off] of SIDES) {
    const U = side + 'UpLeg', K = side + 'Leg', F = side + 'Foot', toe = side + 'ToeBase';
    const { f, v } = target(sx, off, p), h = wp(U), d = v.clone().sub(h);
    const len = Math.min(d.length(), (L1 + L2) * 0.999), dir = d.normalize();
    const a = Math.acos((L1*L1 + len*len - L2*L2) / (2*L1*len));
    const pole = Z.clone().addScaledVector(dir, -dir.z).normalize();
    const knee = h.clone().addScaledVector(dir, L1 * Math.cos(a)).addScaledVector(pole, L1 * Math.sin(a));
    aim(U, K, knee.clone().sub(h)); aim(K, F, v.clone().sub(wp(K)));
    setWorld(F, new THREE.Quaternion().setFromAxisAngle(X, rad(-f.pitch)).multiply(restWQ[F]));
    if (f.pitch < 0) { // jari tetap rata saat mendorong, lalu dilepas pelan saat ayun
      const qq = mod(p + off), w = qq < STANCE ? 1 : 1 - smooth(Math.min((qq - STANCE) / 0.2, 1));
      obj.updateMatrixWorld(true); setWorld(toe, wq(toe).slerp(restWQ[toe], w));
    }
    obj.updateMatrixWorld(true);
    knees.push(deg(wp(K).sub(h).angleTo(wp(F).sub(wp(K)))));
    const q = mod(p + off);
    const pt = q < 0.1 ? HEEL : BALL; // titik tumpu yang sedang menyentuh tanah
    const local = V(0, pt.y, pt.z).applyQuaternion(restWQ[F].clone().invert());
    const c = B[F].localToWorld(local.divide(B[F].getWorldScale(V())));
    contact[side].push({ q, z: c.z, y: c.y });
    minToe = Math.min(minToe, wp(toe).y);
  }
  for (const n of tracked) {
    const e = new THREE.Euler().setFromQuaternion(rest[n].q.clone().invert().multiply(B[n].quaternion), 'XYZ');
    keys[n].push({ t, v: [e.x, e.y, e.z].map(a => +deg(a).toFixed(3)) });
  }
  hipKeys.push({ t, v: B.Hips.position.clone().sub(rest.Hips.p).toArray().map(a => +a.toFixed(3)) });
}
const clip = { name: 'walk', duration: T, fps: FPS, loop: true, rotationFormat: 'euler-deg-xyz', positionUnits: 'cm, selisih dari rest',
  params: { speedCmPerS: +SPEED.toFixed(1), stepLengthCm: +STEP.toFixed(1), stance: STANCE },
  tracks: [{ bone: P + 'Hips', property: 'position', keys: hipKeys }, ...tracked.map(n => ({ bone: P + n, property: 'rotation', keys: keys[n] }))] };
mkdirSync('clips', { recursive: true });
writeFileSync('clips/walk.json', JSON.stringify(clip));
// ---------- cek ----------
let slip = 0, err = 0;
for (const side in contact) for (let i = 1; i <= N; i++) {
  const a = contact[side][i-1], b = contact[side][i];
  const same = (a.q < 0.1 && b.q < 0.1) || (a.q >= 0.1 && b.q >= 0.1 && b.q < STANCE && a.q < b.q);
  if (same) { slip = Math.max(slip, Math.abs(b.z - a.z + SPEED / FPS)); err = Math.max(err, Math.abs(b.y)); }
}
const report = { stepCm: +STEP.toFixed(1), speedMps: +(SPEED/100).toFixed(2), maxSlipCmPerFrame: +slip.toFixed(3), maxContactHeightErrorCm: +err.toFixed(2),
  kneeDeg: [Math.min(...knees), Math.max(...knees)].map(Math.round), lowestToeJointCm: +minToe.toFixed(1),
  hipBobCm: +(Math.max(...hip) - Math.min(...hip)).toFixed(1), meanHipDropCm: +(rest.Hips.p.y - hip.reduce((a,b)=>a+b)/N).toFixed(1),
  loopClosed: tracked.every(n => keys[n][0].v.join() === keys[n][N].v.join()) };
writeFileSync('report-walk.json', JSON.stringify(report, null, 1));
console.log(report);
// dump mesh untuk render pratinjau
const frames = [];
for (let k = 0; k < 8; k++) {
  const i = Math.round(k * N / 8);
  reset(); B.Hips.position.add(V(...hipKeys[i].v));
  for (const n of tracked) B[n].quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...keys[n][i].v.map(rad))));
  obj.updateMatrixWorld(true);
  const tris = [];
  obj.traverse(m => { if (!m.isSkinnedMesh) return; m.skeleton.update();
    const g = m.geometry, n = g.attributes.position.count, pts = [];
    for (let j = 0; j < n; j++) pts.push(m.localToWorld(m.getVertexPosition(j, V())).toArray().map(a => +a.toFixed(1)));
    const ix = g.index ? g.index.array : [...Array(n).keys()];
    for (let j = 0; j < ix.length; j += 3) tris.push([pts[ix[j]], pts[ix[j+1]], pts[ix[j+2]]]);
  });
  frames.push(tris);
}
console.log('titik mesh terendah per frame (cm):', frames.map(f => +f.reduce((m, t) => Math.min(m, t[0][1], t[1][1], t[2][1]), 1e9).toFixed(1)).join(' '));
writeFileSync('frames.json', JSON.stringify({ bench: null, frames: frames.map((tris, i) => ({ tris, cz: hipZ, t: i * T / 8 })) }));
