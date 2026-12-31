---
name: animasi-karakter-3d
description: Membuat animasi karakter 3D (GLB atau FBX) yang natural lewat file keyframe JSON, template berparameter, IK, dan fisika sekunder. Dipakai saat user minta karakter berjalan, berlari, duduk, melompat, atau pose lain di web 3D.
---

# Animasi Karakter 3D Realistis

## 1. Tujuan

Karakter dasar berupa satu file GLB atau FBX yang bersih, sudah punya tulang dan skinning. Jangan pernah mengubah model. Semua gerakan ditulis di file terpisah, lalu diterapkan ke tulang lewat kode (misalnya Three.js).

## 2. Input yang wajib ada sebelum mulai

- File karakter dasar, GLB atau FBX (lihat bagian 15). Baca dulu daftar nama tulangnya, jangan menebak nama tulang.
- File aturan sendi (rig-limits.json): batas rotasi minimum dan maksimum tiap tulang.
- Daftar ekspresi (morph target) yang tersedia di model.
- Panjang kaki karakter, untuk menghitung langkah.

Kalau file karakter tidak ada atau tidak punya tulang, berhenti dan minta ke user. Kalau rig-limits.json belum ada, buat dari daftar tulang lalu tunjukkan ke user.

## 3. Format data gerakan

Satu klip gerakan = satu file JSON. Isinya: nama klip, durasi, apakah looping, dan daftar track. Tiap track berisi nama tulang, lalu keyframe berupa waktu dan rotasi. Posisi hanya untuk tulang root atau hips.

- Waktu dalam detik, 30 atau 60 fps.
- Rotasi adalah selisih dari pose awal (rest) tiap tulang.
- Rotasi selalu dijepit ke batas di rig-limits.json sebelum disimpan.
- Klip looping harus punya frame awal dan akhir yang sama.

## 4. Template berparameter

Jangan menulis angka keyframe dari nol setiap kali. Pakai template, lalu isi parameternya. Kalau user tidak menyebut detail, pakai default di bagian 10.

- Jalan: panjang langkah, kecepatan, ayunan tangan, goyangan pinggul, kemiringan badan.
- Lari, duduk, berdiri, lompat, diam (idle): masing-masing punya parameter dan default sendiri.

## 5. Teknik wajib

- **IK foot placement**: kaki mendarat tepat di permukaan, misalnya anak tangga.
- **Ground alignment**: telapak kaki mengikuti kemiringan tanah.
- **Foot planting**: kaki yang menapak tidak boleh meluncur.
- **Look-at**: kepala mengikuti target.
- **Counter rotation**: bahu berputar berlawanan dengan pinggul saat berjalan.
- **Overlapping action**: bagian ringan seperti rambut dan jubah bergerak sedikit terlambat.
- **Spring bones**: jubah, rambut, dan aksesoris berayun mengikuti gerakan.
- **Cloth collision**: kain tidak boleh menembus badan.
- **Anticipation**: sebelum lompat, karakter menekuk lutut dulu.
- **Hang time**: tahan sebentar di titik tertinggi.
- **Landing recovery**: lutut menekuk saat mendarat.
- **Idle noise**: napas dan goyangan kecil pakai Perlin noise.
- **Time warping atau motion warping**: regangkan langkah supaya pas dengan jarak tujuan.
- **Kelelahan**: kalau karakter capek, langkah memendek dan sendi makin kaku.

## 6. Transisi antar gerakan

Dua klip terpisah tidak boleh langsung ditempel. Dari jalan ke duduk: melambat, berhenti, berputar membelakangi bangku, lalu turun duduk. Sambungkan dengan crossfade (bobot klip lama turun, klip baru naik). Pakai IK untuk menempatkan kaki dan pinggul tepat di bangku.

Kalau ada data mocap, pakai sebagai dasar lalu ubah sedikit.

## 7. Ekspresi, outfit, dan pose

- Ekspresi memakai morph target.
- Outfit dan aksesoris adalah mesh terpisah yang bisa dinyalakan atau dimatikan, atau ditempel ke tulang.
- Pose bawaan (stand, walk, run, sit) disimpan sebagai file JSON sendiri.
- UI character sheet berupa satu file HTML yang memuat semua pilihan ini.

## 8. Alur kerja wajib

1. Baca daftar tulang dan batas sendi.
2. Pilih template, isi parameter.
3. Hasilkan file JSON klip.
4. Render beberapa frame berjejer dalam satu gambar, lalu lihat sendiri hasilnya.
5. Periksa checklist di bagian 9. Kalau ada yang gagal, perbaiki dan ulangi dari langkah 4.
6. Selesai hanya setelah semua lolos.

## 9. Checklist sebelum selesai

- Kaki tidak meluncur di tanah.
- Tidak ada sendi melewati batas.
- Bahu dan pinggul berputar berlawanan saat berjalan.
- Bagian ringan bergerak terlambat dari badan.
- Loop mulus, tidak ada loncatan di sambungan.
- Transisi tidak patah.
- Tidak ada kain yang menembus badan.

## 10. Angka default (patokan awal)

Perkiraan untuk orang dewasa setinggi sekitar 1,75 m. Skalakan dengan tinggi karakter, lalu sesuaikan setelah melihat render.

| Gerakan | Parameter | Nilai awal |
| --- | --- | --- |
| Jalan | Kecepatan | 1,4 m/s |
| Jalan | Langkah per menit | 115 (satu siklus sekitar 1,05 detik) |
| Jalan | Panjang satu langkah | 0,4 × tinggi badan |
| Jalan | Fase tapak dan ayun | 60% dan 40% |
| Jalan | Pinggul naik turun | 4 sampai 5 cm |
| Jalan | Pinggul geser ke samping | 3 sampai 4 cm |
| Jalan | Putaran pinggul | ±5° |
| Jalan | Putaran bahu (berlawanan) | ±5° sampai 7° |
| Jalan | Tekuk lutut saat ayun | sekitar 60° |
| Jalan | Tekuk lutut saat menapak | 15° sampai 20° |
| Jalan | Ayun lengan di bahu | ±15° sampai 20° |
| Jalan | Tekuk siku | 15° sampai 30° |
| Lari | Langkah per menit | 160 sampai 180 |
| Lari | Badan condong | 5° sampai 10° |
| Lari | Tekuk siku | sekitar 90° |
| Lari | Kedua kaki di udara | sekitar 0,1 detik |
| Duduk | Durasi | 1,5 sampai 2,5 detik |
| Duduk | Badan condong saat turun | 30° sampai 40° |
| Duduk | Tekuk pinggul dan lutut | sekitar 90° |
| Lompat | Antisipasi | 0,3 sampai 0,4 detik, lutut 80° sampai 100° |
| Lompat | Hang time | 0,1 sampai 0,2 detik |
| Lompat | Pemulihan mendarat | sekitar 0,3 detik, lutut sekitar 60° |
| Diam | Napas | 12 sampai 16 kali per menit, dada ±1° sampai 2° |
| Diam | Pindah berat badan | tiap 5 sampai 10 detik |
| Diam | Goyangan noise | ±0,5° |

## 11. Contoh file klip JSON

Rotasi dalam derajat euler urutan XYZ, sebagai selisih dari pose rest. Tanda sumbu bergantung pada rig, jadi uji dulu satu frame. Contoh ini dipotong.

```json
{
  "name": "walk",
  "duration": 1.05,
  "fps": 30,
  "loop": true,
  "rotationFormat": "euler-deg-xyz",
  "params": { "speed": 1.4, "stepLength": 0.7, "armSwing": 18, "hipBob": 0.045 },
  "tracks": [
    { "bone": "hips", "property": "position", "keys": [
      { "t": 0.0,    "v": [0, -0.02, 0] },
      { "t": 0.2625, "v": [0,  0.025, 0] },
      { "t": 0.525,  "v": [0, -0.02, 0] },
      { "t": 0.7875, "v": [0,  0.025, 0] },
      { "t": 1.05,   "v": [0, -0.02, 0] }
    ]},
    { "bone": "leftUpperLeg", "property": "rotation", "keys": [
      { "t": 0.0,   "v": [30, 0, 0] },
      { "t": 0.525, "v": [-12, 0, 0] },
      { "t": 1.05,  "v": [30, 0, 0] }
    ]},
    { "bone": "rightUpperLeg", "property": "rotation", "keys": [
      { "t": 0.0,   "v": [-12, 0, 0] },
      { "t": 0.525, "v": [30, 0, 0] },
      { "t": 1.05,  "v": [-12, 0, 0] }
    ]}
  ]
}
```

Kaki kanan berselisih setengah siklus dari kaki kiri.

## 12. Peta nama tulang

Tulang kanan memakai pola yang sama. Kalau nama di model berbeda, tulis peta di bone-map.json dan jangan menebak.

| Bagian | Mixamo | VRM humanoid |
| --- | --- | --- |
| Pinggul | mixamorig:Hips | hips |
| Tulang belakang | mixamorig:Spine, Spine1, Spine2 | spine, chest, upperChest |
| Leher | mixamorig:Neck | neck |
| Kepala | mixamorig:Head | head |
| Bahu kiri | mixamorig:LeftShoulder | leftShoulder |
| Lengan atas kiri | mixamorig:LeftArm | leftUpperArm |
| Lengan bawah kiri | mixamorig:LeftForeArm | leftLowerArm |
| Tangan kiri | mixamorig:LeftHand | leftHand |
| Paha kiri | mixamorig:LeftUpLeg | leftUpperLeg |
| Betis kiri | mixamorig:LeftLeg | leftLowerLeg |
| Telapak kaki kiri | mixamorig:LeftFoot | leftFoot |
| Jari kaki kiri | mixamorig:LeftToeBase | leftToes |

## 13. Jalur mocap dari video

Pakai kalau hasil template masih kaku.

Cara merekam:

- Kamera diam di tripod, setinggi pinggul, jarak 3 sampai 4 meter.
- Seluruh tubuh selalu masuk frame.
- Latar polos, baju pas badan, 30 atau 60 fps.
- Minimal satu video dari samping. Tiga sudut lebih akurat.

Cara mengolah:

1. Baca titik sendi tiap frame dengan MediaPipe Pose (33 titik).
2. Ubah titik jadi sudut rotasi tiap tulang.
3. Haluskan dengan filter (One Euro atau Savitzky-Golay).
4. Petakan ke nama tulang lewat bone-map.json.
5. Jepit rotasi ke batas di rig-limits.json.
6. Terapkan foot planting.
7. Simpan sebagai klip JSON (bagian 11), lalu jalankan checklist (bagian 9).

## 14. Masalah umum dan perbaikannya

| Gejala | Kemungkinan penyebab | Perbaikan |
| --- | --- | --- |
| Kaki meluncur | Kecepatan tidak cocok dengan panjang langkah | Hitung ulang dari kecepatan dan kadens, lalu foot planting |
| Jalan seperti robot | Sinus polos, tanpa pinggul dan bahu | Tambah goyangan pinggul, counter rotation, overlapping action |
| Lutut tertekuk terbalik | Tanda sumbu terbalik | Uji satu frame, balik tanda sumbu di bone-map.json |
| Loncatan di sambungan loop | Frame awal dan akhir berbeda | Samakan keduanya |
| Transisi patah | Tidak ada klip penghubung | Tambah klip penghubung, lalu crossfade |
| Kaki melayang di bangku | IK belum dipasang | Pasang IK dengan target dudukan |
| Jubah atau rambut tembus badan | Spring bones tanpa collision | Tambah collider, kurangi kekakuan pegas |
| Hasil beda tiap diminta | Angka ditulis dari nol | Pakai template dan default |
| Gerakan dari video bergetar | Titik sendi belum dihaluskan | Pasang filter penghalus |

## 15. Menangani GLB dan FBX

`.glb` memakai GLTFLoader, `.fbx` memakai FBXLoader (keduanya dari `three/addons`).

- **Objek hasil muat**: GLB ada di `gltf.scene` dan `gltf.animations`. FBX langsung berupa objek, dengan klip di `object.animations`.
- **Skala**: FBX sering memakai sentimeter. Kalau tinggi terbaca sekitar 175, skalakan 0,01. Posisi hips harus ikut satuan yang sama.
- **Nama tulang**: Three.js membuang titik dua, jadi `mixamorig:Hips` terbaca `mixamorigHips`. Tulis bone-map.json dari nama yang benar-benar terbaca.
- **Pose awal**: simpan rotasi rest tiap tulang. Hasil akhir = rest dikali selisih dari klip.
- **Ekspresi**: baca daftar morph target. Kalau kosong, beri tahu user dan jangan mengarang nama.
- **Tekstur**: material FBX kadang tampil salah. Periksa di render pertama.
- **Konversi**: kalau FBX bermasalah, ubah ke GLB lewat Blender dan simpan file aslinya.

## 16. Script siap pakai (WAJIB dipakai, jangan tulis generator dari nol)

Ada di folder `scripts/` skill ini. Jalankan dari folder proyek (tempat file karakter).
Butuh `npm install three` dan `pip install pillow`.

| Perintah | Hasil |
| --- | --- |
| `node .claude/skills/animasi-karakter-3d/scripts/walk.mjs model.fbx` | clips/walk.json, report-walk.json |
| `node .claude/skills/animasi-karakter-3d/scripts/run.mjs model.fbx` | clips/run.json, report-run.json |
| `node .claude/skills/animasi-karakter-3d/scripts/sit.mjs model.fbx` | clips/sit.json (jalan, putar, duduk), report-sit.json |
| `node .claude/skills/animasi-karakter-3d/scripts/swim.mjs model.fbx` | clips/swim.json (renang gaya bebas), report-swim.json |
| `node .claude/skills/animasi-karakter-3d/scripts/crawl.mjs model.fbx` | clips/crawl.json (merangkak tangan & lutut), report-crawl.json |
| `node .claude/skills/animasi-karakter-3d/scripts/jump.mjs model.fbx` | clips/jump.json (loncat di tempat), report-jump.json |
| `node .claude/skills/animasi-karakter-3d/scripts/climb.mjs model.fbx` | clips/climb.json (memanjat tangga vertikal), report-climb.json |
| `node .claude/skills/animasi-karakter-3d/scripts/hands-preview.mjs model.fbx` | preview-hands.png (close-up 6 preset 30 tulang jari kiri & kanan) |
| `node .claude/skills/animasi-karakter-3d/scripts/render.mjs [preview.png]` | preview PNG dari frames.json (pure Node + pngjs) |
| `python .claude/skills/animasi-karakter-3d/scripts/render.py` | preview.png dari render terakhir (Pillow) |

Untuk melihat gerakan: salin `scripts/viewer.html` ke folder proyek, jalankan `npx serve`, buka `/viewer.html?clip=walk`, `?clip=run`, `?clip=sit`, `?clip=swim`, `?clip=crawl`, `?clip=jump`, atau `?clip=climb`.

Seluruh 7 script kini memakai `rig.mjs` terpadu (50 tulang: 18 tubuh inti + 2 clavicle bahu + 30 tulang jari dengan 6 preset pose + *wrist follow-through*). Sudah diuji pada rig Mixamo berformat FBX (`model.fbx`). GLB belum didukung script. `rig-limits.json` belum dipakai langsung oleh script.

## 17. Aturan dari kegagalan nyata

- Model T-pose: lengan harus diturunkan dulu.
- IK tidak sampai: turunkan pinggul, jangan memperpendek langkah.
- Kaki berguling dari tumit ke ujung jari, titik tumpunya diam.
- Hitung arah di ruang dunia, jangan menebak sumbu lokal tulang.
- Saat berjalan, pinggul maju dengan kecepatan stabil.
- Angka lolos belum berarti benar. Selalu lihat preview.png.

## 18. Kriteria lulus dan batas biaya

- Titik tumpu bergeser kurang dari 1 cm per frame.
- Target IK meleset kurang dari 1 cm.
- Mesh tidak menembus lantai lebih dari 0,5 cm.
- Lutut saat berdiri diam di bawah 25 derajat.
- Klip looping: frame awal sama dengan frame akhir.
- Maksimal 3 putaran perbaikan. Kalau masih gagal, berhenti dan laporkan ke user.
