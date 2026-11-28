# Respiratory Tracking dari Gerak Bahu

Aplikasi webcam live untuk melacak gerak naik-turun bahu, mengubahnya menjadi sinyal respirasi `y(t)`, dan menghitung laju napas (napas/menit) dengan membandingkan **Metode A (Klasik - Optical Flow Lucas-Kanade)** dan **Metode B (Pose - MediaPipe Pose Landmarker)**.

- **URL Aplikasi:** *(isi setelah deploy ke Hugging Face Spaces / platform lain)*
- **Video Demo (1-3 menit):** *(isi setelah rekaman demo diunggah)*

---

## Cara Menjalankan Secara Lokal (`uv`)

```bash
cd 03_respiratory_tracking
uv sync
uv run python app.py
```

Setelah dijalankan, buka URL lokal yang muncul di terminal (biasanya `http://127.0.0.1:7860`).

## Cara Pakai Aplikasi

1. Izinkan browser mengakses webcam.
2. Duduk tegak menghadap kamera (jarak sekitar 50-80 cm) dan pastikan **kedua bahu terlihat jelas**.
3. Pilih metode tracking melalui tombol **Metode A: Klasik (Optical Flow)** atau **Metode B: Pose (MediaPipe)**.
4. Tunggu sekitar 12-15 detik pertama hingga jendela sinyal terisi untuk melihat angka laju napas (napas/menit).

---

## Rancangan Pipeline

*(Lengkapi bagian ini dengan diagram alur dan penjelasan alasan setiap pilihan dengan bahasamu sendiri untuk persiapan crosscheck di kelas)*

1. **Akuisisi Frame & Timestamp:** Setiap frame webcam dicatat dengan `time.monotonic()` agar perubahan FPS laptop tidak merusak estimasi frekuensi.
2. **Ekstraksi Posisi Bahu `y(t)`:**
   - **Metode A (Klasik):** Resize frame, grayscale + CLAHE (ketahanan cahaya), deteksi ROI bahu otomatis dari kotak wajah Haar Cascade (dengan fallback proporsional), deteksi titik sudut (`goodFeaturesToTrack`), lalu lacak antar-frame dengan `calcOpticalFlowPyrLK`. Perpindahan vertikal diambil median-nya dan dinormalisasi terhadap lebar estimasi bahu.
   - **Metode B (Pose):** Ambil landmark bahu kiri (`11`) dan kanan (`12`) dari MediaPipe Pose, hitung rata-rata `y` keduanya, lalu normalisasi terhadap jarak antar-bahu (`|x11 - x12|`).
3. **Preprocessing Sinyal:**
   - Resampling ke grid waktu seragam (`15 Hz`) menggunakan interpolasi linear.
   - Linear detrending untuk menghilangkan drift postur tubuh atau akumulasi drift optical flow.
   - Moving average (`0,3 detik`) untuk meredam jitter frekuensi tinggi.
   - Band-pass filter Butterworth orde 3 (`0,1 - 0,7 Hz`, setara `6 - 42 napas/menit`) menggunakan `sosfiltfilt`.
4. **Estimasi Laju Napas:** Dihitung pada jendela geser 15-30 detik memakai puncak spektrum FFT (dengan Hann window) dan diverifikasi dengan jumlah puncak (`find_peaks`).

---

## Parameter Penting

| Parameter | Nilai | Keterangan |
|---|---|---|
| `target_fs` | `15.0 Hz` | Frekuensi resampling seragam |
| `lowcut_hz - highcut_hz` | `0.1 - 0.7 Hz` | Rentang napas manusia (6 - 42 napas/menit) |
| `smooth_sec` | `0.3 dtk` | Lebar jendela moving average |
| `min_window_sec` | `12.0 dtk` | Durasi minimum sebelum angka laju muncul |
| `window_sec` | `30.0 dtk` | Jendela geser analisis sinyal |

---

## Perbandingan Sebelum vs Sesudah Preprocessing

*(Tambahkan grafik dari folder `img/` pada Fase 4)*

## Tabel Hasil Uji Mandiri

| Skenario Napas | Metode | Manual (napas/menit) | Aplikasi (napas/menit) | Galat |
|---|---|---|---|---|
| Napas Pelan | Metode A (Klasik) | - | - | - |
| Napas Pelan | Metode B (Pose) | - | - | - |
| Napas Normal | Metode A (Klasik) | - | - | - |
| Napas Normal | Metode B (Pose) | - | - | - |
| Napas Cepat | Metode A (Klasik) | - | - | - |
| Napas Cepat | Metode B (Pose) | - | - | - |

## Kesimpulan & Keterbatasan

*(Lengkapi setelah uji mandiri pada Fase 4 & 5)*

## Privasi & Transparansi Penggunaan AI

- **Privasi:** Frame webcam diproses langsung di memori secara real-time dan tidak disimpan atau diarsipkan. *(Catatan: jika di-deploy di server seperti Hugging Face Spaces, frame dikirim melalui koneksi HTTPS terenkripsi untuk diproses di server selama sesi berlangsung).*
- **Penggunaan AI:** *(Sebutkan bagian kode/UI yang dibantu AI, sementara rancangan arsitektur pipeline dan uji mandiri adalah hasil rancangan dan eksperimen sendiri).*
