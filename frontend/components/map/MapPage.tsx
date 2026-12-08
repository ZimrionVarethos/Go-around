'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FilterBar } from '@/components/places/FilterBar';
import { PlaceDetailDrawer } from '@/components/places/PlaceDetailDrawer';
import { MapControls, MapLegend, type TileLayerType } from './MapControls';
import { RecommendationPanel } from '@/components/places/RecommendationPanel';
import { useBboxPlaces, useRecommendations } from '@/hooks/usePlacesQuery';
import { useToast } from '@/hooks/useToast';
import { ToastContainer } from '@/components/ui/ToastContainer';
import type { PlaceFilters, PlaceGeoJsonFeature } from '@/lib/types';
import {
  DEFAULT_RECOMMENDATION_REQUEST,
  type RecommendationRequest,
} from '@/lib/recommendations';
import { cn } from '@/lib/cn';
import { useSearchContext } from '@/components/search/SearchProvider';
import { GoAroundLoader } from '@/components/loading/GoAroundLoader';
import { trackPublicSpatialQuery } from '@/lib/admin-store';
import { BOGOR_MAPBOX_CENTER } from './mapbox-layers';
import {
  BOGOR_CENTER,
  SORT_TAB_LABELS,
  downloadPlacesGeoJson,
  findSelectedPlace,
  fitMapToPlaces,
  mergeMapFeatures,
  recommendationSortToTab,
  sortTabToRecommendationSort,
  type MapSortTab,
} from './map-utils';
import type mapboxgl from 'mapbox-gl';

// Dynamic import for Mapbox 3D View (client-only, SSR false)
const Mapbox3DView = dynamic(() => import('./Mapbox3DView'), {
  ssr: false,
  loading: () => <GoAroundLoader mode="map" label="Memuat peta 3D Bogor…" />,
});

export function MapPage({ locationEnabled = true }: { locationEnabled?: boolean }) {
  const { searchIntent, openCriteriaTrigger } = useSearchContext();
  // Default: clean map without auto-opened drawer, collapsed left panel pill
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [sortTab, setSortTab] = useState<MapSortTab>('score');
  const [isCollapsed, setIsCollapsed] = useState(true);
  const [panelView, setPanelView] = useState<'results' | 'criteria'>('results');
  const [showLegend, setShowLegend] = useState(false);
  const [mapInstance, setMapInstance] = useState<mapboxgl.Map | null>(null);
  const [tileLayer, setTileLayer] = useState<TileLayerType>('mapbox');
  const [is3D, setIs3D] = useState(true);
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<RecommendationRequest>({
    ...DEFAULT_RECOMMENDATION_REQUEST,
    location: {
      latitude: BOGOR_CENTER[0],
      longitude: BOGOR_CENTER[1],
    },
  });
  const appliedSearchId = useRef<number | null>(null);
  const appliedCriteriaId = useRef<number>(0);
  const hasAutoCentered = useRef(false);
  const skipNextFitBoundsRef = useRef(false);
  const hasInteractedFilterRef = useRef(false);
  const { toasts, showToast, dismissToast } = useToast();

  // Let the opening animation finish before showing the browser's GPS prompt.
  useEffect(() => {
    if (!locationEnabled || typeof window === 'undefined' || !navigator.geolocation) return;

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setUserLocation(coords);
        skipNextFitBoundsRef.current = true;
        setSubmittedRequest((current) => ({
          ...current,
          location: {
            latitude: coords[0],
            longitude: coords[1],
          },
          sort_by: 'distance',
        }));
        setSortTab('nearby');
        showToast('Lokasi GPS Anda terdeteksi. Menampilkan tempat nugas terdekat 📍', 'success', 3000);
      },
      () => {
        // Geolocation denied or unavailable: keep default center silently
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationEnabled]);

  // Center map on user location when detected
  useEffect(() => {
    if (!mapInstance || !userLocation || hasAutoCentered.current) return;
    hasAutoCentered.current = true;
    mapInstance.flyTo({
      center: [userLocation[1], userLocation[0]],
      zoom: 15,
      pitch: is3D && tileLayer === 'mapbox' ? 52 : 0,
      duration: 1200,
    });
  }, [mapInstance, userLocation, is3D, tileLayer]);

  useEffect(() => {
    if (openCriteriaTrigger === 0 || appliedCriteriaId.current === openCriteriaTrigger) return;
    appliedCriteriaId.current = openCriteriaTrigger;
    setIsCollapsed(false);
    setPanelView((prev) => (prev === 'criteria' ? 'results' : 'criteria'));
  }, [openCriteriaTrigger]);

  useEffect(() => {
    if (!searchIntent || appliedSearchId.current === searchIntent.id) return;

    appliedSearchId.current = searchIntent.id;
    trackPublicSpatialQuery(
      searchIntent.mode === 'keyword'
        ? searchIntent.place?.subdistrict || searchIntent.query
        : searchIntent.query,
    );
    setSubmittedRequest((current) => ({
      ...current,
      search_query: searchIntent.mode === 'keyword' ? searchIntent.query : null,
      natural_language_query: searchIntent.mode === 'need' ? searchIntent.query : null,
    }));
    hasInteractedFilterRef.current = true;
    setSelectedSlug(
      searchIntent.mode === 'keyword' && searchIntent.place
        ? searchIntent.place.slug
        : null,
    );
    setIsCollapsed(false);
  }, [searchIntent]);

  useEffect(() => {
    if (!mapInstance || searchIntent?.mode !== 'keyword' || !searchIntent.place) return;

    mapInstance.flyTo({
      center: [searchIntent.place.longitude, searchIntent.place.latitude],
      zoom: 16.2,
      pitch: is3D && tileLayer === 'mapbox' ? 52 : 0,
      duration: 900,
    });
  }, [mapInstance, searchIntent, is3D, tileLayer]);

  const handleToggleLegend = () => {
    setShowLegend((prev) => {
      const next = !prev;
      showToast(
        next ? 'Menampilkan legenda skor kesesuaian spasial 🗺️' : 'Legenda peta disembunyikan',
        'info',
        2500,
      );
      return next;
    });
  };

  const handleSortChange = (newTab: MapSortTab) => {
    setSortTab(newTab);
    setSubmittedRequest((current) => ({
      ...current,
      sort_by: sortTabToRecommendationSort(newTab),
    }));
    setSelectedSlug(null);
    showToast(`Urutan: ${SORT_TAB_LABELS[newTab]}`, 'info', 2000);
  };

  const [filters, setFilters] = useState<PlaceFilters>({
    sort_by: 'nugas_score',
    order: 'desc',
  });

  const {
    data: recommendationResponse,
    isPending: isRecommendationPending,
    isFetching: isRecommendationFetching,
    isError: isRecommendationError,
    refetch: retryRecommendations,
  } = useRecommendations(submittedRequest);

  const places = useMemo(
    () => recommendationResponse?.data ?? [],
    [recommendationResponse?.data],
  );
  const totalSpots = recommendationResponse?.meta.total ?? places.length;

  // Query all active geojson markers once (GPU WebGL clustering handles 2800+ points smoothly without refetching on pan)
  const { data: bboxResponse } = useBboxPlaces(filters);

  // Recommendation markers take precedence over matching dataset markers.
  const mapFeatures = useMemo<PlaceGeoJsonFeature[]>(
    () => mergeMapFeatures(bboxResponse?.features ?? [], places, 200),
    [bboxResponse?.features, places],
  );

  useEffect(() => {
    if (!mapInstance || places.length === 0) return;

    // Don't zoom all the way out across 2,800+ points on initial default load
    if (!hasInteractedFilterRef.current) return;

    if (skipNextFitBoundsRef.current) {
      skipNextFitBoundsRef.current = false;
      return;
    }

    fitMapToPlaces(mapInstance, places, { is3D, tileLayer });
  }, [mapInstance, places, is3D, tileLayer]);

  // Zoom In
  const handleZoomIn = () => {
    mapInstance?.zoomIn({ duration: 300 });
  };

  // Zoom Out
  const handleZoomOut = () => {
    mapInstance?.zoomOut({ duration: 300 });
  };

  // Reset Compass (Back to North & Bogor Center)
  const handleResetCompass = () => {
    if (mapInstance) {
      mapInstance.flyTo({
        center: BOGOR_MAPBOX_CENTER,
        zoom: 14.3,
        pitch: is3D && tileLayer === 'mapbox' ? 52 : 0,
        bearing: is3D && tileLayer === 'mapbox' ? -15 : 0,
        duration: 1200,
      });
    }
    showToast('Peta di-reset ke pandangan utama Bogor (Utara ↑)', 'info', 2500);
  };

  // Geolocation trigger
  const handleLocate = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      showToast('Perangkat tidak mendukung geolokasi GPS', 'error', 3000);
      return;
    }

    skipNextFitBoundsRef.current = true;

    if (userLocation && mapInstance) {
      mapInstance.flyTo({
        center: [userLocation[1], userLocation[0]],
        zoom: 16,
        pitch: is3D && tileLayer === 'mapbox' ? 52 : 0,
        duration: 1200,
      });
    }

    showToast('Mencari sinyal GPS Anda... 📡', 'info', 2500);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setUserLocation(coords);
        skipNextFitBoundsRef.current = true;
        setSubmittedRequest((current) => ({
          ...current,
          location: {
            latitude: coords[0],
            longitude: coords[1],
          },
          sort_by: 'distance',
        }));
        if (mapInstance) {
          mapInstance.flyTo({
            center: [coords[1], coords[0]],
            zoom: 16,
            pitch: is3D && tileLayer === 'mapbox' ? 52 : 0,
            duration: 1200,
          });
        }
        setSortTab('nearby');
        setSelectedSlug(null);
        showToast('Lokasi ditemukan. Rekomendasi terdekat sedang diperbarui.', 'success', 3500);
      },
      (err) => {
        skipNextFitBoundsRef.current = false;
        console.warn('Geolocation error:', err);
        showToast(
          'Izin lokasi tidak diberikan atau GPS belum aktif di perangkat Anda',
          'warning',
          4000,
        );
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleRecommendationSubmit = (request: RecommendationRequest) => {
    hasInteractedFilterRef.current = true;
    trackPublicSpatialQuery(request.search_query || request.natural_language_query || undefined);
    setSubmittedRequest({
      ...request,
      location: userLocation
        ? { latitude: userLocation[0], longitude: userLocation[1] }
        : request.location,
    });
    setSortTab(recommendationSortToTab(request.sort_by));
    setSelectedSlug(null);
  };

  const handleDownloadGeoJson = () => {
    downloadPlacesGeoJson(mapFeatures);
  };

  const selectedInitialPlace = useMemo(
    () => findSelectedPlace(selectedSlug, places, mapFeatures),
    [mapFeatures, places, selectedSlug],
  );

  return (
    <>
      {/* Full-Canvas Mapbox 3D Map in background */}
      <Mapbox3DView
        features={mapFeatures}
        selectedSlug={selectedSlug}
        onMarkerClick={(slug) => {
          setSelectedSlug(slug);
          if (typeof window !== 'undefined' && window.innerWidth < 768) {
            setIsCollapsed(true);
          }
        }}
        tileLayer={tileLayer}
        is3D={is3D}
        userLocation={userLocation}
        onMapReady={setMapInstance}
      />

      {/* Floating Filter Bar (Below topbar) */}
      <div className="absolute top-[76px] sm:top-[88px] left-0 right-0 sm:left-6 sm:right-6 md:right-auto z-[400] pointer-events-auto px-3 sm:px-0">
        <FilterBar
          filters={filters}
          onFilterChange={setFilters}
          recommendationRequest={submittedRequest}
          onRecommendationRequestChange={(nextRequest) => {
            hasInteractedFilterRef.current = true;
            trackPublicSpatialQuery();
            setSubmittedRequest(nextRequest);
            setIsCollapsed(false);
          }}
          className="max-w-full"
        />
      </div>

      {/* Floating Left Sidebar Panel ("Rekomendasi Nugas Bogor")
          - Mobile: bottom sheet
          - Desktop: left sidebar */}
      <RecommendationPanel
        isCollapsed={isCollapsed}
        onToggleCollapse={(collapsed) => {
          setIsCollapsed(collapsed);
          if (!collapsed && typeof window !== 'undefined' && window.innerWidth < 768) {
            setSelectedSlug(null);
          }
        }}
        view={panelView}
        onViewChange={setPanelView}
        sortTab={sortTab}
        onSortChange={handleSortChange}
        places={places}
        totalCount={totalSpots}
        selectedSlug={selectedSlug}
        onSelectPlace={(slug) => {
          setSelectedSlug(slug);
          if (typeof window !== 'undefined' && window.innerWidth < 768) {
            setIsCollapsed(true);
          }
        }}
        onDownloadGeoJson={handleDownloadGeoJson}
        onToast={showToast}
        showLegend={showLegend}
        onToggleLegend={handleToggleLegend}
        recommendationRequest={submittedRequest}
        onSubmitRecommendation={handleRecommendationSubmit}
        onRequestLocation={handleLocate}
        isRecommendationLoading={isRecommendationPending || isRecommendationFetching}
        recommendationError={isRecommendationError}
        onRetryRecommendation={() => {
          void retryRecommendations();
        }}
      />

      {/* Floating Right Selected Place Detail Drawer
          - Mobile: bottom sheet full-width
          - Desktop: right side panel */}
      {selectedSlug && (
        <>
          {/* Desktop drawer (md+) */}
          <div className="hidden md:block absolute top-[88px] right-6 z-[400] pointer-events-auto">
            <PlaceDetailDrawer
              slug={selectedSlug}
              initialPlace={selectedInitialPlace}
              onClose={() => setSelectedSlug(null)}
              onToast={showToast}
            />
          </div>
          {/* Mobile bottom sheet */}
          <div className="md:hidden absolute bottom-0 left-0 right-0 z-[450] pointer-events-auto">
            <PlaceDetailDrawer
              slug={selectedSlug}
              initialPlace={selectedInitialPlace}
              onClose={() => setSelectedSlug(null)}
              isMobileSheet
              onToast={showToast}
            />
          </div>
        </>
      )}

      {/* Mobile Floating Legend (shown conditionally) */}
      {showLegend && (
        <div className="sm:hidden absolute top-[124px] right-3 z-[450] pointer-events-auto animate-in fade-in zoom-in-95 duration-200">
          <MapLegend onClose={() => setShowLegend(false)} />
        </div>
      )}

      {/* Floating Bottom-Right Map Controls & Suitability Legend */}
      <div
        className={cn(
          'absolute bottom-[136px] sm:bottom-[144px] right-3 sm:right-6 z-[350] flex items-end gap-3 pointer-events-auto transition-all duration-300',
          selectedSlug
            ? 'md:bottom-7 md:right-[396px] lg:right-[456px]'
            : 'md:right-6',
        )}
      >
        {showLegend && (
          <div className="hidden sm:block animate-in fade-in zoom-in-95 duration-200">
            <MapLegend onClose={() => setShowLegend(false)} />
          </div>
        )}

        <MapControls
          onZoomIn={handleZoomIn}
          onZoomOut={handleZoomOut}
          onLocate={handleLocate}
          onResetCompass={handleResetCompass}
          currentLayer={tileLayer}
          onChangeLayer={setTileLayer}
          is3D={is3D}
          onToggle3D={() => {
            setIs3D((prev) => {
              const next = !prev;
              showToast(next ? 'Mode Peta 3D aktif' : 'Mode Peta 2D aktif', 'info', 2000);
              return next;
            });
          }}
          onToast={showToast}
        />
      </div>

      {/* Global Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
