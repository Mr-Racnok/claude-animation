import { readFileSync } from 'node:fs';
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, src: '' }) };
globalThis.Image = class {};
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
const buf = readFileSync('model.fbx');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const obj = new FBXLoader().parse(ab, '');
console.log('root name:', JSON.stringify(obj.name), 'pos:', obj.position.toArray(), 'quat:', obj.quaternion.toArray().map(v=>+v.toFixed(3)), 'scale:', obj.scale.toArray());
obj.traverse(o => o.isBone && o.name === 'mixamorig1Hips' && console.log('hips parent:', JSON.stringify(o.parent.name), 'parent pos:', o.parent.position.toArray(), 'parent quat:', o.parent.quaternion.toArray().map(v=>+v.toFixed(3))));
obj.updateMatrixWorld(true);
const w = n => { const m = new THREE.Matrix4(); obj.getObjectByName(n).getWorldPosition(m) ; return m; };
const V = n => obj.getObjectByName(n).getWorldPosition(new THREE.Vector3());
const hip = V('mixamorig1Hips'), aL = V('mixamorig1LeftFoot'), aR = V('mixamorig1RightFoot');
const kneeL = V('mixamorig1LeftLeg'), kneeR = V('mixamorig1RightLeg');
console.log('hip:', hip.toArray().map(v=>+v.toFixed(2)));
console.log('ankleL:', aL.toArray().map(v=>+v.toFixed(2)), 'dist hip-ankleL:', aL.distanceTo(hip).toFixed(2));
console.log('ankleR:', aR.toArray().map(v=>+v.toFixed(2)), 'dist hip-ankleR:', aR.distanceTo(hip).toFixed(2));
console.log('kneeL:', kneeL.toArray().map(v=>+v.toFixed(2)), 'hip-knee:', kneeL.distanceTo(hip).toFixed(2), 'knee-ankleL:', aL.distanceTo(kneeL).toFixed(2));
console.log('CHAIN (42.78+42.17) =', 42.78+42.17);
const toeL = V('mixamorig1LeftToe_End');
console.log('toeL:', toeL.toArray().map(v=>+v.toFixed(2)));
// dunia: arah depan dari tumit→ujubkaki (horisontal)
const fwd = new THREE.Vector3().subVectors(toeL, aL); fwd.y = 0; fwd.normalize();
console.log('fwd:', fwd.toArray().map(v=>+v.toFixed(3)));
// kepala
console.log('head:', V('mixamorig1Head').toArray().map(v=>+v.toFixed(2)));
