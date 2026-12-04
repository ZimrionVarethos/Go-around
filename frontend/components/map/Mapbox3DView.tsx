'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import type { PlaceGeoJsonFeature } from '@/lib/types';
import { supabaseApi } from '@/lib/supabase-api';
import { getScoreTier } from '@/lib/utils';
import { GoAroundLoader } from '@/components/loading/GoAroundLoader';

export interface Mapbox3DViewProps {
  features: PlaceGeoJsonFeature[];
  selectedSlug?: string | null;
  onMarkerClick: (slug: string) => void;
  tileLayer?: 'mapbox' | 'osm' | 'satellite';
  is3D?: boolean;
  userLocation?: [number, number] | null;
  onMapReady?: (map: mapboxgl.Map) => void;
  onBoundsChange?: (bounds: {
    north: number;
    south: number;
    east: number;
    west: number;
  }) => void;
}

const BOGOR_LNG_LAT: [number, number] = [106.805, -6.598];

const CAFES_SOURCE_ID = 'go-around-cafes-source';
const CLUSTER_CIRCLE_LAYER_ID = 'go-around-clusters';
const CLUSTER_COUNT_LAYER_ID = 'go-around-cluster-count';
const UNCLUSTERED_POINT_LAYER_ID = 'go-around-unclustered-point';

const TIER_PIN_ICONS: Record<string, string> = {
  '#005B54': 'cafe-pin-excellent',
  '#10B981': 'cafe-pin-good',
  '#F59E0B': 'cafe-pin-fair',
  '#EF4444': 'cafe-pin-poor',
  '#94A3B8': 'cafe-pin-unrated',
};

function createPinCircleImageData(fillColor: string): {
  width: number;
  height: number;
  data: Uint8Array;
} | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const center = size / 2;
  const radius = 24;

  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.25)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  const imageData = ctx.getImageData(0, 0, size, size);
  return {
    width: size,
    height: size,
    data: new Uint8Array(imageData.data.buffer),
  };
}

function ensureCafePinImages(map: mapboxgl.Map) {
  for (const [color, iconId] of Object.entries(TIER_PIN_ICONS)) {
    if (map.hasImage(iconId)) continue;
    const imgData = createPinCircleImageData(color);
    if (imgData) {
      map.addImage(iconId, imgData, { pixelRatio: 2 });
    }
  }
}

type WebGLCafeCollection = GeoJSON.FeatureCollection<
  GeoJSON.Point,
  {
    id: number;
    identifier: string;
    name: string;
    subdistrict: string;
    wifi_speed_mbps: number;
    display_score: string;
    pin_color: string;
    pin_icon: string;
    sort_score: number;
  }
>;

function buildWebGLGeoJson(features: PlaceGeoJsonFeature[]): WebGLCafeCollection {
  const geoFeatures: WebGLCafeCollection['features'] = [];

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const [lng, lat] = f.geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;

    const p = f.properties;
    const scoreNum = p.recommendation_score ?? p.nugas_score ?? 0;
    const normalizedScore = scoreNum <= 10 ? scoreNum * 10 : Number(scoreNum);
    const displayScore =
      scoreNum > 10 ? (scoreNum / 10).toFixed(1) : Number(scoreNum).toFixed(1);
    const tier = getScoreTier(scoreNum);
    const pinIcon = TIER_PIN_ICONS[tier.color] ?? 'cafe-pin-excellent';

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
        pin_icon: pinIcon,
        sort_score: Number.isFinite(normalizedScore) ? normalizedScore : 0,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features: geoFeatures,
  };
}

function add3DBuildingsLayer(map: mapboxgl.Map) {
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

function ensureCafeClusterLayers(map: mapboxgl.Map, data: WebGLCafeCollection) {
  ensureCafePinImages(map);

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
      clusterMaxZoom: 16,
      clusterRadius: 56,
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
        'circle-pitch-alignment': 'viewport',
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
        'text-anchor': 'center',
        'text-justify': 'center',
        'text-pitch-alignment': 'viewport',
        'text-allow-overlap': true,
        'text-ignore-placement': true,
      },
      paint: {
        'text-color': '#ffffff',
      },
    });

    // 3. Unified Individual Cafe Pin + Centered Score Text (single symbol layer)
    map.addLayer({
      id: UNCLUSTERED_POINT_LAYER_ID,
      type: 'symbol',
      source: CAFES_SOURCE_ID,
      filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': ['get', 'pin_icon'],
        'icon-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          12,
          0.76,
          14.5,
          0.9,
          16.5,
          1.0,
        ],
        'icon-anchor': 'center',
        'icon-pitch-alignment': 'viewport',
        'icon-rotation-alignment': 'viewport',
        'icon-padding': 2,
        'icon-allow-overlap': false,
        'icon-ignore-placement': false,
        'icon-optional': false,
        'text-field': ['get', 'display_score'],
        'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'],
        'text-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          12,
          9,
          14.5,
          10.5,
          16.5,
          11.5,
        ],
        'text-anchor': 'center',
        'text-justify': 'center',
        'text-pitch-alignment': 'viewport',
        'text-rotation-alignment': 'viewport',
        'text-padding': 0,
        'text-allow-overlap': false,
        'text-ignore-placement': false,
        'text-optional': false,
        'symbol-sort-key': ['*', -1, ['get', 'sort_score']],
      },
      paint: {
        'text-color': '#ffffff',
      },
    });
  } catch (err) {
    console.warn('Failed adding WebGL cafe cluster layers:', err);
  }
}

function buildHoverPopupNode(props: {
  name: string;
  subdistrict: string;
  wifi_speed_mbps: number;
  display_score: string;
}): HTMLDivElement {
  const popupNode = document.createElement('div');
  popupNode.style.padding = '8px 10px';
  popupNode.style.maxWidth = '210px';
  popupNode.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';

  const titleEl = document.createElement('h4');
  titleEl.textContent = props.name;
  titleEl.style.fontWeight = '700';
  titleEl.style.fontSize = '13px';
  titleEl.style.color = '#111827';
  titleEl.style.margin = '0 0 3px 0';

  const subEl = document.createElement('p');
  subEl.textContent = props.subdistrict || 'Kota Bogor';
  subEl.style.fontSize = '11px';
  subEl.style.color = '#6B7280';
  subEl.style.margin = '0 0 6px 0';

  const metaRow = document.createElement('div');
  metaRow.style.display = 'flex';
  metaRow.style.justifyContent = 'space-between';
  metaRow.style.gap = '10px';
  metaRow.style.fontSize = '11px';
  metaRow.style.fontWeight = '700';
  metaRow.style.color = '#005B54';
  metaRow.style.borderTop = '1px solid #E5E7EB';
  metaRow.style.paddingTop = '6px';

  const wifiEl = document.createElement('span');
  wifiEl.textContent = props.wifi_speed_mbps ? `WiFi ${props.wifi_speed_mbps} Mbps` : 'WiFi N/A';
  const scoreEl = document.createElement('span');
  scoreEl.textContent = `Skor: ${props.display_score}`;

  metaRow.appendChild(wifiEl);
  metaRow.appendChild(scoreEl);
  popupNode.appendChild(titleEl);
  popupNode.appendChild(subEl);
  popupNode.appendChild(metaRow);
  return popupNode;
}

function buildSelectedPinElement(displayScore: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'custom-mapbox-pin';
  el.style.cursor = 'pointer';
  el.style.zIndex = '50';

  const wrapper = document.createElement('div');
  wrapper.style.display = 'flex';
  wrapper.style.flexDirection = 'column';
  wrapper.style.alignItems = 'center';
  wrapper.style.transform = 'scale(1.16)';
  wrapper.style.transition = 'transform 0.15s ease';
  wrapper.style.filter = 'drop-shadow(0 4px 10px rgba(0, 91, 84, 0.45))';

  const pill = document.createElement('div');
  pill.style.background = '#005B54';
  pill.style.color = '#ffffff';
  pill.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';
  pill.style.fontSize = '11px';
  pill.style.fontWeight = '800';
  pill.style.padding = '4px 10px';
  pill.style.borderRadius = '9999px';
  pill.style.border = '2px solid #ffffff';
  pill.style.whiteSpace = 'nowrap';
  pill.style.boxShadow = '0 0 0 3px rgba(16, 185, 129, 0.45)';
  pill.textContent = displayScore;

  const arrow = document.createElement('div');
  arrow.style.width = '0';
  arrow.style.height = '0';
  arrow.style.borderLeft = '5px solid transparent';
  arrow.style.borderRight = '5px solid transparent';
  arrow.style.borderTop = '6px solid #005B54';
  arrow.style.marginTop = '-1px';

  wrapper.appendChild(pill);
  wrapper.appendChild(arrow);
  el.appendChild(wrapper);
  return el;
}

function getRasterStyle(tileLayer: 'osm' | 'satellite'): mapboxgl.StyleSpecification {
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

export default function Mapbox3DView({
  features,
  selectedSlug,
  onMarkerClick,
  tileLayer = 'mapbox',
  is3D = true,
  userLocation,
  onMapReady,
  onBoundsChange,
}: Mapbox3DViewProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const selectedMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const hoverPopupRef = useRef<mapboxgl.Popup | null>(null);
  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const prevTileLayerRef = useRef<string>(tileLayer);
  const styleReadyRef = useRef<boolean>(false);
  const lastFlownSlugRef = useRef<string | null>(null);
  const is3DRef = useRef(is3D);
  const tileLayerRef = useRef(tileLayer);
  const onMapReadyRef = useRef(onMapReady);
  const onBoundsChangeRef = useRef(onBoundsChange);
  const onMarkerClickRef = useRef(onMarkerClick);

  const webglGeoJson = useMemo(() => buildWebGLGeoJson(features), [features]);
  const geoJsonRef = useRef<WebGLCafeCollection>(webglGeoJson);

  useEffect(() => {
    is3DRef.current = is3D;
    tileLayerRef.current = tileLayer;
    onMapReadyRef.current = onMapReady;
    onBoundsChangeRef.current = onBoundsChange;
    onMarkerClickRef.current = onMarkerClick;
    geoJsonRef.current = webglGeoJson;
  });

  const envToken = process.env.NEXT_PUBLIC_MAPBOX_TOKEN || '';
  const hasPlaceholderEnv = !envToken || envToken === 'pk.placeholder';
  const [token, setToken] = useState<string>(hasPlaceholderEnv ? '' : envToken);
  const [isLoadingToken, setIsLoadingToken] = useState<boolean>(hasPlaceholderEnv);

  // 1. Fetch Mapbox token from Supabase settings if not configured in env
  useEffect(() => {
    if (token) return;

    let cancelled = false;
    supabaseApi
      .getSetting('mapbox_token')
      .then((dbToken) => {
        if (!cancelled && dbToken) {
          setToken(dbToken);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingToken(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  // 2. Initialize Mapbox GL Map once token is available
  useEffect(() => {
    if (!mapContainerRef.current || !token) return;

    mapboxgl.accessToken = token;

    const initialStyle: string | mapboxgl.StyleSpecification =
      tileLayerRef.current === 'mapbox'
        ? 'mapbox://styles/mapbox/streets-v12'
        : getRasterStyle(tileLayerRef.current);

    const usePitch = is3DRef.current && tileLayerRef.current === 'mapbox';
    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: initialStyle,
      center: BOGOR_LNG_LAT,
      zoom: 14.3,
      pitch: usePitch ? 52 : 0,
      bearing: usePitch ? -15 : 0,
      antialias: true,
    });

    prevTileLayerRef.current = tileLayerRef.current;

    const hoverPopup = new mapboxgl.Popup({
      offset: [0, -14],
      closeButton: false,
      closeOnClick: false,
    });
    hoverPopupRef.current = hoverPopup;

    styleReadyRef.current = false;

    map.on('style.load', () => {
      styleReadyRef.current = true;
      if (tileLayerRef.current === 'mapbox') {
        add3DBuildingsLayer(map);
      }
      ensureCafeClusterLayers(map, geoJsonRef.current);
    });

    // Click on cluster -> smooth zoom to expand cluster
    map.on('click', CLUSTER_CIRCLE_LAYER_ID, (e) => {
      const clusterFeatures = map.queryRenderedFeatures(e.point, {
        layers: [CLUSTER_CIRCLE_LAYER_ID],
      });
      if (!clusterFeatures.length) return;
      const clusterId = clusterFeatures[0].properties?.cluster_id;
      const source = map.getSource(CAFES_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
      if (!source || clusterId === undefined) return;

      source.getClusterExpansionZoom(Number(clusterId), (err, zoom) => {
        if (err) return;
        const coords = (clusterFeatures[0].geometry as GeoJSON.Point).coordinates as [
          number,
          number,
        ];
        map.easeTo({
          center: coords,
          zoom: Math.min((zoom ?? 15) + 0.5, 17.2),
          duration: 500,
        });
      });
    });

    // Click on individual cafe dot -> select cafe
    map.on('click', UNCLUSTERED_POINT_LAYER_ID, (e) => {
      const feature = e.features?.[0];
      const identifier = feature?.properties?.identifier;
      if (identifier) {
        hoverPopup.remove();
        onMarkerClickRef.current(String(identifier));
      }
    });

    // Pointer cursor + lightweight hover tooltip (1 reusable popup)
    map.on('mouseenter', CLUSTER_CIRCLE_LAYER_ID, () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', CLUSTER_CIRCLE_LAYER_ID, () => {
      map.getCanvas().style.cursor = '';
    });

    map.on('mouseenter', UNCLUSTERED_POINT_LAYER_ID, (e) => {
      map.getCanvas().style.cursor = 'pointer';
      const feature = e.features?.[0];
      if (!feature || !feature.properties) return;
      const coords = (feature.geometry as GeoJSON.Point).coordinates.slice() as [number, number];
      const props = feature.properties;
      hoverPopup
        .setLngLat(coords)
        .setDOMContent(
          buildHoverPopupNode({
            name: String(props.name ?? ''),
            subdistrict: String(props.subdistrict ?? 'Kota Bogor'),
            wifi_speed_mbps: Number(props.wifi_speed_mbps ?? 0),
            display_score: String(props.display_score ?? '0.0'),
          }),
        )
        .addTo(map);
    });
    map.on('mouseleave', UNCLUSTERED_POINT_LAYER_ID, () => {
      map.getCanvas().style.cursor = '';
      hoverPopup.remove();
    });

    map.on('moveend', () => {
      if (!onBoundsChangeRef.current) return;
      const b = map.getBounds();
      if (!b) return;
      onBoundsChangeRef.current({
        north: Number(b.getNorth().toFixed(4)),
        south: Number(b.getSouth().toFixed(4)),
        east: Number(b.getEast().toFixed(4)),
        west: Number(b.getWest().toFixed(4)),
      });
    });

    mapRef.current = map;
    onMapReadyRef.current?.(map);

    return () => {
      hoverPopup.remove();
      hoverPopupRef.current = null;
      selectedMarkerRef.current?.remove();
      selectedMarkerRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [token]);

  // 3. Switch Basemap Layer cleanly only when tileLayer changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (prevTileLayerRef.current === tileLayer) return;
    prevTileLayerRef.current = tileLayer;

    if (tileLayer === 'mapbox') {
      styleReadyRef.current = false;
      map.setStyle('mapbox://styles/mapbox/streets-v12');
      if (is3DRef.current) {
        map.easeTo({ pitch: 52, bearing: -15, duration: 800 });
      }
    } else {
      styleReadyRef.current = false;
      map.setStyle(getRasterStyle(tileLayer));
      map.easeTo({ pitch: 0, bearing: 0, duration: 800 });
    }
  }, [tileLayer]);

  // 4. Toggle 3D / 2D Camera Pitch
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (is3D && tileLayer === 'mapbox') {
      map.easeTo({ pitch: 52, bearing: -15, duration: 800 });
    } else {
      map.easeTo({ pitch: 0, bearing: 0, duration: 800 });
    }
  }, [is3D, tileLayer]);

  // 5. Push GeoJSON Updates Straight to GPU Source (Zero DOM rebuild!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const existingSource = map.getSource(CAFES_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
    if (existingSource) {
      existingSource.setData(webglGeoJson);
      return;
    }

    if (styleReadyRef.current || map.isStyleLoaded()) {
      ensureCafeClusterLayers(map, webglGeoJson);
    }
  }, [webglGeoJson]);

  // 6. Render Only 1 Highlighted DOM Marker for Active Selected Cafe + FlyTo
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (selectedMarkerRef.current) {
      selectedMarkerRef.current.remove();
      selectedMarkerRef.current = null;
    }

    if (!selectedSlug) {
      lastFlownSlugRef.current = null;
      return;
    }

    const target = features.find(
      (f) => (f.properties.slug || String(f.properties.id)) === selectedSlug,
    );
    if (!target) return;

    const [lng, lat] = target.geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

    const scoreNum = target.properties.recommendation_score ?? target.properties.nugas_score ?? 0;
    const displayScore =
      scoreNum > 10 ? (scoreNum / 10).toFixed(1) : Number(scoreNum).toFixed(1);

    const pinEl = buildSelectedPinElement(displayScore);
    pinEl.addEventListener('click', (event) => {
      event.stopPropagation();
      onMarkerClickRef.current(selectedSlug);
    });

    selectedMarkerRef.current = new mapboxgl.Marker({
      element: pinEl,
      anchor: 'bottom',
    })
      .setLngLat([lng, lat])
      .addTo(map);

    if (lastFlownSlugRef.current !== selectedSlug) {
      lastFlownSlugRef.current = selectedSlug;
      map.flyTo({
        center: [lng, lat],
        zoom: 16.5,
        pitch: is3DRef.current && tileLayerRef.current === 'mapbox' ? 55 : 0,
        duration: 1000,
      });
    }
  }, [selectedSlug, features]);

  // 7. User GPS Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }

    if (userLocation) {
      const [lat, lng] = userLocation;
      const el = document.createElement('div');
      el.className =
        'w-5 h-5 rounded-full bg-sky-600 border-2 border-white shadow-lg ring-4 ring-sky-400/40 animate-pulse';

      const popupEl = document.createElement('div');
      popupEl.style.fontFamily = 'var(--font-sans), system-ui, sans-serif';
      popupEl.style.fontSize = '12px';
      popupEl.style.fontWeight = '700';
      popupEl.style.color = '#0369a1';
      popupEl.textContent = 'Lokasi Anda Saat Ini';

      const marker = new mapboxgl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(new mapboxgl.Popup({ offset: 12, closeButton: false }).setDOMContent(popupEl))
        .addTo(map);

      userMarkerRef.current = marker;
    }
  }, [userLocation]);

  if (isLoadingToken) {
    return <GoAroundLoader mode="map" label="Memuat peta 3D Bogor…" />;
  }

  if (!token) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#F6F4ED] p-6 text-center">
        <div className="max-w-sm rounded-2xl bg-white p-6 shadow-md border border-slate-200">
          <p className="text-sm font-bold text-slate-900">Token Mapbox belum tersedia</p>
          <p className="mt-1.5 text-xs text-slate-500">
            Pastikan NEXT_PUBLIC_MAPBOX_TOKEN atau pengaturan mapbox_token di Supabase sudah terisi.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative z-0">
      <div ref={mapContainerRef} className="w-full h-full absolute inset-0" />
    </div>
  );
}
