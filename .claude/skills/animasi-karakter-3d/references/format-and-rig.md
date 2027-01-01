# Format Klip JSON, Rig 50 Tulang & Penanganan FBX

## 1. Format File Klip JSON (Sesuai Output `rig.mjs`)

Semua generator (`idle`, `walk`, `run`, `jump`, `sit`, `stairs`, `grab`, `swim`, `crawl`, `climb`, `mocap`) menyimpan JSON dengan struktur identik berikut:

```json
{
  "name": "walk",
  "duration": 1.05,
  "loop": true,
  "params": {
    "speedCmPerS": 134.5,
    "stepLengthCm": 70.6,
    "stance": 0.6
  },
  "props": {},
  "colliders": [
    { "id": "floor", "type": "plane", "normal": [0, 1, 0], "d": 0, "visual": false }
  ],
  "contacts": [
    { "part": "leftFoot", "collider": "floor", "t0": 0, "t1": 0.63 },
    { "part": "rightFoot", "collider": "floor", "t0": 0.525, "t1": 1.05 }
  ],
  "fps": 60,
  "rotationFormat": "euler-deg-xyz",
  "positionUnits": "satuan model, selisih dari rest",
  "tracks": [
    {
      "bone": "mixamorig1Hips",
      "property": "position",
      "keys": [
        { "t": 0, "v": [0, -3.572, 0] },
        { "t": 0.0167, "v": [0.249, -3.551, 0] }
      ]
    },
    {
      "bone": "mixamorig1Hips",
      "property": "rotation",
      "keys": [
        { "t": 0, "v": [0, -5, 0] },
        { "t": 0.0167, "v": [0, -4.975, 0] }
      ]
    }
  ]
}
```

### Konvensi Penerapan di Three.js (`viewer.html` & `character-sheet.html`)
- **Posisi (`property: "position"`)**: hanya pada tulang root/hips. Nilai final = `bone.position + delta` (dalam satuan model, `cm` pada `model.fbx`).
- **Rotasi (`property: "rotation"`)**: urutan Euler `'XYZ'` dalam **derajat**, sebagai selisih dari pose *rest*. Nilai final = `restQuat * quatFromEulerXYZ(degToRad(v))`.
- **Properti 3D Opsional (`props`)**: metadata ringkas untuk kamera/air (`props.water`, `props.bench`, `props.stairs`, `props.table`, `props.ladder`).
- **Daftar Benda Padat Wajib (`colliders`) — 1 Sumber Kebenaran (`collision.mjs`, `render.mjs`, `viewer.html`, `character-sheet.html`)**:
  - `plane`: `{ id, type: "plane", normal: [0,1,0], d: 0, visual: false }`
  - `box` (OBB): `{ id, type: "box", center: [x,y,z], size: [w,h,d], quat?, color? }`
  - `cylinder`: `{ id, type: "cylinder", center: [x,y,z], radius, height, axis: "x"|"y"|"z", quat?, color?, keys?, scroll? }`
  - `capsule`: `{ id, type: "capsule", a: [x,y,z], b: [x,y,z], radius, center?, quat?, color? }`
  - `mesh` (`three-mesh-bvh`): `{ id, type: "mesh", positions: [...], indices: [...], center?, quat?, color? }`
  - Animasi collider: `keys: [{ t, p: [x,y,z], q: [x,y,z,w] }]` (benda digenggam/bergerak) atau `scroll: { axis: "x"|"y"|"z", speed, period }` (anak tangga bergulir).
- **Deklarasi Kontak Sah Wajib (`contacts`)**:
  - `{ part: "leftFoot", collider: "floor", t0: 0, t1: 1.05 }` atau `{ parts: ["torso", "leftThigh", "rightThigh"], collider: "bench_top", t0: 5.8, t1: 8.0 }`.
  - Nama bagian tubuh valid (`boneNameToPart`): `head`, `torso`, `leftUpperArm`, `leftForearm`, `leftHand`, `rightUpperArm`, `rightForearm`, `rightHand`, `leftThigh`, `leftShin`, `leftFoot`, `rightThigh`, `rightShin`, `rightFoot`.
  - Batas keras pada kontak sah: tembus maksimal **`<= 0,5 cm`** (`MAX_PENETRATION_CM = 0.5`) **dan** jarak melayang maksimal **`<= 0,5 cm`** (`MAX_GAP_CM = 0.5`) selama rentang `[t0, t1]`. Kontak di luar deklarasi gagal jika `> 0,05 cm` atau terjadi tunneling antar-frame.

## 2. Inventaris 50 Tulang di `rig.mjs`

- **18 tulang inti (wajib)**: `hips`, `spine`, `spine1`, `spine2`, `neck`, `head`, `left/rightUpperArm`, `left/rightLowerArm`, `left/rightHand`, `left/rightUpperLeg`, `left/rightLowerLeg`, `left/rightFoot`, `left/rightToes`.
- **2 tulang clavicle (opsional, otomatis aktif bila ada)**: `leftShoulder`, `rightShoulder` (`setClavicle(side, elevDeg, protractDeg)`).
- **30 tulang jari (opsional, otomatis aktif bila ada)**: `Thumb1..3`, `Index1..3`, `Middle1..3`, `Ring1..3`, `Pinky1..3` kiri & kanan (`setHandPose` / `setHandBlend`).
- **6 preset pose jari**: `relaxed`, `softFist`, `flatSpread`, `paddleCup`, `barGrip`, `openReach` (terverifikasi close-up di `preview-hands.png`).

## 3. Peta Nama Tulang (Mixamo vs VRM)

Kalau nama tulang model berbeda, simpan peta di `bone-map.json` (jangan menebak).

| Bagian | Mixamo (`model.fbx`: prefix `mixamorig1`) | VRM Humanoid |
| --- | --- | --- |
| Pinggul | `mixamorig1Hips` | `hips` |
| Tulang belakang | `Spine`, `Spine1`, `Spine2` | `spine`, `chest`, `upperChest` |
| Leher / Kepala | `Neck`, `Head` | `neck`, `head` |
| Bahu / Clavicle | `LeftShoulder` / `RightShoulder` | `leftShoulder` / `rightShoulder` |
| Lengan & Tangan | `LeftArm`, `LeftForeArm`, `LeftHand` | `leftUpperArm`, `leftLowerArm`, `leftHand` |
| 15 Jari / Tangan | `LeftHandThumb1..3`, `Index1..3`, `Middle1..3`, `Ring1..3`, `Pinky1..3` | `leftThumbProximal..`, dst. |
| Tungkai & Kaki | `LeftUpLeg`, `LeftLeg`, `LeftFoot`, `LeftToeBase` | `leftUpperLeg`, `leftLowerLeg`, `leftFoot`, `leftToes` |

## 4. Catatan Format FBX & GLB

- **FBX & GLB (keduanya didukung & teruji)**: `loadRig` memuat `.fbx` (`FBXLoader`, umumnya sentimeter) maupun `.glb`/`.gltf` (`GLTFLoader`, umumnya meter), mendeteksi satuan otomatis (`unitToCm`), dan mengukur metrologi anatomis (`rig.m`) langsung dari tulang & mesh ter-skinning.
- **Argumen CLI & Pemisahan Output**: semua script menerima `--model <path>`, `--bone-map <path>`, `--rig-limits <path>`, dan `--out-dir <dir>`. Output default `model.fbx` di root (`clips/`, `report-*.json`, `preview-*.png`), sedangkan model lain otomatis dipisah ke `out/<stem>/`.
- **Ekspresi / Morph Target**: baca `mesh.morphTargetDictionary`. Model tanpa morph target (`[]`) tidak memiliki ekspresi wajah hingga diberi blendshape.
