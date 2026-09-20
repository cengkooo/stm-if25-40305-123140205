# Tugas 02: Analisis Audio Noise Statis dan Aliasing

Analisis derau statis pada rekaman suara berita, dilanjutkan pembuktian aliasing saat laju sampel
diturunkan. Seluruh pekerjaan ada di notebook `tugas_audio_noise_statis.ipynb`.

## Spesifikasi Tugas

Tugas dibagi menjadi 7 fase, dan semuanya dikerjakan di dalam satu notebook.

1. Fase 0, persiapan. Merekam pembacaan berita dalam format WAV, memastikan ada jeda hening di awal dan akhir untuk sampel derau, menyiapkan pustaka, dan menetapkan konvensi variabel laju sampel supaya tidak di-hardcode berulang.
2. Fase 1, inspeksi awal. Memuat berkas dengan laju sampel asli, mencatat jumlah kanal, memeriksa clipping dan DC offset, lalu mendengarkan rekaman aslinya.
3. Fase 2, waveform. Menggambar amplitudo terhadap waktu, menghitung RMS per frame dalam dBFS, memisahkan bagian hening dari bagian vokal, lalu mengukur noise floor dan SNR.
4. Fase 3, spektrum FFT terkalibrasi. Menghitung FFT pada segmen hening dan segmen vokal dengan jendela Hann dan koreksi coherent gain, mencari puncak derau, lalu memeriksa apakah puncaknya jatuh di 50 Hz dan harmoniknya.
5. Fase 4, spektrogram STFT. Membuat spektrogram, menandai garis derau statis, membuktikan garis itu stasioner, dan membandingkan resolusi beberapa ukuran n_fft.
6. Fase 5, Mel-spektrogram. Menampilkan spektrum pada skala Mel dan menjelaskan mengapa formant lebih padat dan jelas dibanding skala linear.
7. Fase 6, resampling dan aliasing. Membandingkan naive decimation tanpa filter dengan resampling berfilter, membuktikan aliasing secara terukur, lalu menunjukkan letak pelipatannya.
8. Fase 7, finalisasi. Tabel rekap, kesimpulan, dan memastikan notebook berjalan dari atas ke bawah tanpa error.

## Berkas

- `tugas_audio_noise_statis.ipynb`, notebook utama berisi seluruh analisis.
- `audio_original_123140205.wav`, rekaman asli yang dianalisis, 44.100 Hz, stereo, 19,97 detik.
- `audio_downsampled_naive.wav`, hasil downsampling tanpa anti-aliasing, 11.025 Hz.
- `audio_downsampled_clean.wav`, hasil resampling dengan anti-aliasing, 11.025 Hz.
- `todolist.md`, daftar rencana kerja yang dipakai sebagai acuan pengerjaan.

## Yang Sudah Dikerjakan

Notebook berisi 24 sel kode dan 18 sel markdown. Setiap sel kode diberi komentar penjelasan alur
logika, dan setiap grafik diberi sel markdown interpretasi 1 sampai 2 paragraf tepat di bawahnya.
Sembilan grafik yang dihasilkan adalah:

1. Gambar 2.1, waveform dan selubung RMS dengan penandaan hening dan vokal.
2. Gambar 3.1, spektrum FFT terkalibrasi yang membandingkan derau dengan vokal.
3. Gambar 4.1, spektrogram STFT dengan garis derau statis.
4. Gambar 4.2, bukti kuantitatif stasioneritas.
5. Gambar 4.3, trade-off resolusi n_fft 512, 2048, dan 4096.
6. Gambar 5.1, perbandingan skala linear Hz dengan skala Mel.
7. Gambar 6.1, perbandingan spektrogram skenario A dan B.
8. Gambar 6.2, spektrogram selisih dan overlay spektrum Welch.
9. Gambar 6.3, bukti aliasing pada sinyal uji.

Bagian bonus juga dikerjakan, yaitu perbandingan n_fft 512 terhadap 4096 pada Fase 4, serta
pembuktian memakai sinyal uji sinus dan chirp pada Fase 6.

Seluruh gambar ditampilkan inline dan tidak ditulis ke berkas. Pengaturannya ada pada satu
variabel di Fase 0 bernama `SIMPAN_HASIL`, yang bisa diubah menjadi `True` bila gambar perlu
disertakan sebagai berkas terpisah. Dua berkas WAV di akhir Fase 6 memang sengaja ditulis ke
disk karena termasuk luaran yang perlu disertakan.

## Hasil Analisis

Rekaman yang dianalisis berdurasi 19,97 detik dengan 880.640 sampel pada 44.100 Hz.

- Peak absolut 0,8514 atau -1,40 dBFS, dan tidak ada clipping.
- Kedua kanal berkorelasi 0,9995 sehingga sumbernya praktis mono.
- Total hening 10,04 detik atau 50,3 persen durasi, terbagi dalam 6 jeda.
- Noise floor -40,35 dBFS dan level vokal -18,91 dBFS, sehingga SNR 21,44 dB.
- Derau dominan ada di 191,78 Hz dengan level -47,35 dBFS dan prominence 58,6 dB.
- Puncak itu disertai deret harmonik berfundamental sekitar 47,95 Hz, dan merupakan harmonik keempat.
- Komponen 50 Hz hanya -69,37 dBFS, sehingga ini bukan hum listrik PLN.

Bukti kestasioneran diperoleh dari tiga pengukuran. Level bin 191 Hz hanya berubah 1,9 dB antara
saat hening dan saat berbicara, sedangkan bin pembanding di 500 Hz berubah 20,7 dB. Sebaran
temporalnya juga lebih rapat, yaitu 15,1 dB berbanding 38,0 dB pada rentang P90 dikurangi P5.
Puncaknya tetap muncul pada kurva persentil kelima dan terukur di atas ambang pada 96,5 persen
frame, padahal porsi hening hanya 50,3 persen durasi rekaman.

Pada pengujian resampling dengan M sama dengan 4, yang menurunkan 44.100 Hz menjadi 11.025 Hz
dengan Nyquist baru 5.512,5 Hz, sekitar 0,32 persen energi rekaman berada di atas batas tersebut.
Kelebihan energi skenario naive terhadap skenario berfilter hanya 2,5 dB bila dirata-ratakan ke
seluruh frame, tetapi melonjak sampai 38 dB pada momen konsonan gesek dan mencapai 42,6 dB pada
detik 6,92 ketika komponen 6.460 Hz terlipat ke 4.565 Hz.

## Kesimpulan

Derau pada rekaman ini bukan hiss broadband, melainkan derau tonal yang terkumpul di satu puncak
tajam pada 191,78 Hz, disertai deret harmonik dengan fundamental sekitar 47,95 Hz. Pola
fundamental lemah tetapi harmonik atas kuat seperti ini khas getaran mekanis seperti kipas atau
motor, dan bukan hum listrik PLN karena puncak terkuatnya tidak berada di 50 Hz. Karena sumbernya
mekanis dan bersifat tetap, derau itu stasioner dan muncul tanpa terpengaruh ada atau tidaknya
orang berbicara.

Secara praktis, derau ini paling mengganggu di pita 100-300 Hz. Di pita itu spektrum vokal hanya
13,1 dB di atas derau, jauh lebih rapat dibanding pita 300-500 Hz yang jaraknya 24,8 dB. Karena
posisinya berimpit dengan pita fundamental suara manusia, bagian suara yang tertutupi tidak bisa
dipulihkan dengan menaikkan volume. Penanganan yang tepat adalah penyaringan notch pada 191 Hz
beserta harmoniknya, atau menyingkirkan sumber getarannya.

Pada bagian aliasing, naive decimation `y[::4]` terbukti menimbulkan kerusakan yang tidak bisa
diperbaiki, karena komponen di atas 5.512,5 Hz terlipat ke pita bawah dan tidak bisa dipisahkan
lagi dari komponen asli yang menempati frekuensi yang sama. Sebaliknya `resample_poly` aman
karena meredam komponen di atas cutoff sebelum sampel dibuang. Pembuktiannya terukur, yaitu
sinus uji 8 kHz muncul di 3.025 Hz pada hasil naive lalu tertekan 63,92 dB pada hasil berfilter,
sedangkan chirp 0,5 sampai 12 kHz terlihat melipat membentuk huruf V.

Perlu ditegaskan bahwa derau statis dan aliasing adalah dua persoalan berbeda. Derau statis
diselesaikan di ranah penyaringan frekuensi dan masih bisa dikurangi, sedangkan aliasing
diselesaikan di ranah urutan pengolahan sinyal dan bersifat ireversibel.

Catatan soal metode: rekaman asli tidak pernah diubah atau ditimpa, dan tidak ada audio hasil
yang diekspor. Satu-satunya operasi pemfilteran di notebook ini adalah `resample_poly` pada
Fase 6 skenario B, dan itu memang objek yang sedang dibuktikan karena downsampling yang benar
secara matematis tidak mungkin dilakukan tanpa membuang komponen di atas Nyquist lebih dulu.
Seluruh Fase 1 sampai 5 murni pengukuran tanpa pemfilteran apa pun.

## Cara Menjalankan

1. Buka `tugas_audio_noise_statis.ipynb` memakai Jupyter atau VS Code.
2. Pilih kernel dari environment `env-multimedia-123140205` di folder induk.
3. Pastikan working directory berada di folder ini, karena path berkas audio bersifat relatif.
4. Jalankan Run All. Seluruh grafik akan muncul inline dan dua berkas WAV akan ditulis ulang.

Sebelum dikumpulkan, isi dua placeholder di sel header, yaitu nama dosen pengampu serta
perangkat dan lokasi perekaman.
