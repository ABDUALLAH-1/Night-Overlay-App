import rawMapData from '@/data/erlcMapData.json';

export interface ErlcMapPoint {
  id: string;
  name: string;
  category: 'atms' | 'services' | 'dealerships' | 'gas' | 'landmarks' | 'shops';
  subType: string;
  px: number;
  py: number;
  pctX: number;
  pctY: number;
  worldX: number;
  worldZ: number;
  color?: string;
  iconId?: number;
  postalCode?: string;
}

const MAP_MAX_PX = 29700;
const ORIGIN_X = -6112;
const ORIGIN_Z = -5472;
const PX_PER_STUD = 2.75;

function pxToWorld(px: number, py: number) {
  const worldZ = px / PX_PER_STUD + ORIGIN_Z;
  const worldX = (MAP_MAX_PX - py) / PX_PER_STUD + ORIGIN_X;
  return { worldX: Math.round(worldX * 10) / 10, worldZ: Math.round(worldZ * 10) / 10 };
}

// Friendly Liberty County ATM Station Names
const ATM_NAMES: Record<number, string> = {
  1: 'Bayside Boardwalk Pier ATM (2x)',
  2: 'Downtown Shell Mart ATM',
  3: 'Industrial Rail Depot ATM (2x)',
  4: 'Memorial Hospital EMS ATM (2x)',
  5: 'Springfield North Gas ATM (2x)',
  6: 'River City Jewelry District ATM',
  7: 'Brookstone Central Park ATM',
  8: 'Bank of Liberty Central ATM (3x)',
  9: 'Fairview Gas & General Store ATM',
  10: 'Springfield Bakery & Auto ATM',
  11: 'Farmlands Rural Depot ATM',
};

// ─── 1. ATMs from ER:LC Tools (Clustered into the official 11 stations) ───
function buildAtms(): ErlcMapPoint[] {
  const rawList = (rawMapData as any).atms || [];
  // Cluster closely located ATMs to produce the 11 official regional ATM stations
  const clusters: Array<{ px: number; py: number; worldX: number; worldZ: number; count: number }> = [];

  for (const item of rawList) {
    const px = item.p[0];
    const py = item.p[1];
    let worldX = item.w ? item.w[0] : 0;
    let worldZ = item.w ? item.w[2] : 0;
    if (!item.w) {
      const calc = pxToWorld(px, py);
      worldX = calc.worldX;
      worldZ = calc.worldZ;
    }

    // Cluster threshold 1200 yields exactly the 11 regional ATM hubs across Liberty County
    const match = clusters.find((c) => Math.hypot(c.px - px, c.py - py) < 1200);
    if (match) {
      match.count += 1;
    } else {
      clusters.push({ px, py, worldX, worldZ, count: 1 });
    }
  }

  return clusters.map((c, idx) => ({
    id: `erlc_atm_${idx + 1}`,
    name: ATM_NAMES[idx + 1] || (c.count > 1 ? `ATM Station (${c.count}x ATMs)` : 'ATM Machine'),
    category: 'atms',
    subType: 'atm',
    px: c.px,
    py: c.py,
    pctX: (c.px / MAP_MAX_PX) * 100,
    pctY: (c.py / MAP_MAX_PX) * 100,
    worldX: c.worldX,
    worldZ: c.worldZ,
    color: '#10b981', // emerald
    iconId: 16293842873,
  }));
}

// ─── 2. Buildings & Services & Gas Stations from ER:LC Tools ───
function buildBuildings(): ErlcMapPoint[] {
  const rawList = (rawMapData as any).buildings || [];
  const results: ErlcMapPoint[] = [];

  for (const b of rawList) {
    const px = b.p[0];
    const py = b.p[1];
    const { worldX, worldZ } = pxToWorld(px, py);
    const title = b.t as string;
    const lower = title.toLowerCase();

    let category: ErlcMapPoint['category'] = 'services';
    if (lower.includes('gas station')) {
      category = 'gas';
    } else if (
      lower.includes('auto body') ||
      lower.includes('chop shop') ||
      lower.includes('dealership')
    ) {
      category = 'dealerships';
    } else if (
      lower.includes('gun store') ||
      lower.includes('apparel') ||
      lower.includes('restaurant') ||
      lower.includes('bakery') ||
      lower.includes('cafe') ||
      lower.includes('shop') ||
      lower.includes('store')
    ) {
      category = 'shops';
    }

    results.push({
      id: `erlc_bldg_${b.p[0]}_${b.p[1]}`,
      name: title,
      category,
      subType: category,
      px,
      py,
      pctX: (px / MAP_MAX_PX) * 100,
      pctY: (py / MAP_MAX_PX) * 100,
      worldX,
      worldZ,
      color: b.c || '#38bdf8',
      iconId: b.i,
    });
  }

  return results;
}

// ─── 3. Named Landmarks & Districts from ER:LC Tools ───
function buildLandmarks(): ErlcMapPoint[] {
  const rawList = (rawMapData as any).landmarks || [];
  return rawList.map((lm: any, idx: number) => {
    const px = lm.p[0];
    const py = lm.p[1];
    const { worldX, worldZ } = pxToWorld(px, py);
    return {
      id: `erlc_lm_${idx + 1}`,
      name: lm.t,
      category: 'landmarks',
      subType: 'district',
      px,
      py,
      pctX: (px / MAP_MAX_PX) * 100,
      pctY: (py / MAP_MAX_PX) * 100,
      worldX,
      worldZ,
      color: '#e2e8f0',
    };
  });
}

export const ERLC_TOOLS_ATMS = buildAtms();
export const ERLC_TOOLS_BUILDINGS = buildBuildings();
export const ERLC_TOOLS_LANDMARKS = buildLandmarks();

// All official ER:LC Tools map points ready for layer filtering
export const ALL_ERLC_TOOLS_POINTS: ErlcMapPoint[] = [
  ...ERLC_TOOLS_ATMS,
  ...ERLC_TOOLS_BUILDINGS,
  ...ERLC_TOOLS_LANDMARKS,
];
