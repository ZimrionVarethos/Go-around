import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import fs from 'fs';
import path from 'path';

export const runtime = 'nodejs';

let cachedOfflinePlaces: any[] | null = null;
let cachedSupabasePlaces: { data: any[]; fetchedAt: number } | null = null;
const CHAT_PLACES_CACHE_TTL_MS = 5 * 60 * 1000;
const SUPABASE_CHAT_PAGE_SIZE = 1000;

async function fetchAllPlacesForChat(): Promise<any[]> {
  if (
    cachedSupabasePlaces &&
    Date.now() - cachedSupabasePlaces.fetchedAt < CHAT_PLACES_CACHE_TTL_MS
  ) {
    return cachedSupabasePlaces.data;
  }

  const selectCols =
    'id, name, slug, address, subdistrict, latitude, longitude, wifi_speed_mbps, wifi_quality, plug_availability, noise_level, price_min_drink, price_max_drink, is_24_hours, open_time, close_time, google_rating, nugas_score';

  const first = await supabase
    .from('places')
    .select(selectCols, { count: 'exact' })
    .eq('status', 'active')
    .order('id', { ascending: true })
    .range(0, SUPABASE_CHAT_PAGE_SIZE - 1);

  if (first.error || !first.data || first.data.length === 0) {
    if (first.error) {
      console.warn(
        'Supabase places query failed, using cached offline cafes dataset:',
        first.error.message,
      );
    }
    return loadOfflinePlacesCached();
  }

  const allRows: any[] = [...first.data];
  const totalCount = first.count ?? 0;

  if (allRows.length === SUPABASE_CHAT_PAGE_SIZE && totalCount > SUPABASE_CHAT_PAGE_SIZE) {
    const pageCount = Math.ceil(totalCount / SUPABASE_CHAT_PAGE_SIZE);
    const reqs = [];
    for (let page = 1; page < pageCount; page++) {
      const from = page * SUPABASE_CHAT_PAGE_SIZE;
      reqs.push(
        supabase
          .from('places')
          .select(selectCols)
          .eq('status', 'active')
          .order('id', { ascending: true })
          .range(from, from + SUPABASE_CHAT_PAGE_SIZE - 1),
      );
    }
    const results = await Promise.all(reqs);
    for (const r of results) {
      if (!r.error && r.data) {
        allRows.push(...r.data);
      }
    }
  }

  cachedSupabasePlaces = { data: allRows, fetchedAt: Date.now() };
  return allRows;
}

function loadOfflinePlacesCached(): any[] {
  if (cachedOfflinePlaces) return cachedOfflinePlaces;
  try {
    const offlineFile = path.join(process.cwd(), 'public/data/cafes-offline.json');
    if (fs.existsSync(offlineFile)) {
      const raw = fs.readFileSync(offlineFile, 'utf8');
      const json = JSON.parse(raw);
      cachedOfflinePlaces = json.places || [];
      return cachedOfflinePlaces!;
    }
  } catch (fErr) {
    console.error('Failed reading offline cafes for chatbot:', fErr);
  }
  return [];
}

function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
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
  return Math.round(R * c * 10) / 10;
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { message, history = [], location } = body;

    if (!message || typeof message !== 'string') {
      return NextResponse.json(
        { error: 'Pesan tidak boleh kosong' },
        { status: 400 },
      );
    }

    // 1. Fetch Gemini API Key from Supabase settings table or fallback
    let apiKey: string | null = null;
    const { data: keyRecord } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'gemini_api_key')
      .maybeSingle();

    apiKey = keyRecord?.value || process.env.GEMINI_API_KEY || null;

    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            'Layanan AI belum siap: Gemini API key belum dikonfigurasi di tabel settings.',
        },
        { status: 503 },
      );
    }

    // 2. Fetch active cafes in Bogor (Supabase paginated or cached offline dataset)
    const fetchedPlaces = await fetchAllPlacesForChat();

    // 3. Rank places intelligently (nearest GPS or query relevance + nugas_score) before taking top 75
    const hasGps =
      location &&
      typeof location.latitude === 'number' &&
      typeof location.longitude === 'number';
    const msgLower = message.toLowerCase();
    const wants24h = msgLower.includes('24 jam') || msgLower.includes('begadang');
    const wantsCheap =
      msgLower.includes('hemat') ||
      msgLower.includes('murah') ||
      msgLower.includes('20rb') ||
      msgLower.includes('budget');

    const rankedPlaces = fetchedPlaces
      .map((p: any) => {
        const dist = hasGps
          ? calculateDistanceKm(
              location.latitude,
              location.longitude,
              parseFloat(p.latitude),
              parseFloat(p.longitude),
            )
          : null;

        let relevance = Number(p.nugas_score || 75);
        const sub = String(p.subdistrict || '').toLowerCase();
        const addr = String(p.address || '').toLowerCase();
        const name = String(p.name || '').toLowerCase();

        if (sub && msgLower.includes(sub)) relevance += 40;
        if (name && msgLower.includes(name)) relevance += 80;
        if (msgLower.includes('pajajaran') && addr.includes('pajajaran')) relevance += 35;
        if (msgLower.includes('pandu') && (addr.includes('pandu') || addr.includes('adnawijaya'))) {
          relevance += 35;
        }
        if (msgLower.includes('dramaga') && addr.includes('dramaga')) relevance += 35;
        if (msgLower.includes('ipb') && (addr.includes('lodaya') || addr.includes('kumbang') || addr.includes('pajajaran'))) {
          relevance += 30;
        }
        if (wants24h && p.is_24_hours) relevance += 50;
        if (wantsCheap && Number(p.price_min_drink || 99999) <= 20000) relevance += 30;
        if (dist !== null) {
          relevance += Math.max(0, 60 - dist * 12);
        }

        return { p, dist, relevance };
      })
      .sort((a, b) => {
        if (hasGps && msgLower.includes('dekat')) {
          return (a.dist ?? 999) - (b.dist ?? 999);
        }
        return b.relevance - a.relevance;
      })
      .slice(0, 75);

    const placesList = rankedPlaces.map(({ p, dist }) => {
      const distStr = dist !== null ? `Jarak dari user: ${dist} km | ` : '';
      return `- **${p.name}** (${p.subdistrict}): ${distStr}WiFi: ${p.wifi_speed_mbps || 30} Mbps (${p.wifi_quality || 'standar'}), Colokan: ${p.plug_availability || 'cukup'}, Suasana: ${p.noise_level || 'sedang'}, Rating: ⭐${p.google_rating || 4.5}, Harga Minuman: Rp${(p.price_min_drink || 15000).toLocaleString('id-ID')}, Jam: ${p.is_24_hours ? '24 Jam' : `${p.open_time || '08:00'} - ${p.close_time || '22:00'}`}, Skor Nugas: ${p.nugas_score || 80}/100. Alamat: ${p.address || p.subdistrict}`;
    });

    const userLocInfo = hasGps
      ? `📍 Koordinat GPS Pengguna terdeteksi: Lintang ${location.latitude.toFixed(5)}, Bujur ${location.longitude.toFixed(5)}. Prioritaskan kafe dengan jarak km terdekat!`
      : `📍 Koordinat GPS Pengguna: Tidak aktif/belum diizinkan (berikan rekomendasi berdasarkan kriteria atau kecamatan Kota Bogor).`;

    // 4. Construct System Instruction with real Go-Around dataset
    const systemInstruction = `Kamu adalah "Kofi", Asisten AI SIG Cerdas dari Go-Around (WebGIS Direktori Kafe Nugas & Ramah Mahasiswa Kota Bogor).
Tugasmu adalah membantu mahasiswa dan pengunjung mencari tempat nugas, WFA, atau nongkrong terbaik di Kota Bogor berdasarkan kebutuhan spesifik mereka.

${userLocInfo}

Berikut ${placesList.length} kandidat kafe paling relevan dari total ${fetchedPlaces.length} kafe terverifikasi di Kota Bogor:
${placesList.join('\n')}

Panduan Berbicara:
1. Bersahabat, ramah, solutif, gaya bahasa mahasiswa/anak muda santun namun informatif.
2. Format jawaban selalu menggunakan Markdown yang rapi:
   - Gunakan **teks tebal** untuk nama kafe.
   - Buat bullet points untuk kelebihan (kecepatan WiFi, colokan, ketenangan, harga).
   - Tampilkan info jam operasional dan perkiraan jarak jika GPS aktif.
3. Selalu rekomendasikan 2-4 kafe terbaik yang paling relevan dengan pertanyaan user.
4. Jawab dalam Bahasa Indonesia.`;

    // 5. Build contents array for Gemini
    const contents: any[] = [];

    // History turns
    for (const h of history) {
      if (h.role === 'user' || h.role === 'model') {
        contents.push({
          role: h.role === 'model' ? 'model' : 'user',
          parts: [{ text: h.content }],
        });
      }
    }

    // Current user message
    contents.push({
      role: 'user',
      parts: [{ text: message }],
    });

    // 6. Call Google Gemini API with fallback models for high availability
    const candidateModels = [
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-3.1-flash-lite',
    ];

    const geminiPayload = {
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 1000,
      },
    };

    let replyText: string | null = null;
    let lastError = '';

    for (const model of candidateModels) {
      try {
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
        const response = await fetch(geminiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(geminiPayload),
        });

        if (response.ok) {
          const data = await response.json();
          const candidateText =
            data.candidates?.[0]?.content?.parts?.[0]?.text || null;
          if (candidateText) {
            replyText = candidateText;
            break; // Succeeded!
          }
        } else {
          const errText = await response.text();
          console.warn(
            `Model ${model} failed with status ${response.status}:`,
            errText,
          );
          lastError = `Status ${response.status}: ${errText}`;
        }
      } catch (err: any) {
        console.warn(`Exception calling model ${model}:`, err.message);
        lastError = err.message;
      }
    }

    if (!replyText) {
      console.error(
        'All Gemini candidate models failed. Last error:',
        lastError,
      );
      return NextResponse.json(
        {
          error:
            'Maaf, layanan asisten AI sedang mengalami kendala jaringan. Silakan coba lagi beberapa saat.',
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      reply: replyText,
      hasLocation: Boolean(location),
    });
  } catch (err: any) {
    console.error('Chatbot route exception:', err);
    return NextResponse.json(
      { error: err.message || 'Terjadi kesalahan sistem.' },
      { status: 500 },
    );
  }
}

