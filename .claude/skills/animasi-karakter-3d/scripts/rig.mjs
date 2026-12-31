// Helper bersama: muat FBX, baca bone-map, rotasi ruang dunia, IK, clavicle, pergelangan tangan, 30 tulang jari, ekspor klip.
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

const CORE_MIXAMO = {
  hips:'Hips', spine:'Spine', spine1:'Spine1', spine2:'Spine2', neck:'Neck', head:'Head',
  leftUpperArm:'LeftArm', leftLowerArm:'LeftForeArm', leftHand:'LeftHand',
  rightUpperArm:'RightArm', rightLowerArm:'RightForeArm', rightHand:'RightHand',
  leftUpperLeg:'LeftUpLeg', leftLowerLeg:'LeftLeg', leftFoot:'LeftFoot', leftToes:'LeftToeBase',
  rightUpperLeg:'RightUpLeg', rightLowerLeg:'RightLeg', rightFoot:'RightFoot', rightToes:'RightToeBase',
};
const OPT_MIXAMO = {
  leftShoulder:'LeftShoulder', rightShoulder:'RightShoulder',
  leftThumb1:'LeftHandThumb1', leftThumb2:'LeftHandThumb2', leftThumb3:'LeftHandThumb3',
  leftIndex1:'LeftHandIndex1', leftIndex2:'LeftHandIndex2', leftIndex3:'LeftHandIndex3',
  leftMiddle1:'LeftHandMiddle1', leftMiddle2:'LeftHandMiddle2', leftMiddle3:'LeftHandMiddle3',
  leftRing1:'LeftHandRing1', leftRing2:'LeftHandRing2', leftRing3:'LeftHandRing3',
  leftPinky1:'LeftHandPinky1', leftPinky2:'LeftHandPinky2', leftPinky3:'LeftHandPinky3',
  rightThumb1:'RightHandThumb1', rightThumb2:'RightHandThumb2', rightThumb3:'RightHandThumb3',
  rightIndex1:'RightHandIndex1', rightIndex2:'RightHandIndex2', rightIndex3:'RightHandIndex3',
  rightMiddle1:'RightHandMiddle1', rightMiddle2:'RightHandMiddle2', rightMiddle3:'RightHandMiddle3',
  rightRing1:'RightHandRing1', rightRing2:'RightHandRing2', rightRing3:'RightHandRing3',
  rightPinky1:'RightHandPinky1', rightPinky2:'RightHandPinky2', rightPinky3:'RightHandPinky3',
};

// 6 preset pose tangan & jari anatomis (cascade alami: kelingking menekuk paling dalam -> telunjuk paling ringan;
// oposisi jempol terpisah di sumbu X/Y/Z sesuai hasil probe rig Mixamo)
export const HAND_PRESETS = {
  relaxed: {
    index: [14, 22, 12], middle: [20, 30, 16], ring: [26, 36, 20], pinky: [32, 42, 24],
    spread: 1.5,
    thumb: { opp: 18, curl1: -6, curl2: 12, curl3: 10, roll: -18 },
  },
  softFist: {
    index: [52, 74, 44], middle: [58, 80, 48], ring: [64, 84, 52], pinky: [70, 88, 54],
    spread: -1.5,
    thumb: { opp: 38, curl1: -2, curl2: 26, curl3: 24, roll: -42 },
  },
  flatSpread: {
    index: [-6, 1, 0], middle: [-6, 1, 0], ring: [-5, 2, 1], pinky: [-3, 3, 1],
    spread: 9.0,
    thumb: { opp: -6, curl1: -26, curl2: 4, curl3: 2, roll: -8 },
  },
  paddleCup: {
    index: [7, 10, 6], middle: [9, 12, 7], ring: [11, 14, 8], pinky: [13, 16, 9],
    spread: -4.5,
    thumb: { opp: 22, curl1: -16, curl2: 8, curl3: 6, roll: -16 },
  },
  barGrip: {
    index: [56, 80, 54], middle: [60, 84, 56], ring: [64, 86, 58], pinky: [68, 88, 60],
    spread: 1.5,
    thumb: { opp: 32, curl1: 2, curl2: 34, curl3: 32, roll: -50 },
  },
  openReach: {
    index: [4, 8, 4], middle: [7, 11, 6], ring: [11, 15, 8], pinky: [15, 19, 10],
    spread: 6.5,
    thumb: { opp: -4, curl1: -14, curl2: 6, curl3: 4, roll: -10 },
  },
};

export function blendHandSpec(a, b, t) {
  const A = typeof a === 'string' ? HAND_PRESETS[a] : a;
  const B = typeof b === 'string' ? HAND_PRESETS[b] : b;
  const u = clamp(t, 0, 1);
  const lerp3 = (x, y) => [lerp(x[0], y[0], u), lerp(x[1], y[1], u), lerp(x[2], y[2], u)];
  return {
    index: lerp3(A.index, B.index),
    middle: lerp3(A.middle, B.middle),
    ring: lerp3(A.ring, B.ring),
    pinky: lerp3(A.pinky, B.pinky),
    spread: lerp(A.spread, B.spread, u),
    thumb: {
      opp: lerp(A.thumb.opp, B.thumb.opp, u),
      curl1: lerp(A.thumb.curl1, B.thumb.curl1, u),
      curl2: lerp(A.thumb.curl2, B.thumb.curl2, u),
      curl3: lerp(A.thumb.curl3, B.thumb.curl3, u),
      roll: lerp(A.thumb.roll, B.thumb.roll, u),
    },
  };
}

export function loadRig(path = 'model.fbx') {
  const buf = readFileSync(path);
  const obj = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  obj.updateMatrixWorld(true);
  const all = {}; obj.traverse(o => { if (o.isBone) all[o.name] ||= o; });
  let map = existsSync('bone-map.json') ? JSON.parse(readFileSync('bone-map.json')).canonical : null;
  const hName = map?.hips || Object.keys(all).find(n => n.endsWith('Hips'));
  if (!hName) throw new Error('Tidak ada tulang Hips, buat bone-map.json');
  const prefix = hName.slice(0, -4);
  if (!map) map = Object.fromEntries(Object.entries(CORE_MIXAMO).map(([k, v]) => [k, prefix + v]));

  const B = {};
  for (const k in CORE_MIXAMO) {
    B[k] = all[map[k]];
    if (!B[k]) throw new Error('Tulang tidak ketemu: ' + k);
  }
  for (const k in OPT_MIXAMO) {
    const bone = all[map[k] || (prefix + OPT_MIXAMO[k])];
    if (bone) B[k] = bone;
  }

  const rest = {}, wp = k => B[k].getWorldPosition(V()), wq = k => B[k].getWorldQuaternion(new THREE.Quaternion());
  for (const k in B) rest[k] = { q: B[k].quaternion.clone(), p: B[k].position.clone(), wq: wq(k), wp: wp(k) };

  const reset = () => {
    for (const k in B) { B[k].quaternion.copy(rest[k].q); B[k].position.copy(rest[k].p); }
    obj.updateMatrixWorld(true);
  };
  const setWorld = (k, q) => {
    B[k].quaternion.copy(B[k].parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q));
    B[k].updateMatrixWorld(true);
  };
  const turn = (k, axis, a) => setWorld(k, qAxis(axis, a).multiply(wq(k)));
  const aim = (k, child, dir) => setWorld(k, new THREE.Quaternion().setFromUnitVectors(wp(child).sub(wp(k)).normalize(), dir.clone().normalize()).multiply(wq(k)));

  const L1 = rest.leftLowerLeg.p.length() * B.leftLowerLeg.parent.getWorldScale(V()).y;
  const L2 = rest.leftFoot.p.length() * B.leftFoot.parent.getWorldScale(V()).y;
  const UA_LEN = rest.leftLowerArm.p.length() * B.leftLowerArm.parent.getWorldScale(V()).y;
  const FA_LEN = rest.leftHand.p.length() * B.leftHand.parent.getWorldScale(V()).y;

  function leg(side, ankle, forward) { // IK 2-tulang; return sisa jarak yang tidak terjangkau
    const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot';
    const h = wp(U), d = ankle.clone().sub(h), dist = d.length(), len = clamp(dist, Math.abs(L1 - L2) + 1, (L1 + L2) * 0.999), dir = d.normalize();
    const a = Math.acos(clamp((L1*L1 + len*len - L2*L2) / (2*L1*len), -1, 1));
    const pole = forward.clone().addScaledVector(dir, -forward.dot(dir)).normalize();
    const knee = h.clone().addScaledVector(dir, L1 * Math.cos(a)).addScaledVector(pole, L1 * Math.sin(a));
    aim(U, K, knee.sub(h)); aim(K, F, ankle.clone().sub(wp(K)));
    return wp(F).distanceTo(ankle);
  }

  // Gerak bahu / tulang selangka (clavicle) mengikuti sumbu lokal dada (spine2) sehingga konsisten saat berdiri, telungkup, maupun merangkak!
  // elevDeg > 0 = bahu terangkat ke arah kepala; protractDeg > 0 = bahu mendorong maju ke arah dada
  function setClavicle(side, elevDeg = 0, protractDeg = 0) {
    const k = side + 'Shoulder';
    if (!B[k]) return;
    const sx = side === 'left' ? 1 : -1;
    const qTorso = wq('spine2').multiply(rest.spine2.wq.clone().invert());
    const torsoUp = V(0, 1, 0).applyQuaternion(qTorso).normalize();
    const torsoFwd = V(0, 0, 1).applyQuaternion(qTorso).normalize();
    if (Math.abs(elevDeg) > 1e-4) turn(k, torsoFwd, sx * elevDeg);
    if (Math.abs(protractDeg) > 1e-4) turn(k, torsoUp, -sx * protractDeg);
  }

  // Orientasi lengan bebas-twist berbasis basis ortonormal dari arah lengan atas & lengan bawah (telapak menghadap alami ke dalam)
  function setArmDirs(side, uDir, fDir, pronateDeg = 0) {
    const sx = side === 'left' ? 1 : -1;
    const U = side + 'UpperArm', E = side + 'LowerArm', H = side + 'Hand';
    const u = uDir.clone().normalize(), f = fDir.clone().normalize();
    let hinge = u.clone().cross(f).multiplyScalar(sx);
    if (hinge.lengthSq() < 1e-4) hinge = V(-sx, 0, 0);
    hinge.normalize();
    const uX = u.clone().cross(hinge).normalize();
    const uZ = uX.clone().cross(u).normalize();
    setWorld(U, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(uX, u, uZ)));

    const fX = f.clone().cross(hinge).normalize();
    const fZ = fX.clone().cross(f).normalize();
    let qF = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fX, f, fZ));
    if (Math.abs(pronateDeg) > 1e-4) qF = qAxis(f, sx * pronateDeg).multiply(qF);
    setWorld(E, qF);
    setWorld(H, qF);
  }

  // Rotasi pergelangan tangan (wrist follow-through / fleksi / deviasi radial-ulnar) di atas orientasi Hand saat ini
  // flexDeg > 0 = menekuk ke arah telapak (palmar flexion); radialDeg > 0 = miring ke arah jempol, < 0 = ke kelingking
  const LX = V(1, 0, 0), LY = V(0, 1, 0), LZ = V(0, 0, 1);
  function bendWrist(side, flexDeg = 0, radialDeg = 0, twistDeg = 0) {
    const k = side + 'Hand';
    if (!B[k]) return;
    const sx = side === 'left' ? 1 : -1;
    const qDelta = qAxis(LX, flexDeg)
      .multiply(qAxis(LZ, sx * radialDeg))
      .multiply(qAxis(LY, sx * twistDeg));
    B[k].quaternion.multiply(qDelta);
    B[k].updateMatrixWorld(true);
  }

  // Terapkan pose 15 tulang jari pada satu tangan (sumbu lokal terverifikasi probe Mixamo: +X = curl ke telapak, +Z = spread)
  function setHandPose(side, poseOrName, opts = {}) {
    const spec = typeof poseOrName === 'string' ? HAND_PRESETS[poseOrName] : poseOrName;
    if (!spec) throw new Error('Preset tangan tidak dikenal: ' + poseOrName);
    const sx = side === 'left' ? 1 : -1;
    const curlScale = opts.curlScale ?? 1;
    const spreadAdd = opts.spreadAdd ?? 0;

    // 4 jari utama: Index, Middle, Ring, Pinky
    const spreadWeights = { Index: 1.0, Middle: 0.12, Ring: -0.65, Pinky: -1.35 };
    for (const [fName, key] of [['Index', 'index'], ['Middle', 'middle'], ['Ring', 'ring'], ['Pinky', 'pinky']]) {
      const curls = spec[key];
      const sp = (spec.spread + spreadAdd) * spreadWeights[fName];
      for (let j = 1; j <= 3; j++) {
        const bk = side + fName + j;
        if (!B[bk]) continue;
        const q = rest[bk].q.clone().multiply(qAxis(LX, curls[j - 1] * curlScale));
        if (j === 1 && Math.abs(sp) > 1e-4) q.multiply(qAxis(LZ, sx * sp));
        B[bk].quaternion.copy(q);
      }
    }

    // Jempol (Thumb1: oposisi + roll + curl1; Thumb2..3: curl2..3)
    const th = spec.thumb;
    const t1 = side + 'Thumb1', t2 = side + 'Thumb2', t3 = side + 'Thumb3';
    if (B[t1]) {
      B[t1].quaternion.copy(
        rest[t1].q.clone()
          .multiply(qAxis(LZ, -sx * th.opp * curlScale))
          .multiply(qAxis(LY, sx * th.roll * curlScale))
          .multiply(qAxis(LX, th.curl1 * curlScale))
      );
    }
    if (B[t2]) B[t2].quaternion.copy(rest[t2].q.clone().multiply(qAxis(LX, th.curl2 * curlScale)));
    if (B[t3]) B[t3].quaternion.copy(rest[t3].q.clone().multiply(qAxis(LX, th.curl3 * curlScale)));
    B[side + 'Hand'].updateMatrixWorld(true);
  }

  function setHandBlend(side, poseA, poseB, t, opts = {}) {
    setHandPose(side, blendHandSpec(poseA, poseB, t), opts);
  }

  const skins = []; obj.traverse(m => m.isSkinnedMesh && skins.push(m));
  function mesh() {
    obj.updateMatrixWorld(true); const tris = [];
    for (const m of skins) {
      m.skeleton.update(); const g = m.geometry, n = g.attributes.position.count, pts = [];
      for (let j = 0; j < n; j++) pts.push(m.localToWorld(m.getVertexPosition(j, V())).toArray().map(a => +a.toFixed(1)));
      const ix = g.index ? g.index.array : [...Array(n).keys()];
      for (let j = 0; j < ix.length; j += 3) tris.push([pts[ix[j]], pts[ix[j+1]], pts[ix[j+2]]]);
    }
    return tris;
  }
  const box = new THREE.Box3().setFromObject(obj);
  return {
    obj, B, rest, reset, setWorld, turn, aim, leg,
    setClavicle, setArmDirs, bendWrist, setHandPose, setHandBlend,
    wp, wq, mesh, L1, L2, UA_LEN, FA_LEN, height: box.max.y - box.min.y,
  };
}

export function recorder(rig, fps) { // rekam selisih dari rest tiap frame (semua tulang termasuk clavicle & 30 tulang jari)
  const names = Object.keys(rig.B), rot = Object.fromEntries(names.map(k => [k, []])), pos = [];
  return {
    push(i) {
      const t = +(i / fps).toFixed(4);
      for (const k of names) {
        const e = new THREE.Euler().setFromQuaternion(rig.rest[k].q.clone().invert().multiply(rig.B[k].quaternion), 'XYZ');
        rot[k].push({ t, v: [e.x, e.y, e.z].map(a => +deg(a).toFixed(3)) });
      }
      pos.push({ t, v: rig.B.hips.position.clone().sub(rig.rest.hips.p).toArray().map(a => +a.toFixed(3)) });
    },
    save(path, meta) {
      mkdirSync('clips', { recursive: true });
      writeFileSync(path, JSON.stringify({
        ...meta, fps, rotationFormat: 'euler-deg-xyz', positionUnits: 'satuan model, selisih dari rest',
        tracks: [
          { bone: rig.B.hips.name, property: 'position', keys: pos },
          ...names.map(k => ({ bone: rig.B[k].name, property: 'rotation', keys: rot[k] })),
        ],
      }));
    },
  };
}
