import { readFileSync } from 'node:fs';
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, src: '' }) };
globalThis.Image = class {};
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
const buf = readFileSync('model.fbx');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const obj = new FBXLoader().parse(ab, '');
const B = n => obj.getObjectByName(n);
for (const s of ['Left','Right']) {
  const up = B('mixamorig1'+s+'UpLeg'), leg = B('mixamorig1'+s+'Leg'), foot = B('mixamorig1'+s+'Foot');
  console.log(`=== ${s} ===`);
  console.log('UpLeg pos in Hips :', up.position.toArray().map(v=>+v.toFixed(3)));
  console.log('Leg   pos in UpLeg :', leg.position.toArray().map(v=>+v.toFixed(3)), '(thigh len =', leg.position.length().toFixed(2)+')');
  console.log('Foot  pos in Leg   :', foot.position.toArray().map(v=>+v.toFixed(3)), '(shin len =', foot.position.length().toFixed(2)+')');
}
// rest ankle world (true rest)
obj.updateMatrixWorld(true);
const V = n => obj.getObjectByName(n).getWorldPosition(new THREE.Vector3());
console.log('ankleL world:', V('mixamorig1LeftFoot').toArray().map(v=>+v.toFixed(2)));
console.log('ankleR world:', V('mixamorig1RightFoot').toArray().map(v=>+v.toFixed(2)));
console.log('toeL world  :', V('mixamorig1LeftToe_End').toArray().map(v=>+v.toFixed(2)));
console.log('GY (ankle y)= 9.87, gait axis +z (fwd=[0.088,0,0.996])');
