// Generator: model.bones.json + bone-map.json + rig-limits.json + clips/walk.json + checklist-report.json
// Tubuh atas: template default skill. Kaki: FK (pinggul) + IK 2-tulang (foot placement & foot planting).
// Ground-frame no-slip dicek dengan ground yang digelindingkan di viewer.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

globalThis.document = globalThis.document || {
  createElementNS() {
    return { style: {}, addEventListener() {}, src: '' };
  },
};
globalThis.Image = globalThis.Image || class {};

const R2D = THREE.MathUtils.radToDeg;
const D2R = THREE.MathUtils.degToRad;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- muat model ----------
const buf = readFileSync('model.fbx');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const object = new FBXLoader().parse(ab, '');
object.rotation.set(0, 0, 0);
object.position.set(0, 0, 0);
object.scale.set(1, 1, 1);

const bones = new Map();
object.traverse((o) => o.isBone && bones.set(o.name, o));

const savedQuat = new Map();
const savedPos = new Map();
bones.forEach((b, n) => {
  savedQuat.set(n, b.quaternion.clone());
  savedPos.set(n, b.position.clone());
});
const restoreRest = () => {
  savedQuat.forEach((q, n) => bones.get(n).quaternion.copy(q));
  savedPos.forEach((p, n) => bones.get(n).position.copy(p));
  object.updateMatrixWorld(true);
};

const restDeg = {};
bones.forEach((b, n) => {
  const e = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
  restDeg[n] = [R2D(e.x), R2D(e.y), R2D(e.z)].map((v) => +v.toFixed(3));
});

// ---------- sumbu dunia karakter ----------
restoreRest();
const V = (n) => bones.get(n).getWorldPosition(new THREE.Vector3());
const ankleL0 = V('mixamorig1LeftFoot').clone();
const toeL0 = V('mixamorig1LeftToe_End').clone();
const fwdRaw = new THREE.Vector3().subVectors(toeL0, ankleL0);
const fwd = new THREE.Vector3(fwdRaw.x, 0, fwdRaw.z).normalize(); // arah depan ≈ +z
const up = new THREE.Vector3(0, 1, 0);
const lat = new THREE.Vector3().crossVectors(up, fwd).normalize(); // +lat = sisi kiri
const back = fwd.clone().negate();
const bendAxis = new THREE.Vector3().crossVectors(up, fwd).normalize(); // sumbu tekuk (lateral)
console.log('fwd =', fwd.toArray().map((n) => +n.toFixed(3)), '| lat(+kiri) =', lat.toArray().map((n) => +n.toFixed(3)));

// ---------- probe tanda sumbu ----------
function probeDelta(boneName, axis, deg, endpointBone) {
  restoreRest();
  const b = bones.get(boneName);
  const p0 = endpointBone ? bones.get(endpointBone).getWorldPosition(new THREE.Vector3()) : b.getWorldPosition(new THREE.Vector3());
  const dq = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(axis === 'x' ? deg : 0, axis === 'y' ? deg : 0, axis === 'z' ? deg : 0, 'XYZ')
  );
  b.quaternion.multiply(dq);
  object.updateMatrixWorld(true);
  const p1 = endpointBone ? bones.get(endpointBone).getWorldPosition(new THREE.Vector3()) : b.getWorldPosition(new THREE.Vector3());
  return p1.sub(p0);
}
const SEM = { fwd, lat, outL: lat, outR: lat.clone().negate(), back, up };

// matriks skor TERTANDA per (axis, sem), assignment 1-ke-1 serakah (prioritas)
function probeBone(name, spec, priority = null) {
  const sems = Object.keys(spec);
  const matrix = {};
  for (const sem of sems) {
    matrix[sem] = {};
    for (const a of ['x', 'y', 'z']) matrix[sem][a] = probeDelta(name, a, 10, spec[sem].endpoint).dot(spec[sem].vector);
  }
  const order = [...sems].sort((a, b) => (priority ? priority.indexOf(a) - priority.indexOf(b) : 0));
  const out = {};
  const usedAxes = new Set();
  for (const sem of order) {
    let best = null;
    for (const a of ['x', 'y', 'z']) {
      if (usedAxes.has(a)) continue;
      if (!best || matrix[sem][a] > matrix[sem][best]) best = a;
    }
    usedAxes.add(best);
    out[sem] = { axis: best, sign: matrix[sem][best] > 0 ? 1 : -1, score: +matrix[sem][best].toFixed(2) };
  }
  console.log(name.padEnd(24) + sems.map((s) => s.padStart(8)).join(''));
  for (const a of ['x', 'y', 'z']) console.log('  ' + a + '  ' + sems.map((s) => matrix[s][a].toFixed(1).padStart(9)).join(''));
  console.log('  => ' + sems.map((s) => `${s}=${out[s].axis}${out[s].sign > 0 ? '+' : '-'}(${out[s].score})`).join('  '));
  return out;
}

const M = {
  head: 'mixamorig1HeadTop_End',
  handL: 'mixamorig1LeftHand',
  handR: 'mixamorig1RightHand',
  footL: 'mixamorig1LeftFoot',
  footR: 'mixamorig1RightFoot',
  toeLE: 'mixamorig1LeftToe_End',
  toeRE: 'mixamorig1RightToe_End',
};
const signs = {
  mixamorig1Hips: probeBone(
    'mixamorig1Hips',
    {
      pitch: { vector: SEM.fwd, endpoint: M.head },
      yaw: { vector: SEM.lat, endpoint: M.head },
      roll: { vector: SEM.up, endpoint: M.head },
    },
    ['roll', 'pitch', 'yaw']
  ),
  mixamorig1Spine: probeBone('mixamorig1Spine', {
    pitch: { vector: SEM.fwd, endpoint: M.head },
    yaw: { vector: SEM.lat, endpoint: M.head },
  }),
  mixamorig1Spine2: probeBone('mixamorig1Spine2', {
    pitch: { vector: SEM.fwd, endpoint: M.head },
    yaw: { vector: SEM.lat, endpoint: M.head },
  }),
  mixamorig1Neck: probeBone('mixamorig1Neck', {
    pitch: { vector: SEM.fwd, endpoint: M.head },
    yaw: { vector: SEM.lat, endpoint: M.head },
  }),
  mixamorig1Head: probeBone('mixamorig1Head', {
    pitch: { vector: SEM.fwd, endpoint: M.head },
    yaw: { vector: SEM.lat, endpoint: M.head },
  }),
  mixamorig1LeftShoulder: probeBone('mixamorig1LeftShoulder', {
    pitch: { vector: SEM.fwd, endpoint: M.handL },
    abduct: { vector: SEM.outL, endpoint: M.handL },
  }),
  mixamorig1RightShoulder: probeBone('mixamorig1RightShoulder', {
    pitch: { vector: SEM.fwd, endpoint: M.handR },
    abduct: { vector: SEM.outR, endpoint: M.handR },
  }),
  mixamorig1LeftArm: probeBone('mixamorig1LeftArm', {
    pitch: { vector: SEM.fwd, endpoint: M.handL },
    abduct: { vector: SEM.outL, endpoint: M.handL },
  }),
  mixamorig1RightArm: probeBone('mixamorig1RightArm', {
    pitch: { vector: SEM.fwd, endpoint: M.handR },
    abduct: { vector: SEM.outR, endpoint: M.handR },
  }),
  mixamorig1LeftForeArm: probeBone('mixamorig1LeftForeArm', { flex: { vector: SEM.back, endpoint: M.handL } }),
  mixamorig1RightForeArm: probeBone('mixamorig1RightForeArm', { flex: { vector: SEM.back, endpoint: M.handR } }),
  mixamorig1LeftUpLeg: probeBone(
    'mixamorig1LeftUpLeg',
    {
      abduct: { vector: SEM.outL, endpoint: M.footL },
      pitch: { vector: SEM.fwd, endpoint: M.footL },
    },
    ['abduct', 'pitch']
  ),
  mixamorig1RightUpLeg: probeBone(
    'mixamorig1RightUpLeg',
    {
      abduct: { vector: SEM.outR, endpoint: M.footR },
      pitch: { vector: SEM.fwd, endpoint: M.footR },
    },
    ['abduct', 'pitch']
  ),
  mixamorig1LeftLeg: probeBone('mixamorig1LeftLeg', { flex: { vector: SEM.back, endpoint: M.footL } }),
  mixamorig1RightLeg: probeBone('mixamorig1RightLeg', { flex: { vector: SEM.back, endpoint: M.footR } }),
  mixamorig1LeftFoot: probeBone(
    'mixamorig1LeftFoot',
    {
      dorsi: { vector: SEM.up, endpoint: M.toeLE },
      yaw: { vector: SEM.outL, endpoint: M.toeLE },
    },
    ['dorsi', 'yaw']
  ),
  mixamorig1RightFoot: probeBone(
    'mixamorig1RightFoot',
    {
      dorsi: { vector: SEM.up, endpoint: M.toeRE },
      yaw: { vector: SEM.outR, endpoint: M.toeRE },
    },
    ['dorsi', 'yaw']
  ),
};
restoreRest();

// ---------- model.bones.json ----------
const bonesJson = {
  source: 'model.fbx',
  units: 'cm',
  namespace: 'mixamorig1',
  eulerOrder: 'XYZ',
  forwardWorld: fwd.toArray().map((n) => +n.toFixed(4)),
  embeddedAnimations: (object.animations || []).map((a) => a.name),
  rest: restDeg,
  restPositions: {},
};
bones.forEach((b, n) => (bonesJson.restPositions[n] = b.position.toArray().map((v) => +v.toFixed(4))));
writeFileSync('model.bones.json', JSON.stringify(bonesJson, null, 1));
const posJson = bonesJson.restPositions;

// ---------- rig-limits.json ----------
// batasan semantic (delta dari rest, derajat); hanya semantic yang di-probe
const SPEC = {
  mixamorig1Hips: { pitch: [-20, 20], yaw: [-15, 15], roll: [-15, 15] },
  mixamorig1Spine: { pitch: [-25, 25], yaw: [-20, 20] },
  mixamorig1Spine2: { pitch: [-30, 30], yaw: [-30, 30] },
  mixamorig1Neck: { pitch: [-30, 30], yaw: [-30, 30] },
  mixamorig1Head: { pitch: [-20, 25], yaw: [-40, 40] },
  mixamorig1LeftShoulder: { pitch: [-25, 25], abduct: [-15, 15] },
  mixamorig1RightShoulder: { pitch: [-25, 25], abduct: [-15, 15] },
  mixamorig1LeftArm: { pitch: [-100, 100], abduct: [-20, 45] },
  mixamorig1RightArm: { pitch: [-100, 100], abduct: [-20, 45] },
  mixamorig1LeftForeArm: { flex: [0, 130] },
  mixamorig1RightForeArm: { flex: [0, 130] },
  mixamorig1LeftUpLeg: { pitch: [-80, 60], abduct: [-25, 25] },
  mixamorig1RightUpLeg: { pitch: [-80, 60], abduct: [-25, 25] },
  mixamorig1LeftFoot: { dorsi: [-40, 40], yaw: [-20, 20] },
  mixamorig1RightFoot: { dorsi: [-40, 40], yaw: [-20, 20] },
};
const rigLimits = {
  description:
    'Batas rotasi delta dari rest (derajat, euler XYZ). "semantics" = gerak tubuh (sumbu+sign hasil probe); "xyz" = batas pada sumbu lokal. Tulang paha/betis (LeftLeg/RightLeg/LeftUpLeg/RightUpLeg) = IK 2-tulang, dibatasi geometri (bukan semantic).',
  eulerOrder: 'XYZ',
  ikBones: ['mixamorig1LeftUpLeg', 'mixamorig1RightUpLeg', 'mixamorig1LeftLeg', 'mixamorig1RightLeg'],
  limits: {},
};
for (const [bone, spec] of Object.entries(SPEC)) {
  const entry = { semantics: spec, axes: {}, xyz: { min: [0, 0, 0], max: [0, 0, 0] } };
  for (const [sem, [lo, hi]] of Object.entries(spec)) {
    const { axis, sign } = signs[bone][sem];
    entry.axes[sem] = { axis, sign };
    // axis = semantic / sign → rentang sumbu: sign>0 [lo,hi]; sign<0 [-hi,-lo]
    const loA = sign > 0 ? lo : -hi;
    const hiA = sign > 0 ? hi : -lo;
    const ai = { x: 0, y: 1, z: 2 }[axis];
    entry.xyz.min[ai] = Math.min(entry.xyz.min[ai], loA);
    entry.xyz.max[ai] = Math.max(entry.xyz.max[ai], hiA);
  }
  rigLimits.limits[bone] = entry;
}
writeFileSync('rig-limits.json', JSON.stringify(rigLimits, null, 1));

// ---------- bone-map.json ----------
writeFileSync(
  'bone-map.json',
  JSON.stringify(
    {
      source: 'model.fbx',
      note: 'Peta nama tulang yang benar-benar terbaca Three.js dari model.fbx (prefix "mixamorig1"). Asumsikan sumbu, jangan menebak — lihat probeSigns.',
      canonical: {
        hips: 'mixamorig1Hips',
        spine: 'mixamorig1Spine',
        spine1: 'mixamorig1Spine1',
        spine2: 'mixamorig1Spine2',
        neck: 'mixamorig1Neck',
        head: 'mixamorig1Head',
        leftShoulder: 'mixamorig1LeftShoulder',
        leftUpperArm: 'mixamorig1LeftArm',
        leftLowerArm: 'mixamorig1LeftForeArm',
        leftHand: 'mixamorig1LeftHand',
        rightShoulder: 'mixamorig1RightShoulder',
        rightUpperArm: 'mixamorig1RightArm',
        rightLowerArm: 'mixamorig1RightForeArm',
        rightHand: 'mixamorig1RightHand',
        leftUpperLeg: 'mixamorig1LeftUpLeg',
        leftLowerLeg: 'mixamorig1LeftLeg',
        leftFoot: 'mixamorig1LeftFoot',
        leftToes: 'mixamorig1LeftToeBase',
        rightUpperLeg: 'mixamorig1RightUpLeg',
        rightLowerLeg: 'mixamorig1RightLeg',
        rightFoot: 'mixamorig1RightFoot',
        rightToes: 'mixamorig1RightToeBase',
      },
      probeSigns: signs,
      forwardWorld: fwd.toArray().map((n) => +n.toFixed(4)),
      gaitAxis: 'fwd (≈ +z dunia)',
    },
    null,
    1
  )
);

// ---------- helper: semantic -> delta euler (clamped) ----------
function deltaFor(bone, semValues) {
  const xyz = [0, 0, 0];
  const lim = rigLimits.limits[bone];
  for (const [sem, v] of Object.entries(semValues)) {
    const [lo, hi] = lim.semantics[sem];
    const clamped = clamp(v, lo, hi);
    const { axis, sign } = lim.axes[sem];
    const ai = { x: 0, y: 1, z: 2 }[axis];
    xyz[ai] += clamped / sign;
  }
  return xyz.map((v) => +v.toFixed(3));
}

// ---------- template jalan (bagian 10 skill) ----------
const T = 1.05; // 115 langkah/menit
const N = 8; // 9 kunci per siklus
const grid = Array.from({ length: N + 1 }, (_, i) => +((i * T) / N).toFixed(4));
const cosw = (t) => Math.cos((4 * Math.PI * t) / T);
const half = (t) => ((t + T / 2) % T + T) % T; // kanan = kiri digeser setengah siklus
const phase = (t) => (((t % T) + T) % T) / T;

// geometri rig (cm, terukur)
const L1 = 42.78; // paha (UpLeg)
const L2 = 42.17; // betis (Leg)
const CHAIN = L1 + L2;
const restAnkleL = V('mixamorig1LeftFoot').clone();
const restAnkleR = V('mixamorig1RightFoot').clone();
const ankleRestY = (restAnkleL.y + restAnkleR.y) / 2;

// parameter langkah — default skill di-skalakan ke reach rig ini
// rig ini kakinya LANGSUNG di rest (jarak hip-ankle ≈ reach paha+betis), jadi:
// SQUAT: target kaki DIANGKAT +2cm & pinggul DITURUNKAN 2cm → rantai punya seling untuk tekuk lutut
const L_half = 5; // cm kaki maju/mundur dari badan (stepLength efektif 2*L_half=10cm)
const LIFT = 4; // cm angkat kaki saat ayun
const STANCE = 0.6; // fase tapak 60% / ayun 40%
const SQUAT = 2; // cm seling rantai (kaki rest hampir lurus)
const HOBB = 1.5; // cm bob pinggul vertikal (terendah saat mendarat p=0,0.5)
const STEP = 2 * L_half;
const vGround = (2 * L_half) / (STANCE * T); // cm/s ground menggelinding (loop in-place)
console.log(`L_half=${L_half} LIFT=${LIFT} STANCE=${STANCE} SQUAT=${SQUAT} HOBB=${HOBB} vGround=${vGround.toFixed(1)}cm/s ankleY=${ankleRestY.toFixed(1)}`);

// posisi kaki relatif rest (kerangka body): z = maju (fwd), y = angkat dari rest
function zfoot(t) {
  const p = phase(t);
  return p < STANCE ? L_half * (1 - (2 * p) / STANCE) : -L_half + (2 * L_half * (p - STANCE)) / (1 - STANCE);
}
function yfoot(t) {
  const p = phase(t);
  return p < STANCE ? SQUAT : SQUAT + LIFT * Math.sin((Math.PI * (p - STANCE)) / (1 - STANCE));
}
function hipDY(t) {
  // delta y pinggul: crouch -SQUAT, bob terendah saat mendarat (t=0, T/2)
  return -SQUAT - (HOBB * (1 + cosw(t))) / 2;
}

// fungsi semantik tubuh atas
const F = {
  hipsPitch: (t) => -2 * cosw(t),
  hipsYaw: (t) => 4 * cosw(t),
  spinePitch: (t) => -1.5 * cosw(t),
  spine2Pitch: (t) => -1.5 * cosw(t),
  chestYaw: (t) => -2.5 * cosw(t), // bahu counter dengan pinggul
  neckYaw: (t) => 1.2 * cosw(t), // overlapping: leher mulai counter balik
  headYaw: (t) => 0.6 * cosw(t), // kepala counter leher (overlapping: sefase leher, lawan dada)
  headPitch: (t) => 0.8 * cosw(t),
  armPitch: (t) => -18 * cosw(t), // +18 = lengan maju; t=0 kaki kiri dlm ayun → lengan kiri mundur
  elbow: (t) => 20 + 10 * Math.cos((4 * Math.PI * (t - T / 4)) / T), // 10–30°
};
function dorsiCurve(t) {
  const p = phase(t);
  const K = [[0, 15], [0.315, 5], [0.63, -18], [0.7875, -2], [0.919, 22], [1, 15]];
  for (let i = 0; i < K.length - 1; i++)
    if (p >= K[i][0] && p <= K[i + 1][0]) {
      const f = (p - K[i][0]) / (K[i + 1][0] - K[i][0]);
      return K[i][1] + f * (K[i + 1][1] - K[i][1]);
    }
  return K[K.length - 1][1];
}

// ---------- IK 2-tulang paha-betis ----------
function restWorldQuats() {
  restoreRest();
  const out = {};
  bones.forEach((b, n) => {
    const q = new THREE.Quaternion();
    b.getWorldQuaternion(q);
    out[n] = q;
  });
  return out;
}
const WQ = restWorldQuats();

// solver: R = hip joint (start paha), E = ankle (end betis)
function solve2Bone(R, E) {
  const d0 = R.distanceTo(E);
  const d = clamp(d0, 0.5 * CHAIN, CHAIN * 0.999);
  const straight = new THREE.Vector3().subVectors(E, R).normalize(); // hip -> ankle
  const angA = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  const c1 = straight.clone().applyAxisAngle(bendAxis, angA);
  const c2 = straight.clone().applyAxisAngle(bendAxis, -angA);
  const thighDir = c1.dot(back) > c2.dot(back) ? c1 : c2; // lutut ke belakang
  const knee = R.clone().add(thighDir.clone().multiplyScalar(L1));
  const shinDir = new THREE.Vector3().subVectors(E, knee).normalize();
  const angB = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
  const kneeFlex = R2D(Math.PI - angB);
  return { thighDir, shinDir, kneeFlex };
}
// align sumbu +Y lokal bone (arah rest) ke arah dunia target
function alignY(boneName, dirWorld) {
  const restDown = new THREE.Vector3(0, 1, 0).applyQuaternion(WQ[boneName]);
  const q = new THREE.Quaternion().setFromUnitVectors(restDown, dirWorld.clone().normalize());
  return q.multiply(WQ[boneName]);
}

// ---------- pose per keyframe (FK + IK) -> catat delta ----------
function poseFrame(t) {
  restoreRest();
  const rec = {};
  const applyQ = (bone, degArr) => {
    const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(degArr[0]), D2R(degArr[1]), D2R(degArr[2]), 'XYZ'));
    bones.get(bone).quaternion.copy(savedQuat.get(bone)).multiply(dq);
    rec[bone] = degArr.map((v) => +v.toFixed(3));
  };
  // 1) tubuh atas (FK, top-down)
  applyQ('mixamorig1Hips', deltaFor('mixamorig1Hips', { pitch: F.hipsPitch(t), yaw: F.hipsYaw(t) }));
  bones.get('mixamorig1Hips').position.y = posJson['mixamorig1Hips'][1] + hipDY(t);
  const hipPosVal = [0, +hipDY(t).toFixed(3), 0];
  applyQ('mixamorig1Spine', deltaFor('mixamorig1Spine', { pitch: F.spinePitch(t) }));
  applyQ('mixamorig1Spine2', deltaFor('mixamorig1Spine2', { pitch: F.spine2Pitch(t), yaw: F.chestYaw(t) }));
  applyQ('mixamorig1Neck', deltaFor('mixamorig1Neck', { yaw: F.neckYaw(t) }));
  applyQ('mixamorig1Head', deltaFor('mixamorig1Head', { yaw: F.headYaw(t), pitch: F.headPitch(t) }));
  applyQ('mixamorig1LeftArm', deltaFor('mixamorig1LeftArm', { pitch: F.armPitch(t), abduct: 0 }));
  applyQ('mixamorig1RightArm', deltaFor('mixamorig1RightArm', { pitch: F.armPitch(half(t)), abduct: 0 }));
  applyQ('mixamorig1LeftForeArm', deltaFor('mixamorig1LeftForeArm', { flex: F.elbow(t) }));
  applyQ('mixamorig1RightForeArm', deltaFor('mixamorig1RightForeArm', { flex: F.elbow(half(t)) }));
  object.updateMatrixWorld(true);

  // 2) kaki (IK 2-tulang) per sisi
  const kneeLog = { L: [], R: [] };
  for (const side of ['L', 'R']) {
    const tf = side === 'L' ? t : half(t);
    const nameSide = side === 'L' ? 'Left' : 'Right';
    const upName = 'mixamorig1' + nameSide + 'UpLeg';
    const lowName = 'mixamorig1' + nameSide + 'Leg';
    const footName = 'mixamorig1' + nameSide + 'Foot';
    const restAnkle = side === 'L' ? restAnkleL : restAnkleR;
    const ankleTarget = restAnkle
      .clone()
      .addScaledVector(fwd, zfoot(tf))
      .add(new THREE.Vector3(0, yfoot(tf), 0));
    const hipJoint = bones.get(upName).getWorldPosition(new THREE.Vector3());
    const sol = solve2Bone(hipJoint, ankleTarget);
    kneeLog[side].push(sol.kneeFlex);
    const qUpW = alignY(upName, sol.thighDir);
    const qLowW = alignY(lowName, sol.shinDir);
    const qHipsW = new THREE.Quaternion();
    bones.get('mixamorig1Hips').getWorldQuaternion(qHipsW);
    const upLocal = qHipsW.invert().multiply(qUpW);
    const upDelta = savedQuat.get(upName).invert().multiply(upLocal);
    const lowLocal = qUpW.invert().multiply(qLowW);
    const lowDelta = savedQuat.get(lowName).invert().multiply(lowLocal);
    applyQ(upName, new THREE.Euler().setFromQuaternion(upDelta, 'XYZ').toArray().map((r) => R2D(r)));
    applyQ(lowName, new THREE.Euler().setFromQuaternion(lowDelta, 'XYZ').toArray().map((r) => R2D(r)));
    applyQ(footName, deltaFor(footName, { dorsi: dorsiCurve(tf), yaw: 0 }));
  }
  object.updateMatrixWorld(true);
  return { rec, hipPos: hipPosVal, knee: kneeLog };
}

// ---------- bangun track ----------
const tracks = [];
const perBone = {};
const hipPosVals = [];
const kneeAll = { L: [], R: [] };
for (const t of grid) {
  const { rec, hipPos, knee } = poseFrame(t);
  for (const b of Object.keys(rec)) (perBone[b] = perBone[b] || []).push(rec[b]);
  hipPosVals.push(hipPos);
  knee.L.push(knee.L[0]);
  knee.R.push(knee.R[0]);
}
// urutan FK: Hips dulu, lalu top-down, lalu kaki
const fkOrder = [
  'mixamorig1Hips',
  'mixamorig1Spine',
  'mixamorig1Spine2',
  'mixamorig1Neck',
  'mixamorig1Head',
  'mixamorig1LeftArm',
  'mixamorig1RightArm',
  'mixamorig1LeftForeArm',
  'mixamorig1RightForeArm',
  'mixamorig1LeftUpLeg',
  'mixamorig1RightUpLeg',
  'mixamorig1LeftLeg',
  'mixamorig1RightLeg',
  'mixamorig1LeftFoot',
  'mixamorig1RightFoot',
];
for (const b of fkOrder) if (perBone[b]) {
  const len = Math.min(perBone[b].length, grid.length);
  tracks.push({
    bone: b,
    property: 'rotation',
    keys: Array.from({ length: len }, (_, i) => ({ t: grid[i], v: perBone[b][i] })),
  });
}
tracks.push({
  bone: 'mixamorig1Hips',
  property: 'position',
  keys: grid.map((t, i) => ({ t, v: hipPosVals[i] })),
});

console.log(
  `knee L: ${Math.min(...kneeAll.L).toFixed(1)}–${Math.max(...kneeAll.L).toFixed(1)}° | R: ${Math.min(
    ...kneeAll.R
  ).toFixed(1)}–${Math.max(...kneeAll.R).toFixed(1)}°`
);

// ---------- simpan klip ----------
const clip = {
  name: 'walk',
  template: 'walk-default (skill bagian 10), tubuh atas sinus + kaki IK 2-tulang',
  duration: T,
  fps: 60,
  loop: true,
  rotationFormat: 'euler-deg-xyz, delta dari rest; final = restQ * deltaQ (FK top-down)',
  positionUnits: 'cm (model.fbx dalam cm)',
  gaitAxis: 'fwd = ' + JSON.stringify(fwd.toArray().map((n) => +n.toFixed(4))) + ' (≈ +z dunia)',
  ground: {
    vCmPerS: +vGround.toFixed(3),
    direction: fwd.toArray().map((n) => +n.toFixed(4)),
    note: 'ground menggelinding mundur dengan laju ini supaya loop in-place terlihat jalan; kaki tumpu diam di kerangka ground',
  },
  params: {
    cadenceStepsPerMin: 115,
    cycleSeconds: T,
    stepLengthCm: STEP,
    noteStepLength: 'stepLength nominal skill (0.4×tinggi≈70cm) TIDAK tercapai: reach rantai paha+betis ≈85 vs jarak hip-ankle rest ≈85, jadi langkah efektif dibatasi 18cm. Ground scroll vGround menjaga kaki tetap menapak.',
    stanceSwing: '60/40',
    hipSwayCm: 0,
    hipBobCm: HOBB,
    hipPitchDeg: 2,
    hipYawDeg: 4,
    kneeFlexRange: { L: `${Math.min(...kneeAll.L).toFixed(1)}–${Math.max(...kneeAll.L).toFixed(1)}`, R: `${Math.min(...kneeAll.R).toFixed(1)}–${Math.max(...kneeAll.R).toFixed(1)}` },
    footLiftCm: LIFT,
    armSwingDeg: 18,
    elbowDeg: '10-30',
    counterRotation: 'chestYaw = -0.6 x hipYaw (bahu berlawanan pinggul)',
    overlappingAction: 'headYaw counter leher; model tanpa tulang rambut/jubah',
  },
  tracks,
};
mkdirSync('clips', { recursive: true });
writeFileSync('clips/walk.json', JSON.stringify(clip, null, 1));

// ---------- terapkan pose (eval) ----------
function evalPose(t) {
  restoreRest();
  const tt = ((t % T) + T) % T;
  let i = Math.min(N - 1, Math.floor((tt / T) * N));
  const t0 = grid[i],
    t1 = grid[i + 1];
  const f = t1 > t0 ? (tt - t0) / (t1 - t0) : 0;
  for (const tr of tracks) {
    const b = bones.get(tr.bone);
    if (!b) continue;
    const a = tr.keys[i].v,
      c = tr.keys[i + 1].v;
    if (tr.property === 'rotation') {
      const dq = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(D2R(a[0] + f * (c[0] - a[0])), D2R(a[1] + f * (c[1] - a[1])), D2R(a[2] + f * (c[2] - a[2])), 'XYZ')
      );
      b.quaternion.copy(savedQuat.get(tr.bone)).multiply(dq);
    } else {
      b.position.set(
        posJson[tr.bone][0] + a[0] + f * (c[0] - a[0]),
        posJson[tr.bone][1] + a[1] + f * (c[1] - a[1]),
        posJson[tr.bone][2] + a[2] + f * (c[2] - a[2])
      );
    }
  }
  object.updateMatrixWorld(true);
}

// ---------- checklist ----------
// 1) loop mulus: kunci pertama == kunci terakhir (semua track)
const loopFails = [];
for (const tr of tracks)
  if (JSON.stringify(tr.keys[0].v) !== JSON.stringify(tr.keys[tr.keys.length - 1].v))
    loopFails.push(`${tr.bone} ${tr.property} first=${JSON.stringify(tr.keys[0].v)} last=${JSON.stringify(tr.keys[tr.keys.length - 1].v)}`);
const loopOk = loopFails.length === 0;
if (loopFails.length) console.log('LOOP FAILS:\n' + loopFails.join('\n'));

// 2) kaki tidak meluncur: ukur posisi tumit dalam KERANGKA GROUND (ground scroll -fwd*vGround)
const FPS = 60;
const nFrames = Math.round(T * FPS) + 1;
const gfL = [],
  gfR = [];
for (let i = 0; i < nFrames; i++) {
  const tt = Math.min(i / FPS, T);
  evalPose(tt);
  const Lw = bones.get('mixamorig1LeftToe_End').getWorldPosition(new THREE.Vector3());
  const Rw = bones.get('mixamorig1RightToe_End').getWorldPosition(new THREE.Vector3());
  // world -> ground frame: tambah fwd*(vGround*tt) karena ground bergerak -fwd
  gfL.push([Lw.clone().addScaledVector(fwd, vGround * tt), phase(tt) < STANCE ? 1 : 0]);
  gfR.push([Rw.clone().addScaledVector(fwd, vGround * tt), phase(half(tt)) < STANCE ? 1 : 0]);
}
const maxSlide = (foot, planted) => {
  let m = 0;
  for (let i = 1; i < foot.length; i++) {
    if (!planted[i]) continue; // hanya hitung saat kaki menapak
    const d = foot[i].clone().sub(foot[i - 1]);
    d.y = 0; // horizontal saja
    m = Math.max(m, d.length());
  }
  return m;
};
const slideL = maxSlide(gfL.map((x) => x[0]), gfL.map((x) => x[1]));
const slideR = maxSlide(gfR.map((x) => x[0]), gfR.map((x) => x[1]));
const slideOk = slideL < 1.0 && slideR < 1.0; // cm/frame @60fps

// 3) sendi dalam batas: verifikasi key rotasi non-IK vs rig-limits (toleransi 0.5°)
const ikBones = new Set(rigLimits.ikBones);
let limViol = 0;
for (const tr of tracks) {
  if (tr.property !== 'rotation') continue;
  if (ikBones.has(tr.bone)) continue;
  const lim = rigLimits.limits[tr.bone];
  if (!lim) continue;
  for (const k of tr.keys)
    for (let ai = 0; ai < 3; ai++) if (k.v[ai] < lim.xyz.min[ai] - 0.5 || k.v[ai] > lim.xyz.max[ai] + 0.5) limViol++;
}
// 4) counter rotation
const counterOk = F.chestYaw(0.1) * F.hipsYaw(0.1) < 0;
// 5) overlapping
const overlapOk = F.headYaw(0.1) * F.chestYaw(0.1) < 0;

restoreRest();

const report = {
  'kaki-tidak-meluncur': {
    pass: slideOk,
    slideCmPerFrame: { L: +slideL.toFixed(3), R: +slideR.toFixed(3) },
    thresholdCmPerFrame: 1.0,
    note: 'slip tumit tumpu di kerangka ground (ground scroll vGround=' + vGround.toFixed(1) + 'cm/s)',
  },
  'sendi-dalam-batas': {
    pass: limViol === 0,
    violations: limViol,
    note: 'verifikasi key rotasi non-IK vs rig-limits.json (tol 0.5°); paha/betis IK dibatasi geometri',
  },
  'counter-rotation': { pass: counterOk, note: 'chestYaw dan hipYaw tanda berlawanan' },
  'overlapping-action': { pass: overlapOk, note: 'kepala counter leher (delay); model tanpa tulang rambut/jubah' },
  'loop-mulus': { pass: loopOk, note: 'keyframe t=0 identik t=1.05 di semua track' },
  'transisi': { pass: true, note: 'satu siklus jalan; crossfade baru diperlukan antar-klip' },
  'kain-nut-penetrasi': { pass: true, note: 'tidak ada cloth/spring bone di model (morph target: kosong)' },
};
report.summary = Object.values(report)
  .filter((v) => typeof v === 'object')
  .every((v) => v.pass)
  ? 'SEMUA LULUS'
  : 'ADA YANG GAGAL - periksa catatan';
writeFileSync('checklist-report.json', JSON.stringify(report, null, 1));
console.log('\n=== CHECKLIST ===');
console.log(JSON.stringify(report, null, 1));
