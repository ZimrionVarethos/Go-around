# ☕ Panduan Scraping & Sinkronisasi Data Kafe Go-around (Kota Bogor)

Dokumentasi ini menjelaskan arsitektur data **Go-around**, alur sinkronisasi data *offline* (cadangan lokal) dan *online* (pembaruan terkini secara berkala), serta metodologi scraping untuk 6 kecamatan Kota Bogor.

---

## 🗺️ 1. Struktur Wilayah & Dataset

Seluruh data kafe dalam proyek Go-around berfokus pada **6 Kecamatan Administratif Kota Bogor**:
1. **Bogor Tengah** (Pusat kota, kawasan Sempur, Pabaton, Suryakencana, Babakan)
2. **Bogor Timur** (Pajajaran, Baranangsiang, Sukasari, Katulampa)
3. **Bogor Utara** (Pandu Raya / Achmad Adnawijaya, Bangbarung, Bantarjati, Kedunghalang)
4. **Bogor Barat** (Dramaga boundary, Cilendek, Menteng, Sindangbarang)
5. **Tanah Sareal** (Sholeh Iskandar, Kebon Pedes, Kayumanis)
6. **Bogor Selatan** (Batutulis, Cipaku, Bondongan, Ranggamekar)

### Berkas Data Utama:
- **`data/cafes_kota_bogor_all.csv`**: Dataset master berisi **2.934 kafe/kedai kopi** di Kota Bogor dengan 60 atribut spasial, operasional, fasilitas, dan hasil *NLP review mining*.
- **`frontend/public/data/cafes-offline.json`**: Dataset teroptimasi JSON untuk frontend Next.js agar web dapat memuat data seketika (*zero-latency*) dan tahan luring (*offline resilient*).

---

## ⚙️ 2. Script Sinkronisasi Offline (`scripts/import-cafes-csv.js`)

Script ini bertugas membaca CSV lokal, memvalidasi koordinat, menghitung *nugas score*, menghasilkan JSON luring untuk frontend, dan dapat langsung mengunggah data ke Supabase.

### Cara Penggunaan:

1. **Menghasilkan Data Luring Frontend (`cafes-offline.json`)**:
   ```bash
   node scripts/import-cafes-csv.js --generate-offline-json
   ```

2. **Mengunggah & Sinkronisasi ke Database Supabase**:
   ```bash
   node scripts/import-cafes-csv.js --sync-supabase
   ```

3. **Uji Coba dengan Batasan Jumlah (Limit)**:
   ```bash
   node scripts/import-cafes-csv.js --sync-supabase --limit 50
   ```

---

## 🌐 3. Script Scraping Online & Sinkronisasi Kebaruan (`scripts/scrape-and-sync-cafes.js`)

Script ini memindai kafe-kafe baru yang baru buka di Kota Bogor menggunakan **OpenStreetMap Overpass API** (gratis tanpa kuota berbayar) dan dapat diperkaya dengan **Google Places API**.

### Cara Penggunaan:

1. **Mode Simulasi (Dry Run - Tanpa Menulis ke DB)**:
   ```bash
   node scripts/scrape-and-sync-cafes.js --dry-run
   ```
   *Script akan menampilkan jumlah kafe aktif, kafe yang sudah tercatat, dan daftar kafe baru yang ditemukan.*

2. **Sinkronisasi Otomatis ke Supabase**:
   ```bash
   node scripts/scrape-and-sync-cafes.js --sync-supabase
   ```

---

## 🧠 4. Metodologi & Algoritma Penilaian (Scoring Engine)

### A. Rumus `nugas_score` (Skala 0 - 100):
$$Score = 70 + \min(15, (Rating - 4.0) \times 20) + \min(10, Mentions_{wfc} \times 2.5) + Bonus_{24h} + Bonus_{outdoor}$$
- **Bobot Utama**:
  - Google Rating (basis 4.0 - 5.0)
  - Jumlah ulasan kata kunci nugas (`study_friendly_mentions`: *wfc, nugas, skripsi, laptop, colokan*)
  - Buka 24 jam (+5 poin)
  - Area luar ruangan (+2 poin)

### B. Indikator Wi-Fi & Fasilitas:
- **Kencang / Fast (`>= 50 Mbps`)**: Tag `WFC`, `WiFi Kencang`.
- **Lumayan / Medium (`25 - 49 Mbps`)**: Tag `Nugas Pewe`.
- **Colokan (`plug_availability`)**: `abundant` untuk kafe dengan skor nugas $\ge 85$.

---

## 🔄 5. Otomasi Terjadwal (GitHub Actions / Cron)

Untuk menjaga data selalu mutakhir setiap minggu secara otomatis, tambahkan GitHub Action di `.github/workflows/sync-cafes.yml`:
```yaml
name: Weekly Cafe Scraping & Sync
on:
  schedule:
    - cron: '0 2 * * 1' # Setiap Senin pukul 02:00 WIB
  workflow_dispatch:

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm install
      - run: node scripts/scrape-and-sync-cafes.js --sync-supabase
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_ANON_KEY: ${{ secrets.SUPABASE_ANON_KEY }}
```
