import { ErlcToolsTileMap } from '@/components/systems/ErlcToolsTileMap';
import { erlcLocationToPercent } from '@/lib/coordinateEngine';

export interface MapPinned {
  id: string;
  label: string;
  coords?: { x: number; y: number };
}

/** The county map with one pin per call; the selected call's pin stands out. */
export function CallMap({ pins, selected, onSelect }: { pins: MapPinned[]; selected: string; onSelect: (id: string) => void }) {
  return (
    <div className="hidden md:flex w-[46%] shrink-0 items-center justify-center p-4 border-s border-border">
      <div className="relative w-full max-h-full aspect-square" dir="ltr">
        <ErlcToolsTileMap />
        {pins.map((pin) => {
          if (!pin.coords) return null;
          const { pctX, pctY } = erlcLocationToPercent(pin.coords.x, pin.coords.y);
          return (
            <button
              key={pin.id}
              type="button"
              title={pin.label}
              aria-label={pin.label}
              onClick={() => onSelect(pin.id)}
              style={{ left: `${pctX}%`, top: `${pctY}%` }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-lg ${selected === pin.id ? 'size-4 bg-primary z-10' : 'size-3 bg-destructive'}`}
            />
          );
        })}
      </div>
    </div>
  );
}
