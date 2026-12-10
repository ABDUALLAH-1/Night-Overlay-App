import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ZoomIn,
  ZoomOut,
  X,
  MapPin,
  Check,
  Trash2,
  Layers,
  Move,
  PenTool,
  Shield,
  AlertTriangle,
  CreditCard,
  Car,
  Fuel,
  Building2,
  HeartPulse,
  Sparkles,
  Navigation,
  List,
} from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import {
  coordinateEngine,
  pctToErlcLocation,
  calculatePolygonAreaStuds,
  type BoundingZone,
  type InteractivePoint,
  type PolygonVertex,
  type ZoneClassification,
  type InteractiveType,
} from '@/lib/coordinateEngine';
import { toast } from 'sonner';
import { sound } from '@/lib/soundManager';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useTranslation } from '@/i18n';

interface NightMapEditorProps {
  isOpen: boolean;
  onClose: () => void;
}

const CANVAS_SIZE = 2400;

interface RegionTypeOption {
  type: ZoneClassification;
  label: string;
  labelAr: string;
  color: string;
  border: string;
  icon: any;
}

const REGION_TYPES: RegionTypeOption[] = [
  { type: 'safe', label: 'Safe Zone', labelAr: 'منطقة آمنة (Safe Zone)', color: '#22c55e', border: '#16a34a', icon: Shield },
  { type: 'red', label: 'Red / Combat Zone', labelAr: 'منطقة اشتباك (Red Zone)', color: '#ef4444', border: '#dc2626', icon: AlertTriangle },
  { type: 'police', label: 'Police HQ', labelAr: 'مقر الشرطة (Police Dept)', color: '#3b82f6', border: '#2563eb', icon: Building2 },
  { type: 'hospital', label: 'Hospital Zone', labelAr: 'منطقة طبية (Medical Center)', color: '#06b6d4', border: '#0891b2', icon: HeartPulse },
  { type: 'custom', label: 'Custom Zone', labelAr: 'منطقة مخصصة (Custom Zone)', color: '#eab308', border: '#ca8a04', icon: Sparkles },
];

interface PointTypeOption {
  type: InteractiveType;
  label: string;
  labelAr: string;
  category: InteractivePoint['category'];
  color: string;
  icon: any;
  defaultRadius: number;
}

const POINT_TYPES: PointTypeOption[] = [
  { type: 'atm', label: 'ATM Station', labelAr: 'صراف آلي (NightATM)', category: 'atms', color: '#10b981', icon: CreditCard, defaultRadius: 40 },
  { type: 'vehicleshop', label: 'Car Dealership', labelAr: 'معرض سيارات (Dealership)', category: 'dealerships', color: '#a855f7', icon: Car, defaultRadius: 50 },
  { type: 'gas', label: 'Gas Station', labelAr: 'محطة وقود (Gas Station)', category: 'gas', color: '#f97316', icon: Fuel, defaultRadius: 45 },
  { type: 'service', label: 'Service / Store', labelAr: 'متجر / خدمات (Shop)', category: 'services', color: '#38bdf8', icon: Building2, defaultRadius: 40 },
];

export function NightMapEditor({ isOpen, onClose }: NightMapEditorProps) {
  const { language } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapViewportRef = useRef<HTMLDivElement>(null);
  useRegisterWidgetRect('mapEditor', isOpen, containerRef);

  // Editor mode: Polygon region vs Single Interactive Point
  const [editorMode, setEditorMode] = useState<'polygon' | 'point'>('polygon');
  const [isPanMode, setIsPanMode] = useState(false);
  const [showRegistryDrawer, setShowRegistryDrawer] = useState(false);
  const [showExistingOverlays, setShowExistingOverlays] = useState(true);

  // Camera & Navigation
  const [zoom, setZoom] = useState(1.0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const dragStartRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);

  // Active Item Configuration
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('The Farms');
  const [selectedRegionType, setSelectedRegionType] = useState<ZoneClassification>('safe');
  const [selectedPointType, setSelectedPointType] = useState<InteractiveType>('atm');
  const [postalCode, setPostalCode] = useState('604');
  const [interactionRadius, setInteractionRadius] = useState(40);

  // Polygon Vertices
  const [vertices, setVertices] = useState<PolygonVertex[]>([]);
  const [draggingVertexIndex, setDraggingVertexIndex] = useState<number | null>(null);

  // Single Point Placement (for ATMs, Dealerships, etc.)
  const [singlePoint, setSinglePoint] = useState<PolygonVertex | null>(null);

  // Registry state
  const [savedRegions, setSavedRegions] = useState<BoundingZone[]>([]);
  const [savedInteractives, setSavedInteractives] = useState<InteractivePoint[]>([]);

  // Refresh saved items from coordinate engine
  const refreshRegistry = useCallback(() => {
    setSavedRegions(coordinateEngine.getAllZones());
    setSavedInteractives(coordinateEngine.getAllInteractives());
  }, []);

  const handleResetView = useCallback(() => {
    setZoom(1.0);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleClear = useCallback(() => {
    sound.click();
    setVertices([]);
    setSinglePoint(null);
    setEditingId(null);
  }, []);

  useEffect(() => {
    if (isOpen) {
      refreshRegistry();
    }
  }, [isOpen, refreshRegistry]);

  // Keyboard Shortcuts: ESC to close or clear
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (vertices.length > 0 || singlePoint) {
          handleClear();
        } else {
          onClose();
        }
      } else if (e.key === 'r' || e.key === 'R') {
        handleResetView();
      } else if (e.key === 'p' || e.key === 'P') {
        setIsPanMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, vertices, singlePoint, onClose, handleClear, handleResetView]);

  // Calculated Area in studs²
  const areaStuds = useMemo(() => {
    if (vertices.length < 3) return 0;
    return calculatePolygonAreaStuds(vertices);
  }, [vertices]);

  // Color theme for current region/point
  const activeColor = useMemo(() => {
    if (editorMode === 'polygon') {
      const found = REGION_TYPES.find((r) => r.type === selectedRegionType);
      return found?.color || '#22c55e';
    }
    const found = POINT_TYPES.find((p) => p.type === selectedPointType);
    return found?.color || '#10b981';
  }, [editorMode, selectedRegionType, selectedPointType]);

  // ─── Camera Pan & Zoom Handlers ───
  const handleMouseDown = (e: React.MouseEvent) => {
    if (draggingVertexIndex !== null) return;

    // Pan with Middle Mouse Button, Space held, or in Pan Mode
    if (e.button === 1 || isPanMode || e.altKey) {
      e.preventDefault();
      setIsPanning(true);
      dragStartRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      return;
    }

    // Otherwise, in draw mode on Left Click
    if (e.button === 0 && mapViewportRef.current) {
      const rect = mapViewportRef.current.getBoundingClientRect();
      const clickClientX = e.clientX - rect.left;
      const clickClientY = e.clientY - rect.top;

      // Transform from viewport coordinates to 2400x2400 map canvas space
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      const mapX = (clickClientX - centerX - pan.x) / zoom + CANVAS_SIZE / 2;
      const mapY = (clickClientY - centerY - pan.y) / zoom + CANVAS_SIZE / 2;

      // Bounds clamping
      if (mapX < 0 || mapX > CANVAS_SIZE || mapY < 0 || mapY > CANVAS_SIZE) return;

      const pctX = (mapX / CANVAS_SIZE) * 100;
      const pctY = (mapY / CANVAS_SIZE) * 100;
      const vertex = pctToErlcLocation(pctX, pctY);

      if (editorMode === 'polygon') {
        sound.click();
        setVertices((prev) => [...prev, vertex]);
      } else {
        sound.click();
        setSinglePoint(vertex);
      }
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isPanning && dragStartRef.current) {
      const dx = e.clientX - dragStartRef.current.startX;
      const dy = e.clientY - dragStartRef.current.startY;
      setPan({
        x: dragStartRef.current.panX + dx,
        y: dragStartRef.current.panY + dy,
      });
      return;
    }

    if (draggingVertexIndex !== null && mapViewportRef.current) {
      const rect = mapViewportRef.current.getBoundingClientRect();
      const clickClientX = e.clientX - rect.left;
      const clickClientY = e.clientY - rect.top;

      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      const mapX = (clickClientX - centerX - pan.x) / zoom + CANVAS_SIZE / 2;
      const mapY = (clickClientY - centerY - pan.y) / zoom + CANVAS_SIZE / 2;

      const clampedX = Math.max(0, Math.min(CANVAS_SIZE, mapX));
      const clampedY = Math.max(0, Math.min(CANVAS_SIZE, mapY));
      const pctX = (clampedX / CANVAS_SIZE) * 100;
      const pctY = (clampedY / CANVAS_SIZE) * 100;
      const updatedVertex = pctToErlcLocation(pctX, pctY);

      setVertices((prev) => {
        const next = [...prev];
        next[draggingVertexIndex] = updatedVertex;
        return next;
      });
    }
  };

  const handleMouseUp = () => {
    setIsPanning(false);
    setDraggingVertexIndex(null);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const zoomDelta = e.deltaY < 0 ? 0.15 : -0.15;
    setZoom((prev) => Math.min(4.0, Math.max(0.4, prev + zoomDelta)));
  };

  const handleZoomIn = () => setZoom((prev) => Math.min(4.0, prev + 0.25));
  const handleZoomOut = () => setZoom((prev) => Math.max(0.4, prev - 0.25));

  // ─── Vertex Operations ───
  const handleDeleteVertex = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    sound.click();
    setVertices((prev) => prev.filter((_, i) => i !== index));
  };

  // ─── Save Region or Interactive Point ───
  const handleSave = async () => {
    if (editorMode === 'polygon') {
      if (vertices.length < 3) {
        toast.warning(language === 'ar' ? 'المنطقة غير مكتملة' : 'Incomplete Region', {
          description:
            language === 'ar'
              ? 'يجب رسم 3 نقاط على الأقل لتكوين شكل مضلع مكتمل.'
              : 'At least 3 points are required to define a valid polygon.',
        });
        return;
      }

      const id = editingId || `region_${Date.now()}`;
      const minX = Math.min(...vertices.map((v) => v.lx));
      const maxX = Math.max(...vertices.map((v) => v.lx));
      const minZ = Math.min(...vertices.map((v) => v.lz));
      const maxZ = Math.max(...vertices.map((v) => v.lz));

      const newZone: BoundingZone = {
        id,
        name: name.trim() || 'Untitled Region',
        type: selectedRegionType,
        label: `${name} (${selectedRegionType.toUpperCase()})`,
        minX,
        maxX,
        minZ,
        maxZ,
        polygon: vertices,
        areaStuds,
        postalCode: postalCode.trim() || undefined,
        color: activeColor,
      };

      const success = await coordinateEngine.saveRegion(newZone);
      if (success) {
        sound.success();
        toast.success(language === 'ar' ? 'Map Editor (تم الحفظ)' : 'Map Editor (Saved)', {
          description:
            language === 'ar'
              ? `تم حفظ وتفعيل المنطقة [${newZone.name}] بمساحة ${areaStuds.toLocaleString()} studs² بنجاح!`
              : `Region [${newZone.name}] saved successfully with area ${areaStuds.toLocaleString()} studs²!`,
        });
        refreshRegistry();
      } else {
        toast.error(language === 'ar' ? 'خطأ أثناء الحفظ' : 'Save Error', {
          description:
            language === 'ar' ? 'تعذر حفظ المنطقة في قاعدة البيانات.' : 'Failed to save region to database.',
        });
      }
    } else {
      // Single Point Save
      if (!singlePoint) {
        toast.warning(language === 'ar' ? 'نقطة غير محددة' : 'Unset Point', {
          description:
            language === 'ar'
              ? 'انقر على الخريطة أولاً لوضع نقطة الصراف أو المعرض.'
              : 'Click on the map first to place the point.',
        });
        return;
      }

      const pointTypeObj = POINT_TYPES.find((p) => p.type === selectedPointType)!;
      const id = editingId || `${selectedPointType}_${Date.now()}`;

      const newPoint: InteractivePoint = {
        id,
        type: selectedPointType,
        category: pointTypeObj.category,
        name: name.trim() || pointTypeObj.label,
        label: `${name} (${pointTypeObj.label})`,
        x: singlePoint.lx,
        z: singlePoint.lz,
        radius: interactionRadius,
        postalCode: postalCode.trim() || undefined,
        pctX: singlePoint.pctX,
        pctY: singlePoint.pctY,
        worldX: singlePoint.worldX,
        worldZ: singlePoint.worldZ,
      };

      const success = await coordinateEngine.saveInteractive(newPoint);
      if (success) {
        sound.success();
        toast.success(language === 'ar' ? 'Map Editor (تم الحفظ)' : 'Map Editor (Saved)', {
          description:
            language === 'ar'
              ? `تم حفظ نقطة التفاعل [${newPoint.name}] في الرمز البريدي #${postalCode} بنجاح!`
              : `Interactive point [${newPoint.name}] in postal #${postalCode} saved successfully!`,
        });
        refreshRegistry();
      } else {
        toast.error(language === 'ar' ? 'خطأ أثناء الحفظ' : 'Save Error', {
          description:
            language === 'ar' ? 'تعذر حفظ النقطة في قاعدة البيانات.' : 'Failed to save point to database.',
        });
      }
    }
  };

  // ─── Edit Existing Item ───
  const handleSelectExistingZone = (zone: BoundingZone) => {
    setEditorMode('polygon');
    setEditingId(zone.id);
    setName(zone.name);
    setSelectedRegionType(zone.type);
    setPostalCode(zone.postalCode || '');
    if (zone.polygon && zone.polygon.length > 0) {
      setVertices(zone.polygon);
      // Pan camera to center of region
      const avgPctX = zone.polygon.reduce((acc, v) => acc + v.pctX, 0) / zone.polygon.length;
      const avgPctY = zone.polygon.reduce((acc, v) => acc + v.pctY, 0) / zone.polygon.length;
      const targetCanvasX = (avgPctX / 100) * CANVAS_SIZE;
      const targetCanvasY = (avgPctY / 100) * CANVAS_SIZE;
      setPan({
        x: (CANVAS_SIZE / 2 - targetCanvasX) * zoom,
        y: (CANVAS_SIZE / 2 - targetCanvasY) * zoom,
      });
    }
    setShowRegistryDrawer(false);
    toast.info(language === 'ar' ? 'تحميل المنطقة للتحرير' : 'Region Loaded', {
      description:
        language === 'ar'
          ? `تم تحميل [${zone.name}] في المحرر. يمكنك سحب النقاط أو تعديلها الآن.`
          : `Loaded [${zone.name}] in editor. You can modify vertices now.`,
    });
  };

  const handleSelectExistingInteractive = (point: InteractivePoint) => {
    setEditorMode('point');
    setEditingId(point.id);
    setName(point.name);
    setSelectedPointType(point.type);
    setPostalCode(point.postalCode || '');
    setInteractionRadius(point.radius);

    const vertex = pctToErlcLocation(
      point.pctX ?? ((5.5 * point.x + 125.9) / 29700) * 100,
      point.pctY ?? ((5.5 * point.z + 126.9) / 29700) * 100
    );
    setSinglePoint(vertex);

    // Pan camera to point
    const targetCanvasX = (vertex.pctX / 100) * CANVAS_SIZE;
    const targetCanvasY = (vertex.pctY / 100) * CANVAS_SIZE;
    setPan({
      x: (CANVAS_SIZE / 2 - targetCanvasX) * zoom,
      y: (CANVAS_SIZE / 2 - targetCanvasY) * zoom,
    });

    setShowRegistryDrawer(false);
  };

  const handleDeleteItem = async (id: string, type: 'zone' | 'point') => {
    if (type === 'zone') {
      await coordinateEngine.deleteRegion(id);
      toast.info('Map Editor', {
        description: language === 'ar' ? 'تم حذف المنطقة بنجاح.' : 'Region deleted successfully.',
      });
    } else {
      await coordinateEngine.deleteInteractive(id);
      toast.info('Map Editor', {
        description:
          language === 'ar' ? 'تم حذف نقطة التفاعل بنجاح.' : 'Interactive point deleted successfully.',
      });
    }
    refreshRegistry();
    if (editingId === id) {
      handleClear();
    }
  };

  // Teleport player to item
  const handleTeleportTo = (lx: number, lz: number, label: string) => {
    coordinateEngine.updatePosition(lx, lz, postalCode, label);
    sound.popup();
    toast.success('GPS Fast-Travel', {
      description: language === 'ar' ? `تم نقلك إلى إحداثيات [${label}]!` : `Teleported to [${label}]!`,
    });
  };

  // Convert vertices to SVG polygon points string
  const polygonPointsString = useMemo(() => {
    return vertices
      .map((v) => {
        const cx = (v.pctX / 100) * CANVAS_SIZE;
        const cy = (v.pctY / 100) * CANVAS_SIZE;
        return `${cx},${cy}`;
      })
      .join(' ');
  }, [vertices]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[8000] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md select-none">
      <motion.div
        ref={containerRef}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ duration: 0.2 }}
        className="relative w-full max-w-[1400px] h-[92vh] max-h-[950px] bg-card border border-border rounded-2xl shadow-2xl flex flex-col overflow-hidden text-card-foreground"
      >
        {/* ─── Top Header ─── */}
        <div className="flex items-center justify-between px-6 py-3.5 border-b border-border bg-card/95">
          <div className="flex items-center gap-3">
            <div className="size-9 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
              <MapPin size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-foreground tracking-wide">Region Editor</h1>
                <Badge variant="outline" className="text-[10px] uppercase font-mono border-primary/40 text-primary bg-primary/10">
                  DEV TOOL
                </Badge>
                {editingId && (
                  <Badge variant="outline" className="text-[10px] font-mono border-amber-500/40 text-amber-300 bg-amber-500/10">
                    EDITING: {name}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">Draw a region on the ER:LC map to use in configuration.</p>
            </div>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-muted/40 border border-border">
            <button
              onClick={() => {
                setEditorMode('polygon');
                handleClear();
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                editorMode === 'polygon'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <PenTool size={13} />
              <span>{language === 'ar' ? 'مضلع منطقة' : 'Polygon Region'}</span>
            </button>
            <button
              onClick={() => {
                setEditorMode('point');
                handleClear();
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                editorMode === 'point'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <MapPin size={13} />
              <span>{language === 'ar' ? 'نقطة تفاعل' : 'Interactive Point'}</span>
            </button>
          </div>

          {/* Top Right Controls */}
          <div className="flex items-center gap-2">
            {/* Pan Toggle */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsPanMode(!isPanMode)}
              className={`h-8 gap-1.5 text-xs font-mono border-border ${
                isPanMode ? 'bg-primary/20 text-primary border-primary/40' : 'bg-muted/40 text-foreground'
              }`}
              title="Toggle Pan Mode (P)"
            >
              <Move size={13} />
              <span>
                {isPanMode
                  ? (language === 'ar' ? 'سحب الخريطة' : 'Pan Mode')
                  : (language === 'ar' ? 'وضع الرسم' : 'Draw Mode')}
              </span>
            </Button>

            {/* Zoom Controls */}
            <div className="flex items-center rounded-lg bg-muted/30 border border-border overflow-hidden">
              <button
                onClick={handleZoomIn}
                className="p-1.5 hover:bg-muted text-muted-foreground hover:text-foreground transition"
                title="Zoom In"
              >
                <ZoomIn size={15} />
              </button>
              <span className="px-2 text-[11px] font-mono text-muted-foreground border-x border-border">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={handleZoomOut}
                className="p-1.5 hover:bg-muted text-muted-foreground hover:text-foreground transition"
                title="Zoom Out"
              >
                <ZoomOut size={15} />
              </button>
              <button
                onClick={handleResetView}
                className="px-2.5 py-1.5 hover:bg-muted text-xs font-mono text-muted-foreground hover:text-foreground border-l border-border transition"
                title="Reset View (R)"
              >
                Reset
              </button>
            </div>

            {/* Layers Toggle */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowExistingOverlays(!showExistingOverlays)}
              className={`h-8 gap-1.5 text-xs font-mono border-border ${
                showExistingOverlays ? 'bg-primary/20 text-primary border-primary/40' : 'bg-muted/40 text-muted-foreground'
              }`}
              title="Toggle Existing Layers Visibility"
            >
              <Layers size={13} />
              <span>
                {showExistingOverlays
                  ? (language === 'ar' ? 'المعالم: مفعّلة' : 'Overlays: On')
                  : (language === 'ar' ? 'المعالم: مخفية' : 'Overlays: Off')}
              </span>
            </Button>

            {/* Registry Drawer Toggle */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowRegistryDrawer(!showRegistryDrawer)}
              className="h-8 gap-1.5 text-xs bg-card border-border text-foreground hover:bg-muted"
            >
              <List size={14} />
              <span>{language === 'ar' ? 'المناطق المسجلة' : 'Registry'}</span>
              <span className="size-4 rounded-full bg-muted text-[10px] flex items-center justify-center font-mono">
                {savedRegions.length + savedInteractives.length}
              </span>
            </Button>

            {/* Close Button */}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg bg-card hover:bg-destructive/20 text-muted-foreground hover:text-destructive border border-border transition"
              title="Close (ESC)"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* ─── Main Map Canvas Viewport ─── */}
        <div
          ref={mapViewportRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onWheel={handleWheel}
          className={`relative flex-1 bg-[#050608] overflow-hidden select-none ${
            isPanMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
          }`}
        >
          {/* Map Layer with Transform */}
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: CANVAS_SIZE,
              height: CANVAS_SIZE,
              transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: isPanning ? 'none' : 'transform 0.05s ease-out',
            }}
          >
            {/* Official High-Res ER:LC Map Image */}
            <img
              src="./mdt/images/erlc-map.png"
              alt="ER:LC Liberty County Official Map"
              className="w-full h-full object-cover select-none pointer-events-none"
              draggable={false}
            />

            {/* Interactive SVG Geometry Overlay */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox={`0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}`}
            >
              <defs>
                <filter id="glow-green" x="-20%" y="-20%" width="140%" height="140%">
                  <feGaussianBlur stdDeviation="3" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* 1. Existing Saved Regions Overlay */}
              {showExistingOverlays &&
                savedRegions.map((zone) => {
                  if (!zone.polygon || zone.polygon.length < 3) return null;
                  const pts = zone.polygon
                    .map((v) => `${(v.pctX / 100) * CANVAS_SIZE},${(v.pctY / 100) * CANVAS_SIZE}`)
                    .join(' ');
                  const isCurrent = zone.id === editingId;
                  const zoneColor = zone.type === 'safe' ? '#22c55e' : zone.type === 'red' ? '#ef4444' : '#3b82f6';

                  return (
                    <g key={zone.id} className="opacity-75 hover:opacity-100 transition-opacity">
                      <polygon
                        points={pts}
                        fill={zoneColor}
                        fillOpacity={isCurrent ? 0.35 : 0.15}
                        stroke={zoneColor}
                        strokeWidth={isCurrent ? 3 : 1.5}
                        strokeDasharray={isCurrent ? undefined : '4 4'}
                        className="pointer-events-auto cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectExistingZone(zone);
                        }}
                      />
                      {/* Zone Center Label */}
                      {zone.polygon[0] && (
                        <text
                          x={(zone.polygon[0].pctX / 100) * CANVAS_SIZE}
                          y={(zone.polygon[0].pctY / 100) * CANVAS_SIZE - 8}
                          fill="#ffffff"
                          fontSize="13"
                          fontWeight="bold"
                          fontFamily="sans-serif"
                          className="pointer-events-none drop-shadow-md select-none"
                        >
                          {zone.name}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* 2. Existing Saved Interactive Points Overlay */}
              {showExistingOverlays &&
                savedInteractives.map((point) => {
                  const pctX = point.pctX ?? ((5.5 * point.x + 125.9) / 29700) * 100;
                  const pctY = point.pctY ?? ((5.5 * point.z + 126.9) / 29700) * 100;
                  const cx = (pctX / 100) * CANVAS_SIZE;
                  const cy = (pctY / 100) * CANVAS_SIZE;
                  const radiusPixels = (point.radius / 2) * (CANVAS_SIZE / 29700) * 5.5;

                  return (
                    <g
                      key={point.id}
                      className="pointer-events-auto cursor-pointer group"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectExistingInteractive(point);
                      }}
                    >
                      {/* Detection Radius Circle */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={Math.max(12, radiusPixels)}
                        fill={point.type === 'atm' ? '#10b981' : '#a855f7'}
                        fillOpacity="0.18"
                        stroke={point.type === 'atm' ? '#10b981' : '#a855f7'}
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                      />
                      {/* Point Center Dot */}
                      <circle
                        cx={cx}
                        cy={cy}
                        r="6"
                        fill={point.type === 'atm' ? '#10b981' : '#a855f7'}
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                    </g>
                  );
                })}

              {/* 3. Active Polygon Region being drawn / edited */}
              {editorMode === 'polygon' && vertices.length > 0 && (
                <g>
                  {/* Polygon Fill & Outline */}
                  {vertices.length >= 3 && (
                    <polygon
                      points={polygonPointsString}
                      fill={activeColor}
                      fillOpacity="0.25"
                      stroke={activeColor}
                      strokeWidth="2.5"
                      filter="url(#glow-green)"
                    />
                  )}

                  {/* Lines between consecutive vertices */}
                  {vertices.map((v, i) => {
                    const next = vertices[(i + 1) % vertices.length];
                    if (vertices.length < 3 && i === vertices.length - 1) return null;
                    const x1 = (v.pctX / 100) * CANVAS_SIZE;
                    const y1 = (v.pctY / 100) * CANVAS_SIZE;
                    const x2 = (next.pctX / 100) * CANVAS_SIZE;
                    const y2 = (next.pctY / 100) * CANVAS_SIZE;

                    return (
                      <line
                        key={`line-${i}`}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={activeColor}
                        strokeWidth="2.5"
                      />
                    );
                  })}

                  {/* Vertex Control Points (Handles matching screenshot) */}
                  {vertices.map((v, i) => {
                    const cx = (v.pctX / 100) * CANVAS_SIZE;
                    const cy = (v.pctY / 100) * CANVAS_SIZE;

                    return (
                      <g
                        key={`handle-${i}`}
                        className="pointer-events-auto cursor-move group"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          setDraggingVertexIndex(i);
                        }}
                        onContextMenu={(e) => handleDeleteVertex(i, e)}
                      >
                        {/* Outer Glow Handle */}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={7}
                          fill={activeColor}
                          stroke="#ffffff"
                          strokeWidth="2"
                          className="transition-transform group-hover:scale-125"
                          filter="url(#glow-green)"
                        />
                        {/* Vertex Index Number */}
                        <text
                          x={cx + 10}
                          y={cy + 4}
                          fill="#ffffff"
                          fontSize="11"
                          fontWeight="bold"
                          fontFamily="monospace"
                          className="pointer-events-none drop-shadow select-none"
                        >
                          #{i + 1}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {/* 4. Active Single Point being placed */}
              {editorMode === 'point' && singlePoint && (
                <g>
                  {(() => {
                    const cx = (singlePoint.pctX / 100) * CANVAS_SIZE;
                    const cy = (singlePoint.pctY / 100) * CANVAS_SIZE;
                    const radiusPixels = (interactionRadius / 2) * (CANVAS_SIZE / 29700) * 5.5;

                    return (
                      <>
                        {/* Interactive Radius Circle */}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={Math.max(16, radiusPixels)}
                          fill={activeColor}
                          fillOpacity="0.25"
                          stroke={activeColor}
                          strokeWidth="2.5"
                          strokeDasharray="5 5"
                        />
                        {/* Marker Center */}
                        <circle
                          cx={cx}
                          cy={cy}
                          r="8"
                          fill={activeColor}
                          stroke="#ffffff"
                          strokeWidth="2.5"
                          filter="url(#glow-green)"
                        />
                      </>
                    );
                  })()}
                </g>
              )}
            </svg>
          </div>

          {/* Floating Instructions Helper */}
          <div className="absolute top-4 left-4 p-2.5 rounded-xl bg-black/80 backdrop-blur-md border border-white/10 text-xs text-zinc-300 shadow-xl pointer-events-none max-w-xs">
            <div className="flex items-center gap-1.5 font-bold text-white mb-1">
              <PenTool size={13} className="text-emerald-400" />
              <span>{language === 'ar' ? 'إرشادات الرسم والتحكم:' : 'Drawing Instructions:'}</span>
            </div>
            <ul className="space-y-0.5 text-[11px] text-zinc-400">
              <li>{language === 'ar' ? '• انقر على الخريطة لإضافة نقطة في المضلع.' : '• Click map to add a polygon point.'}</li>
              <li>{language === 'ar' ? '• اسحب أي نقطة لتحريك وتعديل موقعها بدقة.' : '• Drag any point to reposition.'}</li>
              <li>{language === 'ar' ? '• كليك يمين على أي نقطة لحذفها.' : '• Right-click any point to delete.'}</li>
              <li>{language === 'ar' ? '• عجلة الماوس للزووم، أو تفعيل زر السحب (P).' : '• Mouse wheel to zoom, or press (P) to pan.'}</li>
            </ul>
          </div>
        </div>

        {/* ─── Bottom Action & Configuration Bar ─── */}
        <div className="px-6 py-4 bg-card border-t border-border flex flex-wrap items-center justify-between gap-4">
          {/* Left: Points Count & Area in Studs² */}
          <div className="flex items-center gap-3">
            <span className="text-xs sm:text-sm font-mono text-muted-foreground">
              Points: <strong className="text-foreground">{vertices.length}</strong> / 10
            </span>
            <span className="text-border">&bull;</span>
            <span className="text-xs sm:text-sm font-mono text-muted-foreground">
              Area: <strong className="text-emerald-400">{areaStuds.toLocaleString()}</strong> studs²
            </span>
          </div>

          {/* Center: Name Input & Type Configuration */}
          <div className="flex flex-1 items-center justify-center gap-2 max-w-2xl min-w-[320px]">
            {/* Region / Item Name */}
            <div className="flex-1 min-w-[160px]">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  editorMode === 'polygon'
                    ? (language === 'ar' ? 'اسم المنطقة (مثال: The Farms)' : 'Region Name (e.g. The Farms)')
                    : (language === 'ar' ? 'اسم النقطة (مثال: ATM #1)' : 'Point Name (e.g. ATM #1)')
                }
                className="h-10 bg-card border-border text-foreground placeholder:text-muted-foreground/60 rounded-xl focus-visible:ring-primary"
              />
            </div>

            {/* Type Selector Dropdown / Badges */}
            {editorMode === 'polygon' ? (
              <select
                value={selectedRegionType}
                onChange={(e) => setSelectedRegionType(e.target.value as ZoneClassification)}
                className="h-10 px-3 rounded-xl bg-card border border-border text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {REGION_TYPES.map((rt) => (
                  <option key={rt.type} value={rt.type} className="bg-card text-foreground">
                    {language === 'ar' ? rt.labelAr : rt.label}
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={selectedPointType}
                onChange={(e) => setSelectedPointType(e.target.value as InteractiveType)}
                className="h-10 px-3 rounded-xl bg-card border border-border text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {POINT_TYPES.map((pt) => (
                  <option key={pt.type} value={pt.type} className="bg-card text-foreground">
                    {language === 'ar' ? pt.labelAr : pt.label}
                  </option>
                ))}
              </select>
            )}

            {/* Postal Code Input */}
            <div className="w-20">
              <Input
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                placeholder="Postal"
                className="h-10 bg-card border-border text-foreground text-center font-mono text-xs rounded-xl"
                title={language === 'ar' ? 'الرمز البريدي للشارع' : 'Street Postal Code'}
              />
            </div>

            {/* Radius Slider if Point Mode */}
            {editorMode === 'point' && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-muted/40 border border-border rounded-xl">
                <span className="text-[11px] font-mono text-muted-foreground whitespace-nowrap">Radius:</span>
                <input
                  type="range"
                  min="20"
                  max="120"
                  value={interactionRadius}
                  onChange={(e) => setInteractionRadius(Number(e.target.value))}
                  className="w-16 accent-primary cursor-pointer"
                />
                <span className="text-[11px] font-mono text-primary w-8">{interactionRadius}s</span>
              </div>
            )}
          </div>

          {/* Right: Clear & Save Buttons */}
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={handleClear}
              className="h-10 px-4 rounded-xl bg-card border-border text-foreground hover:bg-muted"
            >
              Clear
            </Button>

            <Button
              onClick={handleSave}
              className="h-10 px-6 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground font-bold gap-2 shadow-md active:scale-95 transition"
            >
              <Check size={16} />
              <span>Save</span>
            </Button>
          </div>
        </div>

        {/* ─── Collapsible Registry Drawer (Sidebar) ─── */}
        <AnimatePresence>
          {showRegistryDrawer && (
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="absolute top-0 right-0 bottom-0 w-84 sm:w-96 bg-card/95 backdrop-blur-xl border-l border-border z-50 flex flex-col shadow-2xl"
            >
              {/* Drawer Header */}
              <div className="flex items-center justify-between px-5 py-4 border-b border-border">
                <div className="flex items-center gap-2">
                  <Layers size={18} className="text-primary" />
                  <h3 className="font-bold text-foreground text-sm">
                    {language === 'ar' ? 'المناطق والنقاط المسجلة' : 'Registered Points & Zones'}
                  </h3>
                </div>
                <button
                  onClick={() => setShowRegistryDrawer(false)}
                  className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/10"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Saved Zones Section */}
                <div>
                  <div className="flex items-center justify-between text-xs font-bold text-zinc-400 uppercase tracking-wider mb-2">
                    <span>
                      {language === 'ar' ? `المناطق المحفوظة (${savedRegions.length})` : `Saved Zones (${savedRegions.length})`}
                    </span>
                  </div>

                  {savedRegions.length === 0 ? (
                    <div className="p-3 text-center text-xs text-zinc-500 border border-dashed border-white/10 rounded-xl">
                      {language === 'ar' ? 'لا توجد مناطق محفوظة بعد.' : 'No saved zones yet.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {savedRegions.map((zone) => (
                        <div
                          key={zone.id}
                          className="p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 transition flex flex-col gap-2 group"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span
                                className="size-2 rounded-full"
                                style={{
                                  backgroundColor:
                                    zone.type === 'safe'
                                      ? '#22c55e'
                                      : zone.type === 'red'
                                        ? '#ef4444'
                                        : '#3b82f6',
                                }}
                              />
                              <span className="font-bold text-xs text-white">{zone.name}</span>
                            </div>
                            <Badge variant="outline" className="text-[9px] uppercase font-mono border-white/10">
                              {zone.type}
                            </Badge>
                          </div>

                          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                            <span>
                              {language === 'ar' ? `المساحة: ${zone.areaStuds?.toLocaleString() || 0} studs²` : `Area: ${zone.areaStuds?.toLocaleString() || 0} studs²`}
                            </span>
                            {zone.postalCode && <span>#{zone.postalCode}</span>}
                          </div>

                          <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-white/5">
                            <button
                              onClick={() => {
                                const centerLx = (zone.minX + zone.maxX) / 2;
                                const centerLz = (zone.minZ + zone.maxZ) / 2;
                                handleTeleportTo(centerLx, centerLz, zone.name);
                              }}
                              className="px-2 py-1 rounded bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 text-[10px] flex items-center gap-1 transition"
                              title={language === 'ar' ? 'انتقال للموقع' : 'Teleport to Location'}
                            >
                              <Navigation size={10} />
                              <span>{language === 'ar' ? 'انتقال' : 'TP'}</span>
                            </button>
                            <button
                              onClick={() => handleSelectExistingZone(zone)}
                              className="px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[10px] flex items-center gap-1 transition"
                              title={language === 'ar' ? 'تعديل في المحرر' : 'Edit Zone'}
                            >
                              <PenTool size={10} />
                              <span>{language === 'ar' ? 'تعديل' : 'Edit'}</span>
                            </button>
                            <button
                              onClick={() => handleDeleteItem(zone.id, 'zone')}
                              className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[10px] flex items-center gap-1 transition"
                              title={language === 'ar' ? 'حذف' : 'Delete'}
                            >
                              <Trash2 size={10} />
                              <span>{language === 'ar' ? 'حذف' : 'Del'}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Saved Interactives Section */}
                <div>
                  <div className="flex items-center justify-between text-xs font-bold text-zinc-400 uppercase tracking-wider mb-2">
                    <span>
                      {language === 'ar' ? `نقاط التفاعل (${savedInteractives.length})` : `Interactives (${savedInteractives.length})`}
                    </span>
                  </div>

                  {savedInteractives.length === 0 ? (
                    <div className="p-3 text-center text-xs text-zinc-500 border border-dashed border-white/10 rounded-xl">
                      {language === 'ar' ? 'لا توجد نقاط تفاعل مخصصة بعد.' : 'No custom interactive points yet.'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {savedInteractives.map((pt) => (
                        <div
                          key={pt.id}
                          className="p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 transition flex flex-col gap-2 group"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span
                                className="size-2 rounded-full"
                                style={{ backgroundColor: pt.type === 'atm' ? '#10b981' : '#a855f7' }}
                              />
                              <span className="font-bold text-xs text-white">{pt.name}</span>
                            </div>
                            <Badge variant="outline" className="text-[9px] uppercase font-mono border-white/10">
                              {pt.type}
                            </Badge>
                          </div>

                          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                            <span>
                              {language === 'ar' ? `النطاق: ${pt.radius} studs` : `Radius: ${pt.radius} studs`}
                            </span>
                            {pt.postalCode && <span>#{pt.postalCode}</span>}
                          </div>

                          <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-white/5">
                            <button
                              onClick={() => handleTeleportTo(pt.x, pt.z, pt.name)}
                              className="px-2 py-1 rounded bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 text-[10px] flex items-center gap-1 transition"
                            >
                              <Navigation size={10} />
                              <span>{language === 'ar' ? 'انتقال' : 'TP'}</span>
                            </button>
                            <button
                              onClick={() => handleSelectExistingInteractive(pt)}
                              className="px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-[10px] flex items-center gap-1 transition"
                            >
                              <PenTool size={10} />
                              <span>{language === 'ar' ? 'تعديل' : 'Edit'}</span>
                            </button>
                            <button
                              onClick={() => handleDeleteItem(pt.id, 'point')}
                              className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[10px] flex items-center gap-1 transition"
                            >
                              <Trash2 size={10} />
                              <span>{language === 'ar' ? 'حذف' : 'Del'}</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
