// Stub DOM yang dibutuhkan Three.js di Node (hanya untuk load tekstur)
globalThis.document = globalThis.document || {
  createElementNS(ns, name) {
    return { style: {}, addEventListener() {}, set src(v) {} };
  },
};
globalThis.Image = globalThis.Image || class {};

import { readFileSync } from 'node:fs';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { Euler, Box3, Vector3 } from 'three';

const buf = readFileSync('model.fbx');
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const object = new FBXLoader().parse(ab, '');

const deg = (r) => (r * 180) / Math.PI;
const lines = [];
object.traverse((o) => {
  if (o.isBone) {
    const e = new Euler().setFromQuaternion(o.quaternion, 'XYZ');
    lines.push(
      `${o.name.padEnd(26)} parent=${(o.parent ? o.parent.name : '(root)').padEnd(22)} pos=[${o.position
        .toArray()
        .map((n) => n.toFixed(2))}] rest=[${[deg(e.x), deg(e.y), deg(e.z)].map((n) => n.toFixed(1))}]`
    );
  }
});
console.log('total bones:', lines.length);
console.log(lines.join('\n'));

const box = new Box3().setFromObject(object);
const size = box.getSize(new Vector3());
console.log('model size (cm):', size.toArray().map((n) => +n.toFixed(2)));

object.traverse((o) => {
  if (o.geometry && o.geometry.morphTargetAttributes?.length) {
    console.log('morph targets on', o.name, ':', o.geometry.morphTargetAttributes.length);
  }
});
console.log('animations embedded:', object.animations?.length ?? 0);
