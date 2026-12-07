import { supabase } from './supabase';
import { parseVibeTags } from './utils';
import type {
  Amenity,
  Category,
  GeoJsonFeatureCollection,
  NoiseLevel,
  PlaceAmenityPivot,
  PlaceDetail,
  PlaceFilters,
  PlaceGeoJsonFeature,
  PlaceListItem,
  PlugAvailability,
  PriceTier,
  WifiQuality,
} from './types';

export const DEFAULT_CAFE_IMAGE =
  'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=800&auto=format&fit=crop&q=80';

type RawRecord = Record<string, unknown>;

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNumber(value: unknown, fallback = 0): number {
  const parsed = toNumberOrNull(value);
  return parsed ?? fallback;
}

export function normalizeWifiQuality(
  rawQuality: unknown,
  speedMbps: number | null,
): WifiQuality {
  if (
    rawQuality === 'low' ||
    rawQuality === 'medium' ||
    rawQuality === 'fast' ||
    rawQuality === 'ultra'
  ) {
    return rawQuality;
  }
  if (rawQuality === 'standard') return 'medium';
  if (speedMbps === null || speedMbps <= 0) return 'low';
  if (speedMbps >= 70) return 'ultra';
  if (speedMbps >= 50) return 'fast';
  if (speedMbps >= 25) return 'medium';
  return 'low';
}

function normalizePlugAvailability(raw: unknown): PlugAvailability {
  if (raw === 'none' || raw === 'limited' || raw === 'moderate' || raw === 'abundant') {
    return raw;
  }
  return 'moderate';
}

function normalizeNoiseLevel(raw: unknown): NoiseLevel {
  if (raw === 'quiet' || raw === 'moderate' || raw === 'lively') {
    return raw;
  }
  return 'moderate';
}

function normalizeJoinedAmenities(raw: RawRecord): PlaceAmenityPivot[] {
  if (Array.isArray(raw.place_amenities)) {
    return (raw.place_amenities as RawRecord[])
      .map((item) => {
        const am = item.amenity as RawRecord | null | undefined;
        if (!am) return null;
        return {
          id: toNumber(am.id, 1),
          name: String(am.name ?? ''),
          slug: String(am.slug ?? ''),
          icon: String(am.icon ?? 'check'),
          group: String(am.group ?? 'facility'),
          pivot: { detail: item.detail ? String(item.detail) : null },
        } as PlaceAmenityPivot;
      })
      .filter((x): x is PlaceAmenityPivot => x !== null);
  }
  return Array.isArray(raw.amenities) ? (raw.amenities as PlaceAmenityPivot[]) : [];
}

export function normalizePlaceListItem(raw: RawRecord): PlaceListItem {
  const wifiSpeed = toNumberOrNull(raw.wifi_speed_mbps);
  const categoryRaw = raw.category as RawRecord | null | undefined;
  const priceMin = toNumber(raw.price_min_drink, 0);
  const priceTierRaw = toNumberOrNull(raw.price_tier);
  const priceTier: PriceTier =
    priceTierRaw === 1 || priceTierRaw === 2 || priceTierRaw === 3
      ? priceTierRaw
      : priceMin < 15000
      ? 1
      : priceMin <= 28000
      ? 2
      : 3;

  return {
    id: toNumber(raw.id, 0),
    category_id: toNumberOrNull(raw.category_id),
    name: String(raw.name ?? ''),
    slug: String(raw.slug ?? raw.id ?? ''),
    address: String(raw.address ?? ''),
    subdistrict: String(raw.subdistrict ?? 'Kota Bogor'),
    latitude: toNumber(raw.latitude, -6.598),
    longitude: toNumber(raw.longitude, 106.805),
    google_maps_url: raw.google_maps_url ? String(raw.google_maps_url) : null,
    instagram_handle: raw.instagram_handle ? String(raw.instagram_handle) : null,
    price_min_drink: priceMin,
    price_max_drink: toNumber(raw.price_max_drink, priceMin > 0 ? priceMin + 15000 : 35000),
    price_avg_food: toNumber(raw.price_avg_food, 35000),
    price_tier: priceTier,
    parking_fee_motor: toNumber(raw.parking_fee_motor, 2000),
    has_student_discount: Boolean(raw.has_student_discount),
    wifi_speed_mbps: wifiSpeed,
    wifi_quality: normalizeWifiQuality(raw.wifi_quality, wifiSpeed),
    plug_availability: normalizePlugAvailability(raw.plug_availability),
    noise_level: normalizeNoiseLevel(raw.noise_level),
    is_24_hours: Boolean(raw.is_24_hours),
    open_time: raw.open_time ? String(raw.open_time) : null,
    close_time: raw.close_time ? String(raw.close_time) : null,
    google_rating: toNumber(raw.google_rating, 4.5),
    total_google_reviews: toNumber(raw.total_google_reviews, 200),
    nugas_score: toNumber(raw.nugas_score, 85),
    budget_score: toNumber(raw.budget_score, 80),
    facility_score: toNumber(raw.facility_score, 85),
    image_url: raw.image_url ? String(raw.image_url) : null,
    description: raw.description ? String(raw.description) : null,
    vibe_tags: Array.isArray(raw.vibe_tags)
      ? raw.vibe_tags.join(', ')
      : raw.vibe_tags
      ? String(raw.vibe_tags)
      : null,
    status:
      raw.status === 'pending' || raw.status === 'inactive' ? raw.status : 'active',
    created_at: String(raw.created_at ?? new Date().toISOString()),
    updated_at: String(raw.updated_at ?? new Date().toISOString()),
    category: categoryRaw
      ? {
          id: toNumber(categoryRaw.id, 1),
          name: String(categoryRaw.name ?? 'Coffee Shop'),
          slug: String(categoryRaw.slug ?? 'coffee-shop'),
          icon: String(categoryRaw.icon ?? 'coffee'),
        }
      : null,
    amenities: normalizeJoinedAmenities(raw),
  };
}

// Convert raw Place or RecommendationPlace record to structured PlaceDetail
export function formatPlaceDetail(input: unknown): PlaceDetail {
  const p = (input ?? {}) as RawRecord;

  // Already a structured PlaceDetail
  if (p.nugas_metrics && p.economics && p.location) {
    return p as unknown as PlaceDetail;
  }

  const priceMin = toNumber(p.price_min_drink, 0);
  const priceMax = toNumber(
    p.price_max_drink,
    priceMin > 0 ? priceMin + 15000 : 35000,
  );
  const priceAvgFood = toNumber(p.price_avg_food, 35000);
  const rawTier = toNumberOrNull(p.price_tier);
  const priceTier: PriceTier =
    rawTier === 1 || rawTier === 2 || rawTier === 3
      ? rawTier
      : priceMin < 15000
      ? 1
      : priceMin <= 28000
      ? 2
      : 3;

  const priceTierLabel =
    priceTier === 1
      ? 'Budget / Hemat (< 15rb)'
      : priceTier === 2
      ? 'Standar / Menengah (15rb - 28rb)'
      : 'Premium / Coworking (> 30rb)';

  const breakdown = (p.score_breakdown ?? {}) as RawRecord;
  const nugasScore = toNumber(p.nugas_score ?? p.recommendation_score, 85);
  const budgetScore = toNumber(p.budget_score ?? breakdown.price, 80);
  const facilityScore = toNumber(p.facility_score ?? breakdown.plug, 85);

  const wifiSpeed = toNumberOrNull(p.wifi_speed_mbps);
  const wifiQuality = normalizeWifiQuality(p.wifi_quality, wifiSpeed);
  const plugAvail = normalizePlugAvailability(p.plug_availability);
  const noiseLevel = normalizeNoiseLevel(p.noise_level);

  const noiseLabel =
    noiseLevel === 'quiet'
      ? 'Tenang & Hening (Ideal Skripsi / Deep Work)'
      : noiseLevel === 'lively'
      ? 'Ramai / Hidup (Nongkrong & Diskusi)'
      : 'Sedang (Santai / Nugas Bareng)';

  const plugLabel =
    plugAvail === 'abundant'
      ? 'Banyak (Hampir di setiap meja)'
      : plugAvail === 'limited'
      ? 'Terbatas (Harus rebutan)'
      : plugAvail === 'none'
      ? 'Tidak Ada'
      : 'Cukup (Tersedia di beberapa titik)';

  const is24h = Boolean(p.is_24_hours);
  const openTime = p.open_time ? String(p.open_time) : '08:00';
  const closeTime = p.close_time ? String(p.close_time) : '23:00';
  const formattedHours = is24h ? 'Buka 24 Jam' : `${openTime} - ${closeTime}`;

  const lat = toNumber(p.latitude, -6.598);
  const lng = toNumber(p.longitude, 106.805);
  const placeName = String(p.name ?? 'Spot Nugas Bogor');
  const gMapsUrl =
    (p.google_maps_url ? String(p.google_maps_url) : null) ||
    `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  const navUrl = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

  const vibeTags = p.vibe_tags
    ? parseVibeTags(p.vibe_tags as string | string[])
    : Array.isArray(p.reasons)
    ? (p.reasons as unknown[]).map(String)
    : [];

  const categoryRaw = p.category as RawRecord | null | undefined;
  const igHandle = p.instagram_handle ? String(p.instagram_handle) : null;
  const subdistrict = String(p.subdistrict || 'Kota Bogor');

  const rawAmenities = Array.isArray(p.place_amenities)
    ? normalizeJoinedAmenities(p)
    : Array.isArray(p.amenities)
    ? p.amenities
    : [];
  const rawReviews = Array.isArray(p.reviews_summary)
    ? p.reviews_summary
    : Array.isArray(p.reviews)
    ? p.reviews
    : [];

  return {
    id: toNumber(p.id, 0),
    name: placeName,
    slug: String(p.slug ?? p.id ?? ''),
    description:
      (p.description ? String(p.description) : null) ||
      'Spot nugas favorit mahasiswa di Kota Bogor dengan fasilitas kondusif untuk belajar dan bekerja.',
    category: categoryRaw
      ? {
          id: toNumber(categoryRaw.id, 1),
          name: String(categoryRaw.name ?? 'Coffee Shop'),
          slug: String(categoryRaw.slug ?? 'coffee-shop'),
          icon: String(categoryRaw.icon ?? 'coffee'),
        }
      : {
          id: 1,
          name: 'Coffee Shop',
          slug: 'coffee-shop',
          icon: 'coffee',
        },
    location: {
      address: String(p.address || `Kec. ${subdistrict}, Kota Bogor`),
      subdistrict,
      latitude: lat,
      longitude: lng,
      google_maps_url: gMapsUrl,
      navigation_url: navUrl,
    },
    socials: {
      instagram: igHandle ? `https://instagram.com/${igHandle.replace('@', '')}` : null,
      instagram_handle: igHandle,
    },
    economics: {
      price_min_drink: priceMin,
      price_max_drink: priceMax,
      price_avg_food: priceAvgFood,
      price_tier: priceTier,
      price_tier_label: priceTierLabel,
      parking_fee_motor: toNumber(p.parking_fee_motor, 2000),
      has_student_discount: Boolean(p.has_student_discount),
    },
    nugas_metrics: {
      nugas_score: nugasScore,
      budget_score: budgetScore,
      facility_score: facilityScore,
      wifi_speed_mbps: wifiSpeed,
      wifi_quality: wifiQuality,
      plug_availability: plugAvail,
      noise_level: noiseLevel,
      noise_label: noiseLabel,
      plug_label: plugLabel,
    },
    operational: {
      is_24_hours: is24h,
      open_time: openTime,
      close_time: closeTime,
      formatted_hours: formattedHours,
    },
    ratings: {
      google_rating: toNumber(p.google_rating, 4.5),
      total_google_reviews: toNumber(p.total_google_reviews, 200),
    },
    media: {
      image_url:
        (p.image_url ? String(p.image_url) : null) ||
        'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=800&auto=format&fit=crop&q=80',
      vibe_tags: vibeTags,
    },
    amenities: rawAmenities.map((a, idx) => {
      if (typeof a === 'object' && a !== null) {
        const obj = a as RawRecord;
        return {
          id: toNumber(obj.id, idx + 1),
          name: String(obj.name ?? obj.slug ?? 'Fasilitas'),
          slug: String(obj.slug ?? 'fasilitas'),
          icon: String(obj.icon ?? 'check'),
          group: String(obj.group ?? 'facility'),
        };
      }
      const label = String(a);
      return {
        id: idx + 1,
        name: label,
        slug: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        icon: 'check',
        group: 'facility',
      };
    }),
    reviews_summary: rawReviews.map((r) => {
      const rev = (r ?? {}) as RawRecord;
      return {
        author_name: String(rev.author_name ?? rev.reviewer_name ?? 'Mahasiswa Bogor'),
        rating: toNumber(rev.rating, 5),
        text: String(
          rev.text ??
            rev.comment ??
            'Tempatnya nyaman buat nugas, wifi lancar dan banyak colokan.',
        ),
      };
    }),
  };
}

// Convert Place record to GeoJSON feature
export function placeToGeoJsonFeature(raw: RawRecord): PlaceGeoJsonFeature {
  const wifiSpeed = toNumberOrNull(raw.wifi_speed_mbps);
  const categoryRaw = raw.category as RawRecord | null | undefined;
  const lat = toNumber(raw.latitude, -6.598);
  const lng = toNumber(raw.longitude, 106.805);

  return {
    type: 'Feature',
    id: toNumber(raw.id, 0),
    geometry: {
      type: 'Point',
      coordinates: [lng, lat],
    },
    properties: {
      id: toNumber(raw.id, 0),
      name: String(raw.name ?? ''),
      slug: String(raw.slug ?? raw.id ?? ''),
      category: categoryRaw
        ? {
            id: toNumber(categoryRaw.id, 1),
            name: String(categoryRaw.name ?? 'Coffee Shop'),
            slug: String(categoryRaw.slug ?? 'coffee-shop'),
            icon: String(categoryRaw.icon ?? 'coffee'),
          }
        : undefined,
      subdistrict: String(raw.subdistrict ?? 'Kota Bogor'),
      address: String(raw.address ?? ''),
      price_min_drink: toNumberOrNull(raw.price_min_drink),
      price_max_drink: toNumberOrNull(raw.price_max_drink),
      price_avg_food: toNumberOrNull(raw.price_avg_food),
      price_tier: toNumberOrNull(raw.price_tier) ?? undefined,
      wifi_speed_mbps: wifiSpeed,
      wifi_quality: normalizeWifiQuality(raw.wifi_quality, wifiSpeed),
      plug_availability: normalizePlugAvailability(raw.plug_availability),
      noise_level: normalizeNoiseLevel(raw.noise_level),
      is_24_hours: Boolean(raw.is_24_hours),
      open_time: raw.open_time ? String(raw.open_time) : null,
      close_time: raw.close_time ? String(raw.close_time) : null,
      google_rating: toNumberOrNull(raw.google_rating),
      nugas_score: toNumberOrNull(raw.nugas_score),
      budget_score: toNumberOrNull(raw.budget_score),
      facility_score: toNumberOrNull(raw.facility_score),
      image_url: raw.image_url ? String(raw.image_url) : null,
      vibe_tags: parseVibeTags(raw.vibe_tags as string | string[] | null | undefined),
      google_maps_url: raw.google_maps_url ? String(raw.google_maps_url) : null,
      distance_km: null,
      amenities: normalizeJoinedAmenities(raw),
    },
  };
}

const PLACES_CACHE_TTL_MS = 5 * 60 * 1000;
const SUPABASE_OFFLINE_BACKOFF_MS = 60 * 1000;

let offlinePlacesCache: RawRecord[] | null = null;
let offlinePlacesPromise: Promise<RawRecord[]> | null = null;

let activePlacesRawCache: { data: RawRecord[]; fetchedAt: number } | null = null;
let activePlacesRawPromise: Promise<RawRecord[]> | null = null;
let cachedAllGeoJson: { sourceRef: RawRecord[]; geo: GeoJsonFeatureCollection } | null = null;
let supabaseOfflineUntil = 0;

async function fetchOfflinePlacesFallback(): Promise<RawRecord[]> {
  if (offlinePlacesCache) return offlinePlacesCache;
  if (offlinePlacesPromise) return offlinePlacesPromise;

  offlinePlacesPromise = (async () => {
    try {
      if (typeof window !== 'undefined') {
        const res = await fetch('/data/cafes-offline.json');
        if (res.ok) {
          const json = await res.json();
          const list = (json.places as RawRecord[]) || [];
          offlinePlacesCache = list;
          return list;
        }
      }
    } catch (err) {
      console.warn('Failed to load offline cafes fallback:', err);
    } finally {
      offlinePlacesPromise = null;
    }
    return [];
  })();

  return offlinePlacesPromise;
}

const SUPABASE_PAGE_SIZE = 1000;

async function fetchAllActivePlacesFromSupabase(): Promise<{
  rows: RawRecord[] | null;
  errorMessage: string | null;
}> {
  const first = await supabase
    .from('places')
    .select('*, category:categories(*), place_amenities(detail, amenity:amenities(*))', {
      count: 'exact',
    })
    .eq('status', 'active')
    .order('id', { ascending: true })
    .range(0, SUPABASE_PAGE_SIZE - 1);

  if (first.error) {
    return { rows: null, errorMessage: first.error.message };
  }

  const allRows = [...((first.data as RawRecord[]) || [])];
  if (allRows.length < SUPABASE_PAGE_SIZE) {
    return { rows: allRows, errorMessage: null };
  }

  const totalCount = first.count ?? 0;
  if (totalCount > SUPABASE_PAGE_SIZE) {
    const pageCount = Math.ceil(totalCount / SUPABASE_PAGE_SIZE);
    const pageRequests = [];
    for (let page = 1; page < pageCount; page++) {
      const from = page * SUPABASE_PAGE_SIZE;
      const to = from + SUPABASE_PAGE_SIZE - 1;
      pageRequests.push(
        supabase
          .from('places')
          .select('*, category:categories(*), place_amenities(detail, amenity:amenities(*))')
          .eq('status', 'active')
          .order('id', { ascending: true })
          .range(from, to),
      );
    }

    const results = await Promise.all(pageRequests);
    for (const res of results) {
      if (res.error) {
        return { rows: null, errorMessage: res.error.message };
      }
      if (res.data && res.data.length > 0) {
        allRows.push(...(res.data as RawRecord[]));
      }
    }
    return { rows: allRows, errorMessage: null };
  }

  // Fallback sequential pagination if count header wasn't returned
  let offset = SUPABASE_PAGE_SIZE;
  while (true) {
    const next = await supabase
      .from('places')
      .select('*, category:categories(*), place_amenities(detail, amenity:amenities(*))')
      .eq('status', 'active')
      .order('id', { ascending: true })
      .range(offset, offset + SUPABASE_PAGE_SIZE - 1);

    if (next.error) {
      return { rows: null, errorMessage: next.error.message };
    }
    const batch = (next.data as RawRecord[]) || [];
    allRows.push(...batch);
    if (batch.length < SUPABASE_PAGE_SIZE) break;
    offset += SUPABASE_PAGE_SIZE;
  }

  return { rows: allRows, errorMessage: null };
}

async function getActivePlacesRaw(): Promise<RawRecord[]> {
  const now = Date.now();
  if (activePlacesRawCache && now - activePlacesRawCache.fetchedAt < PLACES_CACHE_TTL_MS) {
    return activePlacesRawCache.data;
  }
  if (activePlacesRawPromise) {
    return activePlacesRawPromise;
  }

  activePlacesRawPromise = (async () => {
    try {
      if (Date.now() >= supabaseOfflineUntil) {
        const { rows, errorMessage } = await fetchAllActivePlacesFromSupabase();

        if (!errorMessage && rows && rows.length > 0) {
          activePlacesRawCache = { data: rows, fetchedAt: Date.now() };
          return rows;
        }

        if (errorMessage) {
          console.warn('Supabase active places query failed, using offline fallback:', errorMessage);
          supabaseOfflineUntil = Date.now() + SUPABASE_OFFLINE_BACKOFF_MS;
        }
      }

      const fallback = await fetchOfflinePlacesFallback();
      if (fallback.length > 0) {
        activePlacesRawCache = { data: fallback, fetchedAt: Date.now() };
      }
      return fallback;
    } catch (err) {
      console.warn('Supabase active places fetch exception, using offline fallback:', err);
      supabaseOfflineUntil = Date.now() + SUPABASE_OFFLINE_BACKOFF_MS;
      const fallback = await fetchOfflinePlacesFallback();
      if (fallback.length > 0) {
        activePlacesRawCache = { data: fallback, fetchedAt: Date.now() };
      }
      return fallback;
    } finally {
      activePlacesRawPromise = null;
    }
  })();

  return activePlacesRawPromise;
}

function filterRawPlaces(rows: RawRecord[], filters: PlaceFilters = {}): RawRecord[] {
  const hasFilter =
    Boolean(filters.search) ||
    Boolean(filters.subdistrict) ||
    Boolean(filters.is_24_hours) ||
    Boolean(filters.has_student_discount) ||
    Boolean(filters.min_wifi) ||
    Boolean(filters.max_price) ||
    Boolean(filters.plug_availability) ||
    Boolean(filters.noise_level);

  if (!hasFilter) return rows;

  const searchLower = filters.search ? filters.search.toLowerCase().trim() : '';

  return rows.filter((p) => {
    if (searchLower) {
      const name = String(p.name ?? '').toLowerCase();
      const addr = String(p.address ?? '').toLowerCase();
      const sub = String(p.subdistrict ?? '').toLowerCase();
      if (!name.includes(searchLower) && !addr.includes(searchLower) && !sub.includes(searchLower)) {
        return false;
      }
    }
    if (filters.subdistrict && p.subdistrict !== filters.subdistrict) return false;
    if (filters.is_24_hours && !p.is_24_hours) return false;
    if (filters.has_student_discount && !p.has_student_discount) return false;
    if (filters.min_wifi && toNumber(p.wifi_speed_mbps, 0) < filters.min_wifi) return false;
    if (filters.max_price && toNumber(p.price_min_drink, 0) > filters.max_price) return false;
    if (filters.plug_availability && p.plug_availability !== filters.plug_availability) return false;
    if (filters.noise_level && p.noise_level !== filters.noise_level) return false;
    return true;
  });
}

export const supabaseApi = {
  // Get all active places with category and joined amenities (in-memory cached)
  getPlaces: async (filters: PlaceFilters = {}): Promise<PlaceListItem[]> => {
    const raw = await getActivePlacesRaw();
    const filtered = filterRawPlaces(raw, filters);
    return filtered.map(normalizePlaceListItem);
  },

  // Get places formatted as GeoJSON (cached & GPU-cluster ready)
  getBboxPlaces: async (filters: PlaceFilters = {}): Promise<GeoJsonFeatureCollection> => {
    const raw = await getActivePlacesRaw();
    const filtered = filterRawPlaces(raw, filters);

    if (filtered === raw && cachedAllGeoJson && cachedAllGeoJson.sourceRef === raw) {
      return cachedAllGeoJson.geo;
    }

    const geo: GeoJsonFeatureCollection = {
      type: 'FeatureCollection',
      features: filtered.map(placeToGeoJsonFeature),
      metadata: {
        generated_at: new Date().toISOString(),
        count: filtered.length,
        city: 'Kota Bogor',
      },
    };

    if (filtered === raw) {
      cachedAllGeoJson = { sourceRef: raw, geo };
    }

    return geo;
  },

  // Get single place detail by slug or id
  getPlaceDetail: async (slugOrId: string): Promise<PlaceDetail | null> => {
    try {
      if (Date.now() >= supabaseOfflineUntil) {
        let query = supabase
          .from('places')
          .select('*, category:categories(*), place_amenities(detail, amenity:amenities(*)), reviews(reviewer_name, rating, comment)');

        const num = Number(slugOrId);
        if (!isNaN(num) && num > 0 && /^\d+$/.test(slugOrId)) {
          query = query.or(`slug.eq.${slugOrId},id.eq.${num}`);
        } else {
          query = query.eq('slug', slugOrId);
        }

        const { data, error } = await query.maybeSingle();

        if (!error && data) {
          return formatPlaceDetail(data);
        }
        if (error) {
          console.warn('Supabase getPlaceDetail error, checking cached places:', error.message);
          supabaseOfflineUntil = Date.now() + SUPABASE_OFFLINE_BACKOFF_MS;
        }
      }

      const raw = await getActivePlacesRaw();
      const found = raw.find(
        (p) => String(p.slug) === slugOrId || String(p.id) === slugOrId,
      );
      if (found) {
        return formatPlaceDetail(found);
      }
      return null;
    } catch (err) {
      console.error('Failed to get place detail:', err);
      supabaseOfflineUntil = Date.now() + SUPABASE_OFFLINE_BACKOFF_MS;
      const fallback = await fetchOfflinePlacesFallback();
      const found = fallback.find(
        (p) => String(p.slug) === slugOrId || String(p.id) === slugOrId,
      );
      return found ? formatPlaceDetail(found) : null;
    }
  },

  // Get all categories
  getCategories: async (): Promise<Category[]> => {
    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .order('id');

    if (error || !data) {
      return [];
    }
    return data as Category[];
  },

  // Get all amenities
  getAmenities: async (): Promise<Amenity[]> => {
    const { data, error } = await supabase.from('amenities').select('*').order('id');
    if (error || !data) return [];
    return data as Amenity[];
  },

  // Get all unique subdistricts (from cached active places)
  getSubdistricts: async (): Promise<string[]> => {
    const rows = await getActivePlacesRaw();
    const subs = Array.from(
      new Set(
        rows
          .map((p) => (p.subdistrict ? String(p.subdistrict) : null))
          .filter((v): v is string => Boolean(v)),
      ),
    );
    return subs.sort();
  },

  // Get setting value from database (e.g. Mapbox token)
  getSetting: async (key: string): Promise<string | null> => {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();

    if (error || !data) return null;
    return (data as { value?: string | null }).value ?? null;
  },

  // Insert user contribution
  createContribution: async (payload: Record<string, unknown>) => {
    const { data, error } = await supabase
      .from('contributions')
      .insert([payload])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  // Insert facility report into Supabase facility_reports table
  createReport: async (payload: Record<string, unknown>) => {
    const nowIso = new Date().toISOString();
    const ticketCode =
      (payload.ticket_code ? String(payload.ticket_code) : null) ||
      `TK-${Date.now().toString().slice(-6)}`;
    const record = {
      ...payload,
      ticket_code: ticketCode,
      status: payload.status ?? 'open',
      is_unread: payload.is_unread ?? true,
      created_at: payload.created_at ?? nowIso,
      updated_at: payload.updated_at ?? nowIso,
    };
    const { data, error } = await supabase
      .from('facility_reports')
      .insert([record])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  // Fetch facility reports / tickets directly from Supabase (for Vercel production admin panel)
  getAdminReports: async () => {
    const { data, error } = await supabase
      .from('facility_reports')
      .select(
        'id, ticket_code, cafe_name, location, category, reported_by, description, priority, status, is_unread, internal_note, time_option, evidence_colokan, evidence_speedtest, evidence_menu, created_at',
      )
      .order('id', { ascending: false })
      .limit(100);

    if (error) throw error;
    return (data as RawRecord[]) || [];
  },

  // Update ticket status & optional internal note directly in Supabase
  updateAdminReportStatus: async (
    ticketCodeOrId: string,
    status: 'resolved' | 'dismissed' | 'open',
    internalNote?: string,
  ) => {
    const updates: Record<string, unknown> = {
      status,
      is_unread: false,
      updated_at: new Date().toISOString(),
    };
    if (internalNote !== undefined) {
      updates.internal_note = internalNote;
    }

    const isNumeric = /^\d+$/.test(ticketCodeOrId);
    const primary = isNumeric
      ? await supabase
          .from('facility_reports')
          .update(updates)
          .eq('id', Number(ticketCodeOrId))
          .select('id, ticket_code, status')
      : await supabase
          .from('facility_reports')
          .update(updates)
          .eq('ticket_code', ticketCodeOrId)
          .select('id, ticket_code, status');

    if (primary.error) throw primary.error;

    if ((!primary.data || primary.data.length === 0) && /^TK-(\d+)$/i.test(ticketCodeOrId)) {
      const numericId = Number(ticketCodeOrId.replace(/^TK-/i, ''));
      const fallback = await supabase
        .from('facility_reports')
        .update(updates)
        .eq('id', numericId)
        .select('id, ticket_code, status');
      if (fallback.error) throw fallback.error;
    }

    return { success: true };
  },

  // Mark one or all reports as read in Supabase
  markAdminReportRead: async (ticketCodeOrId?: string) => {
    const updates = {
      is_unread: false,
      updated_at: new Date().toISOString(),
    };

    if (!ticketCodeOrId) {
      const { error } = await supabase
        .from('facility_reports')
        .update(updates)
        .eq('is_unread', true);
      if (error) throw error;
      return { success: true };
    }

    const isNumeric = /^\d+$/.test(ticketCodeOrId);
    const { data, error } = isNumeric
      ? await supabase
          .from('facility_reports')
          .update(updates)
          .eq('id', Number(ticketCodeOrId))
          .select('id')
      : await supabase
          .from('facility_reports')
          .update(updates)
          .eq('ticket_code', ticketCodeOrId)
          .select('id');

    if (error) throw error;

    if ((!data || data.length === 0) && /^TK-(\d+)$/i.test(ticketCodeOrId)) {
      const numericId = Number(ticketCodeOrId.replace(/^TK-/i, ''));
      const fallback = await supabase
        .from('facility_reports')
        .update(updates)
        .eq('id', numericId);
      if (fallback.error) throw fallback.error;
    }

    return { success: true };
  },
};
