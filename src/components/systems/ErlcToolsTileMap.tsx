const OFFICIAL_MAP_SRC = './mdt/images/erlc-map.png';

interface ErlcToolsTileMapProps {
  zoom?: number;
}

/** Renders official high-definition Liberty County map PNG locally with zero external network dependency. */
export function ErlcToolsTileMap(_props: ErlcToolsTileMapProps) {
  return (
    <div className="absolute inset-0 overflow-hidden rounded-md bg-[#151c24]">
      <img
        src={OFFICIAL_MAP_SRC}
        alt="Liberty County Official Map"
        className="size-full object-cover pointer-events-none select-none rounded-md shadow-sm"
        draggable={false}
      />
    </div>
  );
}
