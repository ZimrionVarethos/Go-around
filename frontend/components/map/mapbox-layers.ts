import type mapboxgl from 'mapbox-gl';
import type { PlaceGeoJsonFeature } from '@/lib/types';
import { getScoreTier } from '@/lib/utils';

export const BOGOR_MAPBOX_CENTER: [number, number] = [106.805, -6.598];
export const MAPBOX_STREETS_STYLE = 'mapbox://styles/mapbox/streets-v12';

export const CAFES_SOURCE_ID = 'go-around-cafes-source';
export const CLUSTER_CIRCLE_LAYER_ID = 'go-around-clusters';
export const CLUSTER_COUNT_LAYER_ID = 'go-around-cluster-count';
export const UNCLUSTERED_POINT_LAYER_ID = 'go-around-unclustered-point';
export const UNCLUSTERED_LABEL_LAYER_ID = 'go-around-unclustered-label';

export type WebGLCafeCollection = GeoJSON.FeatureCollection<
  GeoJSON.Point,
  {
    id: number;
    identifier: string;
    name: string;
    subdistrict: string;
    wifi_speed_mbps: number;
    display_score: string;
    pin_color: string;
  }
>;

/** Convert place GeoJSON features into compact WebGL properties for Mapbox clustering. */
export function buildWebGLGeoJson(features: PlaceGeoJsonFeature[]): WebGLCafeCollection {
  const geoFeatures: WebGLCafeCollection['features'] = [];

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const [lng, lat] = f.geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;

    const p = f.properties;
    const scoreNum = p.recommendation_score ?? p.nugas_score ?? 0;
    const displayScore =
      scoreNum > 10 ? (scoreNum / 10).toFixed(1) : Number(scoreNum).toFixed(1);
    const tier = getScoreTier(scoreNum);

    geoFeatures.push({
      type: 'Feature',
      id: p.id,
      geometry: {
        type: 'Point',
        coordinates: [lng, lat],
      },
      properties: {
        id: p.id,
        identifier: p.slug || String(p.id),
        name: p.name,
        subdistrict: p.subdistrict || 'Kota Bogor',
        wifi_speed_mbps: p.wifi_speed_mbps ?? 0,
        display_score: displayScore,
        pin_color: tier.color,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features: geoFeatures,
  };
}

/** Add Mapbox 3D extruded building layer beneath map symbol labels. */
export function add3DBuildingsLayer(map: mapboxgl.Map): void {
  if (!map.getSource('composite')) return;
  if (map.getLayer('3d-buildings-extrusion')) return;

  const layers = map.getStyle()?.layers;
  let labelLayerId: string | undefined;
  if (layers) {
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      if (
        layer.type === 'symbol' &&
        layer.layout &&
        (layer.layout as Record<string, unknown>)['text-field']
      ) {
        labelLayerId = layer.id;
        break;
      }
    }
  }

  try {
    map.addLayer(
      {
        id: '3d-buildings-extrusion',
        source: 'composite',
        'source-layer': 'building',
        filter: ['==', 'extrude', 'true'],
        type: 'fill-extrusion',
        minzoom: 13.5,
        paint: {
          'fill-extrusion-color': [
            'interpolate',
            ['linear'],
            ['get', 'height'],
            0,
            '#E2E8F0',
            25,
            '#CBD5E1',
            60,
            '#94A3B8',
          ],
          'fill-extrusion-height': [
            'interpolate',
            ['linear'],
            ['zoom'],
            13.5,
            0,
            15,
            ['get', 'height'],
          ],
          'fill-extrusion-base': [
            'interpolate',
            ['linear'],
            ['zoom'],
            13.5,
            0,
            15,
            ['get', 'min_height'],
          ],
          'fill-extrusion-opacity': 0.85,
        },
      },
      labelLayerId,
    );
  } catch (err) {
    console.warn('3D building layer unavailable or already added', err);
  }
}

/** Ensure WebGL GeoJSON source and GPU cluster/point layers exist or update source data. */
export function ensureCafeClusterLayers(map: mapboxgl.Map, data: WebGLCafeCollection): void {
  const existingSource = map.getSource(CAFES_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
  if (existingSource) {
    existingSource.setData(data);
    return;
  }

  try {
    map.addSource(CAFES_SOURCE_ID, {
      type: 'geojson',
      data,
      cluster: true,
      clusterMaxZoom: 14,
      clusterRadius: 52,
    });

    // 1. Cluster Bubbles (GPU rendered)
    map.addLayer({
      id: CLUSTER_CIRCLE_LAYER_ID,
      type: 'circle',
      source: CAFES_SOURCE_ID,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': [
          'step',
          ['get', 'point_count'],
          '#0D9488',
          20,
          '#005B54',
          80,
          '#00423D',
          250,
          '#002E2B',
        ],
        'circle-radius': [
          'step',
          ['get', 'point_count'],
          17,
          20,
          22,
          80,
          26,
          250,
          31,
        ],
        'circle-stroke-width': 2.5,
        'circle-stroke-color': '#ffffff',
        'circle-opacity': 0.94,
      },
    });

    // 2. Cluster Count Label
    map.addLayer({
      id: CLUSTER_COUNT_LAYER_ID,
      type: 'symbol',
      source: CAFES_SOURCE_ID,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
        'text-size': 12,
        'text-allow-overlap': true,
      },
      paint: {
        'text-color': '#ffffff',
      },
    });

    // 3. Individual Cafe Dots (4-Tier Score Colors)
    map.addLayer({
      id: UNCLUSTERED_POINT_LAYER_ID,
      type: 'circle',
      source: CAFES_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['get', 'pin_color'],
        'circle-radius': [
          'interpolate',
          ['linear'],
          ['zoom'],
          12,
          7,
          14,
          11,
          16,
          14,
        ],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ffffff',
      },
    });

    // 4. Individual Cafe Score Badge Text (visible when zoomed in)
    map.addLayer({
      id: UNCLUSTERED_LABEL_LAYER_ID,
      type: 'symbol',
      source: CAFES_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      minzoom: 14.3,
      layout: {
        'text-field': ['get', 'display_score'],
        'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
        'text-size': 9.5,
        'text-allow-overlap': false,
        'text-ignore-placement': false,
      },
      paint: {
        'text-color': '#ffffff',
      },
    });
  } catch (err) {
    console.warn('Failed adding WebGL cafe cluster layers:', err);
  }
}

/** Build a Mapbox raster style specification for OSM or Esri Satellite imagery. */
export function getRasterStyle(tileLayer: 'osm' | 'satellite'): mapboxgl.StyleSpecification {
  if (tileLayer === 'satellite') {
    return {
      version: 8,
      glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
      sources: {
        'satellite-tiles': {
          type: 'raster',
          tiles: [
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ],
          tileSize: 256,
          attribution: '&copy; Esri, Maxar, Earthstar Geographics',
        },
      },
      layers: [
        {
          id: 'satellite-layer',
          type: 'raster',
          source: 'satellite-tiles',
          minzoom: 0,
          maxzoom: 19,
        },
      ],
    };
  }

  return {
    version: 8,
    glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
    sources: {
      'osm-tiles': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '&copy; OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'osm-layer',
        type: 'raster',
        source: 'osm-tiles',
        minzoom: 0,
        maxzoom: 19,
      },
    ],
  };
}
