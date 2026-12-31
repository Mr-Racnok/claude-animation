# Format Klip JSON, Rig 50 Tulang & Penanganan FBX/GLB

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
- **Properti 3D Opsional (`props`)**:
  - `props.bench`: bangku duduk (`sit`)
  - `props.stairs`: tangga undak 3D (`stairs`)
  - `props.table` & `props.object`: meja + benda silinder dengan `keys: [{ t, p, q }]` (`grab`)
  - `props.water`: ketinggian bidang air transparan (`swim`)
  - `props.ladder`: tangga vertikal bergerak sinkron `action.time` (`climb`)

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

## 4. Catatan FBX vs GLB

- **FBX**: memakai `FBXLoader`, sering bersatuan sentimeter (`~177` untuk 1,77 m). Three.js membuang titik dua (`mixamorig:Hips` → `mixamorigHips`).
- **GLB** *(belum didukung generator Node)*: memakai `GLTFLoader` (`gltf.scene`, `gltf.animations`), umumnya bersatuan meter (`~1,77`).
- **Ekspresi / Morph Target**: baca `mesh.morphTargetDictionary`. Pada `model.fbx` saat ini daftar morph target kosong (`[]`), sehingga ekspresi wajah memerlukan model yang memiliki blendshape (mis. VRM/ReadyPlayerMe/FBX ber-morph).
