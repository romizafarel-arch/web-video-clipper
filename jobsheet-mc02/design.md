---
version: alpha
name: Studio Konten Produk - Lembar Kontak
description: Antarmuka gelap bergaya lembar kontak film untuk aplikasi tiga tahap (foto produk, foto model, ide konten). Palet dan font mengikuti Reef Clipper Studio.
colors:
  primary: "#8B5CF6"
  on-primary: "#FFFFFF"
  secondary: "#22D3EE"
  on-secondary: "#0A0A0F"
  tertiary: "#F472B6"
  background: "#0A0A0F"
  foreground: "#F8FAFC"
  card: "rgba(21, 21, 32, 0.65)"
  popover: "#151520"
  muted: "#1E1E2D"
  muted-foreground: "#94A3B8"
  border: "rgba(255, 255, 255, 0.08)"
  border-strong: "rgba(255, 255, 255, 0.16)"
  input: "#3F3F46"
  ring: "#8B5CF6"
  success: "#34D399"
  warning: "#FBBF24"
  destructive: "#F87171"
typography:
  display:
    fontFamily: Sora
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.02em
  heading:
    fontFamily: Sora
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: Work Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Work Sans
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: Work Sans
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
  mono-label:
    fontFamily: Space Mono
    fontSize: 11px
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: 0.12em
  mono-data:
    fontFamily: Space Mono
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.3
rounded:
  sm: 6px
  md: 12px
  lg: 20px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  section: 48px
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  surface-enter:
    duration: 400ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 16px
  button-primary-hover:
    backgroundColor: "#7C3AED"
  button-secondary:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 16px
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.muted-foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 12px
  frame-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: 12px
  input-field:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 12px
  badge-estimate:
    backgroundColor: "transparent"
    textColor: "{colors.warning}"
    typography: "{typography.mono-label}"
    rounded: "{rounded.full}"
    padding: 6px
  tab-stage:
    backgroundColor: "transparent"
    textColor: "{colors.muted-foreground}"
    typography: "{typography.mono-label}"
    height: 44px
    padding: 12px
  tab-stage-active:
    textColor: "{colors.foreground}"
---

# Studio Konten Produk

## Overview

Bayangkan sebuah ruang penyuntingan yang gelap di malam hari, dengan lembar kontak film terbentang di meja. Setiap foto produk yang dihasilkan adalah satu bingkai bernomor di lembar itu. Pengguna memeriksa, memilih, mengulang, lalu mengunduh bingkai terbaik.

Suasananya tenang dan presisi, seperti program festival film: banyak ruang kosong, garis tipis, dan hanya satu suara tipografi per peran. Foto produk adalah sumber warna utama. Antarmuka sendiri tetap gelap dan monokrom, dengan aksen violet hanya untuk hal yang sedang dipilih atau aksi utama.

Pengguna adalah pelaku usaha kecil dan peserta pelatihan yang bekerja di laptop. Bahasa antarmuka Indonesia yang lugas. Tampilan ini mengatur gaya visual saja. Fungsi, aturan hemat kredit, dan aturan etika tetap mengikuti prompt aplikasi.

## Colors

Palet ini sama dengan Reef Clipper Studio dan tidak boleh diubah atau ditambah.

- **Background (#0A0A0F):** latar seluruh halaman. Tidak ada bagian terang.
- **Card (rgba(21,21,32,0.65)) dan Popover (#151520):** permukaan panel, bingkai foto, dan dialog.
- **Muted (#1E1E2D):** jalur, chip, dan placeholder gambar.
- **Foreground (#F8FAFC) dan Muted foreground (#94A3B8):** teks utama dan teks pendukung.
- **Primary violet (#8B5CF6):** tombol aksi utama, bingkai terpilih, fokus. Hover memakai #7C3AED.
- **Secondary cyan (#22D3EE):** nomor bingkai, kode waktu, dan penanda teknis kecil.
- **Tertiary pink (#F472B6):** hanya untuk ujung gradien progres.
- **Success, Warning, Destructive (#34D399, #FBBF24, #F87171):** status selesai, peringatan kredit atau perkiraan AI, dan error.
- **Gradien cyan ke pink:** hanya untuk bilah progres pembuatan gambar. Satu elemen gradien per layar.
- **Cahaya violet (rgba(139,92,246,0.25), blur 100px):** satu bulatan lembut di belakang judul halaman. Tidak dipakai di tempat lain.
- **Batas:** garis 1px rgba(255,255,255,0.08), naik ke 0.16 saat hover.

## Typography

Tiga keluarga font saja: **Sora** untuk judul dan angka besar, **Work Sans** untuk label dan teks, **Space Mono** untuk semua data teknis.

- Judul halaman Sora 28px semibold, huruf kecil kalimat (sentence case), jarak huruf rapat.
- Judul bagian Sora 18px semibold.
- Label kontrol Work Sans 13px medium. Teks isi Work Sans 14px regular.
- Space Mono 11px huruf kapital dengan jarak lebar untuk label bingkai (`BINGKAI 01 · DEPAN`), nomor tahap (`[01]`), dan ukuran produk (`12 × 8 × 20 CM`).
- Space Mono 13px untuk kode waktu pada tabel scene (`00:00–00:07`) dan hitungan (`2 GAMBAR / KLIK`).
- Sediakan cadangan `system-ui` bila font Google tidak termuat.

## Layout

Wadah maksimal 1200px di tengah, padding samping 24px (16px di ponsel). Skala jarak 4 / 8 / 16 / 24 / 32 / 48px.

- **Kepala halaman:** nama aplikasi di kiri, label mono `STUDIO · 3 TAHAP` di atasnya.
- **Penahap:** tiga tab berurutan `[01] FOTO PRODUK`, `[02] FOTO MODEL`, `[03] IDE KONTEN` dalam satu baris dengan garis bawah tipis. Tab aktif punya batang violet 2px.
- **Desktop:** dua kolom. Kiri (sekitar 40%) berisi formulir input. Kanan (sekitar 60%) berisi lembar kontak hasil, berupa grid 2 kolom bingkai.
- **Ponsel:** satu kolom berurutan: input, tombol utama, lalu hasil. Tanpa gulir horizontal pada lebar 390px dan 320px. Tinggi layar memakai `min-h-dvh`.
- **Tahap 3:** tiga kartu ide berdampingan di desktop dan bertumpuk di ponsel. Paket produksi tampil sebagai tabel di bawahnya.

## Elevation & Depth

Kedalaman datang dari lapisan warna dan garis tipis, bukan bayangan. Urutan dari bawah: background, card, popover. Tanpa bayangan jatuh (drop shadow) dan tanpa efek kaca berlebihan. Blur latar kartu paling besar 8px. Satu-satunya cahaya adalah bulatan violet di belakang judul.

## Shapes

Sudut membulat sedang. Tombol dan input 12px, bingkai foto dan kartu 20px, lencana dan chip berbentuk pil. Jangan mencampur sudut tajam dan bulat dalam satu tampilan.

## Motion & Micro-interaction

Semua transisi memakai kurva `cubic-bezier(0.16, 1, 0.3, 1)`. Perubahan status pada tombol dan bingkai 150ms. Bingkai hasil muncul satu per satu dengan geser naik 12px sambil memudar dalam 400ms, jeda 80ms antarbingkai. Bilah progres terisi mengikuti proses nyata, bukan animasi palsu. Tidak ada animasi yang berulang tanpa henti. Hormati `prefers-reduced-motion` dengan hanya memakai fade.

## Voice & Content Strategy

- **Nada:** tenang, jujur, dan jelas. Tanpa tanda seru dan tanpa kata promosi yang berlebihan.
- **Huruf:** sentence case untuk judul, tombol, dan label. Huruf kapital hanya untuk label Space Mono.
- **Tombol:** kata kerja yang menyebut hasilnya. Pakai persis nama dari prompt aplikasi: Buat Foto, Ulangi, Pilih, Unduh, Unduh Semua yang Dipilih, Lanjut ke Foto Model, Lanjut ke Ide Konten, Salin, Salin Semua Paket.
- **Peringatan kredit:** tampil sebelum proses yang memakai kuota, dengan kalimat singkat yang menyebut jumlah gambar yang akan dibuat.
- **Keadaan kosong:** satu kalimat tentang apa yang akan muncul di sini dan satu langkah berikutnya. Tanpa ilustrasi robot.
- **Error:** sebut apa yang gagal dan satu langkah perbaikan.
- **Ukuran dan angka:** pisahkan angka dan satuan dengan spasi (`20 cm`), kode waktu `mm:ss`.
- **Penutup caption:** teks caption selalu berakhir dengan "Konten ini dibuat dengan bantuan AI."

## Components

- **Tombol utama:** isi violet, teks putih, tinggi 44px. Hanya satu per tahap. Hover menjadi #7C3AED. Fokus memakai cincin violet 2px.
- **Tombol sekunder:** latar card, garis 1px, teks foreground. **Tombol ghost:** tanpa garis, teks muted, dipakai untuk Ulangi.
- **Kolom input dan unggah:** latar background, garis #3F3F46, fokus garis violet dengan cincin 2px. Area unggah berupa kotak garis putus-putus berisi label mono `UNGGAH FOTO ASLI`.
- **Bingkai kontak (kartu hasil):** gambar di atas, label mono kecil `BINGKAI 01 · DEPAN` dengan warna cyan di kiri atas gambar. Baris bawah berisi Ulangi, kotak centang Pilih, dan Unduh. Keadaan terpilih memakai garis violet 2px dan label mono `TERPILIH`. Keadaan memuat menampilkan bilah gradien dan teks mono `MEMBUAT 1/2`. Keadaan error memakai garis destructive dan satu kalimat perbaikan.
- **Lencana perkiraan:** pil dengan garis warning dan teks mono `DIPERKIRAKAN AI · PERIKSA KESESUAIAN`. Tampil pada sisi produk yang tidak ada di foto asli.
- **Pembanding foto asli:** bila foto asli ditampilkan di samping hasil, beri label mono `ASLI` dan `HASIL` dan ukuran sama agar mudah diperiksa.
- **Penghitung hemat kredit:** chip mono `2 GAMBAR / KLIK` di dekat tombol Buat Foto.
- **Kartu ide (Tahap 3):** judul `IDE A`, `IDE B`, `IDE C` dalam mono. Isi hook, isi konten, CTA, caption, narasi, efek suara, hashtag, dan konsep thumbnail dipisahkan garis tipis, tiap bagian punya tombol Salin.
- **Tabel paket produksi:** judul kolom mono, durasi dan kode waktu mono, baris dipisahkan garis 1px. Prompt video tampil dalam kotak kode berlatar background dengan font mono.
- **Kartu klip video (tool video):** bingkai 9:16 bersudut 20px, label mono cyan `KLIP 01 · SCENE 1` di kiri atas. Di bawahnya tombol putar, Ulangi (ghost), dan Unduh (sekunder). Keadaan memuat memakai bilah gradien dan teks mono `MEMBUAT KLIP 1/2`.
- **Kartu thumbnail:** bingkai 9:16 dengan label mono `THUMBNAIL`, tombol Ulangi dan Unduh yang sama.
- **Peringatan kredit:** kotak bergaris warning dengan label mono `HEMAT KREDIT`, tampil sebelum proses yang memakai kredit.
- **Daftar susun:** klip berurutan dalam baris bernomor `[01]`, `[02]`. Durasi potong memakai mono (`00:07`). Teks overlay dan naskah voice over masing-masing punya tombol Salin.

## Do's and Don'ts

- Jaga seluruh halaman tetap gelap. Biarkan foto produk membawa warna.
- Pakai Space Mono untuk setiap angka, ukuran, dan kode waktu.
- Pakai violet hanya untuk aksi utama, pilihan aktif, dan fokus.
- Jaga kontras teks minimal 4,5:1 dan target sentuh minimal 44px.
- Jangan menambah warna, font, atau gradien di luar daftar ini.
- Jangan memakai bagian terang, bayangan jatuh, garis lebih dari 1px (kecuali batang aktif dan bingkai terpilih 2px), atau emoji dekoratif.
- Jangan menampilkan animasi atau status palsu yang tidak mewakili proses nyata.
- Jangan mengubah tampilan foto produk (filter, warna, atau potongan) di dalam antarmuka. Foto selalu ditampilkan apa adanya.
