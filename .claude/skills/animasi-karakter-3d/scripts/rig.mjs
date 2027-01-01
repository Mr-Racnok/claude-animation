// Helper bersama: muat FBX atau GLB, baca bone-map & rig-limits dari argumen CLI, ukur metrologi rig otomatis (tanpa angka khusus model.fbx!),
// rotasi ruang dunia, IK 2-tulang, clavicle, pergelangan tangan, 30 tulang jari, fast typed-array skinning, dan ekspor klip terpisah per model.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { basename, extname, dirname, join } from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
export { THREE };

globalThis.document ||= { createElementNS: () => ({ style: {}, addEventListener() {} }) };
globalThis.self ||= globalThis;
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

// Parser argumen CLI terpadu untuk semua generator & verifikator:
//   --model <path>        (atau argumen posisional .fbx/.glb pertama; default 'model.fbx')
//   --bone-map <path>     (default otomatis: bone-map-<stem>.json bila ada, else bone-map.json)
//   --rig-limits <path>   (default otomatis: rig-limits-<stem>.json bila ada, else rig-limits.json)
//   --out-dir <dir>       (default '.' untuk model.fbx, atau 'out/<stem>' untuk model lain agar output terpisah!)
//   --no-frames           (lewati penulisan frames.json ke disk saat dijalankan oleh verify-all)
export function parseCliArgs(argv = process.argv.slice(2), opts = {}) {
  let model = null, boneMap = null, rigLimits = null, outDir = null;
  let noFrames = false, name = null, demo = false, loop = false;
  const positional = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model' && argv[i + 1]) { model = argv[++i]; continue; }
    if (a.startsWith('--model=')) { model = a.slice(8); continue; }
    if (a === '--bone-map' && argv[i + 1]) { boneMap = argv[++i]; continue; }
    if (a.startsWith('--bone-map=')) { boneMap = a.slice(11); continue; }
    if (a === '--rig-limits' && argv[i + 1]) { rigLimits = argv[++i]; continue; }
    if (a.startsWith('--rig-limits=')) { rigLimits = a.slice(13); continue; }
    if (a === '--out-dir' && argv[i + 1]) { outDir = argv[++i]; continue; }
    if (a.startsWith('--out-dir=')) { outDir = a.slice(10); continue; }
    if (a === '--name' && argv[i + 1]) { name = argv[++i]; continue; }
    if (a.startsWith('--name=')) { name = a.slice(7); continue; }
    if (a === '--no-frames') { noFrames = true; continue; }
    if (a === '--demo') { demo = true; continue; }
    if (a === '--loop') { loop = true; continue; }
    if (!a.startsWith('--')) positional.push(a);
  }

  if (!model && !opts.positionalIsInput && positional.length > 0 && /\.(fbx|glb|gltf)$/i.test(positional[0])) {
    model = positional.shift();
  }
  model ||= 'model.fbx';
  const modelStem = basename(model, extname(model));
  const isDefaultModel = basename(model).toLowerCase() === 'model.fbx';

  if (!boneMap) {
    const cand = `bone-map-${modelStem}.json`;
    boneMap = existsSync(cand) ? cand : (existsSync('bone-map.json') ? 'bone-map.json' : null);
  }
  if (!rigLimits) {
    const cand = `rig-limits-${modelStem}.json`;
    rigLimits = existsSync(cand) ? cand : (existsSync('rig-limits.json') ? 'rig-limits.json' : null);
  }
  if (!outDir) {
    outDir = isDefaultModel ? '.' : join('out', modelStem);
  }

  const clipPath = clipName => join(outDir, 'clips', `${clipName}.json`);
  const reportPath = clipName => join(outDir, `report-${clipName}.json`);
  const previewPath = clipName => join(outDir, `preview-${clipName}.png`);
  const framesPath = () => join(outDir, 'frames.json');

  return {
    model, modelStem, isDefaultModel, boneMap, rigLimits, outDir, noFrames, name, demo, loop, positional,
    clipPath, reportPath, previewPath, framesPath,
  };
}

// 6 preset pose tangan & jari anatomis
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

// Muat FBX atau GLB (async agar mendukung GLTFLoader & FBXLoader secara seragam!)
export async function loadRig(path = 'model.fbx', opts = {}) {
  const buf = readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const ext = extname(path).toLowerCase();
  let obj;
  if (ext === '.glb' || ext === '.gltf') {
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej));
    obj = gltf.scene;
  } else {
    obj = new FBXLoader().parse(ab, '');
  }
  obj.updateMatrixWorld(true);

  const all = {};
  obj.traverse(o => { if (o.isBone) all[o.name] ||= o; });

  const boneMapPath = opts.boneMap ?? (existsSync('bone-map.json') ? 'bone-map.json' : null);
  const rigLimitsPath = opts.rigLimits ?? (existsSync('rig-limits.json') ? 'rig-limits.json' : null);
  const boneMapData = boneMapPath && existsSync(boneMapPath) ? JSON.parse(readFileSync(boneMapPath, 'utf8')) : null;
  const rigLimitsData = rigLimitsPath && existsSync(rigLimitsPath) ? JSON.parse(readFileSync(rigLimitsPath, 'utf8')) : null;

  let map = boneMapData?.canonical || null;
  const hName = map?.hips || Object.keys(all).find(n => n.endsWith('Hips'));
  if (!hName || !all[hName]) throw new Error(`Tidak ada tulang Hips di ${path} (cek ${boneMapPath || 'bone-map.json'})`);
  const prefix = hName.slice(0, -4);
  if (!map) map = Object.fromEntries(Object.entries(CORE_MIXAMO).map(([k, v]) => [k, prefix + v]));

  const B = {};
  for (const k in CORE_MIXAMO) {
    B[k] = all[map[k]];
    if (!B[k]) throw new Error(`Tulang tidak ketemu di ${path}: ${k} (${map[k]})`);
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

  // Panjang segmen tungkai & lengan sejati dalam satuan dunia (aman terhadap skala parent apa pun!)
  const L1 = rest.leftUpperLeg.wp.distanceTo(rest.leftLowerLeg.wp);
  const L2 = rest.leftLowerLeg.wp.distanceTo(rest.leftFoot.wp);
  const UA_LEN = rest.leftUpperArm.wp.distanceTo(rest.leftLowerArm.wp);
  const FA_LEN = rest.leftLowerArm.wp.distanceTo(rest.leftHand.wp);
  const legLen = L1 + L2;
  const armLen = UA_LEN + FA_LEN;

  // Fast typed-array skinning cache untuk mesh() & minMeshY() & metrologi rest-pose
  const skins = [];
  obj.traverse(m => m.isSkinnedMesh && skins.push(m));
  if (skins.length === 0) throw new Error(`Model ${path} tidak memiliki SkinnedMesh!`);

  const skinCaches = skins.map(m => {
    m.skeleton.update();
    const g = m.geometry;
    const posAttr = g.attributes.position;
    const siAttr = g.attributes.skinIndex;
    const swAttr = g.attributes.skinWeight;
    const count = posAttr.count;
    const basePos = new Float32Array(count * 3);
    const skinIdx = new Uint16Array(count * 4);
    const skinW = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      basePos[i * 3] = posAttr.getX(i); basePos[i * 3 + 1] = posAttr.getY(i); basePos[i * 3 + 2] = posAttr.getZ(i);
      skinIdx[i * 4] = siAttr.getX(i); skinIdx[i * 4 + 1] = siAttr.getY(i); skinIdx[i * 4 + 2] = siAttr.getZ(i); skinIdx[i * 4 + 3] = siAttr.getW(i);
      skinW[i * 4] = swAttr.getX(i); skinW[i * 4 + 1] = swAttr.getY(i); skinW[i * 4 + 2] = swAttr.getZ(i); skinW[i * 4 + 3] = swAttr.getW(i);
    }
    const ix = g.index ? g.index.array : null;
    const triCount = ix ? ix.length / 3 : count / 3;
    return {
      mesh: m, count, basePos, skinIdx, skinW, ix, triCount,
      worldPos: new Float32Array(count * 3),
      boneMats: new Float32Array(m.skeleton.bones.length * 16),
    };
  });

  const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
  function updateSkinWorldPositions() {
    obj.updateMatrixWorld(true);
    for (const sc of skinCaches) {
      const m = sc.mesh;
      m.skeleton.update();
      const mw = m.matrixWorld, bMats = m.skeleton.boneMatrices, nb = m.skeleton.bones.length;
      for (let bi = 0; bi < nb; bi++) {
        _m1.fromArray(bMats, bi * 16);
        _m2.copy(mw).multiply(m.bindMatrixInverse).multiply(_m1).multiply(m.bindMatrix);
        sc.boneMats.set(_m2.elements, bi * 16);
      }
      const bp = sc.basePos, si = sc.skinIdx, sw = sc.skinW, wpOut = sc.worldPos, bm = sc.boneMats;
      for (let i = 0; i < sc.count; i++) {
        const p3 = i * 3, p4 = i * 4;
        const vx = bp[p3], vy = bp[p3 + 1], vz = bp[p3 + 2];
        let rx = 0, ry = 0, rz = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw[p4 + k];
          if (w === 0) continue;
          const off = si[p4 + k] * 16;
          rx += w * (bm[off] * vx + bm[off + 4] * vy + bm[off + 8] * vz + bm[off + 12]);
          ry += w * (bm[off + 1] * vx + bm[off + 5] * vy + bm[off + 9] * vz + bm[off + 13]);
          rz += w * (bm[off + 2] * vx + bm[off + 6] * vy + bm[off + 10] * vz + bm[off + 14]);
        }
        wpOut[p3] = rx; wpOut[p3 + 1] = ry; wpOut[p3 + 2] = rz;
      }
    }
  }

  // Hitung bounding box sejati dari mesh ter-skinning di pose rest (akurat untuk FBX & GLB!)
  updateSkinWorldPositions();
  let bMinX = 1e9, bMaxX = -1e9, bMinY = 1e9, bMaxY = -1e9, bMinZ = 1e9, bMaxZ = -1e9;
  for (const sc of skinCaches) {
    const w = sc.worldPos;
    for (let i = 0; i < sc.count; i++) {
      const x = w[i * 3], y = w[i * 3 + 1], z = w[i * 3 + 2];
      if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x;
      if (y < bMinY) bMinY = y; if (y > bMaxY) bMaxY = y;
      if (z < bMinZ) bMinZ = z; if (z > bMaxZ) bMaxZ = z;
    }
  }
  const height = bMaxY - bMinY;
  // Deteksi otomatis satuan model: < 10 => meter (1 cm = 0.01), >= 10 => sentimeter (1 cm = 1.0)
  const unitToCm = height < 10 ? 100.0 : 1.0;
  const cm = 1.0 / unitToCm;
  const k = height / 177.0;
  const legScale = legLen / (84.96 * cm); // rasio panjang tungkai terhadap referensi 85 cm (1.0 pada model.fbx)
  const armScale = armLen / (48.96 * cm); // rasio panjang lengan terhadap referensi 49 cm (1.0 pada model.fbx)

  // ---------- Metrologi anatomis sejati (diukur langsung dari tulang + vertex kulit model!) ----------
  const ankleY = rest.leftFoot.wp.y;
  const toeJointY = rest.leftToes.wp.y;
  const hipY = rest.hips.wp.y;
  const hipZ = rest.hips.wp.z;
  const hipHalfW = Math.abs(rest.leftUpperLeg.wp.x - rest.rightUpperLeg.wp.x) * 0.5;
  const shoulderHalfW = Math.abs(rest.leftUpperArm.wp.x - rest.rightUpperArm.wp.x) * 0.5;
  const hipSocketDrop = rest.hips.wp.y - rest.leftUpperLeg.wp.y;
  const spineRestTiltDeg = deg(Math.atan2(rest.spine2.wp.z - rest.hips.wp.z, rest.spine2.wp.y - rest.hips.wp.y));

  // Ukur kaki kiri (sole, tumit, ujung jari), tebal rusuk, tebal paha/pantat, tebal lutut, dan tebal telapak tangan dari vertex kulit!
  let footMinY = 1e9, footMinZ = 1e9, footMaxZ = -1e9;
  let torsoHalfW = 0, thighHalfW = 0, buttMinY = 1e9, kneeFrontR = 0;
  let palmHalfThick = 0, handMaxReach = 0;
  const lFootX = rest.leftFoot.wp.x;
  const lKnee = rest.leftLowerLeg.wp;
  const rHandW = rest.rightHand.wp, rHandInvQ = rest.rightHand.wq.clone().invert();
  const tv = V();

  for (const sc of skinCaches) {
    const w = sc.worldPos, si = sc.skinIdx, sw = sc.skinW, bones = sc.mesh.skeleton.bones;
    for (let i = 0; i < sc.count; i++) {
      const x = w[i * 3], y = w[i * 3 + 1], z = w[i * 3 + 2];
      // Cari tulang dominan vertex ini
      let domB = 0, bestW = -1;
      for (let j = 0; j < 4; j++) if (sw[i * 4 + j] > bestW) { bestW = sw[i * 4 + j]; domB = si[i * 4 + j]; }
      const bName = bones[domB]?.name || '';

      if (/Left(Foot|Toe)/.test(bName)) {
        if (y < footMinY) footMinY = y;
        if (z < footMinZ) footMinZ = z;
        if (z > footMaxZ) footMaxZ = z;
      }
      if (/Spine(1|2)?$/.test(bName) && y > rest.spine.wp.y && y < rest.spine2.wp.y + 0.05 * height) {
        if (Math.abs(x) > torsoHalfW) torsoHalfW = Math.abs(x);
      }
      if (/LeftUpLeg/.test(bName)) {
        if (Math.abs(y - (rest.leftUpperLeg.wp.y - 0.15 * L1)) < 0.05 * L1) {
          const rx = Math.abs(x - rest.leftUpperLeg.wp.x);
          if (rx > thighHalfW) thighHalfW = rx;
        }
      }
      if (/Hips/.test(bName) && Math.abs(x) < hipHalfW * 1.4) {
        if (y < buttMinY) buttMinY = y;
      }
      if (/Left(Up)?Leg/.test(bName) && Math.abs(y - lKnee.y) < 0.03 * height) {
        const dz = z - lKnee.z;
        if (dz > kneeFrontR) kneeFrontR = dz;
      }
      if (/RightHand/.test(bName)) {
        tv.set(x - rHandW.x, y - rHandW.y, z - rHandW.z).applyQuaternion(rHandInvQ);
        if (tv.y > handMaxReach) handMaxReach = tv.y;
        if (tv.y > 0.02 * height && tv.y < 0.07 * height && tv.z > palmHalfThick) palmHalfThick = tv.z;
      }
    }
  }

  const soleDrop = ankleY - footMinY;
  const heelBack = Math.max(0.02 * height, rest.leftFoot.wp.z - footMinZ);
  const ballFwd = rest.leftToes.wp.z - rest.leftFoot.wp.z;
  const toeTipFwd = Math.max(ballFwd, footMaxZ - rest.leftFoot.wp.z);
  const footLen = heelBack + toeTipFwd;
  const knuckleDist = B.rightMiddle1 ? rest.rightHand.wp.distanceTo(rest.rightMiddle1.wp) : 0.07 * height;
  const handLen = Math.max(handMaxReach, knuckleDist * 1.5);
  const palmThick = Math.max(1.2 * cm, palmHalfThick);
  const buttBottomDrop = Math.max(0.08 * height, hipY - buttMinY);
  const kneeThick = Math.max(4.5 * cm, kneeFrontR);

  const m = {
    height, cm, unitToCm, k, L1, L2, legLen, UA_LEN, FA_LEN, armLen, legScale, armScale,
    ankleY, toeJointY, footMinY, soleDrop, heelBack, ballFwd, toeTipFwd, footLen,
    hipY, hipZ, hipHalfW, hipSocketDrop, shoulderHalfW, torsoHalfW, thighHalfW, buttBottomDrop,
    kneeThick, knuckleDist, handLen, palmThick, spineRestTiltDeg,
    bboxMin: [bMinX, bMinY, bMinZ], bboxMax: [bMaxX, bMaxY, bMaxZ],
  };

  function leg(side, ankle, forward) { // IK 2-tulang (unit-independent!)
    const U = side + 'UpperLeg', K = side + 'LowerLeg', F = side + 'Foot';
    const h = wp(U), d = ankle.clone().sub(h), dist = d.length();
    const len = clamp(dist, Math.abs(L1 - L2) + 0.005 * height, (L1 + L2) * 0.999);
    const dir = d.normalize();
    const a = Math.acos(clamp((L1 * L1 + len * len - L2 * L2) / (2 * L1 * len), -1, 1));
    const pole = forward.clone().addScaledVector(dir, -forward.dot(dir)).normalize();
    const knee = h.clone().addScaledVector(dir, L1 * Math.cos(a)).addScaledVector(pole, L1 * Math.sin(a));
    aim(U, K, knee.sub(h)); aim(K, F, ankle.clone().sub(wp(K)));
    return wp(F).distanceTo(ankle);
  }

  function setClavicle(side, elevDeg = 0, protractDeg = 0) {
    const sk = side + 'Shoulder';
    if (!B[sk]) return;
    const sx = side === 'left' ? 1 : -1;
    const qTorso = wq('spine2').multiply(rest.spine2.wq.clone().invert());
    const torsoUp = V(0, 1, 0).applyQuaternion(qTorso).normalize();
    const torsoFwd = V(0, 0, 1).applyQuaternion(qTorso).normalize();
    if (Math.abs(elevDeg) > 1e-4) turn(sk, torsoFwd, sx * elevDeg);
    if (Math.abs(protractDeg) > 1e-4) turn(sk, torsoUp, -sx * protractDeg);
  }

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

  const LX = V(1, 0, 0), LY = V(0, 1, 0), LZ = V(0, 0, 1);
  function bendWrist(side, flexDeg = 0, radialDeg = 0, twistDeg = 0) {
    const hk = side + 'Hand';
    if (!B[hk]) return;
    const sx = side === 'left' ? 1 : -1;
    const qDelta = qAxis(LX, flexDeg)
      .multiply(qAxis(LZ, sx * radialDeg))
      .multiply(qAxis(LY, sx * twistDeg));
    B[hk].quaternion.multiply(qDelta);
    B[hk].updateMatrixWorld(true);
  }

  function setHandPose(side, poseOrName, hOpts = {}) {
    const spec = typeof poseOrName === 'string' ? HAND_PRESETS[poseOrName] : poseOrName;
    if (!spec) throw new Error('Preset tangan tidak dikenal: ' + poseOrName);
    const sx = side === 'left' ? 1 : -1;
    const curlScale = hOpts.curlScale ?? 1;
    const spreadAdd = hOpts.spreadAdd ?? 0;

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

  function setHandBlend(side, poseA, poseB, t, hOpts = {}) {
    setHandPose(side, blendHandSpec(poseA, poseB, t), hOpts);
  }

  // Clamp sendi non-IK memakai rig-limits.json yang dimuat dari --rig-limits
  function clampToLimits(boneKeys = ['hips', 'spine', 'spine2', 'neck', 'head']) {
    if (!rigLimitsData?.limits) return 0;
    const ikSet = new Set(rigLimitsData.ikBones || []);
    let clampedCnt = 0;
    for (const kName of boneKeys) {
      const b = B[kName], lim = rigLimitsData.limits[b?.name];
      if (!b || !lim?.xyz || ikSet.has(b.name)) continue;
      const e = new THREE.Euler().setFromQuaternion(rest[kName].q.clone().invert().multiply(b.quaternion), 'XYZ');
      const v = [deg(e.x), deg(e.y), deg(e.z)];
      let clamped = false;
      for (let a = 0; a < 3; a++) {
        if (lim.xyz.min[a] >= lim.xyz.max[a]) continue;
        const nv = clamp(v[a], lim.xyz.min[a], lim.xyz.max[a]);
        if (Math.abs(nv - v[a]) > 0.01) { v[a] = nv; clamped = true; }
      }
      if (clamped) {
        clampedCnt++;
        b.quaternion.copy(rest[kName].q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...v.map(rad), 'XYZ')));
      }
    }
    if (clampedCnt > 0) obj.updateMatrixWorld(true);
    return clampedCnt;
  }

  // Cepat: kembalikan y terendah seluruh vertex kulit saat ini (tanpa alokasi segitiga!)
  function minMeshY() {
    updateSkinWorldPositions();
    let lo = 1e9;
    for (const sc of skinCaches) {
      const w = sc.worldPos;
      for (let i = 0; i < sc.count; i++) {
        const y = w[i * 3 + 1];
        if (y < lo) lo = y;
      }
    }
    return lo;
  }

  // Cepat: kembalikan Float32Array segitiga (9 float per tri) atau array segitiga klasik untuk render.mjs
  function meshFlat() {
    updateSkinWorldPositions();
    let totalTris = 0;
    for (const sc of skinCaches) totalTris += sc.triCount;
    const out = new Float32Array(totalTris * 9);
    let o = 0;
    for (const sc of skinCaches) {
      const w = sc.worldPos, ix = sc.ix;
      if (ix) {
        for (let j = 0; j < ix.length; j += 3) {
          const a = ix[j] * 3, b = ix[j + 1] * 3, c = ix[j + 2] * 3;
          out[o++] = w[a]; out[o++] = w[a + 1]; out[o++] = w[a + 2];
          out[o++] = w[b]; out[o++] = w[b + 1]; out[o++] = w[b + 2];
          out[o++] = w[c]; out[o++] = w[c + 1]; out[o++] = w[c + 2];
        }
      } else {
        for (let j = 0; j < sc.count; j += 3) {
          const a = j * 3, b = (j + 1) * 3, c = (j + 2) * 3;
          out[o++] = w[a]; out[o++] = w[a + 1]; out[o++] = w[a + 2];
          out[o++] = w[b]; out[o++] = w[b + 1]; out[o++] = w[b + 2];
          out[o++] = w[c]; out[o++] = w[c + 1]; out[o++] = w[c + 2];
        }
      }
    }
    return out;
  }

  const decV = unitToCm > 10 ? 4 : 1;
  function mesh() {
    updateSkinWorldPositions();
    const tris = [];
    for (const sc of skinCaches) {
      const w = sc.worldPos, ix = sc.ix;
      const getP = idx => [+w[idx * 3].toFixed(decV), +w[idx * 3 + 1].toFixed(decV), +w[idx * 3 + 2].toFixed(decV)];
      if (ix) {
        for (let j = 0; j < ix.length; j += 3) tris.push([getP(ix[j]), getP(ix[j + 1]), getP(ix[j + 2])]);
      } else {
        for (let j = 0; j < sc.count; j += 3) tris.push([getP(j), getP(j + 1), getP(j + 2)]);
      }
    }
    return tris;
  }

  // Ukur tinggi eksak mata kaki (ankle) di atas titik kulit terbawah telapak pada sudut pitch tertentu (super cepat: hanya skin vertex kaki!)
  const leftFootVertIndices = [];
  for (let siIdx = 0; siIdx < skinCaches.length; siIdx++) {
    const sc = skinCaches[siIdx], si = sc.skinIdx, sw = sc.skinW, bones = sc.mesh.skeleton.bones;
    for (let i = 0; i < sc.count; i++) {
      let domB = 0, bestW = -1;
      for (let j = 0; j < 4; j++) if (sw[i * 4 + j] > bestW) { bestW = sw[i * 4 + j]; domB = si[i * 4 + j]; }
      if (/Left(Foot|Toe)/.test(bones[domB]?.name || '')) leftFootVertIndices.push([siIdx, i]);
    }
  }
  function measureFootClearY(pitchDeg, keepToesFlat = true) {
    reset();
    setWorld('leftFoot', qAxis(V(1, 0, 0), -pitchDeg).multiply(rest.leftFoot.wq));
    if (keepToesFlat && pitchDeg < 0) {
      obj.updateMatrixWorld(true);
      setWorld('leftToes', rest.leftToes.wq);
    }
    obj.updateMatrixWorld(true);
    for (const sc of skinCaches) {
      const msh = sc.mesh;
      msh.skeleton.update();
      const mw = msh.matrixWorld, bMats = msh.skeleton.boneMatrices, nb = msh.skeleton.bones.length;
      for (let bi = 0; bi < nb; bi++) {
        _m1.fromArray(bMats, bi * 16);
        _m2.copy(mw).multiply(msh.bindMatrixInverse).multiply(_m1).multiply(msh.bindMatrix);
        sc.boneMats.set(_m2.elements, bi * 16);
      }
    }
    let lo = 1e9;
    for (let kIdx = 0; kIdx < leftFootVertIndices.length; kIdx++) {
      const [siIdx, vi] = leftFootVertIndices[kIdx];
      const sc = skinCaches[siIdx], bp = sc.basePos, si = sc.skinIdx, sw = sc.skinW, bm = sc.boneMats;
      const p3 = vi * 3, p4 = vi * 4;
      const vx = bp[p3], vy = bp[p3 + 1], vz = bp[p3 + 2];
      let ry = 0;
      for (let j = 0; j < 4; j++) {
        const w = sw[p4 + j];
        if (w === 0) continue;
        const off = si[p4 + j] * 16;
        ry += w * (bm[off + 1] * vx + bm[off + 5] * vy + bm[off + 9] * vz + bm[off + 13]);
      }
      if (ry < lo) lo = ry;
    }
    const drop = wp('leftFoot').y - lo;
    reset();
    return drop;
  }
  function makeFootClearLUT(minPitch = -50, maxPitch = 25, step = 5, keepToesFlat = true) {
    const vals = [];
    for (let p = minPitch; p <= maxPitch; p += step) vals.push(measureFootClearY(p, keepToesFlat));
    return pitch => {
      const f = clamp((pitch - minPitch) / step, 0, vals.length - 1);
      const i0 = Math.floor(f), i1 = Math.min(i0 + 1, vals.length - 1);
      return lerp(vals[i0], vals[i1], f - i0);
    };
  }

  // Cepat: kembalikan posisi dunia vertex kulit yang tulang dominannya cocok dengan regex (hanya skin subset vertex tsb!)
  const partCache = new Map();
  function samplePartVerts(boneNameRegex) {
    const key = String(boneNameRegex);
    let idxList = partCache.get(key);
    if (!idxList) {
      idxList = [];
      for (let siIdx = 0; siIdx < skinCaches.length; siIdx++) {
        const sc = skinCaches[siIdx], si = sc.skinIdx, sw = sc.skinW, bones = sc.mesh.skeleton.bones;
        for (let i = 0; i < sc.count; i++) {
          let domB = 0, bestW = -1;
          for (let j = 0; j < 4; j++) if (sw[i * 4 + j] > bestW) { bestW = sw[i * 4 + j]; domB = si[i * 4 + j]; }
          if (boneNameRegex.test(bones[domB]?.name || '')) idxList.push([siIdx, i]);
        }
      }
      partCache.set(key, idxList);
    }
    obj.updateMatrixWorld(true);
    for (const sc of skinCaches) {
      const msh = sc.mesh;
      msh.skeleton.update();
      const mw = msh.matrixWorld, bMats = msh.skeleton.boneMatrices, nb = msh.skeleton.bones.length;
      for (let bi = 0; bi < nb; bi++) {
        _m1.fromArray(bMats, bi * 16);
        _m2.copy(mw).multiply(msh.bindMatrixInverse).multiply(_m1).multiply(msh.bindMatrix);
        sc.boneMats.set(_m2.elements, bi * 16);
      }
    }
    const out = new Float32Array(idxList.length * 3);
    for (let kIdx = 0; kIdx < idxList.length; kIdx++) {
      const [siIdx, vi] = idxList[kIdx];
      const sc = skinCaches[siIdx], bp = sc.basePos, si = sc.skinIdx, sw = sc.skinW, bm = sc.boneMats;
      const p3 = vi * 3, p4 = vi * 4;
      const vx = bp[p3], vy = bp[p3 + 1], vz = bp[p3 + 2];
      let rx = 0, ry = 0, rz = 0;
      for (let j = 0; j < 4; j++) {
        const w = sw[p4 + j];
        if (w === 0) continue;
        const off = si[p4 + j] * 16;
        rx += w * (bm[off] * vx + bm[off + 4] * vy + bm[off + 8] * vz + bm[off + 12]);
        ry += w * (bm[off + 1] * vx + bm[off + 5] * vy + bm[off + 9] * vz + bm[off + 13]);
        rz += w * (bm[off + 2] * vx + bm[off + 6] * vy + bm[off + 10] * vz + bm[off + 14]);
      }
      out[kIdx * 3] = rx; out[kIdx * 3 + 1] = ry; out[kIdx * 3 + 2] = rz;
    }
    return out;
  }

  return {
    obj, B, rest, reset, setWorld, turn, aim, leg,
    setClavicle, setArmDirs, bendWrist, setHandPose, setHandBlend, clampToLimits,
    wp, wq, mesh, meshFlat, minMeshY, measureFootClearY, makeFootClearLUT, samplePartVerts,
    L1, L2, legLen, UA_LEN, FA_LEN, armLen, height, cm, unitToCm, k, legScale, armScale, m,
    modelPath: path, boneMapPath, rigLimitsPath, boneMap: boneMapData, rigLimits: rigLimitsData,
  };
}

export function recorder(rig, fps) { // rekam selisih dari rest tiap frame dengan presisi dinamis (5 desimal untuk meter, 3 untuk cm)
  const names = Object.keys(rig.B), rot = Object.fromEntries(names.map(k => [k, []])), pos = [];
  const pDec = rig.unitToCm > 10 ? 5 : 3;
  return {
    push(i) {
      const t = +(i / fps).toFixed(4);
      for (const k of names) {
        const e = new THREE.Euler().setFromQuaternion(rig.rest[k].q.clone().invert().multiply(rig.B[k].quaternion), 'XYZ');
        rot[k].push({ t, v: [e.x, e.y, e.z].map(a => +deg(a).toFixed(3)) });
      }
      pos.push({ t, v: rig.B.hips.position.clone().sub(rig.rest.hips.p).toArray().map(a => +a.toFixed(pDec)) });
    },
    save(path, meta) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify({
        ...meta,
        model: rig.modelPath,
        unitToCm: rig.unitToCm,
        height: +rig.height.toFixed(4),
        fps,
        rotationFormat: 'euler-deg-xyz',
        positionUnits: rig.unitToCm > 10 ? 'meter (selisih dari rest)' : 'sentimeter (selisih dari rest)',
        tracks: [
          { bone: rig.B.hips.name, property: 'position', keys: pos },
          ...names.map(k => ({ bone: rig.B[k].name, property: 'rotation', keys: rot[k] })),
        ],
      }));
    },
  };
}
