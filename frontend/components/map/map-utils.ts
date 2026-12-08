import type mapboxgl from 'mapbox-gl';
import type { PlaceGeoJsonFeature } from '@/lib/types';
import type { RecommendationPlace, RecommendationSort } from '@/lib/recommendations';
import { recommendationToGeoJsonFeature } from '@/lib/recommendations/mock-data';
import type { TileLayerType } from './MapControls';

/** Centered on Baranangsiang / IPB University district ([lat, lng] for spatial calc). */
export const BOGOR_CENTER: [number, number] = [-6.601, 106.806];

export type MapSortTab = 'score' | 'nearby' | 'budget';

export const SORT_TAB_LABELS: Record<MapSortTab, string> = {
  score: 'Kecocokan tertinggi',
  nearby: 'Jarak terdekat',
  budget: 'Paling hemat',
};

export function sortTabToRecommendationSort(tab: MapSortTab): RecommendationSort {
  if (tab === 'nearby') return 'distance';
  if (tab === 'budget') return 'price';
  return 'match';
}

export function recommendationSortToTab(sortBy?: RecommendationSort): MapSortTab {
  if (sortBy === 'distance') return 'nearby';
  if (sortBy === 'price') return 'budget';
  return 'score';
}

/**
 * Merge top recommendation markers with remaining dataset GeoJSON markers,
 * ensuring recommendation items take precedence without duplicating slugs.
 */
export function mergeMapFeatures(
  apiMapFeatures: PlaceGeoJsonFeature[],
  places: RecommendationPlace[],
  limit = 200,
): PlaceGeoJsonFeature[] {
  const topRecs = places.slice(0, limit);
  const recommendationFeatures = topRecs.map(recommendationToGeoJsonFeature);
  const recommendationSlugs = new Set(
    recommendationFeatures.map((feature) => feature.properties.slug),
  );
  const additionalViewportFeatures = apiMapFeatures.filter(
    (feature) => !recommendationSlugs.has(feature.properties.slug),
  );

  return [...recommendationFeatures, ...additionalViewportFeatures];
}

/** Fit the Mapbox viewport cleanly to a sample of top recommended places. */
export function fitMapToPlaces(
  map: mapboxgl.Map,
  places: RecommendationPlace[],
  options: { is3D: boolean; tileLayer: TileLayerType },
): void {
  const topSample = places.slice(0, 20);
  const validCoords = topSample.filter(
    (p) => Number.isFinite(p.longitude) && Number.isFinite(p.latitude),
  );
  if (validCoords.length === 0) return;

  if (validCoords.length === 1) {
    const only = validCoords[0];
    map.flyTo({
      center: [only.longitude, only.latitude],
      zoom: 15.5,
      pitch: options.is3D && options.tileLayer === 'mapbox' ? 52 : 0,
      duration: 800,
    });
    return;
  }

  let minLng = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;

  for (const p of validCoords) {
    if (p.longitude < minLng) minLng = p.longitude;
    if (p.longitude > maxLng) maxLng = p.longitude;
    if (p.latitude < minLat) minLat = p.latitude;
    if (p.latitude > maxLat) maxLat = p.latitude;
  }

  map.fitBounds(
    [
      [minLng, minLat],
      [maxLng, maxLat],
    ],
    {
      padding: { top: 110, bottom: 70, left: 60, right: 60 },
      maxZoom: 15,
      duration: 800,
    },
  );
}

/** Trigger a client-side GeoJSON FeatureCollection download of active map markers. */
export function downloadPlacesGeoJson(
  features: PlaceGeoJsonFeature[],
  filename = 'go-around-bogor-places.geojson',
): void {
  const geoJsonData = {
    type: 'FeatureCollection',
    features,
  };
  const blob = new Blob([JSON.stringify(geoJsonData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Resolve the initial place object for PlaceDetailDrawer from recommendations or map features. */
export function findSelectedPlace(
  selectedSlug: string | null,
  places: RecommendationPlace[],
  mapFeatures: PlaceGeoJsonFeature[],
) {
  if (!selectedSlug) return undefined;
  const fromRecs = places.find(
    (p) => p.slug === selectedSlug || String(p.id) === selectedSlug,
  );
  if (fromRecs) return fromRecs;
  const fromMap = mapFeatures.find(
    (f) => f.properties.slug === selectedSlug || String(f.properties.id) === selectedSlug,
  );
  return fromMap?.properties;
}
