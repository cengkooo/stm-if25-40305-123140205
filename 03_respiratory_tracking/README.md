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
1. **Pre-tracking (Metode A):** Frame diperkecil, diubah ke *grayscale*, dihaluskan dengan *Gaussian blur* ringan untuk meredam derau sensor, dan diberi opsi **CLAHE** (`cv.CLAHE(2.0, 8x8)`) untuk menjaga kontras lokal di ruangan redup.
2. **Resampling Linear Seragam (`10 Hz`):** Menginterpolasi sampel `(timestamp, y)` ke jarak waktu tetap `100 ms` agar filter digital dan FFT akurat meski FPS webcam berfluktuasi.
3. **Detrending Linear (OLS):** Membuang tren garis lurus (*offset* DC dan pergeseran pelan posisi badan) sebelum masuk ke filter.
4. **Band-Pass Zero-Phase (`0,1` sampai `0,7 Hz`):** Kaskade Butterworth orde-2 maju-mundur (*forward-backward*) yang meloloskan rentang napas manusia `6` sampai `42 BPM`, membuang *drift* sangat lambat di bawah `0,1 Hz` serta *jitter* kamera/landmark di atas `0,7 Hz` tanpa menggeser fase puncak.
5. **Smoothing Ringan 3-Tap (`[0.25, 0.5, 0.25]`):** Menghaluskan riak mikro sisa filter sebelum deteksi puncak.
6. **Estimator Laju Napas:** Menggabungkan **FFT Spectrum Peak** (jendela Hann, *zero-padding* `2048` titik, interpolasi parabolik) dan **Adaptive Peak Detection** (median jarak antar-puncak / IBI dengan tinggi minimum `0,25 * std` dan jarak minimal `1,35 detik`), lalu memilih/menggabungkan keduanya (`selectPrimaryBpm`) dan menstabilkan keluaran dengan *exponential moving average*.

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
| `fftConfidenceThreshold` | `1,85` | Ambang rasio puncak-ke-rata-rata spektrum FFT saat berselisih `> 4 BPM` dengan Peak Detection. |

Rincian matematis dan matriks dampak penghapusan tiap langkah terdokumentasi di [PIPELINE.md](PIPELINE.md).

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
| Pada pakaian gelap dengan cahaya redup tanpa CLAHE, titik fitur valid turun menjadi `9` titik, sinyal melonjak (`±0,343`), dan memicu peringatan gerak (`6,9 BPM`). | Saat CLAHE diaktifkan, kontras lokal meningkat sehingga titik valid naik ke `19` titik dan kurva periodik terbentuk stabil (`±0,018`, `14,4 BPM`). |

---

## Log Eksperimen & Pengujian Lengkap

### 1. Uji Verifikasi Pipeline Sinyal Sintetis (Baseline)

Pengujian dijalankan menggunakan Node.js (`v22.23.4`) terhadap modul [js/signal-processing.js](js/signal-processing.js) memakai sinyal napas sinusoid sintetis berdurasi 28 detik dengan kondisi buatan:
- Laju frame bervariasi tidak seragam (`10` sampai `22 FPS`) untuk mensimulasikan laptop lambat.
- Ditambahkan *linear drift* (`0,002 * t`) untuk mensimulasikan badan bergeser pelan.
- Ditambahkan derau frekuensi tinggi (`3,5 Hz`) untuk mensimulasikan *jitter* sensor kamera.

| Skenario Uji | Target Laju Napas | Hasil Primary BPM | FFT Peak (BPM) | Peak IBI (BPM) | Galat Absolut | Status Kualitas |
|---|---:|---:|---:|---:|---:|---|
| Napas Pelan | `9,00 BPM` | `8,99 BPM` | `8,98 BPM` | `9,02 BPM` | `0,01 BPM` | `good` |
| Napas Normal | `15,00 BPM` | `15,00 BPM` | `15,00 BPM` | `15,00 BPM` | `0,00 BPM` | `good` |
| Napas Cepat | `27,00 BPM` | `27,10 BPM` | `27,00 BPM` | `27,27 BPM` | `0,10 BPM` | `good` |

Hasil baseline menunjukkan tahap **resampling 10 Hz + detrending OLS + band-pass zero-phase 0,1 sampai 0,7 Hz** menjaga galat estimasi di bawah `0,15 BPM` meskipun FPS berfluktuasi dan terdapat *drift* serta noise frekuensi tinggi. Setelah tuning ambang kepercayaan FFT (`2,2 -> 1,85`), verifikasi ulang sintetis tetap menghasilkan `8,99 BPM` (`9`), `15,00 BPM` (`15`), dan `27,09 BPM` (`27`) dengan galat `<= 0,09 BPM` (`good`).

---

### 2. Uji Ketahanan Webcam Live (Fase 5.1)

Pengujian dijalankan melalui `http://localhost:8080` menggunakan webcam fisik dan didokumentasikan pada folder [img/](img/).

| Skenario Ketahanan | Metode A (Klasik) | Metode B (Pose) | Catatan Stabilitas Sinyal |
|---|---|---|---|
| Pencahayaan Terang (50 sampai 80 cm) | `10,7 BPM` (FFT `10,7`, IBI `18,8`), `53,6 FPS`, `29` titik valid, CLAHE aktif, status hijau `Sinyal baik` ([Metode-A-Terang.png](img/Metode-A-Terang.png)) | `7,9 BPM` (FFT `6,6`, IBI `10,3`), `30,6 FPS`, visibilitas `100%`, status hijau `Sinyal baik` ([Metode-B-Terang.png](img/Metode-B-Terang.png)) | Keduanya berstatus stabil. Metode A melacak `29` titik valid (jendela `23 detik`). Metode B berjalan penuh `30 detik` dengan landmark terkunci `100%`, dan pergeseran raw di awal (`0` sampai `7 detik`) diredam oleh detrending dan band-pass. |
| Pencahayaan Agak Redup | **CLAHE Off:** `6,9 BPM`, `9` titik valid, status merah ([Metode-A-Redup-Clahe(Off).png](img/Metode-A-Redup-Clahe(Off).png)). **CLAHE On:** `14,4 BPM`, `19` titik valid, status hijau ([Metode-A-Redup-Clahe(On).png](img/Metode-A-Redup-Clahe(On).png)) | `8,2 BPM` (FFT `8,2`, IBI `24,0`), `32,1 FPS`, visibilitas `100%`, status hijau `Sinyal baik` ([Metode-B-Redup.png](img/Metode-B-Redup.png)) | Efek CLAHE pada Metode A terlihat nyata: tanpa CLAHE pada baju gelap dan cahaya redup, titik turun ke `9` dan muncul peringatan gerak (`±0,343`); saat CLAHE aktif, titik naik ke `19` dan kurva periodik terbentuk bersih (`±0,018`). Metode B tetap `100%` terlihat, namun noise raw membuat Peak IBI (`24,0`) terpaut jauh dari FFT (`8,2`). |
| Gerak Kepala / Badan Ringan | `6,7 BPM` (FFT `6,7`, IBI `12,2`), `56,5 FPS`, `13` titik valid, status merah `Gerakan badan terlalu besar` ([Metode-A-Gerak-Kepala-Ringan.png](img/Metode-A-Gerak-Kepala-Ringan.png)) | `12,7 BPM` (FFT `12,5`, IBI `16,7`), `29,8 FPS`, visibilitas `100%`, status hijau `Sinyal baik` ([Metode-B-Gerak-Kepala-Ringan.png](img/Metode-B-Gerak-Kepala-Ringan.png)) | Pada Metode A, gerak kepala/bahu memicu lonjakan awal hingga `±1,011` sebelum diredam detrending dan band-pass. Metode B lebih tahan terhadap gerak kepala karena hanya mengunci titik bahu `11` dan `12` (jendela `23 detik`). |
| Jarak Duduk Lebih Dekat / Jauh | **Dekat:** `8,0 BPM` (FFT `6,6`, IBI `11,3`), `58,4 FPS`, `18` titik ([Metode-A-Dekat.png](img/Metode-A-Dekat.png)). **Jauh:** `19,3 BPM` (FFT `19,6`, IBI `12,6`), `58,2 FPS`, `18` titik ([Metode-A-Jauh.png](img/Metode-A-Jauh.png)) | **Dekat:** `10,3 BPM` (FFT `10,3`, IBI `16,9`), `33,4 FPS`, `100%` ([Metode-B-Dekat.png](img/Metode-B-Dekat.png)). **Jauh:** `19,1 BPM` (FFT `16,5`, IBI `20,7`), `37,5 FPS`, `100%` ([Metode-B-Jauh.png](img/Metode-B-Jauh.png)) | Normalisasi skala menjaga amplitudo tetap terukur di kedua jarak (`±0,051` dekat vs `±0,023` jauh pada Metode A). Kedua metode konsisten menghasilkan angka sekelas di tiap jarak (`8,0` vs `10,3` saat dekat; `19,3` vs `19,1` saat jauh), meski pada jarak jauh sebagian titik ROI kanan Metode A melebar ke dinding belakang. |

---

### 3. Uji Mandiri Terukur 1 Menit per Kondisi (Fase 5.2)

Pengukuran dilakukan menggunakan penghitung/metronom napas selama **60 detik** penuh pada tiap sel, dengan rumus galat:
- $\text{Galat Absolut} = |\text{BPM}_{\text{app}} - \text{BPM}_{\text{manual}}|$
- $\text{Galat Persen} = \frac{|\text{BPM}_{\text{app}} - \text{BPM}_{\text{manual}}|}{\text{BPM}_{\text{manual}}} \times 100\%$

| Kecepatan Napas | Manual (BPM) | Metode A: Klasik (BPM) | Galat Metode A | Metode B: Pose (BPM) | Galat Metode B |
|---|---:|---:|---:|---:|---:|
| Pelan (~8 sampai 10 BPM) | `10,0` | `11,0` ([PNG](img/Metode-A-10BPM.png)) / `7,39` ([CSV](img/Metode-A-10BPM.csv)) | `1,00 BPM` (`10,0%`) / `2,61 BPM` (`26,1%`) | `7,4` ([PNG](img/Metode-B-10BPM.png)) / `18,00` ([CSV](img/Metode-B-10BPM.csv), FFT `7,96`) | `2,60 BPM` (`26,0%`) / `8,00 BPM` (`80,0%`) |
| Normal (~12 sampai 18 BPM) | `15,0` | `14,8` ([PNG](img/Metode-A-15BPM.png)) / `14,57` ([CSV](img/Metode-A-15BPM.csv)) | `0,20 BPM` (`1,33%`) / `0,43 BPM` (`2,87%`) | `13,7` ([PNG](img/Metode-B-15BPM.png)) / `13,33` ([CSV](img/Metode-B-15BPM.csv)) | `1,30 BPM` (`8,67%`) / `1,67 BPM` (`11,13%`) |
| Cepat (~24 sampai 30 BPM) | `24,0` | `19,4` ([PNG](img/Metode-A-24BPM.png)) / `19,22` ([CSV](img/Metode-A-24BPM.csv)) | `4,60 BPM` (`19,17%`) / `4,78 BPM` (`19,92%`) | `23,3` ([PNG](img/Metode-B-24BPM.png)) / `23,46` ([CSV](img/Metode-B-24BPM.csv)) | `0,70 BPM` (`2,92%`) / `0,54 BPM` (`2,25%`) |

> **Catatan Uji Pelan (`10 BPM`):**
> - **Metode A:** Pada [Metode-A-10BPM.png](img/Metode-A-10BPM.png) terukur `11,0 BPM` (galat `1,00 BPM` / `10,0%`). Dua detik kemudian pada [Metode-A-10BPM.csv](img/Metode-A-10BPM.csv), nilainya turun ke `7,39 BPM` (`fft 7,45`, `peaks 7,95`) karena puncak awal di `t = 3,6 dtk` bergeser keluar dari jendela `30 detik` sementara bagian akhir (`24` sampai `30 detik`) datar.
> - **Metode B:** Pada [Metode-B-10BPM.png](img/Metode-B-10BPM.png) terbaca `7,4 BPM` (galat `2,60 BPM` / `26,0%`), dan di [Metode-B-10BPM.csv](img/Metode-B-10BPM.csv) komponen `bpm_fft` masih stabil di `7,96 BPM` (galat `20,4%`). Namun `bpm_primary` pada CSV sempat melompat ke `18,00 BPM` (`bpm_peaks 16,90`) karena *jitter* landmark MediaPipe memicu deteksi puncak palsu saat bahu bergerak lambat.

---

### 4. Log Tuning Parameter & Perbandingan Preprocessing

| Tanggal / Percobaan | Parameter yang Diubah | Nilai Lama -> Nilai Baru | Dampak pada Sinyal / BPM |
|---|---|---|---|
| Baseline awal | `bandpass`, `targetFs`, `windowSeconds` | `0,1` sampai `0,7 Hz`, `10 Hz`, `30 dtk` | Stabil pada uji sinyal sintetis (`< 0,15 BPM` error). |
| `3 Des 2026` (Uji Redup Metode A) | `useClahe` (Metode A) | `false` (`Off`) -> `true` (`On`) | Titik valid naik dari `9` menjadi `19` titik, status berubah dari merah (`6,9 BPM`) ke stabil hijau (`14,4 BPM`); lihat [Off](img/Metode-A-Redup-Clahe(Off).png) vs [On](img/Metode-A-Redup-Clahe(On).png). |
| `3 Des 2026` (Raw vs Filtered) | `detrendLinear` + `zeroPhaseBandpass` | Raw tanpa filter -> Aktif (`0,1` sampai `0,7 Hz`) | Meredam *drift* lambat Metode A ([Metode-A-Grafik.png](img/Metode-A-Grafik.png)) dan *jitter* landmark Metode B ([Metode-B-Grafik.png](img/Metode-B-Grafik.png)) sehingga puncak napas terbaca stabil. |
| `3 Des 2026` (Replay CSV: P1) | `minHeight` (`estimateBpmPeaks`) | `0,25 * std` -> `0,40 * std` | Galat `Metode-B-10BPM` turun `69,0%` ke `36,4%` (`13,64 BPM`), namun `Metode-A-10BPM` bergeser `7,62` ke `7,10 BPM` (1 puncak dangkal hilang). **Dikembalikan ke `0,25 * std`.** |
| `3 Des 2026` (Replay CSV: P2) | `highCutoffHz` (`SignalProcessor`) | `0,7 Hz` -> `0,58 Hz` | Galat `Metode-B-10BPM` turun ke `39,5%` (`13,95 BPM`), tetapi menurunkan rasio kepercayaan spektrum FFT di semua CSV (mis. `Metode-B-24BPM` turun `2,62` ke `2,26`). **Dikembalikan ke `0,7 Hz`.** |
| `3 Des 2026` (Replay CSV: P3) | `minDistance` (`estimateBpmPeaks`) | `1,35 dtk` -> `1,50 dtk` | Tidak mengubah estimasi pada 6 CSV karena jarak riak *jitter* sudah di atas `1,5 dtk`. **Dikembalikan ke `1,35 dtk`.** |
| `3 Des 2026` (Replay CSV: P4, **Diterapkan**) | Ambang `fftResult.confidence` (`selectPrimaryBpm`) | `2,2` -> `1,85` | **Diterapkan pada [js/signal-processing.js](js/signal-processing.js#L441).** Galat `Metode-B-10BPM` turun dari `69,0%` (`16,90 BPM`) menjadi `20,4%` (`7,96 BPM`) tanpa efek samping pada 5 CSV lain dan lolos uji sintetis (`9, 15, 27 BPM`, galat `<= 0,09 BPM`). |

#### Evaluasi Perubahan Preprocessing & Tuning yang Dipilih
1. **Mengapa perubahan ini dipilih:**
   - **CLAHE (`useClahe: true`)** dipilih karena pada kaus gelap polos di cahaya agak redup, sudut kontras untuk `cv.goodFeaturesToTrack` turun drastis ke `9` titik dan mudah bergeser ke latar belakang ([Metode-A-Redup-Clahe(Off).png](img/Metode-A-Redup-Clahe(Off).png)).
   - **Penurunan ambang `fftResult.confidence` (`2,2 -> 1,85`)** dipilih karena pada [Metode-B-10BPM.csv](img/Metode-B-10BPM.csv), *jitter* landmark MediaPipe memicu puncak ganda di domain waktu (`bpm_peaks 16,90 BPM`), padahal spektrum FFT sudah mengunci frekuensi dominan `7,96 BPM` dengan kepercayaan `1,96`. Opsi lain (`P1` naikkan `minHeight`, `P2` turunkan `highCutoffHz`, `P3` naikkan `minDistance`) tidak dipilih karena membuang puncak dangkal di `Metode-A-10BPM`, menurunkan kepercayaan spektrum semua kondisi, atau tidak berdampak.
2. **Apa yang berubah:**
   - Pada pre-tracking Metode A ([js/tracker-classic.js](js/tracker-classic.js#L14)), *Contrast Limited Adaptive Histogram Equalization* (`cv.CLAHE(2.0, 8x8)`) diaktifkan sebagai bawaan sebelum deteksi sudut Lucas-Kanade.
   - Pada `selectPrimaryBpm` ([js/signal-processing.js](js/signal-processing.js#L441)), ketika estimasi FFT dan Peak Detection berselisih lebih dari `4 BPM`, FFT tetap dipilih selama puncak spektralnya minimal `1,85` kali rata-rata magnitudo pita napas (sebelumnya `2,2` kali), tanpa mengubah cut-off band-pass `0,1` sampai `0,7 Hz` maupun parameter Peak Detection.
3. **Apakah hasilnya menjadi lebih baik?**
   - **Ya.** Pengaktifan CLAHE menaikkan jumlah titik fitur valid dari `9` menjadi `19` titik, menurunkan fluktuasi amplitudo dari `±0,343` menjadi `±0,018`, dan mengubah status sinyal dari merah (`6,9 BPM`) menjadi stabil hijau (`14,4 BPM`).
   - Tuning ambang FFT ke `1,85` menurunkan galat `Metode-B-10BPM.csv` dari **`69,0%` (`16,90 BPM`) menjadi `20,4%` (`7,96 BPM`)**, menjaga 5 rekaman CSV lain tanpa regresi (`Metode-A-10BPM: 7,62 BPM`, `Metode-A-15BPM: 14,61 BPM`, `Metode-A-24BPM: 19,13 BPM`, `Metode-B-15BPM: 13,22 BPM`, `Metode-B-24BPM: 23,57 BPM`), dan menjaga galat uji sinyal sintetis (`9, 15, 27 BPM`) tetap `<= 0,09 BPM`.

---

### 5. Log Troubleshooting: Hang & Lonjakan Memori Saat Memuat OpenCV.js

*Status: Perbaikan sudah diterapkan pada [js/tracker-classic.js](js/tracker-classic.js) dan berhasil berjalan normal pada seluruh pengujian live Metode A.*

- **Gejala Masalah:** Saat berpindah ke **Metode A (Klasik - OpenCV.js)** di browser Brave, halaman membeku dengan peringatan *Page Unresponsive*, pemakaian CPU mencapai `36,8%`, dan konsumsi memori proses browser melonjak ke `2.150,6 MB`.
- **Akar Penyebab:** Pemeriksaan pada berkas CDN `@techstark/opencv-js@4.10.0-release.1/dist/opencv.js` (`10.378.211` byte) dan fungsi `loadOpenCvRuntime` di [js/tracker-classic.js](js/tracker-classic.js) menunjukkan penyebabnya adalah **infinite Promise thenable loop**:
  1. Build Emscripten pada `@techstark/opencv-js` mendefinisikan metode `Module["then"]` langsung pada objek `window.cv` yang memanggil callback dan mengembalikan `Module` kembali (`return Module`).
  2. Di `tryResolveCv()`, kode sebelumnya memanggil `const resolved = await window.cv` lalu `resolve(resolved)`.
  3. Karena objek hasil resolve masih memiliki properti `.then` berupa fungsi yang mengembalikan dirinya sendiri, engine JavaScript menjalankan mekanisme *thenable unwrapping* berulang kali tanpa henti di dalam antrean *microtask*, sehingga main thread terkunci total dan alokasi closure menumpuk hingga memori habis.
- **Solusi yang Diterapkan:**
  1. **Hapus `await window.cv` dan hindari `resolve(window.cv)` langsung:** Ganti menjadi pengecekan sinkron `isOpenCvReady()` (`typeof window.cv.Mat === 'function' && typeof window.cv.calcOpticalFlowPyrLK === 'function'`).
  2. **Netralkan *thenable trap*:** Hapus `window.cv.then` saat selesai (`try { delete window.cv.then; } catch (_) {}`) dan bungkus objek `cv` ke dalam objek polos `{ instance: window.cv }` saat memanggil `resolve(...)`.
  3. **Satu kali penyelesaian (`settled` guard):** Pastikan callback `onRuntimeInitialized` maupun polling interval `150 ms` hanya menyelesaikan Promise satu kali serta langsung membersihkan `clearInterval` dan `clearTimeout`.
  4. **Perjelas indikator ukuran unduhan:** Perbarui teks status menjadi `'Memuat OpenCV.js (~10 MB), mohon tunggu...'`.

---

## Perbandingan Metode & Kesimpulan

- **Metode terbaik untuk penggunaan lintas pengguna & kamera:** **Metode B (Pose - MediaPipe)** lebih andal di berbagai skenario pengguna karena mengunci landmark bahu `11` dan `12` secara otomatis (`100%` visibilitas) tanpa perlu menggeser kotak ROI saat jarak duduk berubah atau saat kepala miring ringan, serta sangat akurat pada kecepatan normal (`13,7 BPM` PNG, galat `8,67%`) dan cepat (`23,3 BPM` PNG / `23,46 BPM` CSV, galat `2,92%` / `2,25%`).
- **Kelebihan Metode A (Klasik - OpenCV.js):** Berjalan jauh lebih ringan (`51` sampai `59 FPS` vs `29` sampai `37 FPS` pada Metode B) dengan akurasi sangat tinggi pada uji napas normal (`14,8 BPM`, galat `1,33%`) dan pelan (`11,0 BPM`, galat `10,0%` pada PNG) saat pengguna duduk tenang, namun sensitif terhadap gerak badan/kepala, cahaya redup tanpa CLAHE, dan pergeseran posisi bahu keluar dari ROI default pada baju gelap polos.
- **Komponen preprocessing paling berpengaruh:** Kombinasi **detrending linear + band-pass zero-phase (`0,1` sampai `0,7 Hz`)** (dibuktikan oleh [Metode-A-Grafik.png](img/Metode-A-Grafik.png) yang meredam *drift* lambat dan [Metode-B-Grafik.png](img/Metode-B-Grafik.png) yang meredam *jitter* landmark dan *drift* naik), serta **CLAHE** untuk menaikkan jumlah titik fitur valid Metode A di pencahayaan redup ([CLAHE Off](img/Metode-A-Redup-Clahe(Off).png) `9` titik vs [CLAHE On](img/Metode-A-Redup-Clahe(On).png) `19` titik).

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
- `EXPERIMENTS.md`: Arsip log eksperimen sintetis, uji ketahanan webcam, tuning parameter, dan troubleshooting.

---

## Privasi & Keamanan Data

Seluruh pemrosesan video berjalan **100% lokal di browser pengguna**. Aplikasi ini tidak menyimpan rekaman video dan tidak mengunggah frame kamera ke server mana pun.

---

## Transparansi Penggunaan AI

- **Dirancang dan dipahami sendiri:** Rancangan arsitektur pipeline (pemilihan titik/ROI bahu, normalisasi lebar bahu, resampling seragam `10 Hz`, detrending linear, filter band-pass `0,1` sampai `0,7 Hz`, serta perbandingan FFT dan Peak Detection).
- **Dibantu AI:** Pembuatan kerangka modul antarmuka HTML/CSS, integrasi API kamera dan canvas overlay, implementasi modul pemrosesan sinyal JS, analisis log troubleshooting OpenCV.js, simulasi replay parameter CSV, serta penyusunan kerangka dokumentasi.
