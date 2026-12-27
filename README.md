# Pantau Pengadaan

Aplikasi monitoring proyek pengadaan jasa dan pembelian alat. Setiap proyek dipantau dari dua sisi: status pekerjaan dan status pembayaran, lengkap dengan dokumentasi foto.

## Akses online

- Versi komputer: [https://xcros00.github.io/pantau-pengadaan/?desktop=1](https://xcros00.github.io/pantau-pengadaan/?desktop=1)
- Versi HP: [https://xcros00.github.io/pantau-pengadaan/hp/](https://xcros00.github.io/pantau-pengadaan/hp/)
- API: `https://ubzscfqwqdoeuvudhjze.supabase.co/functions/v1/api`

Ponsel otomatis diarahkan ke versi HP saat membuka alamat utama. Data, sesi, foto, dan dokumen disimpan di Supabase.

## Menjalankan secara lokal

```bash
python server.py
```

Buka versi komputer di [http://127.0.0.1:8787/?desktop=1](http://127.0.0.1:8787/?desktop=1).

Buka versi HP di [http://127.0.0.1:8787/hp/](http://127.0.0.1:8787/hp/). Mode lokal tetap memakai basis data SQLite di komputer ini.

## Akun

Masuk dengan akun yang sudah dibuat. Superadmin mengelola pengguna, mengatur identitas PT, dan memiliki akses penuh. Bos/Pemilik memantau pekerjaan serta keuangan. Pelaksana mencatat pekerjaan, foto, dan item proyek. Akun baru ditambahkan dari menu Pengguna.

## Yang dipantau

- Instansi dan seluruh proyeknya
- Status pekerjaan: draft, kontrak, berjalan, serah terima, selesai
- Status pembayaran: belum ditagih, menunggu bayar, sebagian, lunas, jatuh tempo
- Item jasa dan daftar barang. Tambahan jasa atau pembelian barang dicatat di proyek yang sama, dan jenis proyek menyesuaikan menjadi jasa, pembelian alat, atau campuran
- Foto dokumentasi pekerjaan, barang, serah terima, dan bukti bayar, termasuk foto per item
- Dokumen kontrak, BAST, invoice, dan bukti bayar
- Invoice, pembayaran, sisa tagihan, dan peringatan
- Kode proyek dan nomor invoice dibuat otomatis, misalnya PRJ-2026-008 dan INV-2026-019
- Pantauan per instansi: pekerjaan sudah selesai atau belum, pembayaran sudah lunas atau belum
- Identitas PT diatur oleh superadmin: logo perusahaan, nama PT, nama direktur, alamat, telepon, dan email
- Logo aplikasi Pantau Pengadaan terpisah dari logo PT
- Laporan piutang dapat diunduh sebagai Excel atau PDF untuk semua instansi atau per instansi, dengan kop PT, logo, dan nama direktur, lalu dicetak

Proyek baru dapat ditandai serah terima atau selesai setelah ada minimal satu foto dokumentasi.
