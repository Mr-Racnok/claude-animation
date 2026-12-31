import { readFileSync } from 'node:fs';
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, src: '' }) };
globalThis.Image = class {};
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
const buf = readFileSync('model.fbx');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const obj = new FBXLoader().parse(ab, '');
obj.updateMatrixWorld(true);
const V = n => obj.getObjectByName(n).getWorldPosition(new THREE.Vector3());
const dist = (a,b) => V(a).distanceTo(V(b));
for (const s of ['Left','Right']) {
  const hipSock = V('mixamorig1'+s+'UpLeg');
  const knee = V('mixamorig1'+s+'Leg');
  const ankle = V('mixamorig1'+s+'Foot');
  const toe = V('mixamorig1'+s+'Toe_End');
  console.log(`=== ${s} ===`);
  console.log('UpLeg(socket):', hipSock.toArray().map(v=>+v.toFixed(2)));
  console.log('thigh socket->knee (world):', dist('mixamorig1'+s+'UpLeg','mixamorig1'+s+'Leg').toFixed(2));
  console.log('shin knee->ankle (world):', dist('mixamorig1'+s+'Leg','mixamorig1'+s+'Foot').toFixed(2));
  console.log('socket->ankle straight reach:', dist('mixamorig1'+s+'UpLeg','mixamorig1'+s+'Foot').toFixed(2));
  console.log('ankle y:', ankle.y.toFixed(2), 'toe y:', toe.y.toFixed(2), 'toe:', toe.toArray().map(v=>+v.toFixed(2)));
}
console.log('Hips world:', V('mixamorig1Hips').toArray().map(v=>+v.toFixed(2)));
