# Tugas 3: Respiratory Tracking dari Gerak Bahu

Aplikasi web **webcam live** di browser untuk melacak gerak vertikal bahu, mengonversinya menjadi sinyal napas $y(t)$, membersihkan sinyal melalui pipeline preprocessing, dan menghitung laju napas (napas per menit / BPM) secara real-time menggunakan dua metode yang dapat dibandingkan langsung (**Metode A: Klasik Optical Flow** dan **Metode B: Pose Landmark**).

- **URL Aplikasi Live:** `https://cengkooo.github.io/stm-if25-40305-123140205/03_respiratory_tracking/` *(aktifkan GitHub Pages pada pengaturan repositori)*
- **Link Video Demo (1 sampai 3 Menit):** *(akan diisi setelah rekam dan unggah video)*
- **Repositori Folder Tugas:** `https://github.com/cengkooo/stm-if25-40305-123140205/tree/main/03_respiratory_tracking`

---

## Cara Pakai & Menjalankan Secara Lokal

Browser mewajibkan **HTTPS** atau **`localhost`** untuk mengizinkan akses webcam (`getUserMedia`). Jangan membuka `index.html` langsung melalui protokol `file://`.

```bash
# Dari dalam folder 03_respiratory_tracking/
python -m http.server 8080
# Lalu buka http://localhost:8080 di browser
```

### Panduan Penggunaan di Aplikasi
1. Buka aplikasi lalu klik **Mulai Kamera** dan berikan izin akses webcam.
2. Duduk tegak menghadap kamera dengan jarak sekitar **50 sampai 80 cm**, pastikan kedua bahu terlihat jelas dan pencahayaan cukup terang.
3. Tunggu jendela pemanasan awal (`15` sampai `30 detik`) sampai angka laju napas dan grafik 30 detik terakhir tampil stabil.
4. Gunakan tombol di bagian atas untuk berpindah langsung antara **Metode B: Pose (MediaPipe)** dan **Metode A: Klasik (OpenCV.js Optical Flow)**. Pada Metode A, geser kotak ROI kiri/kanan jika posisi bahu tidak pas dan aktifkan **CLAHE** bila ruangan agak redup.

---

## Rancangan Pipeline (Dirancang Sendiri)

Seluruh pemrosesan frame berjalan **100% di sisi klien (browser)** tanpa mengirim atau menyimpan rekaman video ke server.

```mermaid
flowchart LR
    A["Webcam Live + Timestamp performance.now()"] --> B{"Pilih Metode"}
    B -->|"Metode A: Klasik"| C["Resize + Grayscale + Blur/CLAHE -> ROI Bahu -> Lucas-Kanade PyrLK"]
    B -->|"Metode B: Pose"| D["MediaPipe PoseLandmarker (Landmark 11 & 12)"]
    C --> E["Ekstraksi Sinyal y(t) + Normalisasi Lebar Bahu"]
    D --> E
    E --> F["1. Resampling Linear Seragam (10 Hz)"]
    F --> G["2. Detrending Linear (OLS)"]
    G --> H["3. Band-Pass Zero-Phase (0.1 sampai 0.7 Hz)"]
    H --> I["4. Smoothing 3-Tap Binomial"]
    I --> J{"Estimasi BPM (Window 15 sampai 30 dtk)"}
    J --> K["FFT Spectrum Peak + Parabolic Interpolation"]
    J --> L["Adaptive Peak Detection (Median IBI)"]
    K --> M["Seleksi & Exponential Smoothing BPM"]
    L --> M
```

### 1. Pelacakan Bahu (Dua Metode Wajib)
- **Metode A (Klasik, tanpa deep learning):** Memakai **OpenCV.js** (`cv.goodFeaturesToTrack` + `cv.calcOpticalFlowPyrLK`) pada dua kotak ROI di area bahu kiri dan kanan yang dapat digeser manual. Perpindahan vertikal antar-frame diringkas dengan **median** (bukan mean) supaya tahan terhadap titik fitur yang meleset ke latar belakang, dan fitur dideteksi ulang otomatis jika jumlah titik valid turun di bawah ambang batas.
- **Metode B (Pose):** Memakai **MediaPipe `PoseLandmarker`** (`pose_landmarker_lite.task`) untuk melacak landmark anatomis bahu kiri (`11`) dan bahu kanan (`12`), memvalidasi skor visibilitas, lalu menghitung rata-rata koordinat vertikal keduanya.

### 2. Konversi Posisi Bahu ke Sinyal $y(t)$
- **Timestamp presisi (`performance.now()`):** Setiap sampel mencatat stempel waktu milidetik aktual agar perhitungan frekuensi tidak bergantung pada asumsi FPS tetap (aman saat FPS laptop turun ke `10` sampai `15 FPS`).
- **Pembalikan tanda & normalisasi lebar bahu:** Sumbu $y$ gambar mengarah ke bawah, sehingga saat menarik napas nilai $y$ mengecil. Sinyal dibalik menjadi $-y$ lalu dibagi lebar bahu ($|x_{11} - x_{12}|$ pada Metode B, atau jarak pusat kedua ROI pada Metode A) agar amplitudo tetap terukur ketika jarak duduk berubah.

### 3. Urutan Preprocessing & Estimasi Laju Napas
1. **Pre-tracking (Metode A):** Frame diperkecil, diubah ke *grayscale*, dihaluskan dengan *Gaussian blur* ringan untuk meredam derau sensor, dan diberi opsi **CLAHE** untuk menjaga kontras lokal di ruangan redup.
2. **Resampling Linear Seragam (`10 Hz`):** Menginterpolasi sampel `(timestamp, y)` ke jarak waktu tetap `100 ms` agar filter digital dan FFT akurat meski FPS webcam berfluktuasi.
3. **Detrending Linear (OLS):** Membuang tren garis lurus (*offset* DC dan pergeseran pelan posisi badan) sebelum masuk ke filter.
4. **Band-Pass Zero-Phase (`0,1` sampai `0,7 Hz`):** Kaskade Butterworth orde-2 maju-mundur (*forward-backward*) yang meloloskan rentang napas manusia `6` sampai `42 BPM`, membuang *drift* sangat lambat di bawah `0,1 Hz` serta *jitter* kamera/landmark di atas `0,7 Hz` tanpa menggeser fase puncak.
5. **Smoothing Ringan 3-Tap (`[0.25, 0.5, 0.25]`):** Menghaluskan riak mikro sisa filter sebelum deteksi puncak.
6. **Estimator Laju Napas:** Menggabungkan **FFT Spectrum Peak** (jendela Hann, *zero-padding* `2048` titik, interpolasi parabolik) dan **Adaptive Peak Detection** (median jarak antar-puncak / IBI dengan jarak minimal `1,35 detik`), lalu menstabilkan keluaran dengan *exponential moving average*.

### Parameter Penting

| Parameter | Nilai | Fungsi |
|---|---|---|
| `targetFs` | `10 Hz` | Laju resampling seragam (jauh di atas batas Nyquist `1,4 Hz`). |
| `windowSeconds` | `30 detik` | Panjang jendela geser maksimum untuk resolusi spektrum napas pelan. |
| `minWindowSeconds` | `15 detik` | Waktu tunggu awal sebelum angka BPM ditampilkan. |
| `lowCutoffHz` | `0,1 Hz` (`6 BPM`) | Batas bawah filter band-pass untuk menahan *drift* postur lambat. |
| `highCutoffHz` | `0,7 Hz` (`42 BPM`) | Batas atas filter band-pass untuk menahan *jitter* frekuensi tinggi. |
| `fftSize` | `2048` | Ukuran FFT (*zero-padded*) sebelum interpolasi parabolik. |
| `minDistance` | `1,35 detik` | Jarak minimal antar-puncak pada *Peak Detection* (~`44 BPM` maksimal). |

Rincian matematis dan dampak penghapusan tiap langkah terdokumentasi di [PIPELINE.md](PIPELINE.md).

---

## Bukti Preprocessing (Sebelum vs Sesudah)

Perbandingan sinyal mentah (`Sebelum (Raw)`, garis oranye) terhadap sinyal hasil preprocessing (`Sesudah Preprocessing`, garis biru) pada dua metode menunjukkan peran setiap tahap pembersihan sinyal:

| Metode A (Klasik - Optical Flow) | Metode B (Pose - MediaPipe) |
|---|---|
| ![Grafik Metode A](img/Metode-A-Grafik.png) | ![Grafik Metode B](img/Metode-B-Grafik.png) |
| Sinyal mentah mengalami *drift* turun cukup jauh dari detik `0` ke `16`, lalu berhasil diluruskan kembali ke garis nol (`±0,016`) oleh detrending dan band-pass (`23,8 BPM`). | Sinyal mentah landmark mengandung *jitter* frekuensi tinggi yang rapat sekaligus *drift* naik; filter band-pass dan *smoothing* membuang gerigi tersebut sehingga puncak napas terbaca bersih (`12,2 BPM`). |

### Efek CLAHE pada Metode A di Ruangan Agak Redup

| CLAHE Nonaktif (Off) | CLAHE Aktif (On) |
|---|---|
| ![CLAHE Off](img/Metode-A-Redup-Clahe(Off).png) | ![CLAHE On](img/Metode-A-Redup-Clahe(On).png) |
| Pada pakaian gelap dengan cahaya redup tanpa CLAHE, titik fitur valid turun menjadi `9` titik, sinyal melonjak (`±0,343`), dan memicu peringatan gerak. | Saat CLAHE diaktifkan, kontras lokal meningkat sehingga titik valid naik ke `19` titik dan kurva periodik terbentuk stabil (`±0,018`, `14,4 BPM`). |

---

## Hasil Uji Ketahanan & Uji Mandiri

### 1. Ringkasan Uji Ketahanan Webcam Live (Fase 5.1)

| Skenario Ketahanan | Metode A (Klasik) | Metode B (Pose) | Observasi Utama |
|---|---|---|---|
| **Terang (50 sampai 80 cm)** | `10,7 BPM`, `53,6 FPS`, `29` titik valid ([gambar](img/Metode-A-Terang.png)) | `7,9 BPM`, `30,6 FPS`, visibilitas `100%` ([gambar](img/Metode-B-Terang.png)) | Keduanya stabil; Metode A melacak lebih banyak titik fitur saat cahaya cukup. |
| **Agak Redup** | CLAHE Off: `6,9 BPM` (`9` titik); CLAHE On: `14,4 BPM` (`19` titik) | `8,2 BPM`, `32,1 FPS`, visibilitas `100%` ([gambar](img/Metode-B-Redup.png)) | CLAHE menaikkan jumlah titik valid Metode A lebih dari dua kali lipat pada kaus gelap. |
| **Gerak Kepala Ringan** | `6,7 BPM`, `13` titik, status merah ([gambar](img/Metode-A-Gerak-Kepala-Ringan.png)) | `12,7 BPM`, visibilitas `100%`, status hijau ([gambar](img/Metode-B-Gerak-Kepala-Ringan.png)) | Metode B lebih tahan terhadap miring kepala karena hanya mengunci landmark bahu `11` dan `12`. |
| **Jarak Dekat vs Jauh** | Dekat `8,0 BPM` ([gambar](img/Metode-A-Dekat.png)); Jauh `19,3 BPM` ([gambar](img/Metode-A-Jauh.png)) | Dekat `10,3 BPM` ([gambar](img/Metode-B-Dekat.png)); Jauh `19,1 BPM` ([gambar](img/Metode-B-Jauh.png)) | Normalisasi skala menjaga amplitudo sebanding; pada jarak jauh kotak ROI default Metode A perlu digeser masuk ke bahu. |

### 2. Tabel Uji Mandiri Terukur 1 Menit (Fase 5.2)

Log lengkap, berkas CSV, dan catatan eksperimen tersedia di [EXPERIMENTS.md](EXPERIMENTS.md).

| Kecepatan Napas | Manual (BPM) | Metode A: Klasik (BPM) | Galat Metode A | Metode B: Pose (BPM) | Galat Metode B |
|---|---:|---:|---:|---:|---:|
| Pelan (~8 sampai 10 BPM) | `10,0` | `11,0` ([PNG](img/Metode-A-10BPM.png)) / `7,39` ([CSV](img/Metode-A-10BPM.csv)) | `1,00 BPM` (`10,0%`) / `2,61 BPM` (`26,1%`) | `7,4` ([PNG](img/Metode-B-10BPM.png)) / `18,00` ([CSV](img/Metode-B-10BPM.csv), FFT `7,96`) | `2,60 BPM` (`26,0%`) / `8,00 BPM` (`80,0%`) |
| Normal (~12 sampai 18 BPM) | `15,0` | `14,8` ([PNG](img/Metode-A-15BPM.png)) / `14,57` ([CSV](img/Metode-A-15BPM.csv)) | `0,20 BPM` (`1,33%`) / `0,43 BPM` (`2,87%`) | `13,7` ([PNG](img/Metode-B-15BPM.png)) / `13,33` ([CSV](img/Metode-B-15BPM.csv)) | `1,30 BPM` (`8,67%`) / `1,67 BPM` (`11,13%`) |
| Cepat (~24 sampai 30 BPM) | `24,0` | `19,4` ([PNG](img/Metode-A-24BPM.png)) / `19,22` ([CSV](img/Metode-A-24BPM.csv)) | `4,60 BPM` (`19,17%`) / `4,78 BPM` (`19,92%`) | `23,3` ([PNG](img/Metode-B-24BPM.png)) / `23,46` ([CSV](img/Metode-B-24BPM.csv)) | `0,70 BPM` (`2,92%`) / `0,54 BPM` (`2,25%`) |

---

## Perbandingan Metode & Kesimpulan

- **Metode terbaik untuk penggunaan umum:** **Metode B (Pose - MediaPipe)** lebih andal di berbagai skenario pengguna karena mengunci landmark bahu `11` dan `12` secara otomatis (`100%` visibilitas) tanpa perlu menggeser kotak ROI saat jarak duduk berubah atau kepala miring ringan, serta sangat akurat pada kecepatan normal (`13,7 BPM`, galat `8,67%`) dan cepat (`23,3 BPM` PNG / `23,46 BPM` CSV, galat `2,92%` / `2,25%`).
- **Kelebihan Metode A (Klasik - OpenCV.js):** Berjalan lebih ringan (`51` sampai `59 FPS`) dengan akurasi sangat tinggi pada uji napas normal (`14,8 BPM`, galat `1,33%`) dan pelan (`11,0 BPM`, galat `10,0%` pada PNG) saat pengguna duduk tenang, namun sensitif terhadap gerak badan/kepala, cahaya redup tanpa CLAHE, dan posisi ROI statis pada baju gelap polos.
- **Komponen preprocessing paling berpengaruh:** Kombinasi **detrending linear + band-pass zero-phase (`0,1` sampai `0,7 Hz`)** (dibuktikan oleh [Metode-A-Grafik.png](img/Metode-A-Grafik.png) dan [Metode-B-Grafik.png](img/Metode-B-Grafik.png)), serta **CLAHE** khusus untuk ketahanan Metode A di pencahayaan redup.

---

## Keterbatasan Aplikasi

1. **Gerak badan besar:** Perubahan postur secara tiba-tiba (membungkuk, berdiri, atau bergeser besar) menghasilkan pergeseran vertikal yang jauh lebih besar daripada amplitudo napas sehingga memicu peringatan kualitas sinyal.
2. **Pakaian polos gelap & posisi ROI default (Metode A):** Baju hitam polos di ruangan redup tanpa CLAHE menghasilkan sangat sedikit sudut kontras untuk `goodFeaturesToTrack`; saat duduk lebih jauh, kotak ROI default juga dapat menangkap tepian dinding belakang jika tidak digeser manual.
3. **Rentang frekuensi napas:** Filter band-pass membatasi pembacaan pada rentang `6` sampai `42 BPM` (`0,1` sampai `0,7 Hz`). Napas yang terlalu lambat (di bawah `6 BPM`) atau menahan napas terlalu lama akan terpotong oleh filter.
4. **Ketergantungan waktu pemanasan:** Estimasi frekuensi stabil baru tercapai setelah buffer terisi `15` sampai `30 detik`.

---

## Struktur Folder

- `index.html`: Antarmuka utama aplikasi webcam live.
- `css/style.css`: Tata letak responsif aplikasi.
- `js/camera.js`: Pengelola stream webcam `getUserMedia` dan penanganan error izin/perangkat kamera.
- `js/tracker-pose.js`: Pelacak bahu Metode B (`MediaPipe PoseLandmarker` titik 11 & 12).
- `js/tracker-classic.js`: Pelacak bahu Metode A (`OpenCV.js` Lucas-Kanade Optical Flow pada ROI bahu).
- `js/signal-processing.js`: Resampling seragam `10 Hz`, detrending, band-pass `0,1` sampai `0,7 Hz`, smoothing, dan estimator BPM (FFT + Peak Detection).
- `js/chart.js`: Grafik sinyal napas real-time dan ekspor PNG/CSV.
- `js/main.js`: Pengendali utama loop frame, pergantian metode, dan status UI.
- `img/`: Tangkapan layar uji ketahanan, grafik perbandingan *raw vs filtered*, dan hasil ekspor uji 1 menit.
- `PIPELINE.md`: Dokumen teknis detail rancangan arsitektur pipeline dan matriks dampak.
- `EXPERIMENTS.md`: Log pengujian sinyal sintetis, uji ketahanan webcam, dan hasil uji mandiri 1 menit.

---

## Privasi & Keamanan Data

Seluruh pemrosesan video berjalan **100% lokal di browser pengguna**. Aplikasi ini tidak menyimpan rekaman video dan tidak mengunggah frame kamera ke server mana pun.

---

## Transparansi Penggunaan AI

- **Dirancang dan dipahami sendiri:** Rancangan arsitektur pipeline (pemilihan titik/ROI bahu, normalisasi lebar bahu, resampling seragam `10 Hz`, detrending linear, filter band-pass `0,1` sampai `0,7 Hz`, serta perbandingan FFT dan Peak Detection).
- **Dibantu AI:** Pembuatan kerangka modul antarmuka HTML/CSS, integrasi API kamera dan canvas overlay, implementasi modul pemrosesan sinyal JS, analisis log troubleshooting OpenCV.js, serta penyusunan kerangka dokumentasi.
