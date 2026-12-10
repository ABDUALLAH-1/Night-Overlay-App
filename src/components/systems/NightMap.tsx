import { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Radio,
  X,
  Compass,
  Layers,
  CreditCard,
  Shield,
  Car,
  Fuel,
  AlertTriangle,
  MapPin,
  ChevronUp,
} from 'lucide-react';
import {
  useCoordinates,
  erlcLocationToPercent,
  ERLC_ZONES,
} from '@/lib/coordinateEngine';
import { ErlcToolsTileMap } from './ErlcToolsTileMap';
import {
  ALL_ERLC_TOOLS_POINTS,
  ERLC_TOOLS_ATMS,
  ERLC_TOOLS_BUILDINGS,
  ERLC_TOOLS_LANDMARKS,
  type ErlcMapPoint,
} from '@/lib/erlcMapDataLoader';
import type { CharacterData } from '@/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';

interface NightMapProps {
  isOpen: boolean;
  onClose: () => void;
  character: CharacterData;
}

export interface MapLayersState {
  atms: boolean;
  services: boolean;
  dealerships: boolean;
  gas: boolean;
  landmarks: boolean;
  zones: boolean;
  postals: boolean;
}

const DEFAULT_LAYERS: MapLayersState = {
  atms: true,
  services: true,
  dealerships: true,
  gas: true,
  landmarks: true,
  zones: true,
  postals: true,
};

const MAP_CANVAS_SIZE = 1800;

export function NightMap({ isOpen, onClose, character }: NightMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('county-map', isOpen, containerRef);

  const { x, z, postalCode, streetName, activeZoneDetails, isLiveApiConnected } = useCoordinates();

  // ─── Keyboard Controls (Escape or X closes map) ───
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if (e.key === 'Escape' || e.key.toLowerCase() === 'x') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, onClose]);

  // ─── Map Layer Filters ───
  const [layers, setLayers] = useState<MapLayersState>(DEFAULT_LAYERS);
  const [layersOpen, setLayersOpen] = useState(true);

  // ─── 2D Map Pan & Zoom ───
  const [zoom, setZoom] = useState(0.65);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const dragStartRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);

  // ─── Selected Landmark from official ER:LC Tools ───
  const [selectedLandmark, setSelectedLandmark] = useState<ErlcMapPoint | null>(null);

  // ─── Layer Counts & Filtered Lists (Official ER:LC Tools) ───
  const counts = useMemo(
    () => ({
      atms: ERLC_TOOLS_ATMS.length, // Exactly 11
      services: ERLC_TOOLS_BUILDINGS.filter(
        (b) => b.category === 'services' || b.category === 'shops'
      ).length,
      dealerships: ERLC_TOOLS_BUILDINGS.filter((b) => b.category === 'dealerships').length,
      gas: ERLC_TOOLS_BUILDINGS.filter((b) => b.category === 'gas').length,
      landmarks: ERLC_TOOLS_LANDMARKS.length,
      zones: ERLC_ZONES.length,
    }),
    []
  );

  const visiblePois = useMemo(() => {
    return ALL_ERLC_TOOLS_POINTS.filter((poi) => {
      if (poi.category === 'atms' && !layers.atms) return false;
      if (poi.category === 'services' && !layers.services) return false;
      if (poi.category === 'shops' && !layers.services) return false;
      if (poi.category === 'dealerships' && !layers.dealerships) return false;
      if (poi.category === 'gas' && !layers.gas) return false;
      if (poi.category === 'landmarks' && !layers.landmarks) return false;
      return true;
    });
  }, [layers]);

  const visibleZones = layers.zones ? ERLC_ZONES : [];
  const activeLayersCount = Object.values(layers).filter(Boolean).length;

  const selectAllLayers = () => {
    setLayers({
      atms: true,
      services: true,
      dealerships: true,
      gas: true,
      landmarks: true,
      zones: true,
      postals: true,
    });
  };

  const clearAllLayers = () => {
    setLayers({
      atms: false,
      services: false,
      dealerships: false,
      gas: false,
      landmarks: false,
      zones: false,
      postals: false,
    });
  };

  // x/z already are ER:LC API LocationX/LocationZ; converting them from
  // world studs again displaced the player marker across the map.
  const playerPercent = erlcLocationToPercent(x, z);

  const handleMapMouseDown = (e: React.MouseEvent) => {
    setIsPanning(true);
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMapMouseMove = (e: React.MouseEvent) => {
    if (!isPanning || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.startX;
    const dy = e.clientY - dragStartRef.current.startY;
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    });
  };

  const handleMapMouseUp = () => {
    setIsPanning(false);
  };

  const handleWheelZoom = (e: React.WheelEvent) => {
    e.preventDefault();
    const zoomDelta = e.deltaY < 0 ? 0.1 : -0.1;
    setZoom((prev) => Math.min(3.0, Math.max(0.35, prev + zoomDelta)));
  };

  const handleRecenter = () => {
    setZoom(1.1);
    const offsetX = (50 - playerPercent.pctX) * (MAP_CANVAS_SIZE / 100);
    const offsetY = (50 - playerPercent.pctY) * (MAP_CANVAS_SIZE / 100);
    setPan({ x: offsetX, y: offsetY });
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto p-4 select-none font-sans"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={containerRef}
        data-interactive="true"
        className="w-[1150px] max-w-[96vw] h-[740px] max-h-[92vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl pointer-events-auto"
      >
        {/* Header */}
        <header className="h-14 flex-shrink-0 bg-card border-b border-border px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="size-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shadow-sm">
              <Compass className="size-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-foreground">NightMap</h1>
              <div className="text-xs text-muted-foreground font-mono">
                {streetName || 'Night Town RP'} {postalCode ? `• Postal ${postalCode}` : ''}
              </div>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="size-8 text-muted-foreground hover:text-foreground"
            title="Close"
          >
            <X className="size-4" />
          </Button>
        </header>

        {/* Map Area */}
        <main className="flex-1 relative bg-background overflow-hidden">
          <div
              className="relative w-full h-full cursor-grab active:cursor-grabbing overflow-hidden flex items-center justify-center bg-background"
              onMouseDown={handleMapMouseDown}
              onMouseMove={handleMapMouseMove}
              onMouseUp={handleMapMouseUp}
              onWheel={handleWheelZoom}
            >
              <div
                className="relative flex-shrink-0 transition-transform duration-75 select-none"
                style={{
                  width: `${MAP_CANVAS_SIZE}px`,
                  height: `${MAP_CANVAS_SIZE}px`,
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
              >
                <ErlcToolsTileMap zoom={zoom} />

                {/* Dynamic Visible POIs based on active layers (From ER:LC Tools) */}
                {visiblePois.map((poi) => {
                  const getMarkerStyle = () => {
                    switch (poi.category) {
                      case 'atms':
                        return {
                          bg: 'bg-emerald-500',
                          border: 'border-white',
                          shadow: 'shadow-[0_0_8px_rgba(16,185,129,0.8)]',
                          label: 'ATM Station',
                          color: 'text-emerald-400',
                          size: 'size-3.5',
                        };
                      case 'services':
                        return {
                          bg: 'bg-sky-500',
                          border: 'border-white',
                          shadow: 'shadow-[0_0_8px_rgba(14,165,233,0.8)]',
                          label: 'Service',
                          color: 'text-sky-400',
                          size: 'size-3.5',
                        };
                      case 'shops':
                        return {
                          bg: 'bg-purple-500',
                          border: 'border-white',
                          shadow: 'shadow-[0_0_8px_rgba(168,85,247,0.8)]',
                          label: 'Store / Commercial',
                          color: 'text-purple-400',
                          size: 'size-3',
                        };
                      case 'dealerships':
                        return {
                          bg: 'bg-amber-500',
                          border: 'border-white',
                          shadow: 'shadow-[0_0_8px_rgba(245,158,11,0.8)]',
                          label: 'Dealership / Garage',
                          color: 'text-amber-400',
                          size: 'size-3.5',
                        };
                      case 'gas':
                        return {
                          bg: 'bg-orange-500',
                          border: 'border-white',
                          shadow: 'shadow-[0_0_8px_rgba(249,115,22,0.8)]',
                          label: 'Gas Station',
                          color: 'text-orange-400',
                          size: 'size-3.5',
                        };
                      case 'landmarks':
                        return {
                          bg: 'bg-slate-300',
                          border: 'border-slate-900',
                          shadow: 'shadow-[0_0_6px_rgba(255,255,255,0.7)]',
                          label: 'Landmark / District',
                          color: 'text-slate-200',
                          size: 'size-2.5',
                        };
                    }
                  };

                  const markerStyle = getMarkerStyle();

                  return (
                    <div
                      key={poi.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedLandmark(poi);
                      }}
                      style={{
                        left: `${poi.pctX}%`,
                        top: `${poi.pctY}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer group pointer-events-auto z-20 flex flex-col items-center"
                    >
                      <div
                        className={`${markerStyle.size} rounded-full border-2 ${markerStyle.border} ${markerStyle.bg} ${markerStyle.shadow} transition-transform group-hover:scale-150`}
                      />

                      {/* Postal Code Pill directly on map when postal layer enabled */}
                      {layers.postals && poi.postalCode && (
                        <span className="mt-0.5 px-1.5 py-0.5 rounded bg-card/90 border border-border text-[9.5px] font-mono font-bold text-foreground shadow-sm pointer-events-none whitespace-nowrap">
                          {poi.postalCode}
                        </span>
                      )}

                      {/* Hover Tooltip Card */}
                      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 hidden group-hover:block z-40 pointer-events-none">
                        <Card className="bg-card/95 text-foreground border border-border shadow-2xl p-2.5 text-xs whitespace-nowrap flex flex-col gap-0.5 rounded-xl">
                          <div className="font-semibold flex items-center gap-1.5 text-foreground">
                            <span className={`size-2 rounded-full ${markerStyle.bg}`} />
                            <span>{poi.name}</span>
                          </div>
                          <div className="flex items-center gap-2 text-muted-foreground font-mono text-[10px]">
                            <span className={markerStyle.color}>{markerStyle.label}</span>
                            <span>•</span>
                            <span>X: {Math.round(poi.worldX)} Z: {Math.round(poi.worldZ)}</span>
                          </div>
                        </Card>
                      </div>
                    </div>
                  );
                })}

                {/* Visible Safe & Red Zones */}
                {visibleZones.map((zone) => {
                  const centerStudX = (zone.minX + zone.maxX) / 2;
                  const centerStudZ = (zone.minZ + zone.maxZ) / 2;
                  const pct = erlcLocationToPercent(centerStudX, centerStudZ);

                  return (
                    <div
                      key={zone.id}
                      style={{
                        left: `${pct.pctX}%`,
                        top: `${pct.pctY}%`,
                      }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10"
                    >
                      <Badge
                        variant="outline"
                        className={`text-xs font-mono font-semibold uppercase tracking-wider ${
                          zone.type === 'safe'
                            ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10 shadow-[0_0_12px_rgba(16,185,129,0.15)]'
                            : 'border-rose-500/40 text-rose-400 bg-rose-500/10 shadow-[0_0_12px_rgba(244,63,94,0.15)]'
                        }`}
                      >
                        {zone.type === 'safe' ? 'Safe Zone' : 'Red Zone'}
                      </Badge>
                    </div>
                  );
                })}

                {/* Player Marker */}
                <div
                  style={{
                    left: `${playerPercent.pctX}%`,
                    top: `${playerPercent.pctY}%`,
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-none"
                >
                  <span className="absolute -inset-3 rounded-full bg-primary/20 animate-ping" />
                  <span className="absolute -inset-1.5 rounded-full bg-primary/40" />

                  <div className="relative size-4 rounded-full bg-primary border-2 border-background flex items-center justify-center shadow-md">
                    <div className="size-1.5 rounded-full bg-primary-foreground" />
                  </div>

                  <div className="absolute top-5 left-1/2 -translate-x-1/2 bg-card border border-border text-foreground text-xs font-semibold px-2 py-0.5 rounded shadow-sm font-mono whitespace-nowrap flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-primary" />
                    <span>{character.name}</span>
                  </div>
                </div>
              </div>

              {/* Floating Layer Control Panel (Top-Right) */}
              <div
                className="absolute top-4 right-4 z-40"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                <AnimatePresence initial={false} mode="wait">
                  {!layersOpen ? (
                    <motion.div
                      key="collapsed"
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.12 }}
                    >
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setLayersOpen(true)}
                        className="h-8 gap-2 bg-card/90 backdrop-blur-md border-border text-foreground text-xs shadow-lg hover:bg-muted active:scale-[0.98] transition-all font-mono"
                      >
                        <Layers className="size-3.5 text-primary" />
                        <span>Map Layers</span>
                        <Badge variant="blue" className="text-[10px] px-1.5 py-0 font-mono">
                          {activeLayersCount}/7
                        </Badge>
                      </Button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="expanded"
                      initial={{ opacity: 0, y: -8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8, scale: 0.96 }}
                      transition={{ duration: 0.15 }}
                    >
                      <Card className="w-64 bg-card/95 backdrop-blur-xl border border-border shadow-2xl p-3.5 rounded-2xl flex flex-col gap-3">
                        {/* Header */}
                        <div className="flex items-center justify-between border-b border-border/80 pb-2">
                          <div className="flex items-center gap-2">
                            <div className="size-6 rounded-md bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
                              <Layers className="size-3.5" />
                            </div>
                            <div>
                              <div className="text-xs font-semibold text-foreground">Map Layers</div>
                              <div className="text-[11px] text-muted-foreground font-mono">
                                {visiblePois.length + (layers.zones ? visibleZones.length : 0)} markers visible
                              </div>
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setLayersOpen(false)}
                            className="size-6 text-muted-foreground hover:text-foreground active:scale-[0.95]"
                            title="Collapse Panel"
                          >
                            <ChevronUp className="size-3.5" />
                          </Button>
                        </div>

                        {/* Quick Action Bar (All / None) */}
                        <div className="flex items-center justify-between text-[11px] font-mono px-0.5">
                          <span className="text-muted-foreground">Filter Categories</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={selectAllLayers}
                              className="text-primary hover:underline transition font-semibold"
                            >
                              All
                            </button>
                            <span className="text-muted-foreground/60">•</span>
                            <button
                              type="button"
                              onClick={clearAllLayers}
                              className="text-muted-foreground hover:text-foreground hover:underline transition"
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        {/* Layer Checkboxes */}
                        <div className="flex flex-col gap-1.5">
                          {/* 1. ATMs */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.atms}
                                onCheckedChange={(checked) =>
                                   setLayers((prev) => ({ ...prev, atms: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <CreditCard className="size-3.5 text-emerald-400" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  NightATMs
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              ({counts.atms})
                            </span>
                          </label>

                          {/* 2. Services */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.services}
                                onCheckedChange={(checked) =>
                                  setLayers((prev) => ({ ...prev, services: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <Shield className="size-3.5 text-sky-400" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  Services & Spawns
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              ({counts.services})
                            </span>
                          </label>

                          {/* 3. Dealerships */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.dealerships}
                                onCheckedChange={(checked) =>
                                  setLayers((prev) => ({ ...prev, dealerships: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <Car className="size-3.5 text-amber-400" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  Dealerships
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              ({counts.dealerships})
                            </span>
                          </label>

                          {/* 4. Gas & Fuel */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.gas}
                                onCheckedChange={(checked) =>
                                  setLayers((prev) => ({ ...prev, gas: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <Fuel className="size-3.5 text-orange-400" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  Gas & Fuel
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              ({counts.gas})
                            </span>
                          </label>

                          {/* 5. Landmarks & Districts */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.landmarks}
                                onCheckedChange={(checked) =>
                                  setLayers((prev) => ({ ...prev, landmarks: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <Compass className="size-3.5 text-muted-foreground" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  Landmarks & Districts
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              ({counts.landmarks})
                            </span>
                          </label>

                          {/* 6. Safe / Red Zones */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.zones}
                                onCheckedChange={(checked) =>
                                  setLayers((prev) => ({ ...prev, zones: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <AlertTriangle className="size-3.5 text-rose-400" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  Safe & Red Zones
                                </span>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-muted-foreground">
                              ({counts.zones})
                            </span>
                          </label>

                          {/* 6. Postal Code Labels */}
                          <label className="flex items-center justify-between p-1.5 rounded-lg hover:bg-muted/50 cursor-pointer transition select-none group border-t border-border/50 pt-2 mt-0.5">
                            <div className="flex items-center gap-2.5">
                              <Checkbox
                                checked={layers.postals}
                                onCheckedChange={(checked) =>
                                  setLayers((prev) => ({ ...prev, postals: !!checked }))
                                }
                              />
                              <div className="flex items-center gap-1.5">
                                <MapPin className="size-3.5 text-muted-foreground" />
                                <span className="text-xs font-medium text-foreground group-hover:text-primary transition-colors">
                                  Postal Codes
                                </span>
                              </div>
                            </div>
                            <Badge variant="outline" className="text-[10px] px-1 py-0 font-mono text-muted-foreground">
                              Overlay
                            </Badge>
                          </label>
                        </div>
                      </Card>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Active Zone Badge */}
              {activeZoneDetails && (
                <div className="absolute bottom-4 left-4 z-40 pointer-events-none">
                  <Card
                    className={`flex items-center gap-2 px-3 py-1.5 border-l-4 shadow-lg bg-card/90 backdrop-blur-sm ${
                      activeZoneDetails.type === 'safe'
                        ? 'border-l-emerald-500'
                        : 'border-l-rose-500'
                    }`}
                  >
                    <span
                      className={`text-xs font-mono font-bold uppercase tracking-wider ${
                        activeZoneDetails.type === 'safe' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {activeZoneDetails.type === 'safe' ? 'Safe Zone' : 'Red Zone'}
                    </span>
                    <span className="text-muted-foreground text-xs">•</span>
                    <span className="text-foreground font-medium text-xs">
                      {activeZoneDetails.name}
                    </span>
                  </Card>
                </div>
              )}

              {/* Selected Landmark Card */}
              <AnimatePresence>
                {selectedLandmark && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    className="absolute bottom-4 left-4 z-40"
                  >
                    <Card className="bg-card border-border shadow-xl p-4 text-xs max-w-sm flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="text-foreground font-semibold text-sm">
                            {selectedLandmark.name}
                          </div>
                          {selectedLandmark.postalCode && (
                            <div className="text-muted-foreground font-mono text-xs mt-0.5">
                              Postal {selectedLandmark.postalCode}
                            </div>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => setSelectedLandmark(null)}
                          className="size-6 text-muted-foreground hover:text-foreground"
                        >
                          <X className="size-3.5" />
                        </Button>
                      </div>

                    </Card>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
        </main>

        {/* Footer */}
        <footer className="h-[52px] flex-shrink-0 bg-card border-t border-border px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Badge variant="outline" className="font-mono text-xs text-muted-foreground border-border bg-muted/30">
              X: {Math.round(x)} • Z: {Math.round(z)}
            </Badge>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 bg-muted/40 p-1 rounded-md border border-border">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setZoom((prev) => Math.min(3.0, prev + 0.2))}
                  className="size-7 text-muted-foreground hover:text-foreground"
                  title="Zoom In"
                >
                  <ZoomIn className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setZoom((prev) => Math.max(0.35, prev - 0.2))}
                  className="size-7 text-muted-foreground hover:text-foreground"
                  title="Zoom Out"
                >
                  <ZoomOut className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setZoom(0.65);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="size-7 text-muted-foreground hover:text-foreground"
                  title="Reset"
                >
                  <RotateCcw className="size-3.5" />
                </Button>
              </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRecenter}
                className="h-7 text-xs font-mono"
              >
                Recenter
              </Button>

            <div
              className={`h-7 px-2 text-xs font-mono gap-1.5 border rounded-md flex items-center ${
                isLiveApiConnected
                  ? 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10'
                  : 'border-border text-muted-foreground'
              }`}
              title="ER:LC API sync status"
            >
              <Radio className={`size-3 ${isLiveApiConnected ? 'animate-pulse' : ''}`} />
              <span>{isLiveApiConnected ? 'ER:LC Live' : 'ER:LC Offline'}</span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
