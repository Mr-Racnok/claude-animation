---
name: animasi-karakter-3d
description: Membuat animasi karakter 3D berformat FBX dan GLB yang natural lewat file keyframe JSON, IK 2-tulang, rig 50 tulang (clavicle + 30 tulang jari + wrist follow-through), deteksi tabrakan mesh ter-skinning, dan jalur mocap MediaPipe. Dipakai saat user minta karakter diam, jalan, lari, loncat, duduk, naik tangga, meraih benda, berenang, merangkak, memanjat, mocap video, atau UI character sheet.
---

# Animasi Karakter 3D Realistis

## 1. Aturan Inti

- Jangan pernah mengubah file karakter dasar (`model.fbx`). Semua gerakan disimpan sebagai file keyframe JSON terpisah di `clips/<nama>.json` (rotasi = selisih euler XYZ dalam derajat dari pose *rest*; `final = rest * delta`).
- **Multi-model & proporsi dinamis**: semua script menerima `--model <path>` (`.fbx` atau `.glb`), `--bone-map <path>`, `--rig-limits <path>`, dan `--out-dir <dir>` (output dipisah per model: `.` untuk `model.fbx`, `out/<nama>/` untuk model lain). Ukuran gerak & collider dihitung langsung dari metrologi rig (`rig.m`) tanpa angka keras khusus `model.fbx`.
- **Satu sumber kebenaran benda padat**: setiap klip WAJIB mendaftarkan semua benda padat di `colliders` (`plane`, `box`, `cylinder`, `capsule`, atau `mesh` sembarang via `three-mesh-bvh`) serta deklarasi kontak sah di `contacts` (`part`/`parts`, `collider`, `t0`, `t1`). Daftar `colliders` ini dipakai langsung oleh `collision.mjs`, `render.mjs`, `viewer.html`, dan `character-sheet.html`.
- **Verifikasi independen & anti-curang**: jangan pernah percaya `report.pass` dari generator. Selalu verifikasi lewat `verify-all.mjs` (yang menghitung tabrakan & jarak menempel/anti-melayang sendiri dari vertex mesh ter-skinning di semua frame + sub-frame + swept segment + self-collision + 5 tes negatif). Bila gagal, perbaiki gerakannya (jalur ayun, tinggi/posisi pinggul, arah siku/lutut, jejak langkah, lengkung jari) — **DILARANG** memindahkan/mengecilkan benda, menaikkan batas `0,5 cm`, atau mematikan cek.
- **Angka lolos belum berarti benar**: selalu render preview PNG (`--render` menandai titik tembus dengan warna **merah** + label `HIT`) lalu lihat gambarnya sendiri. Maksimal 3 percobaan perbaikan per klip; bila masih gagal, berhenti dan laporkan apa adanya ke user.

## 2. Alur Kerja Wajib

1. Pastikan `model.fbx` ada dan punya tulang (cek `bone-map.json` & `rig-limits.json`).
2. Jalankan script generator di `scripts/` (atau `mocap.mjs` untuk video MediaPipe) — pastikan `colliders` & `contacts` terdaftar di `clips/<nama>.json`.
3. Jalankan verifikasi independen + render preview bertanda merah:
   `node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs --only=<nama> --render` (atau tanpa `--only` untuk seluruh klip + 5 tes negatif).
4. Lihat gambar `preview-<nama>.png` untuk memastikan tidak ada titik merah `HIT` dan pose tampak alami.
5. Untuk uji penuh seluruh repo satu perintah: `npm run verify` (atau tambahkan `--render`).

## 3. Kriteria Lulus (Verifikasi Independen `verify-all.mjs` + `report-*.json`)

- **Tabrakan & kontak menempel mesh ter-skinning (`collision.mjs`)**: seluruh vertex unik hasil skinning di tiap frame & antar-frame (`substeps = 2` + swept anti-tunneling):
  - Kontak sah yang dideklarasikan di `contacts`: tembus maksimal **`<= 0,5 cm`** (`MAX_PENETRATION_CM = 0.5`) **DAN** benar-benar menempel/tidak melayang dengan jarak maksimal **`<= 0,5 cm`** (`MAX_GAP_CM = 0.5`) selama seluruh rentang `[t0, t1]`.
  - Kontak tidak dideklarasikan: **`<= 0,05 cm`** (`UNDECLARED_EPS_CM = 0.05`) dan **`0` tunneling** antar-frame.
  - **Self-collision** (lengan↔torso, kaki↔kaki via `MeshBVH`): maksimal **`<= 0,5 cm`**.
  - **5 Tes Negatif wajib tertangkap (`GAGAL`)**: box di dada, mesh `three-mesh-bvh` di dada, palang tipis anti-tunneling, self-collision lengan menembus dada, dan tangan digeser `3 cm` menjauh dari benda (cek melayang).
- Pergeseran titik tumpu (*foot/hand slip*) `< 1 cm/frame`, target IK meleset `< 1 cm`, lutut berdiri diam `< 25°`, dan klip looping menutup sempurna (`loopClosed: true`).

## 4. Script Siap Pakai (Status Implementasi)

Butuh `npm install three pngjs three-mesh-bvh` (tanpa Python wajib; Python hanya opsional untuk `extract-pose.py` atau `render.py`).

| Perintah | Output | Status |
| --- | --- | --- |
| `node .claude/skills/animasi-karakter-3d/scripts/idle.mjs model.fbx` | `clips/idle.json`, `report-idle.json` (napas, pindah beban, noise) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/walk.mjs model.fbx` | `clips/walk.json`, `report-walk.json` | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/run.mjs model.fbx` | `clips/run.json`, `report-run.json` (flight + `softFist`) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/jump.mjs model.fbx` | `clips/jump.json`, `report-jump.json` (antisipasi, hang time, mendarat) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/sit.mjs model.fbx` | `clips/sit.json`, `report-sit.json` (jalan, putar, duduk) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/stairs.mjs model.fbx` | `clips/stairs.json`, `report-stairs.json` (belok, berhenti, naik tangga) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/grab.mjs model.fbx` | `clips/grab.json`, `report-grab.json` (look-at, raih, genggam, angkat) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/swim.mjs model.fbx` | `clips/swim.json`, `report-swim.json` (gaya bebas + garis air) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/crawl.mjs model.fbx` | `clips/crawl.json`, `report-crawl.json` (merangkak tangan & lutut) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/climb.mjs model.fbx` | `clips/climb.json`, `report-climb.json` (memanjat tangga vertikal) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/mocap.mjs pose3d.json` | `clips/mocap.json`, `report-mocap.json` (`--demo` untuk uji cepat) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/collision.mjs` | Mesin deteksi tabrakan & anti-melayang umum (box, silinder, kapsul, bidang, `three-mesh-bvh`, sub-frame, swept, self-collision, batas tembus & celah 0,5 cm) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/render.mjs [out.png]` | Preview multi-frame dari `colliders` + titik merah `HIT` bila tembus (pure Node + `pngjs`, 2× supersampling) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/hands-preview.mjs` | `preview-hands.png` (close-up 6 preset 30 tulang jari) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs` | Verifikator independen semua klip + 5 tes negatif (`--fast`, `--only=a,b`, `--render`) | **READY** |
| `scripts/character-sheet.html` / `scripts/viewer.html` / `scripts/mocap-capture.html` | UI Character Sheet (crossfade, outfit, aksesoris) & ekstraktor video (bisa dibuka langsung dari `scripts/` atau disalin ke root) | **READY** |

## 5. Matriks Teknik: Sudah Implementasi vs Masih Teori

| Teknik | Status | Keterangan |
| --- | --- | --- |
| IK 2-tulang (kaki & lengan), foot planting, ground roll | **READY** | Di `rig.mjs` dan seluruh generator |
| Counter-rotation bahu/pinggul, clavicle, wrist follow-through, 30 tulang jari | **READY** | 6 preset jari (`relaxed`, `softFist`, `flatSpread`, `paddleCup`, `barGrip`, `openReach`) |
| Anticipation, hang time, landing recovery, idle noise, head look-at | **READY** | Di `jump.mjs`, `idle.mjs`, `grab.mjs` |
| Crossfade antar klip & bone-attached accessories | **READY** | Di `character-sheet.html` |
| Jalur mocap video (MediaPipe + One Euro Filter + foot planting + `rig-limits.json`) | **READY** | `mocap-capture.html` (browser), `extract-pose.py` (Python), `mocap.mjs` (Node) |
| Deteksi tabrakan umum mesh ter-skinning (`three-mesh-bvh`, sub-frame, swept, self-collision, tes negatif) | **READY** | Di `collision.mjs`, `verify-all.mjs`, dan penanda merah `render.mjs` |
| **Spring bones** (rambut, jubah, aksesoris elastis) | **TEORI** | Belum ada solver fisika pegas di script/viewer |
| **Cloth collision** (kain tidak tembus badan) | **TEORI** | Belum ada mesh kain / collider di model saat ini |
| **Time / motion warping** & **simulasi kelelahan (fatigue)** | **TEORI** | Belum diimplementasikan di generator |
| **Ekspresi wajah (morph target / blendshape)** | **TEORI** | UI `character-sheet.html` otomatis mendeteksi, tapi `model.fbx` saat ini punya `0` morph target |
| **Input `.glb` / GLB** (generator, collision, & viewer) | **READY** | Didukung penuh (`GLTFLoader`, unit meter maupun cm, proporsi otomatis dari `rig.m`, output terpisah per model) |

## 6. Referensi Detail (Baca Saat Dibutuhkan)

- Patokan angka default, biomekanika, transisi, dan troubleshooting: [references/biomechanics.md](references/biomechanics.md)
- Skema JSON klip (cocok 100% dengan output `rig.mjs`), peta tulang, 50 tulang rig, & penanganan FBX/GLB: [references/format-and-rig.md](references/format-and-rig.md)
- Panduan lengkap jalur mocap video MediaPipe (browser & Python): [references/mocap-guide.md](references/mocap-guide.md)
