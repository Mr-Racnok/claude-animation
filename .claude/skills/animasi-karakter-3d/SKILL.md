---
name: animasi-karakter-3d
description: Membuat animasi karakter 3D (FBX/GLB) yang natural lewat file keyframe JSON, IK 2-tulang, rig 50 tulang (clavicle + 30 tulang jari + wrist follow-through), dan jalur mocap MediaPipe. Dipakai saat user minta karakter diam, jalan, lari, loncat, duduk, naik tangga, meraih benda, berenang, merangkak, memanjat, mocap video, atau UI character sheet.
---

# Animasi Karakter 3D Realistis

## 1. Aturan Inti

- Jangan pernah mengubah file karakter dasar (`model.fbx`). Semua gerakan disimpan sebagai file keyframe JSON terpisah di `clips/<nama>.json` (rotasi = selisih euler XYZ dalam derajat dari pose *rest*; `final = rest * delta`).
- **Wajib pakai script siap pakai** di `scripts/` dan helper terpadu [rig.mjs](scripts/rig.mjs) (50 tulang: 18 inti + 2 clavicle bahu + 30 tulang jari). Jangan menulis generator dari nol.
- **Angka lolos belum berarti benar**: selalu render preview PNG lalu lihat gambarnya sendiri. Maksimal 3 putaran perbaikan; bila masih gagal, berhenti dan laporkan ke user.

## 2. Alur Kerja Wajib

1. Pastikan `model.fbx` ada dan punya tulang (cek `bone-map.json` & `rig-limits.json`).
2. Jalankan script generator di `scripts/` (atau `mocap.mjs` untuk video MediaPipe).
3. Render preview multi-frame: `node .claude/skills/animasi-karakter-3d/scripts/render.mjs preview-<nama>.png`.
4. Lihat hasil gambar preview & cek laporan `report-<nama>.json`.
5. Jalankan verifikasi menyeluruh satu perintah: `npm run verify` (atau `node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs`).

## 3. Kriteria Lulus (`report-*.json`)

- Pergeseran titik tumpu (*foot/hand slip*) `< 1 cm/frame`.
- Target IK meleset `< 1 cm`.
- Mesh tidak menembus lantai lebih dari `0,5 cm` (`lowestMeshCm > -0.5`).
- Lutut saat berdiri diam `< 25°`.
- Klip looping: frame awal identik dengan frame akhir (`loopClosed: true`).

## 4. Script Siap Pakai (Status Implementasi)

Butuh `npm install three pngjs` (tanpa Python wajib; Python hanya opsional untuk `extract-pose.py` atau `render.py`).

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
| `node .claude/skills/animasi-karakter-3d/scripts/render.mjs [out.png]` | Preview multi-frame (pure Node + `pngjs`, 2× supersampling) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/hands-preview.mjs` | `preview-hands.png` (close-up 6 preset 30 tulang jari) | **READY** |
| `node .claude/skills/animasi-karakter-3d/scripts/verify-all.mjs` | Cek otomatis semua klip → tabel `PASS` / `FAIL` (`--fast` tanpa regen) | **READY** |
| `character-sheet.html` / `viewer.html` / `mocap-capture.html` | UI Character Sheet (crossfade, outfit, aksesoris) & ekstraktor video | **READY** |

## 5. Matriks Teknik: Sudah Implementasi vs Masih Teori

| Teknik | Status | Keterangan |
| --- | --- | --- |
| IK 2-tulang (kaki & lengan), foot planting, ground roll | **READY** | Di `rig.mjs` dan seluruh generator |
| Counter-rotation bahu/pinggul, clavicle, wrist follow-through, 30 tulang jari | **READY** | 6 preset jari (`relaxed`, `softFist`, `flatSpread`, `paddleCup`, `barGrip`, `openReach`) |
| Anticipation, hang time, landing recovery, idle noise, head look-at | **READY** | Di `jump.mjs`, `idle.mjs`, `grab.mjs` |
| Crossfade antar klip & bone-attached accessories | **READY** | Di `character-sheet.html` |
| Jalur mocap video (MediaPipe + One Euro Filter + foot planting + `rig-limits.json`) | **READY** | `mocap-capture.html` (browser), `extract-pose.py` (Python), `mocap.mjs` (Node) |
| **Spring bones** (rambut, jubah, aksesoris elastis) | **TEORI** | Belum ada solver fisika pegas di script/viewer |
| **Cloth collision** (kain tidak tembus badan) | **TEORI** | Belum ada mesh kain / collider di model saat ini |
| **Time / motion warping** & **simulasi kelelahan (fatigue)** | **TEORI** | Belum diimplementasikan di generator |
| **Ekspresi wajah (morph target / blendshape)** | **TEORI** | UI `character-sheet.html` otomatis mendeteksi, tapi `model.fbx` saat ini punya `0` morph target |
| **Input `.glb`** di generator Node.js | **TEORI** | Script saat ini baru diuji pada rig Mixamo `.fbx` |

## 6. Referensi Detail (Baca Saat Dibutuhkan)

- Patokan angka default, biomekanika, transisi, dan troubleshooting: [references/biomechanics.md](references/biomechanics.md)
- Skema JSON klip (cocok 100% dengan output `rig.mjs`), peta tulang, 50 tulang rig, & FBX/GLB: [references/format-and-rig.md](references/format-and-rig.md)
- Panduan lengkap jalur mocap video MediaPipe (browser & Python): [references/mocap-guide.md](references/mocap-guide.md)
