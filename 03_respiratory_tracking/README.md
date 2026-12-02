# Tugas 3: Respiratory Tracking dari Gerak Bahu

Aplikasi web **webcam live** di browser untuk melacak gerak vertikal bahu, mengonversinya menjadi sinyal napas $y(t)$, membersihkan sinyal melalui pipeline preprocessing, dan menghitung laju napas (napas per menit / BPM) secara real-time menggunakan dua metode yang dapat dibandingkan langsung (**Metode A: Klasik Optical Flow** dan **Metode B: Pose Landmark**).

- **URL Aplikasi Live:** *(akan diisi setelah deploy GitHub Pages)*
- **Link Video Demo (1 sampai 3 Menit):** *(akan diisi setelah rekam & unggah video)*
- **Repositori Folder Tugas:** `https://github.com/cengkooo/stm-if25-40305-123140205/tree/main/03_respiratory_tracking`

---

## Cara Menjalankan Secara Lokal

Browser mewajibkan **HTTPS** atau **`localhost`** untuk mengizinkan akses webcam (`getUserMedia`). Jangan membuka `index.html` langsung lewat `file://`.

```bash
# Dari dalam folder 03_respiratory_tracking/
python -m http.server 8080
# Lalu buka http://localhost:8080 di browser
```

---

## Rancangan Pipeline

Rancangan detail pipeline beserta alasan tiap langkah dan dampak jika langkah dihapus terdokumentasi lengkap di [PIPELINE.md](PIPELINE.md) dan akan dirangkum kembali di bagian ini setelah seluruh fase selesai.

---

## Struktur Folder

- `index.html`: Antarmuka utama aplikasi webcam live.
- `css/style.css`: Tata letak responsif aplikasi.
- `js/camera.js`: Pengelola stream webcam `getUserMedia` dan penanganan error izin/perangkat kamera.
- `js/tracker-pose.js`: Pelacak bahu Metode B (`MediaPipe PoseLandmarker` titik 11 & 12).
- `js/tracker-classic.js`: Pelacak bahu Metode A (`OpenCV.js` Lucas-Kanade Optical Flow pada ROI bahu).
- `js/signal-processing.js`: Resampling seragam 10 Hz, detrending, band-pass 0,1 sampai 0,7 Hz, smoothing, dan estimator BPM (FFT + Peak Detection).
- `js/chart.js`: Grafik sinyal napas real-time dan ekspor PNG/CSV.
- `js/main.js`: Pengendali utama loop frame, pergantian metode, dan status UI.
- `img/`: Tangkapan layar aplikasi dan grafik perbandingan *raw vs filtered*.
- `PIPELINE.md`: Dokumen rancangan arsitektur pipeline dan bahan crosscheck kelas.
- `EXPERIMENTS.md`: Log pengujian sinyal sintetis, uji ketahanan webcam, dan hasil uji mandiri 1 menit.

---

## Privasi & Keamanan Data

Seluruh pemrosesan video berjalan **100% lokal di browser pengguna**. Aplikasi ini tidak menyimpan rekaman video dan tidak mengunggah frame kamera ke server mana pun.

---

## Transparansi Penggunaan AI

- **Dirancang dan dipahami sendiri:** Rancangan arsitektur pipeline (pemilihan titik/ROI bahu, normalisasi lebar bahu, resampling seragam 10 Hz, detrending linear, filter band-pass 0,1 sampai 0,7 Hz, serta perbandingan FFT dan Peak Detection).
- **Dibantu AI:** Pembuatan kode modul antarmuka HTML/CSS, integrasi API kamera dan canvas overlay, implementasi modul pemrosesan sinyal JS, serta kerangka dokumentasi.
