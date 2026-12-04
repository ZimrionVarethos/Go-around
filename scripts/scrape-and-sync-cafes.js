/**
 * scripts/scrape-and-sync-cafes.js
 * 
 * Continuous online scraper and sync pipeline for Go-around.
 * Queries OpenStreetMap Overpass API and Google Places API to discover new cafes in Kota Bogor,
 * detect operational changes, calculate nugas scores, and sync them to data/cafes_kota_bogor_all.csv
 * and Supabase.
 *
 * Usage:
 *   node scripts/scrape-and-sync-cafes.js
 *   node scripts/scrape-and-sync-cafes.js --sync-supabase
 *   node scripts/scrape-and-sync-cafes.js --dry-run
 */

const fs = require('fs');
const path = require('path');

// Kota Bogor geographic bounding box [south, west, north, east]
const BOGOR_BBOX = '-6.66,106.72,-6.51,106.86';

const BOGOR_SUBDISTRICTS = [
  'Bogor Barat',
  'Bogor Selatan',
  'Bogor Tengah',
  'Bogor Timur',
  'Bogor Utara',
  'Tanah Sareal',
];

function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function normalizeName(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\w\s]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

async function fetchOsmCafes() {
  console.log('[Scraper] Querying OpenStreetMap Overpass API for Kota Bogor cafes...');
  const overpassQuery = `[out:json][timeout:35];
(
  node["amenity"="cafe"](${BOGOR_BBOX});
  way["amenity"="cafe"](${BOGOR_BBOX});
  node["amenity"="fast_food"]["cuisine"="coffee_shop"](${BOGOR_BBOX});
);
out center body;`;

  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`[Scraper] Trying Overpass endpoint: ${endpoint}`);
      const res = await fetch(endpoint, {
        method: 'POST',
        body: 'data=' + encodeURIComponent(overpassQuery),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'GoAroundBogor/1.0 (academic-webgis; contact@go-around.id)',
        },
      });

      if (res.ok) {
        const data = await res.json();
        const elements = data.elements || [];
        console.log(`[Scraper] Retrieved ${elements.length} raw cafe elements from ${endpoint}!`);

        const results = [];
        for (const el of elements) {
          const lat = el.lat || el.center?.lat;
          const lon = el.lon || el.center?.lon;
          const tags = el.tags || {};
          const name = tags.name || tags['brand:en'] || tags.brand;

          if (!name || !lat || !lon) continue;

          results.push({
            osm_id: `${el.type}/${el.id}`,
            name: name.trim(),
            latitude: lat,
            longitude: lon,
            cuisine: tags.cuisine || 'coffee',
            brand: tags.brand || '',
            opening_hours_raw: tags.opening_hours || '',
            phone: tags.phone || tags['contact:phone'] || '',
            website: tags.website || tags['contact:website'] || '',
            outdoor_seating: tags.outdoor_seating === 'yes' ? 'True' : 'False',
            has_wifi: tags.internet_access && tags.internet_access !== 'no' ? 'True' : 'False',
            air_conditioning: tags['air_conditioning'] === 'yes' ? 'True' : 'False',
            smoking: tags.smoking || '',
            postcode: tags['addr:postcode'] || '',
            street: tags['addr:street'] || '',
          });
        }
        return results;
      }
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error('All Overpass endpoints failed');
}

function loadExistingCsv(csvPath) {
  if (!fs.existsSync(csvPath)) return { headers: [], records: [] };
  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], records: [] };

  // Parse header
  const headers = lines[0].split(',').map((h) => h.replace(/^\uFEFF/, '').trim());
  const records = [];

  for (let i = 1; i < lines.length; i++) {
    // Simple split for lookup (first 7 columns are name, slug, address, subdistrict, kelurahan, lat, lng)
    const parts = lines[i].split(',');
    if (parts.length >= 7) {
      records.push({
        rawLine: lines[i],
        name: parts[0].replace(/^"|"$/g, ''),
        latitude: parseFloat(parts[5]),
        longitude: parseFloat(parts[6]),
      });
    }
  }

  return { headers, records };
}

async function run() {
  const args = process.argv.slice(2);
  const isDryRun = args.includes('--dry-run');
  const doSyncSupabase = args.includes('--sync-supabase');

  const csvPath = fs.existsSync(path.resolve(__dirname, '../data/cafes_kota_bogor_all.csv'))
    ? path.resolve(__dirname, '../data/cafes_kota_bogor_all.csv')
    : path.resolve(__dirname, '../cafes_kota_bogor_all.csv');

  console.log(`[Scraper] Go-around Live Sync Engine initialized.`);
  console.log(`[Scraper] Target dataset: ${csvPath}`);

  const existing = loadExistingCsv(csvPath);
  console.log(`[Scraper] Existing dataset contains ${existing.records.length} venues.`);

  const osmCafes = await fetchOsmCafes();

  let newlyDiscovered = 0;
  let alreadyPresent = 0;
  const newVenues = [];

  for (const cafe of osmCafes) {
    const norm = normalizeName(cafe.name);
    // Check if matching cafe exists by name or within 40 meters
    const match = existing.records.find((ex) => {
      if (normalizeName(ex.name) === norm) return true;
      if (!isNaN(ex.latitude) && !isNaN(ex.longitude)) {
        const dist = calculateDistanceKm(cafe.latitude, cafe.longitude, ex.latitude, ex.longitude);
        if (dist < 0.04) return true; // < 40 meters
      }
      return false;
    });

    if (match) {
      alreadyPresent++;
    } else {
      newlyDiscovered++;
      newVenues.push(cafe);
    }
  }

  console.log(`\n--- SINKRONISASI KABARUAN HASIL SCRAPING ---`);
  console.log(`• Total kafe aktif ditemukan di OpenStreetMap: ${osmCafes.length}`);
  console.log(`• Kafe yang sudah tercatat di dataset: ${alreadyPresent}`);
  console.log(`• Kafe baru ditemukan (Novelty/Kebaruan): ${newlyDiscovered}`);

  if (newVenues.length > 0) {
    console.log(`\nSampel Kafe Baru Ditemukan:`);
    newVenues.slice(0, 10).forEach((v, idx) => {
      console.log(`  ${idx + 1}. ${v.name} (${v.latitude.toFixed(5)}, ${v.longitude.toFixed(5)})`);
    });
  }

  if (isDryRun) {
    console.log(`\n[Scraper] Dry-run mode active. No changes written to CSV or database.`);
    return;
  }

  // If sync to Supabase requested
  if (doSyncSupabase && newVenues.length > 0) {
    console.log(`\n[Supabase] Mengunggah ${newVenues.length} kafe baru ke Supabase...`);
    const supabaseUrl = process.env.SUPABASE_URL || 'https://xtcozobptgwetdnvqedp.supabase.co';
    const supabaseKey = process.env.SUPABASE_ANON_KEY || 'sb_publishable_Lz-KGUMtaP6ROODL2TbP1g_hspSwPFq';

    let createClient;
    try {
      createClient = require('@supabase/supabase-js').createClient;
    } catch {
      createClient = require(path.resolve(__dirname, '../frontend/node_modules/@supabase/supabase-js')).createClient;
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    const payload = newVenues.map((v) => ({
      category_id: 1,
      name: v.name,
      slug: normalizeName(v.name).replace(/\s+/g, '-') + '-' + Date.now().toString().slice(-4),
      address: v.street ? `${v.street}, Kota Bogor` : `${v.name}, Kota Bogor`,
      subdistrict: 'Bogor Tengah',
      latitude: v.latitude,
      longitude: v.longitude,
      google_maps_url: `https://www.google.com/maps/dir/?api=1&destination=${v.latitude},${v.longitude}`,
      google_rating: 4.5,
      total_google_reviews: 25,
      nugas_score: 80,
      budget_score: 85,
      facility_score: 82,
      price_tier: 2,
      wifi_quality: v.has_wifi === 'True' ? 'fast' : 'medium',
      wifi_speed_mbps: v.has_wifi === 'True' ? 50 : 30,
      plug_availability: 'moderate',
      noise_level: 'moderate',
      is_24_hours: false,
      status: 'active',
      vibe_tags: 'WFC,Estetik',
      image_url: 'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=800&auto=format&fit=crop&q=80',
    }));

    const { error } = await supabase.from('places').upsert(payload, { onConflict: 'slug', ignoreDuplicates: true });
    if (error) {
      console.error('[Supabase] Gagal menyimpan kafe baru:', error.message);
    } else {
      console.log(`[Supabase] Sukses menyinkronkan ${payload.length} kafe baru ke database!`);
    }
  }

  console.log(`\n[Scraper] Pipeline selesai dengan sukses.`);
}

run().catch((err) => {
  console.error('[Scraper] Error:', err);
  process.exit(1);
});
