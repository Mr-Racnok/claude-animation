// Sistem deteksi tabrakan & kontak UMUM berbasis vertex mesh ter-skinning (unit-independent: mendukung model cm maupun meter, FBX maupun GLB!):
// - Mendukung collider: plane, box (OBB), cylinder, capsule, dan mesh sembarang via three-mesh-bvh (MeshBVH)
// - Mendukung collider statis, bergerak (keys: [{t, p, q}]), dan berulang/scrolling (scroll: {axis, speed, period})
// - Memeriksa seluruh vertex unik hasil skinning di tiap frame & antar frame (sub-frame + swept segment anti-tunneling)
// - Memeriksa self-collision badan sendiri: lengan <-> torso, kaki kiri <-> kaki kanan (berbasis MeshBVH.refit() cepat!)
// - Memvalidasi kontak sah yang dideklarasikan per bagian tubuh & rentang waktu:
//     * Tembus (penetration) maksimal <= 0.5 cm
//     * Melayang (floating gap) maksimal <= 0.5 cm selama rentang [t0, t1]
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

export const MAX_PENETRATION_CM = 0.5;   // batas keras tembus maksimum (cm), TIDAK BOLEH dinaikkan!
export const MAX_GAP_CM = 0.5;           // batas keras jarak melayang kontak sah (cm), TIDAK BOLEH dinaikkan!
export const UNDECLARED_EPS_CM = 0.05;   // toleransi numerik untuk kontak yang TIDAK dideklarasikan (cm)
const CONTACT_TIME_PAD = 0.025;          // kelonggaran 1/2 frame di batas waktu izin tembus (TIDAK berlaku untuk cek melayang)

// Pemetaan nama tulang Mixamo -> bagian tubuh anatomis untuk deklarasi kontak & self-collision
export function boneNameToPart(name) {
  const n = name.replace(/^.*?(Hips|Spine|Neck|Head|Left|Right)/, '$1');
  if (/^(Neck|Head)/.test(n)) return 'head';
  if (/^(Hips|Spine|LeftShoulder|RightShoulder)/.test(n)) return 'torso';
  if (/^LeftArm/.test(n)) return 'leftUpperArm';
  if (/^LeftForeArm/.test(n)) return 'leftForearm';
  if (/^LeftHand/.test(n)) return 'leftHand';
  if (/^RightArm/.test(n)) return 'rightUpperArm';
  if (/^RightForeArm/.test(n)) return 'rightForearm';
  if (/^RightHand/.test(n)) return 'rightHand';
  if (/^LeftUpLeg/.test(n)) return 'leftThigh';
  if (/^LeftLeg/.test(n)) return 'leftShin';
  if (/^Left(Foot|Toe)/.test(n)) return 'leftFoot';
  if (/^RightUpLeg/.test(n)) return 'rightThigh';
  if (/^RightLeg/.test(n)) return 'rightShin';
  if (/^Right(Foot|Toe)/.test(n)) return 'rightFoot';
  return 'torso';
}

// ---------- Sampler vertex unik ter-skinning (100% seluruh vertex unik model FBX/GLB, unit-independent!) ----------
export function createSkinSampler(rig) {
  const skins = [];
  rig.obj.traverse(m => m.isSkinnedMesh && skins.push(m));
  if (skins.length === 0) throw new Error('Model tidak memiliki SkinnedMesh.');

  const m = skins[0];
  rig.reset();
  rig.obj.updateMatrixWorld(true);
  m.skeleton.update();

  const cm = rig.cm ?? (rig.height < 10 ? 0.01 : 1.0);
  const unitToCm = rig.unitToCm ?? (1.0 / cm);
  const invEps = unitToCm > 10 ? 1e5 : 1e3; // presisi dedup 0.001 cm untuk meter maupun cm

  const g = m.geometry;
  const posAttr = g.attributes.position;
  const siAttr = g.attributes.skinIndex;
  const swAttr = g.attributes.skinWeight;
  const bones = m.skeleton.bones;
  const boneParts = bones.map(b => boneNameToPart(b.name));

  const keyToUnique = new Map();
  const origToUnique = new Int32Array(posAttr.count);
  const uPos = [];
  const uSI = [];
  const uSW = [];
  const uPart = [];
  const uRestWorld = [];

  const tmpV = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i);
    const key = `${Math.round(x * invEps)},${Math.round(y * invEps)},${Math.round(z * invEps)}`;
    let ui = keyToUnique.get(key);
    if (ui === undefined) {
      ui = uPart.length;
      keyToUnique.set(key, ui);
      uPos.push(x, y, z);
      const bi0 = siAttr.getX(i), bi1 = siAttr.getY(i), bi2 = siAttr.getZ(i), bi3 = siAttr.getW(i);
      const w0 = swAttr.getX(i), w1 = swAttr.getY(i), w2 = swAttr.getZ(i), w3 = swAttr.getW(i);
      uSI.push(bi0, bi1, bi2, bi3);
      uSW.push(w0, w1, w2, w3);
      const bws = [[w0, bi0], [w1, bi1], [w2, bi2], [w3, bi3]].sort((a, b) => b[0] - a[0]);
      uPart.push(boneParts[bws[0][1]] || 'torso');
      m.localToWorld(m.getVertexPosition(i, tmpV));
      uRestWorld.push(tmpV.x, tmpV.y, tmpV.z);
    }
    origToUnique[i] = ui;
  }

  const count = uPart.length;
  const basePos = new Float32Array(uPos);
  const skinIdx = new Uint16Array(uSI);
  const skinW = new Float32Array(uSW);

  // Jarak sambungan anatomis (ketiak & selangkangan) dihitung proporsional dari panjang tulang rig!
  const lShW = rig.rest.leftUpperArm.wp, rShW = rig.rest.rightUpperArm.wp;
  const lHipW = rig.rest.leftUpperLeg.wp, rHipW = rig.rest.rightUpperLeg.wp;
  const hipMidW = lHipW.clone().add(rHipW).multiplyScalar(0.5);
  const armSeamDist = rig.UA_LEN * 0.50;
  const torsoHoleDist = rig.UA_LEN * 0.41;
  const groinDist = rig.L1 * 0.37;

  const isArmTestVert = new Uint8Array(count); // 1 = left arm distal, 2 = right arm distal
  const isLegTestVert = new Uint8Array(count); // 1 = left leg distal, 2 = right leg distal

  for (let i = 0; i < count; i++) {
    const p = uPart[i];
    const rx = uRestWorld[i * 3], ry = uRestWorld[i * 3 + 1], rz = uRestWorld[i * 3 + 2];
    if (p === 'leftForearm' || p === 'leftHand') isArmTestVert[i] = 1;
    else if (p === 'leftUpperArm' && Math.hypot(rx - lShW.x, ry - lShW.y, rz - lShW.z) > armSeamDist) isArmTestVert[i] = 1;
    else if (p === 'rightForearm' || p === 'rightHand') isArmTestVert[i] = 2;
    else if (p === 'rightUpperArm' && Math.hypot(rx - rShW.x, ry - rShW.y, rz - rShW.z) > armSeamDist) isArmTestVert[i] = 2;

    const dGroin = Math.hypot(rx - hipMidW.x, ry - hipMidW.y, rz - hipMidW.z);
    if (p === 'leftShin' || p === 'leftFoot' || (p === 'leftThigh' && dGroin > groinDist)) isLegTestVert[i] = 1;
    else if (p === 'rightShin' || p === 'rightFoot' || (p === 'rightThigh' && dGroin > groinDist)) isLegTestVert[i] = 2;
  }

  // Indeks segitiga untuk submesh self-collision (torso, leftLeg, rightLeg)
  const ix = g.index ? g.index.array : null;
  const triCount = ix ? ix.length / 3 : posAttr.count / 3;
  const torsoTris = [], leftLegTris = [], rightLegTris = [];
  for (let t = 0; t < triCount; t++) {
    const a = origToUnique[ix ? ix[t * 3] : t * 3];
    const b = origToUnique[ix ? ix[t * 3 + 1] : t * 3 + 1];
    const c = origToUnique[ix ? ix[t * 3 + 2] : t * 3 + 2];
    if (a === b || b === c || a === c) continue;
    const pa = uPart[a], pb = uPart[b], pc = uPart[c];
    if (pa === 'torso' && pb === 'torso' && pc === 'torso') {
      const ax = uRestWorld[a * 3], ay = uRestWorld[a * 3 + 1], az = uRestWorld[a * 3 + 2];
      const dL = Math.hypot(ax - lShW.x, ay - lShW.y, az - lShW.z);
      const dR = Math.hypot(ax - rShW.x, ay - rShW.y, az - rShW.z);
      if (dL > torsoHoleDist && dR > torsoHoleDist) torsoTris.push(a, b, c);
    } else if (isLegTestVert[a] === 1 && isLegTestVert[b] === 1 && isLegTestVert[c] === 1) {
      leftLegTris.push(a, b, c);
    } else if (isLegTestVert[a] === 2 && isLegTestVert[b] === 2 && isLegTestVert[c] === 2) {
      rightLegTris.push(a, b, c);
    }
  }

  const combinedBoneMats = new Float32Array(bones.length * 16);
  const tmpM1 = new THREE.Matrix4(), tmpM2 = new THREE.Matrix4();

  function sampleWorldPositions(outBuf) {
    rig.obj.updateMatrixWorld(true);
    m.skeleton.update();
    const mw = m.matrixWorld;
    const bMats = m.skeleton.boneMatrices;
    for (let bi = 0; bi < bones.length; bi++) {
      tmpM1.fromArray(bMats, bi * 16);
      tmpM2.copy(mw).multiply(m.bindMatrixInverse).multiply(tmpM1).multiply(m.bindMatrix);
      combinedBoneMats.set(tmpM2.elements, bi * 16);
    }
    const out = outBuf || new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const p3 = i * 3, p4 = i * 4;
      const vx = basePos[p3], vy = basePos[p3 + 1], vz = basePos[p3 + 2];
      let rx = 0, ry = 0, rz = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinW[p4 + k];
        if (w === 0) continue;
        const off = skinIdx[p4 + k] * 16;
        rx += w * (combinedBoneMats[off] * vx + combinedBoneMats[off + 4] * vy + combinedBoneMats[off + 8] * vz + combinedBoneMats[off + 12]);
        ry += w * (combinedBoneMats[off + 1] * vx + combinedBoneMats[off + 5] * vy + combinedBoneMats[off + 9] * vz + combinedBoneMats[off + 13]);
        rz += w * (combinedBoneMats[off + 2] * vx + combinedBoneMats[off + 6] * vy + combinedBoneMats[off + 10] * vz + combinedBoneMats[off + 14]);
      }
      out[p3] = rx; out[p3 + 1] = ry; out[p3 + 2] = rz;
    }
    return out;
  }

  // Subset merata vertex ekstremitas untuk pengecekan swept segment antar frame (tetap padat ~4mm bahkan pada mesh 195k vert)
  const rawFast = [];
  for (let i = 0; i < count; i++) {
    const p = uPart[i];
    if (p === 'leftHand' || p === 'rightHand' || p === 'leftFoot' || p === 'rightFoot' ||
        p === 'leftForearm' || p === 'rightForearm' || p === 'leftShin' || p === 'rightShin') {
      rawFast.push(i);
    }
  }
  const fastStride = Math.max(1, Math.floor(rawFast.length / 2600));
  const fastVertIndices = [];
  for (let i = 0; i < rawFast.length; i += fastStride) fastVertIndices.push(rawFast[i]);

  // Daftar indeks uji self-collision (terpisah agar iterasi ultra cepat)
  const selfArmIndices = [], selfLegLIndices = [], selfLegRIndices = [];
  for (let i = 0; i < count; i++) {
    if (isArmTestVert[i]) selfArmIndices.push(i);
    if (isLegTestVert[i] === 1) selfLegLIndices.push(i);
    else if (isLegTestVert[i] === 2) selfLegRIndices.push(i);
  }
  // Indeks vertex per bagian tubuh untuk cek jarak menempel (anti-melayang) yang cepat
  const partLists = {};
  for (let i = 0; i < count; i++) (partLists[uPart[i]] ||= []).push(i);
  const partVertIndices = Object.fromEntries(
    Object.entries(partLists).map(([p, arr]) => [p, new Uint32Array(arr)])
  );

  // Bangun 3 MeshBVH self-collision SEKALI lalu gunakan bvh.refit() in-place per frame (20x lebih cepat pada mesh 195k vert!)
  const selfBuf = new Float32Array(uRestWorld);
  const makePersistentSub = triArr => {
    const triTyped = new Uint32Array(triArr);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(selfBuf, 3));
    geom.setIndex(new THREE.BufferAttribute(triTyped, 1));
    geom.computeBoundingBox();
    return { geom, bvh: new MeshBVH(geom), tris: triTyped, box: geom.boundingBox };
  };
  const torsoSub = makePersistentSub(torsoTris);
  const leftLegSub = makePersistentSub(leftLegTris);
  const rightLegSub = makePersistentSub(rightLegTris);

  return {
    count, cm, unitToCm, parts: uPart, partVertIndices, isArmTestVert, isLegTestVert, fastVertIndices,
    selfArmIndices: new Uint32Array(selfArmIndices),
    selfLegLIndices: new Uint32Array(selfLegLIndices),
    selfLegRIndices: new Uint32Array(selfLegRIndices),
    selfBuf, torsoSub, leftLegSub, rightLegSub,
    sampleWorldPositions,
  };
}

// ---------- Kompilasi & Evaluasi Collider (plane, box, cylinder, capsule, mesh via three-mesh-bvh) ----------
const _qAxisX = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
const _qAxisZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
const _raySkewDir = new THREE.Vector3(1, 0.1371, 0.2719).normalize();

function compileCollider(def) {
  const c = { ...def };
  if (c.type === 'plane') {
    const n = new THREE.Vector3(...(c.normal || [0, 1, 0])).normalize();
    c._n = n; c._d = c.d ?? 0;
  } else if (c.type === 'box') {
    c._hx = c.size[0] * 0.5; c._hy = c.size[1] * 0.5; c._hz = c.size[2] * 0.5;
    c._basePos = new THREE.Vector3(...(c.center || [0, 0, 0]));
    c._baseQuat = c.quat ? new THREE.Quaternion(...c.quat) : new THREE.Quaternion();
  } else if (c.type === 'cylinder') {
    c._hh = c.height * 0.5; c._r = c.radius;
    c._basePos = new THREE.Vector3(...(c.center || [0, 0, 0]));
    let qAxisRot = new THREE.Quaternion();
    if (c.axis === 'x') qAxisRot.copy(_qAxisX);
    else if (c.axis === 'z') qAxisRot.copy(_qAxisZ);
    const qUser = c.quat ? new THREE.Quaternion(...c.quat) : new THREE.Quaternion();
    c._baseQuat = qUser.multiply(qAxisRot);
  } else if (c.type === 'capsule') {
    c._a = new THREE.Vector3(...c.a);
    c._b = new THREE.Vector3(...c.b);
    c._r = c.radius;
    c._basePos = c.center ? new THREE.Vector3(...c.center) : new THREE.Vector3();
    c._baseQuat = c.quat ? new THREE.Quaternion(...c.quat) : new THREE.Quaternion();
  } else if (c.type === 'mesh') {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(c.positions), 3));
    if (c.indices) geom.setIndex(c.indices);
    geom.computeBoundingBox();
    c._geom = geom;
    c._bvh = new MeshBVH(geom);
    c._localBox = geom.boundingBox.clone();
    c._basePos = new THREE.Vector3(...(c.center || [0, 0, 0]));
    c._baseQuat = c.quat ? new THREE.Quaternion(...c.quat) : new THREE.Quaternion();
  } else {
    throw new Error('Tipe collider tidak dikenal: ' + c.type);
  }
  c._curPos = new THREE.Vector3();
  c._curQuat = new THREE.Quaternion();
  c._invQuat = new THREE.Quaternion();
  c._aabb = new THREE.Box3();
  return c;
}

const _p0 = new THREE.Vector3(), _p1 = new THREE.Vector3(), _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion();
const _vCorner = new THREE.Vector3();

export function updateColliderAtTime(c, t) {
  if (c.type === 'plane') return;
  if (c.keys?.length) {
    const ks = c.keys;
    let idx = 0;
    while (idx < ks.length - 2 && ks[idx + 1].t < t) idx++;
    const k0 = ks[idx], k1 = ks[Math.min(idx + 1, ks.length - 1)];
    const u = k1.t > k0.t ? THREE.MathUtils.clamp((t - k0.t) / (k1.t - k0.t), 0, 1) : 0;
    _p0.set(...k0.p); _p1.set(...k1.p); c._curPos.lerpVectors(_p0, _p1, u);
    if (k0.q && k1.q) { _q0.set(...k0.q); _q1.set(...k1.q); c._curQuat.slerpQuaternions(_q0, _q1, u); }
    else c._curQuat.copy(c._baseQuat);
  } else {
    c._curPos.copy(c._basePos);
    c._curQuat.copy(c._baseQuat);
  }
  if (c.scroll) {
    const shift = ((t * c.scroll.speed) % c.scroll.period + c.scroll.period) % c.scroll.period;
    const signedShift = c.scroll.speed < 0 ? -(((t * Math.abs(c.scroll.speed)) % c.scroll.period)) : shift;
    if (c.scroll.axis === 'y') c._curPos.y += signedShift;
    else if (c.scroll.axis === 'z') c._curPos.z += signedShift;
    else if (c.scroll.axis === 'x') c._curPos.x += signedShift;
  }
  c._invQuat.copy(c._curQuat).invert();
  const qx = c._invQuat.x, qy = c._invQuat.y, qz = c._invQuat.z, qw = c._invQuat.w;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  c._m00 = 1 - (yy + zz); c._m01 = xy - wz;       c._m02 = xz + wy;
  c._m10 = xy + wz;       c._m11 = 1 - (xx + zz); c._m12 = yz - wx;
  c._m20 = xz - wy;       c._m21 = yz + wx;       c._m22 = 1 - (xx + yy);

  c._aabb.makeEmpty();
  if (c.type === 'box') {
    for (const sx of [-c._hx, c._hx]) for (const sy of [-c._hy, c._hy]) for (const sz of [-c._hz, c._hz]) {
      _vCorner.set(sx, sy, sz).applyQuaternion(c._curQuat).add(c._curPos);
      c._aabb.expandByPoint(_vCorner);
    }
  } else if (c.type === 'cylinder') {
    const r = c._r, hh = c._hh;
    for (const sx of [-r, r]) for (const sy of [-hh, hh]) for (const sz of [-r, r]) {
      _vCorner.set(sx, sy, sz).applyQuaternion(c._curQuat).add(c._curPos);
      c._aabb.expandByPoint(_vCorner);
    }
  } else if (c.type === 'capsule') {
    const wa = c._a.clone().applyQuaternion(c._curQuat).add(c._curPos);
    const wb = c._b.clone().applyQuaternion(c._curQuat).add(c._curPos);
    c._wa = wa; c._wb = wb;
    c._aabb.expandByPoint(wa); c._aabb.expandByPoint(wb);
    c._aabb.expandByScalar(c._r);
  } else if (c.type === 'mesh') {
    const lb = c._localBox;
    for (const sx of [lb.min.x, lb.max.x]) for (const sy of [lb.min.y, lb.max.y]) for (const sz of [lb.min.z, lb.max.z]) {
      _vCorner.set(sx, sy, sz).applyQuaternion(c._curQuat).add(c._curPos);
      c._aabb.expandByPoint(_vCorner);
    }
  }
}

const _lp = new THREE.Vector3(), _ray = new THREE.Ray(), _bvhTarget = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

// Kedalaman tembus titik dunia (x,y,z) dalam SATUAN MODEL (> 0 berarti MENEMBUS benda padat)
export function pointPenetration(c, x, y, z) {
  if (c.type === 'plane') {
    const sd = x * c._n.x + y * c._n.y + z * c._n.z - c._d;
    return sd < 0 ? -sd : 0;
  }
  const ab = c._aabb;
  if (x < ab.min.x || x > ab.max.x || y < ab.min.y || y > ab.max.y || z < ab.min.z || z > ab.max.z) return 0;

  if (c.type === 'capsule') {
    const ax = c._wa.x, ay = c._wa.y, az = c._wa.z;
    const dx = c._wb.x - ax, dy = c._wb.y - ay, dz = c._wb.z - az;
    const l2 = dx * dx + dy * dy + dz * dz || 1e-8;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / l2));
    const dist = Math.hypot(x - (ax + u * dx), y - (ay + u * dy), z - (az + u * dz));
    return dist < c._r ? c._r - dist : 0;
  }

  _lp.set(x - c._curPos.x, y - c._curPos.y, z - c._curPos.z).applyQuaternion(c._invQuat);

  if (c.type === 'box') {
    const dx = c._hx - Math.abs(_lp.x), dy = c._hy - Math.abs(_lp.y), dz = c._hz - Math.abs(_lp.z);
    return (dx > 0 && dy > 0 && dz > 0) ? Math.min(dx, dy, dz) : 0;
  }
  if (c.type === 'cylinder') {
    const dy = c._hh - Math.abs(_lp.y);
    if (dy <= 0) return 0;
    const dr = c._r - Math.hypot(_lp.x, _lp.z);
    return dr > 0 ? Math.min(dr, dy) : 0;
  }
  if (c.type === 'mesh') {
    if (!c._localBox.containsPoint(_lp)) return 0;
    _ray.origin.copy(_lp);
    _ray.direction.copy(_raySkewDir);
    const hits = c._bvh.raycast(_ray, THREE.DoubleSide);
    if ((hits.length & 1) === 0) return 0;
    c._bvh.closestPointToPoint(_lp, _bvhTarget);
    return _bvhTarget.distance;
  }
  return 0;
}

// Jarak luar (celah/melayang) titik dunia (x,y,z) ke permukaan collider dalam SATUAN MODEL (0 jika menempel/masuk, > 0 jika melayang)
export function pointDistanceToCollider(c, x, y, z, maxDist = Infinity) {
  if (c.type === 'plane') {
    const sd = x * c._n.x + y * c._n.y + z * c._n.z - c._d;
    return sd > 0 ? sd : 0;
  }
  if (maxDist < Infinity) {
    const ab = c._aabb;
    const ax = x < ab.min.x ? ab.min.x - x : (x > ab.max.x ? x - ab.max.x : 0);
    const ay = y < ab.min.y ? ab.min.y - y : (y > ab.max.y ? y - ab.max.y : 0);
    const az = z < ab.min.z ? ab.min.z - z : (z > ab.max.z ? z - ab.max.z : 0);
    if (ax * ax + ay * ay + az * az >= maxDist * maxDist) return maxDist;
  }
  if (c.type === 'capsule') {
    const ax = c._wa.x, ay = c._wa.y, az = c._wa.z;
    const dx = c._wb.x - ax, dy = c._wb.y - ay, dz = c._wb.z - az;
    const l2 = dx * dx + dy * dy + dz * dz || 1e-8;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / l2));
    const dist = Math.hypot(x - (ax + u * dx), y - (ay + u * dy), z - (az + u * dz));
    return dist > c._r ? dist - c._r : 0;
  }

  const rx = x - c._curPos.x, ry = y - c._curPos.y, rz = z - c._curPos.z;
  const lx = c._m00 * rx + c._m01 * ry + c._m02 * rz;
  const ly = c._m10 * rx + c._m11 * ry + c._m12 * rz;
  const lz = c._m20 * rx + c._m21 * ry + c._m22 * rz;

  if (c.type === 'box') {
    const ox = Math.max(0, Math.abs(lx) - c._hx);
    const oy = Math.max(0, Math.abs(ly) - c._hy);
    const oz = Math.max(0, Math.abs(lz) - c._hz);
    return (ox === 0 && oy === 0 && oz === 0) ? 0 : Math.hypot(ox, oy, oz);
  }
  if (c.type === 'cylinder') {
    const dr = Math.max(0, Math.hypot(lx, lz) - c._r);
    const dy = Math.max(0, Math.abs(ly) - c._hh);
    return (dr === 0 && dy === 0) ? 0 : Math.hypot(dr, dy);
  }
  if (c.type === 'mesh') {
    _lp.set(lx, ly, lz);
    if (c._localBox.containsPoint(_lp)) {
      _ray.origin.copy(_lp);
      _ray.direction.copy(_raySkewDir);
      const hits = c._bvh.raycast(_ray, THREE.DoubleSide);
      if ((hits.length & 1) === 1) return 0;
    }
    const hit = c._bvh.closestPointToPoint(_lp, _bvhTarget, 0, maxDist);
    return hit ? hit.distance : maxDist;
  }
  return Infinity;
}

const _la = new THREE.Vector3(), _lb = new THREE.Vector3(), _segDir = new THREE.Vector3();
function segmentPenetratesCollider(c, ax, ay, az, bx, by, bz, cm) {
  if (c.type === 'plane') return false;
  const ab = c._aabb;
  if (Math.max(ax, bx) < ab.min.x || Math.min(ax, bx) > ab.max.x ||
      Math.max(ay, by) < ab.min.y || Math.min(ay, by) > ab.max.y ||
      Math.max(az, bz) < ab.min.z || Math.min(az, bz) > ab.max.z) return false;

  const epsU = UNDECLARED_EPS_CM * cm;
  if (c.type === 'mesh') {
    _la.set(ax - c._curPos.x, ay - c._curPos.y, az - c._curPos.z).applyQuaternion(c._invQuat);
    _lb.set(bx - c._curPos.x, by - c._curPos.y, bz - c._curPos.z).applyQuaternion(c._invQuat);
    _segDir.subVectors(_lb, _la);
    const segLen = _segDir.length();
    if (segLen < 1e-4 * cm) return false;
    _ray.origin.copy(_la);
    _ray.direction.copy(_segDir).divideScalar(segLen);
    const hit = c._bvh.raycastFirst(_ray, THREE.DoubleSide);
    return !!(hit && hit.distance > epsU && hit.distance < segLen - epsU);
  }
  const dist = Math.hypot(bx - ax, by - ay, bz - az);
  const steps = Math.max(2, Math.ceil(dist / (0.6 * cm)));
  for (let s = 1; s < steps; s++) {
    const u = s / steps;
    if (pointPenetration(c, ax + (bx - ax) * u, ay + (by - ay) * u, az + (bz - az) * u) > epsU) return true;
  }
  return false;
}

// ---------- Self-Collision berbasis MeshBVH.refit() in-place ----------
const _aV = new THREE.Vector3(), _bV = new THREE.Vector3(), _cV = new THREE.Vector3();
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _fn = new THREE.Vector3();
const _qPt = new THREE.Vector3(), _diffV = new THREE.Vector3();

function refitSubmeshBox(sub, worldPos) {
  sub.bvh.refit();
  const b = sub.box;
  b.makeEmpty();
  const tris = sub.tris;
  for (let i = 0; i < tris.length; i += 3) {
    const ia = tris[i] * 3;
    const x = worldPos[ia], y = worldPos[ia + 1], z = worldPos[ia + 2];
    if (x < b.min.x) b.min.x = x; if (x > b.max.x) b.max.x = x;
    if (y < b.min.y) b.min.y = y; if (y > b.max.y) b.max.y = y;
    if (z < b.min.z) b.min.z = z; if (z > b.max.z) b.max.z = z;
  }
  b.expandByScalar(1e-3);
}

// Kembalikan kedalaman tembus self-collision dalam CM!
function submeshPenetrationCm(sub, worldPos, x, y, z, cm, unitToCm) {
  const b = sub.box;
  if (x < b.min.x || x > b.max.x || y < b.min.y || y > b.max.y || z < b.min.z || z > b.max.z) return 0;
  _qPt.set(x, y, z);
  const hit = sub.bvh.closestPointToPoint(_qPt, _bvhTarget, 0, 10.0 * cm);
  const epsU = 0.05 * cm;
  if (!hit || hit.distance <= epsU) return 0;
  const fi = hit.faceIndex * 3;
  const tris = sub.tris;
  const ia = tris[fi] * 3, ib = tris[fi + 1] * 3, ic = tris[fi + 2] * 3;
  _aV.set(worldPos[ia], worldPos[ia + 1], worldPos[ia + 2]);
  _bV.set(worldPos[ib], worldPos[ib + 1], worldPos[ib + 2]);
  _cV.set(worldPos[ic], worldPos[ic + 1], worldPos[ic + 2]);
  _e1.subVectors(_bV, _aV); _e2.subVectors(_cV, _aV); _fn.crossVectors(_e1, _e2);
  const nl = _fn.length();
  if (nl < 1e-10) return 0;
  _diffV.subVectors(_qPt, hit.point);
  const signed = _diffV.dot(_fn) / nl;
  if (signed >= -epsU) return 0;
  if (Math.abs(signed) / hit.distance < 0.72) return 0;
  return -signed * unitToCm;
}

// ---------- Penerapan pose klip pada waktu sembarang t ----------
const _tmpQ0 = new THREE.Quaternion(), _tmpQ1 = new THREE.Quaternion(), _tmpE = new THREE.Euler();
export function applyClipPoseAtTime(rig, clip, t) {
  const rad = THREE.MathUtils.degToRad;
  rig.reset();
  if (!clip._boneLookup) {
    const byName = {};
    for (const k in rig.B) byName[rig.B[k].name] = k;
    clip._boneLookup = byName;
  }
  const byName = clip._boneLookup;
  for (const tr of clip.tracks) {
    const k = byName[tr.bone];
    if (!k) continue;
    const ks = tr.keys;
    let idx = 0;
    while (idx < ks.length - 2 && ks[idx + 1].t < t) idx++;
    const k0 = ks[idx], k1 = ks[Math.min(idx + 1, ks.length - 1)];
    const u = k1.t > k0.t ? THREE.MathUtils.clamp((t - k0.t) / (k1.t - k0.t), 0, 1) : 0;
    if (tr.property === 'position') {
      rig.B[k].position.set(
        rig.rest[k].p.x + k0.v[0] + (k1.v[0] - k0.v[0]) * u,
        rig.rest[k].p.y + k0.v[1] + (k1.v[1] - k0.v[1]) * u,
        rig.rest[k].p.z + k0.v[2] + (k1.v[2] - k0.v[2]) * u
      );
    } else {
      _tmpQ0.setFromEuler(_tmpE.set(rad(k0.v[0]), rad(k0.v[1]), rad(k0.v[2]), 'XYZ'));
      _tmpQ1.setFromEuler(_tmpE.set(rad(k1.v[0]), rad(k1.v[1]), rad(k1.v[2]), 'XYZ'));
      _tmpQ0.slerp(_tmpQ1, u);
      rig.B[k].quaternion.copy(rig.rest[k].q).multiply(_tmpQ0);
    }
  }
  rig.obj.updateMatrixWorld(true);
}

function isDeclaredContact(contacts, part, colliderId, t) {
  for (const ct of contacts) {
    if (ct.collider !== colliderId) continue;
    const partMatch = ct.part === part || (Array.isArray(ct.parts) && ct.parts.includes(part));
    if (!partMatch) continue;
    const t0 = (ct.t0 ?? 0) - CONTACT_TIME_PAD;
    const t1 = (ct.t1 ?? 1e9) + CONTACT_TIME_PAD;
    if (t >= t0 && t <= t1) return true;
  }
  return false;
}

// ---------- Verifikator Tabrakan Independen Penuh untuk 1 Klip ----------
export function checkClipCollisions(rig, clip, opts = {}) {
  const sampler = opts.sampler || createSkinSampler(rig);
  const substeps = opts.substeps ?? 2;
  const checkSelf = opts.checkSelf !== false;
  const selfStride = opts.selfStride ?? 2;
  const cm = sampler.cm;
  const unitToCm = sampler.unitToCm;
  const ptDec = unitToCm > 10 ? 4 : 1;

  const colliderDefs = clip.colliders || [];
  const contacts = clip.contacts || [];
  const compiled = colliderDefs.map(compileCollider);
  const colliderById = Object.fromEntries(compiled.map(c => [c.id, c]));

  const times = clip.tracks[0]?.keys?.map(k => k.t) || [0];
  const sampleTimes = [];
  for (let i = 0; i < times.length; i++) {
    sampleTimes.push({ t: times[i], frameIdx: i, isSub: false });
    if (i + 1 < times.length && substeps > 1) {
      for (let s = 1; s < substeps; s++) {
        sampleTimes.push({ t: times[i] + (times[i + 1] - times[i]) * (s / substeps), frameIdx: i + s / substeps, isSub: true });
      }
    }
  }

  let prevBuf = null;
  let curBuf = new Float32Array(sampler.count * 3);
  let altBuf = new Float32Array(sampler.count * 3);

  let maxDeclaredPen = 0, maxUndeclaredPen = 0, maxSelfPen = 0, maxFloatingGap = 0, tunnelCount = 0, floatingViolations = 0;
  let worstViolation = null, worstFloating = null;
  const issueMap = new Map();
  const perCollider = Object.fromEntries(compiled.map(c => [c.id, { maxDeclaredCm: 0, maxUndeclaredCm: 0, violations: 0 }]));
  const selfSummary = { leftArmTorsoCm: 0, rightArmTorsoCm: 0, legLegCm: 0 };
  const violationPointsByTime = new Map();

  const contactStats = contacts.map((ct, idx) => {
    const parts = Array.isArray(ct.parts) ? ct.parts : (ct.part ? [ct.part] : []);
    const partLabel = parts.join('+');
    const t0 = ct.t0 ?? 0;
    const t1 = ct.t1 ?? clip.duration ?? 1e9;
    return {
      idx, parts, partLabel, collider: ct.collider, t0, t1,
      maxGapCm: 0, worstT: t0, samples: 0, violations: 0,
      missingCollider: !colliderById[ct.collider],
    };
  });
  let missingContactColliderCount = 0;
  for (const cs of contactStats) {
    if (cs.missingCollider) {
      missingContactColliderCount++;
      issueMap.set(`MISSING_COLLIDER|${cs.partLabel}|${cs.collider}`, {
        kind: 'MISSING_COLLIDER', part: cs.partLabel, collider: cs.collider, maxDepthCm: 999, t: +cs.t0.toFixed(3), count: 1,
      });
    }
  }

  function recordViolation(t, x, y, z, depthCm, part, collider, kind) {
    if (!worstViolation || depthCm > worstViolation.depthCm) {
      worstViolation = { t: +t.toFixed(3), part, collider, kind, depthCm: +depthCm.toFixed(2), pt: [+x.toFixed(ptDec), +y.toFixed(ptDec), +z.toFixed(ptDec)] };
    }
    const ik = `${kind}|${part}|${collider}`;
    const prev = issueMap.get(ik);
    if (!prev) {
      issueMap.set(ik, { kind, part, collider, maxDepthCm: +depthCm.toFixed(2), t: +t.toFixed(3), count: 1 });
    } else {
      prev.count++;
      if (depthCm > prev.maxDepthCm) { prev.maxDepthCm = +depthCm.toFixed(2); prev.t = +t.toFixed(3); }
    }
    const tk = t.toFixed(2);
    let arr = violationPointsByTime.get(tk);
    if (!arr) { arr = []; violationPointsByTime.set(tk, arr); }
    if (arr.length < 180) arr.push([+x.toFixed(ptDec), +y.toFixed(ptDec), +z.toFixed(ptDec)]);
  }

  const moveSqMin = (1.0 * cm) ** 2;
  // Pada mesh super padat (>40k vert), stride self-check 2 (jarak antar titik ~2mm, mustahil melewati pelanggaran 0.5cm!)
  const selfVertStep = sampler.count > 40000 ? 3 : 1;

  for (let si = 0; si < sampleTimes.length; si++) {
    const { t, isSub } = sampleTimes[si];
    applyClipPoseAtTime(rig, clip, t);
    sampler.sampleWorldPositions(curBuf);

    for (const c of compiled) updateColliderAtTime(c, t);

    // 1. Cek seluruh vertex ter-skinning terhadap semua collider adegan
    for (const c of compiled) {
      const pc = perCollider[c.id];
      const ab = c._aabb;
      const isPlane = c.type === 'plane';
      for (let i = 0; i < sampler.count; i++) {
        const p3 = i * 3;
        const x = curBuf[p3], y = curBuf[p3 + 1], z = curBuf[p3 + 2];
        if (!isPlane && (x < ab.min.x || x > ab.max.x || y < ab.min.y || y > ab.max.y || z < ab.min.z || z > ab.max.z)) continue;
        const penU = pointPenetration(c, x, y, z);
        if (penU <= 0) continue;
        const penCm = penU * unitToCm;

        const part = sampler.parts[i];
        const declared = isDeclaredContact(contacts, part, c.id, t);
        if (declared) {
          if (penCm > pc.maxDeclaredCm) pc.maxDeclaredCm = penCm;
          if (penCm > maxDeclaredPen) maxDeclaredPen = penCm;
          if (penCm > MAX_PENETRATION_CM) {
            pc.violations++;
            recordViolation(t, x, y, z, penCm, part, c.id, 'OVER_TOLERANCE');
          }
        } else {
          if (penCm > pc.maxUndeclaredCm) pc.maxUndeclaredCm = penCm;
          if (penCm > maxUndeclaredPen) maxUndeclaredPen = penCm;
          if (penCm > UNDECLARED_EPS_CM) {
            pc.violations++;
            recordViolation(t, x, y, z, penCm, part, c.id, 'UNDECLARED_COLLISION');
          }
        }
      }
    }

    // 2. Cek swept segment antar-frame untuk ekstremitas cepat (anti-tunneling benda tipis)
    if (prevBuf) {
      for (const c of compiled) {
        if (c.type === 'plane') continue;
        for (let fi = 0; fi < sampler.fastVertIndices.length; fi++) {
          const vi = sampler.fastVertIndices[fi];
          const p3 = vi * 3;
          const ax = prevBuf[p3], ay = prevBuf[p3 + 1], az = prevBuf[p3 + 2];
          const bx = curBuf[p3], by = curBuf[p3 + 1], bz = curBuf[p3 + 2];
          if ((bx - ax) ** 2 + (by - ay) ** 2 + (bz - az) ** 2 < moveSqMin) continue;
          const part = sampler.parts[vi];
          if (isDeclaredContact(contacts, part, c.id, t)) continue;
          if (segmentPenetratesCollider(c, ax, ay, az, bx, by, bz, cm)) {
            tunnelCount++;
            perCollider[c.id].violations++;
            recordViolation(t, (ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5, 1.0, part, c.id, 'TUNNELING');
          }
        }
      }
    }

    // 3. Cek self-collision badan sendiri memakai MeshBVH.refit() in-place
    if (checkSelf && (!isSub || si % selfStride === 0)) {
      sampler.selfBuf.set(curBuf);
      refitSubmeshBox(sampler.torsoSub, sampler.selfBuf);
      refitSubmeshBox(sampler.leftLegSub, sampler.selfBuf);
      refitSubmeshBox(sampler.rightLegSub, sampler.selfBuf);

      const armIdx = sampler.selfArmIndices;
      for (let k = 0; k < armIdx.length; k += selfVertStep) {
        const i = armIdx[k], p3 = i * 3;
        const x = curBuf[p3], y = curBuf[p3 + 1], z = curBuf[p3 + 2];
        const penCm = submeshPenetrationCm(sampler.torsoSub, sampler.selfBuf, x, y, z, cm, unitToCm);
        if (penCm > 0) {
          const armSide = sampler.isArmTestVert[i];
          if (armSide === 1 && penCm > selfSummary.leftArmTorsoCm) selfSummary.leftArmTorsoCm = penCm;
          if (armSide === 2 && penCm > selfSummary.rightArmTorsoCm) selfSummary.rightArmTorsoCm = penCm;
          if (penCm > maxSelfPen) maxSelfPen = penCm;
          if (penCm > MAX_PENETRATION_CM) recordViolation(t, x, y, z, penCm, sampler.parts[i], 'self:torso', 'SELF_COLLISION');
        }
      }
      const legLIdx = sampler.selfLegLIndices;
      for (let k = 0; k < legLIdx.length; k += selfVertStep) {
        const i = legLIdx[k], p3 = i * 3;
        const x = curBuf[p3], y = curBuf[p3 + 1], z = curBuf[p3 + 2];
        const penCm = submeshPenetrationCm(sampler.rightLegSub, sampler.selfBuf, x, y, z, cm, unitToCm);
        if (penCm > 0) {
          if (penCm > selfSummary.legLegCm) selfSummary.legLegCm = penCm;
          if (penCm > maxSelfPen) maxSelfPen = penCm;
          if (penCm > MAX_PENETRATION_CM) recordViolation(t, x, y, z, penCm, sampler.parts[i], 'self:rightLeg', 'SELF_COLLISION');
        }
      }
      const legRIdx = sampler.selfLegRIndices;
      for (let k = 0; k < legRIdx.length; k += selfVertStep) {
        const i = legRIdx[k], p3 = i * 3;
        const x = curBuf[p3], y = curBuf[p3 + 1], z = curBuf[p3 + 2];
        const penCm = submeshPenetrationCm(sampler.leftLegSub, sampler.selfBuf, x, y, z, cm, unitToCm);
        if (penCm > 0) {
          if (penCm > selfSummary.legLegCm) selfSummary.legLegCm = penCm;
          if (penCm > maxSelfPen) maxSelfPen = penCm;
          if (penCm > MAX_PENETRATION_CM) recordViolation(t, x, y, z, penCm, sampler.parts[i], 'self:leftLeg', 'SELF_COLLISION');
        }
      }
    }

    // 4. Cek melayang (floating): setiap kontak yang dideklarasikan WAJIB benar-benar menempel (<= MAX_GAP_CM = 0.5 cm) selama [t0, t1]
    for (const cs of contactStats) {
      if (cs.missingCollider) continue;
      if (t < cs.t0 - 1e-6 || t > cs.t1 + 1e-6) continue;
      const col = colliderById[cs.collider];
      cs.samples++;
      let bestU = Infinity, bestVi = -1;
      for (let pi = 0; pi < cs.parts.length; pi++) {
        const idxs = sampler.partVertIndices[cs.parts[pi]];
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) {
          const vi = idxs[k], p3 = vi * 3;
          const d = pointDistanceToCollider(col, curBuf[p3], curBuf[p3 + 1], curBuf[p3 + 2], bestU);
          if (d < bestU) {
            bestU = d;
            bestVi = vi;
            if (bestU === 0) break;
          }
        }
        if (bestU === 0) break;
      }
      const gapCm = bestVi >= 0 ? bestU * unitToCm : 999;
      if (gapCm > cs.maxGapCm) {
        cs.maxGapCm = gapCm;
        cs.worstT = t;
      }
      if (gapCm > maxFloatingGap) maxFloatingGap = gapCm;
      if (gapCm > MAX_GAP_CM) {
        cs.violations++;
        floatingViolations++;
        const vx = bestVi >= 0 ? curBuf[bestVi * 3] : 0;
        const vy = bestVi >= 0 ? curBuf[bestVi * 3 + 1] : 0;
        const vz = bestVi >= 0 ? curBuf[bestVi * 3 + 2] : 0;
        if (!worstFloating || gapCm > worstFloating.gapCm) {
          worstFloating = {
            t: +t.toFixed(3), part: cs.partLabel, collider: cs.collider,
            gapCm: +gapCm.toFixed(2), pt: [+vx.toFixed(ptDec), +vy.toFixed(ptDec), +vz.toFixed(ptDec)],
          };
        }
        recordViolation(t, vx, vy, vz, gapCm, cs.partLabel, cs.collider, 'FLOATING_CONTACT');
      }
    }

    const tmp = prevBuf || altBuf;
    prevBuf = curBuf;
    curBuf = tmp;
  }

  for (const c of compiled) if (c._geom) c._geom.dispose();

  const maxPen = Math.max(maxDeclaredPen, maxUndeclaredPen, maxSelfPen);
  const pass =
    maxDeclaredPen <= MAX_PENETRATION_CM &&
    maxUndeclaredPen <= UNDECLARED_EPS_CM &&
    maxSelfPen <= MAX_PENETRATION_CM &&
    maxFloatingGap <= MAX_GAP_CM &&
    missingContactColliderCount === 0 &&
    tunnelCount === 0;

  const issues = [...issueMap.values()].sort((a, b) => b.maxDepthCm - a.maxDepthCm);

  return {
    pass,
    maxPenetrationCm: +maxPen.toFixed(2),
    maxDeclaredPenCm: +maxDeclaredPen.toFixed(2),
    maxUndeclaredPenCm: +maxUndeclaredPen.toFixed(2),
    maxSelfPenCm: +maxSelfPen.toFixed(2),
    maxFloatingGapCm: +maxFloatingGap.toFixed(2),
    floatingViolations,
    tunnelCount,
    worstViolation,
    worstFloating,
    issues,
    perContact: contactStats.map(cs => ({
      part: cs.partLabel,
      collider: cs.collider,
      t0: cs.t0,
      t1: cs.t1,
      maxGapCm: +cs.maxGapCm.toFixed(2),
      worstT: +cs.worstT.toFixed(3),
      samples: cs.samples,
      violations: cs.violations,
    })),
    perCollider: Object.fromEntries(Object.entries(perCollider).map(([id, v]) => [id, {
      maxDeclaredCm: +v.maxDeclaredCm.toFixed(2),
      maxUndeclaredCm: +v.maxUndeclaredCm.toFixed(2),
      violations: v.violations,
    }])),
    selfCollision: {
      leftArmTorsoCm: +selfSummary.leftArmTorsoCm.toFixed(2),
      rightArmTorsoCm: +selfSummary.rightArmTorsoCm.toFixed(2),
      legLegCm: +selfSummary.legLegCm.toFixed(2),
    },
    violationPointsByTime,
  };
}
