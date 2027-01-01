# Panduan Jalur Mocap dari Video (MediaPipe → Klip 3D)

Jalur ini mengubah rekaman video manusia biasa (HP/webcam) menjadi klip keyframe 50 tulang pada `model.fbx` dengan penyaringan getaran (*One Euro Filter*), skala proporsi otomatis, *foot planting*, dan clamp `rig-limits.json`.

## 1. Cara Merekam Video yang Bagus

- Kamera diam di tripod setinggi pinggul, jarak **3–4 meter** agar seluruh tubuh (kepala sampai ujung kaki) selalu masuk frame.
- Latar polos & pencahayaan merata, pakaian agak pas badan (tidak terlalu longgar), 30 atau 60 fps.
- Hindari bagian tubuh saling menutupi terlalu lama; sudut 3/4 depan atau depan-samping memberi estimasi kedalaman Z terbaik di MediaPipe.

## 2. Langkah 1 — Ekstrak 33 World Landmarks (`pose3d.json`)

Pilih salah satu dari dua jalur:

### Jalur A: Langsung di Browser (Tanpa Instalasi Python — Disarankan di Windows)
1. Buka `http://localhost:8080/.claude/skills/animasi-karakter-3d/scripts/mocap-capture.html` di Chrome/Edge (atau salin ke root proyek).
2. Pilih file video (`.mp4` / `.webm`) atau nyalakan webcam.
3. Klik **Mulai Rekam / Ekstrak**, tunggu sampai selesai, lalu klik **Unduh `pose3d.json`** dan simpan di folder proyek.

### Jalur B: Python CLI (Lokal atau Google Colab)
```bash
pip install mediapipe opencv-python
python .claude/skills/animasi-karakter-3d/scripts/extract-pose.py video.mp4 pose3d.json
```

## 3. Langkah 2 — Retargeting ke `model.fbx` (`mocap.mjs`)

```bash
# Dari file pose3d.json hasil rekaman:
node .claude/skills/animasi-karakter-3d/scripts/mocap.mjs pose3d.json --name aksi_baru

# Tambah --loop bila gerakannya siklik (jalan/lari/idle):
node .claude/skills/animasi-karakter-3d/scripts/mocap.mjs pose3d.json --name aksi_baru --loop

# Uji pipeline mandiri tanpa video (memakai data demo 33-landmark + noise):
node .claude/skills/animasi-karakter-3d/scripts/mocap.mjs --demo
```

### Apa yang Dikerjakan `mocap.mjs`
1. **Konversi & Skala Otomatis**: memetakan koordinat MediaPipe (`+Y` bawah, `+Z` menjauh) ke ruang dunia Three.js (`+Y` atas, `+Z` depan, determinan `+1`) dan menyamakan panjang tungkai subjek video dengan `rig.L1 + rig.L2` serta offset soket paha → tulang `Hips`.
2. **One Euro Filter (`minCutoff = 1.5 Hz`, `beta = 0.05`)**: meredam jitter kamera saat diam tanpa membuat gerakan cepat tertinggal; melaporkan `%` pengurangan jitter di `report-<name>.json`.
3. **Retargeting 50 Tulang**: pelvis, spine–spine2, leher/kepala, clavicle otomatis, IK 2-tulang lengan + orientasi tangan + jari adaptif (`relaxed` ↔ `openReach`), dan IK 2-tulang tungkai.
4. **Foot Planting Otomatis**: mendeteksi kaki yang dekat lantai dan berkecepatan horizontal rendah, mengunci posisinya agar tidak meluncur, dan menurunkan pinggul bila diperlukan agar IK selalu terjangkau.
5. **Clamp `rig-limits.json`**: membatasi rotasi sendi non-IK pada sumbu yang memiliki rentang `min < max`.

## 4. Langkah 3 — Render Preview & Verifikasi

```bash
node .claude/skills/animasi-karakter-3d/scripts/render.mjs preview-mocap.png
```
Lalu buka `.claude/skills/animasi-karakter-3d/scripts/character-sheet.html` atau `viewer.html?clip=mocap` untuk melihat hasil 3D secara langsung.
