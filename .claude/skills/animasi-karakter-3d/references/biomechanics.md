# Biomekanika, Angka Default & Troubleshooting

## 1. Angka Default (Patokan Orang Dewasa ~1,75 m)

Skalakan dengan faktor `k = rig.height / 177`, lalu sesuaikan setelah melihat `preview-*.png`.

| Gerakan | Parameter | Nilai Awal |
| --- | --- | --- |
| **Jalan (`walk`)** | Kecepatan / Kadens | `1,35–1,4 m/s` · ~115 spm (`T = 1,05 dtk`) |
| | Panjang langkah / Fase tapak-ayun | `0,4 × tinggi badan` · 60% tapak, 40% ayun |
| | Pinggul bob / geser / yaw | 4–5 cm · 3–4 cm · ±5° (bahu berlawanan ±5°–7°) |
| | Lutut ayun / tapak · Lengan / siku | ~60° / 15°–20° · ±15°–20° / 15°–30° |
| **Lari (`run`)** | Kadens / Kecepatan | 160–180 spm (`171,4 spm`, `T = 0,70 dtk`) · ~`3,2 m/s` |
| | Condong badan / Tekuk siku / Flight | 5°–10° · ~90° · ~`0,1 dtk` kedua kaki di udara |
| **Lompat (`jump`)** | Antisipasi / Hang time / Mendarat | `0,3–0,4 dtk` (lutut 80°–100°) · `0,1–0,2 dtk` · ~`0,3 dtk` (lutut ~60°) |
| **Duduk (`sit`)** | Durasi / Condong turun / Lutut-pinggul | `1,5–2,5 dtk` · 30°–40° · ~90° |
| **Diam (`idle`)** | Napas / Pindah beban / Noise | 12–16/mnt (dada ±1°–2°) · tiap 5–10 dtk · ±0,5° |
| **Tangga (`stairs`)** | Tinggi / Lebar anak tangga | Rise ~`17,5 cm`, tread ~`28 cm`, kaki diangkat melewati bibir dulu |
| **Renang (`swim`)** | Gaya bebas / Body roll / Kick | ~43 siklus/mnt · roll bahu ±42° · 6-beat flutter kick |
| **Merangkak (`crawl`)** | Pola diagonal / Tumpuan | Tangan kiri + lutut kanan, 2–3 titik tumpu aktif, telapak rata `y=0` |
| **Memanjat (`climb`)** | Jarak anak tangga / Pola | ~`32 cm`/anak tangga · 3-point contact kontralateral |

## 2. Transisi Antar Gerakan

- Dua klip berbeda jangan langsung diputus kaku — gunakan *crossfade* (bobot klip lama turun, klip baru naik selama `0,25–0,40 dtk`, tersedia langsung di `character-sheet.html`).
- Untuk aksi majemuk (`sit`, `stairs`, `grab`), bangun urutan transisi fisik di dalam satu klip (melambat → berhenti → berputar → berinteraksi dengan prop).

## 3. Aturan dari Kegagalan Nyata

- **Model T-pose**: lengan wajib diturunkan dengan basis ortonormal bebas-twist (`setArmDirs`), jangan `aim()` mentah untuk sudut ekstrem (>90°).
- **IK tidak sampai**: turunkan pinggul atau atur posisi prop/clavicle, jangan memendekkan langkah.
- **Kaki berguling**: gunakan tinggi sendi pangkal jari (`toeJointY = rest.leftToes.wp.y`) sebagai sumbu guling bola kaki (`BALL.y = toeJointY - ankleY`) agar ujung jari tidak menembus lantai saat push-off.
- **Hitung arah di ruang dunia**: jangan menebak sumbu lokal tulang (kecuali jari/pergelangan yang sumbunya sudah di-probe).
- **Jari alami**: selalu terapkan *cascade* (telunjuk → kelingking makin menekuk) dan oposisi jempol terpisah di sumbu X/Y/Z.

## 4. Masalah Umum & Perbaikan

| Gejala | Penyebab Umum | Perbaikan |
| --- | --- | --- |
| Kaki/tangan meluncur | Kecepatan tidak cocok dengan langkah | Hitung ulang `SPEED` dari jarak tapak & kadens, kunci titik tumpu |
| Tangan terlihat seperti papan | 30 tulang jari tidak direkam | Pakai `rig.mjs` (`setHandPose` / `setHandBlend` + `bendWrist` + `setClavicle`) |
| Lutut/jari tertekuk terbalik | Tanda sumbu lokal terbalik | Uji 1 frame dengan probe & cek `preview-hands.png` |
| Loncatan di sambungan loop | Frame `0` dan frame `N` berbeda | Samakan persis pose awal & akhir, cek `loopClosed: true` |
| Kaki tembus lantai saat lepas landas | `toe` langsung snap lepas di 1 frame | Transisikan bobot `slerp` jari kaki halus selama `0,07–0,08 dtk` |
| Gerakan dari video bergetar | Noise deteksi kamera | Jalankan lewat `OneEuroFilter` + foot planting di `mocap.mjs` |
