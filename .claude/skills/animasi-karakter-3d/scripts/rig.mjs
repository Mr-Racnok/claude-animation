// Helper bersama: muat FBX, baca bone-map, rotasi ruang dunia, IK, ekspor klip.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
export { THREE };
globalThis.document ||= { createElementNS: () => ({ style: {}, addEventListener() {} }) };
console.warn = () => {};
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const rad = THREE.MathUtils.degToRad, deg = THREE.MathUtils.radToDeg;
export const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
export const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
export const qAxis = (axis, a) => new THREE.Quaternion().setFromAxisAngle(axis, rad(a));
const MIXAMO = { hips:'Hips', spine:'Spine', spine1:'Spine1', spine2:'Spine2', neck:'Neck', head:'Head',
  leftUpperArm:'LeftArm', leftLowerArm:'LeftForeArm', leftHand:'LeftHand', rightUpperArm:'RightArm', rightLowerArm:'RightForeArm', rightHand:'RightHand',
  leftUpperLeg:'LeftUpLeg', leftLowerLeg:'LeftLeg', leftFoot:'LeftFoot', leftToes:'LeftToeBase',
  rightUpperLeg:'RightUpLeg', rightLowerLeg:'RightLeg', rightFoot:'RightFoot', rightToes:'RightToeBase' };
export function loadRig(path = 'model.fbx') {
  const buf = readFileSync(path);
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  obj.updateMatrixWorld(true);
  const all = {}; obj.traverse(o => { if (o.isBone) all[o.name] ||= o; });
  let map = existsSync('bone-map.json') ? JSON.parse(readFileSync('bone-map.json')).canonical : null;
  if (!map) { const h = Object.keys(all).find(n => n.endsWith('Hips')); if (!h) throw new Error('Tidak ada tulang Hips, buat bone-map.json');
    map = Object.fromEntries(Object.entries(MIXAMO).map(([k, v]) => [k, h.slice(0, -4) + v])); }
  const B = {}; for (const k in MIXAMO) { B[k] = all[map[k]]; if (!B[k]) throw new Error('Tulang tidak ketemu: ' + k); }
  const rest = {}, wp = k => B[k].getWorldPosition(V()), wq = k => B[k].getWorldQuaternion(new THREE.Quaternion());
  for (const k in B) rest[k] = { q: B[k].quaternion.clone(), p: B[k].position.clone(), wq: wq(k), wp: wp(k) };
  const reset = () => { for (const k in B) { B[k].quaternion.copy(rest[k].q); B[k].position.copy(rest[k].p); } obj.updateMatrixWorld(true); };
  const setWorld = (k, q) => { B[k].quaternion.copy(B[k].parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); B[k].updateMatrixWorld(true); };
  const turn = (k, axis, a) => setWorld(k, qAxis(axis, a).multiply(wq(k)));
  const aim = (k, child, dir) => setWorld(k, new THREE.Quaternion().setFromUnitVectors(wp(child).sub(wp(k)).normalize(), dir.clone().normalize()).multiply(wq(k)));
  const L1 = rest.leftLowerLeg.p.length() * B.leftLowerLeg.parent.getWorldScale(V()).y;
  const L2 = rest.leftFoot.p.length() * B.leftFoot.parent.getWorldScale(V()).y;
  function leg(side, ankle, forward) { // IK 2-tulang; return sisa jarak yang tidak terjangkau
    const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot';
    const h = wp(U), d = ankle.clone().sub(h), dist = d.length(), len = clamp(dist, Math.abs(L1 - L2) + 1, (L1 + L2) * 0.999), dir = d.normalize();
    const a = Math.acos(clamp((L1*L1 + len*len - L2*L2) / (2*L1*len), -1, 1));
    const pole = forward.clone().addScaledVector(dir, -forward.dot(dir)).normalize();
    const knee = h.clone().addScaledVector(dir, L1 * Math.cos(a)).addScaledVector(pole, L1 * Math.sin(a));
    aim(U, K, knee.sub(h)); aim(K, F, ankle.clone().sub(wp(K)));
    return wp(F).distanceTo(ankle);
  }
  const skins = []; obj.traverse(m => m.isSkinnedMesh && skins.push(m));
  function mesh() { obj.updateMatrixWorld(true); const tris = [];
    for (const m of skins) { m.skeleton.update(); const g = m.geometry, n = g.attributes.position.count, pts = [];
      for (let j = 0; j < n; j++) pts.push(m.localToWorld(m.getVertexPosition(j, V())).toArray().map(a => +a.toFixed(1)));
      const ix = g.index ? g.index.array : [...Array(n).keys()];
      for (let j = 0; j < ix.length; j += 3) tris.push([pts[ix[j]], pts[ix[j+1]], pts[ix[j+2]]]); }
    return tris; }
  const box = new THREE.Box3().setFromObject(obj);
  return { obj, B, rest, reset, setWorld, turn, aim, leg, wp, wq, mesh, L1, L2, height: box.max.y - box.min.y };
}
export function recorder(rig, fps) { // rekam selisih dari rest tiap frame
  const names = Object.keys(rig.B), rot = Object.fromEntries(names.map(k => [k, []])), pos = [];
  return {
    push(i) { const t = +(i / fps).toFixed(4);
      for (const k of names) { const e = new THREE.Euler().setFromQuaternion(rig.rest[k].q.clone().invert().multiply(rig.B[k].quaternion), 'XYZ');
        rot[k].push({ t, v: [e.x, e.y, e.z].map(a => +deg(a).toFixed(3)) }); }
      pos.push({ t, v: rig.B.hips.position.clone().sub(rig.rest.hips.p).toArray().map(a => +a.toFixed(3)) }); },
    save(path, meta) { mkdirSync('clips', { recursive: true });
      writeFileSync(path, JSON.stringify({ ...meta, fps, rotationFormat: 'euler-deg-xyz', positionUnits: 'satuan model, selisih dari rest',
        tracks: [{ bone: rig.B.hips.name, property: 'position', keys: pos }, ...names.map(k => ({ bone: rig.B[k].name, property: 'rotation', keys: rot[k] }))] })); },
  };
}
