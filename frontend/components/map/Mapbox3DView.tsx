'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import type { PlaceGeoJsonFeature } from '@/lib/types';
import { supabaseApi } from '@/lib/supabase-api';
import { GoAroundLoader } from '@/components/loading/GoAroundLoader';
import {
  buildHoverPopupNode,
  buildSelectedPinElement,
  buildUserLocationElements,
} from './mapbox-pins';
import {
  BOGOR_MAPBOX_CENTER,
  CAFES_SOURCE_ID,
  CLUSTER_CIRCLE_LAYER_ID,
  MAPBOX_STREETS_STYLE,
  UNCLUSTERED_POINT_LAYER_ID,
  type WebGLCafeCollection,
  add3DBuildingsLayer,
  buildWebGLGeoJson,
  ensureCafeClusterLayers,
  getRasterStyle,
} from './mapbox-layers';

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
        ? MAPBOX_STREETS_STYLE
        : getRasterStyle(tileLayerRef.current);

    const usePitch = is3DRef.current && tileLayerRef.current === 'mapbox';
    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: initialStyle,
      center: BOGOR_MAPBOX_CENTER,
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
          zoom: Math.min((zoom ?? 15) + 0.4, 16.5),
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
      map.setStyle(MAPBOX_STREETS_STYLE);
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
      const { markerEl, popupEl } = buildUserLocationElements();

      const marker = new mapboxgl.Marker({ element: markerEl })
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
