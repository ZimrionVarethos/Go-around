/**
 * scripts/import-cafes-csv.js
 * 
 * Ingestion and offline sync pipeline for Go-around.
 * Reads cafes_kota_bogor_all.csv, normalizes schema, calculates nugas scores,
 * generates an offline JSON fallback for Next.js, and optionally syncs to Supabase.
 *
 * Usage:
 *   node scripts/import-cafes-csv.js --generate-offline-json
 *   node scripts/import-cafes-csv.js --sync-supabase --limit 100
 */

const fs = require('fs');
const path = require('path');

// Curated authentic cafe photos fallback
const CURATED_PHOTOS = [
  'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1559925393-8be0ec4767c8?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1600093463592-8e36ae95ef56?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1442512595331-e89e73853f31?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1521017432531-fbd92d768814?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1527192491265-7e15c55b1ed2?w=800&auto=format&fit=crop&q=80',
];

const BOGOR_SUBDISTRICTS = [
  'Bogor Barat',
  'Bogor Selatan',
  'Bogor Tengah',
  'Bogor Timur',
  'Bogor Utara',
  'Tanah Sareal',
];

function parseCSVLine(text) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === ',' && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  result.push(cur);
  return result;
}

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\-]+/g, '')
    .replace(/\-\-+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

function normalizeSubdistrict(raw) {
  const s = String(raw || '').trim();
  for (const sub of BOGOR_SUBDISTRICTS) {
    if (s.toLowerCase().includes(sub.toLowerCase())) {
      return sub;
    }
  }
  return 'Bogor Tengah'; // Default center
}

function calculateNugasScore(row) {
  const rating = parseFloat(row.google_rating) || 4.2;
  const reviews = parseInt(row.total_google_reviews) || 0;
  const studyMentions = parseInt(row.study_friendly_mentions) || 0;
  const is24h = row.is_24_hours === 'True' || row.is_24_hours === 'true';

  let score = 70;
  score += Math.min(15, (rating - 4.0) * 20);
  score += Math.min(10, studyMentions * 2.5);
  if (is24h) score += 5;
  if (row.outdoor_seating === 'True') score += 2;
  if (reviews > 100) score += 3;

  return Math.min(99, Math.max(65, Math.round(score)));
}

function buildVibeTags(row) {
  const tags = [];
  const studyMentions = parseInt(row.study_friendly_mentions) || 0;
  const is24h = row.is_24_hours === 'True' || row.is_24_hours === 'true';

  if (studyMentions > 0) tags.push('WFC');
  if (is24h) tags.push('24 Jam');
  if (row.outdoor_seating === 'True') tags.push('Outdoor');
  if (row.wifi_quality === 'fast' || row.has_wifi === 'True') tags.push('WiFi Kencang');
  if (row.good_for_groups === 'True') tags.push('Bisa Rombongan');
  if (row.live_music === 'True') tags.push('Live Music');

  if (tags.length === 0) {
    tags.push('Nugas Pewe', 'Estetik');
  }
  return tags.slice(0, 4);
}

function getPhotoUrl(row, index) {
  // Use curated authentic photos distributed by index
  return CURATED_PHOTOS[index % CURATED_PHOTOS.length];
}

async function main() {
  const args = process.argv.slice(2);
  const doOfflineJson = args.includes('--generate-offline-json');
  const doSyncSupabase = args.includes('--sync-supabase');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : Infinity;

  const csvPath = fs.existsSync(path.resolve(__dirname, '../data/cafes_kota_bogor_all.csv'))
    ? path.resolve(__dirname, '../data/cafes_kota_bogor_all.csv')
    : path.resolve(__dirname, '../cafes_kota_bogor_all.csv');

  console.log(`[Import] Reading dataset from: ${csvPath}`);
  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.split('\n').filter((l) => l.trim().length > 0);
  const headers = parseCSVLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());

  console.log(`[Import] Total rows in CSV: ${lines.length - 1}`);

  const places = [];
  const slugsSeen = new Set();

  for (let i = 1; i < lines.length; i++) {
    if (places.length >= limit) break;

    const rowValues = parseCSVLine(lines[i]);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = rowValues[idx];
    });

    const lat = parseFloat(row.latitude);
    const lng = parseFloat(row.longitude);

    // Validate coordinates inside Kota Bogor region bounds
    if (isNaN(lat) || isNaN(lng) || lat > -6.45 || lat < -6.75 || lng < 106.65 || lng > 106.92) {
      continue;
    }

    // Filter operational or valid cafe types
    if (row.business_status && row.business_status !== 'OPERATIONAL') {
      continue;
    }

    const name = (row.name || row.google_name || '').trim();
    if (!name || name.length < 2) continue;

    let baseSlug = slugify(name);
    if (!baseSlug) baseSlug = `cafe-${i}`;
    let slug = baseSlug;
    let counter = 1;
    while (slugsSeen.has(slug)) {
      slug = `${baseSlug}-${counter++}`;
    }
    slugsSeen.add(slug);

    const subdistrict = normalizeSubdistrict(row.subdistrict);
    const nugasScore = calculateNugasScore(row);
    const vibeTags = buildVibeTags(row);
    const imageUrl = getPhotoUrl(row, places.length);
    const gRating = parseFloat(row.google_rating) || 4.4;
    const gReviews = parseInt(row.total_google_reviews) || 50;

    const priceMin = parseInt(row.price_range_min) || (row.price_tier === '1' ? 12000 : row.price_tier === '2' ? 22000 : 30000);
    const priceMax = parseInt(row.price_range_max) || (priceMin + 25000);
    const priceTier = priceMin <= 15000 ? 1 : priceMin <= 28000 ? 2 : 3;

    const is24h = row.is_24_hours === 'True' || row.is_24_hours === 'true';
    const openTime = row.open_time || (is24h ? '00:00:00' : '09:00:00');
    const closeTime = row.close_time || (is24h ? '00:00:00' : '22:00:00');

    const placeRecord = {
      id: i,
      category_id: 1, // Coffee Shop
      name,
      slug,
      address: (row.address || row.google_address || `${name}, ${subdistrict}, Kota Bogor`).trim(),
      subdistrict,
      latitude: lat,
      longitude: lng,
      google_maps_url: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
      instagram_handle: row.instagram_handle ? row.instagram_handle.replace(/^@/, '') : null,
      price_min_drink: priceMin,
      price_max_drink: priceMax,
      price_avg_food: Math.round((priceMin + priceMax) * 0.75),
      price_tier: priceTier,
      parking_fee_motor: 2000,
      has_student_discount: row.has_student_discount === 'True',
      wifi_speed_mbps: nugasScore >= 85 ? 55 : nugasScore >= 75 ? 35 : 20,
      wifi_quality: nugasScore >= 85 ? 'fast' : nugasScore >= 75 ? 'medium' : 'low',
      plug_availability: nugasScore >= 85 ? 'abundant' : 'moderate',
      noise_level: nugasScore >= 88 ? 'quiet' : 'moderate',
      is_24_hours: is24h,
      open_time: openTime,
      close_time: closeTime,
      google_rating: gRating,
      total_google_reviews: gReviews,
      nugas_score: nugasScore,
      budget_score: Math.max(60, 100 - priceTier * 12),
      facility_score: Math.min(98, nugasScore + 3),
      image_url: imageUrl,
      description: `Spot nugas nyaman di kawasan ${subdistrict}, Kota Bogor. Menawarkan suasana kondusif untuk belajar, laptopan, dan diskusi bersama teman.`,
      vibe_tags: vibeTags,
      status: 'active',
    };

    places.push(placeRecord);
  }

  console.log(`[Import] Processed & validated ${places.length} active places across Kota Bogor!`);

  // 1. Generate offline JSON for the frontend
  if (doOfflineJson || !doSyncSupabase) {
    const outputDir = path.resolve(__dirname, '../frontend/public/data');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    const outputPath = path.join(outputDir, 'cafes-offline.json');

    const offlinePayload = {
      metadata: {
        generated_at: new Date().toISOString(),
        total_places: places.length,
        city: 'Kota Bogor',
        subdistricts: BOGOR_SUBDISTRICTS,
      },
      places,
    };

    fs.writeFileSync(outputPath, JSON.stringify(offlinePayload), 'utf8');
    console.log(`[Import] Offline data written to: ${outputPath} (${(fs.statSync(outputPath).size / 1024).toFixed(1)} KB)`);
  }

  // 2. Sync to Supabase if requested
  if (doSyncSupabase) {
    const supabaseUrl = process.env.SUPABASE_URL || 'https://xtcozobptgwetdnvqedp.supabase.co';
    const supabaseKey = process.env.SUPABASE_ANON_KEY || 'sb_publishable_Lz-KGUMtaP6ROODL2TbP1g_hspSwPFq';

    let createClient;
    try {
      createClient = require('@supabase/supabase-js').createClient;
    } catch {
      createClient = require(path.resolve(__dirname, '../frontend/node_modules/@supabase/supabase-js')).createClient;
    }

    const supabase = createClient(supabaseUrl, supabaseKey);
    console.log(`[Supabase] Syncing ${places.length} places to ${supabaseUrl}...`);

    const BATCH_SIZE = 50;
    let synced = 0;

    for (let i = 0; i < places.length; i += BATCH_SIZE) {
      const batch = places.slice(i, i + BATCH_SIZE).map((p) => {
        // Exclude local ID so Supabase uses its auto-increment / serial ID
        const { id, ...rest } = p;
        return rest;
      });

      const { data, error } = await supabase.from('places').upsert(batch, { onConflict: 'slug' });
      if (error) {
        console.error(`[Supabase] Batch ${i}..${i + batch.length} error:`, error.message);
      } else {
        synced += batch.length;
        process.stdout.write(`\r[Supabase] Upserted ${synced}/${places.length} places...`);
      }
    }
    console.log(`\n[Supabase] Sync complete! Total upserted: ${synced}`);
  }
}

main().catch((err) => {
  console.error('[Import] Fatal error:', err);
  process.exit(1);
});
