/**
 * Official Emergency Response: Liberty County (ER:LC) Postal Codes & Street Directory
 * - Standard 100-500 series postal grid calibrated for Liberty County / Summer County.
 * - Used for real-time spatial reverse-geocoding (LocationX, LocationZ -> Postal Code + Street).
 * - Matches the tactical standards of Sonoran CAD, Melonly, and PrimeCAD.
 */

export interface ErlcPostal {
  postal: string;
  street: string;
  area: string;
  x: number; // ER:LC LocationX
  z: number; // ER:LC LocationZ
  description?: string;
}

export interface ErlcPostalMatch {
  postal: string;
  street: string;
  area: string;
  distance: number;
}

/**
 * 60+ Official Postal Points across all 5 Liberty County zones:
 * - 100s: North Farmlands, Highway 11 North, Wind Turbines, Quarry.
 * - 200s: River City Downtown, LCPD HQ, Financial District, Town Hall, Hospital.
 * - 300s: Commercial East, Vehicle Dealership, Tool Store, Suburbs.
 * - 400s: South Farmlands, South Highway 11, Valley Crossings, Old Mill.
 * - 500s: Springfield, LCSO Sheriff HQ, DOT Yard, State Prison, Lake Liberty.
 */
export const ERLC_POSTALS: ErlcPostal[] = [
  // ─── 100 Series: North Farmlands & Upper Highway ───
  { postal: '101', street: 'Civic Plaza Way', area: 'Town Square', x: 950, z: 2150, description: 'Town Center & Spawn Plaza' },
  { postal: '102', street: 'Highway 11 North', area: 'North County', x: 820, z: 1420, description: 'Highway 11 Farmland Exit' },
  { postal: '103', street: 'Turbine Ridge Rd', area: 'Wind Farm', x: 650, z: 980, description: 'Wind Farm Turbines' },
  { postal: '104', street: 'Industrial Pkwy', area: 'North Industrial', x: 1100, z: 1200, description: 'North Industrial Park' },
  { postal: '105', street: 'Commercial Blvd', area: 'Commercial District', x: 1260, z: 2210, description: 'North Commercial Corridor' },
  { postal: '106', street: 'Quarry Access Rd', area: 'Stone Quarry', x: 740, z: 720, description: 'Liberty Rock Quarry' },
  { postal: '107', street: 'Barn Ridge Way', area: 'North Farmlands', x: 920, z: 880, description: 'North Barns & Stables' },
  { postal: '108', street: 'Old Pasture Ln', area: 'North Farmlands', x: 1150, z: 850, description: 'Pasture Farmland' },
  { postal: '109', street: 'Overlook Summit Rd', area: 'North Ridge', x: 520, z: 580, description: 'Upper Mountain Overlook' },
  { postal: '110', street: 'North Gas Way', area: 'North County', x: 1300, z: 1450, description: 'North Highway Gas & Go' },
  { postal: '111', street: 'Supply Depot Rd', area: 'North Farmlands', x: 1420, z: 1100, description: 'Farmland Supply Depot' },
  { postal: '112', street: 'Diamond Way', area: 'Commercial District', x: 1400, z: 2150, description: 'Jewelry Store & Diamond Plaza' },
  { postal: '115', street: 'North Creek Trail', area: 'North Valley', x: 880, z: 1680, description: 'North Creek Nature Route' },
  { postal: '120', street: 'North Bridge Causeway', area: 'River Crossing', x: 1350, z: 1720, description: 'North River Crossing' },

  // ─── 200 Series: River City Downtown & Government District ───
  { postal: '201', street: 'Main Street', area: 'River City', x: 1600, z: 2100, description: 'Downtown Main Street' },
  { postal: '202', street: 'Court House Way', area: 'River City', x: 1710, z: 2050, description: 'River City Courthouse' },
  { postal: '203', street: 'City Hall Plaza', area: 'River City', x: 1680, z: 1980, description: 'River City Hall' },
  { postal: '204', street: 'Central Bank Ave', area: 'River City', x: 1120, z: 2310, description: 'River City Central Bank & Vault' },
  { postal: '205', street: 'Central Gas St', area: 'River City', x: 1450, z: 2280, description: 'Central Gas & Mart' },
  { postal: '206', street: 'Broadway Avenue', area: 'River City', x: 1580, z: 2240, description: 'Downtown Broadway' },
  { postal: '207', street: 'Apartment Loop', area: 'River City', x: 1850, z: 2180, description: 'River City Apartments' },
  { postal: '208', street: 'Post Office Way', area: 'River City', x: 1750, z: 2220, description: 'Liberty Post Office' },
  { postal: '209', street: 'Bank Alley', area: 'River City', x: 1110, z: 2320, description: 'Rear Bank Vault Alley' },
  { postal: '210', street: 'Financial Way', area: 'River City', x: 1524, z: 4218, description: 'Financial District & ATM' },
  { postal: '211', street: 'Hospital Drive', area: 'River City', x: 1650, z: 1750, description: 'River City Medical Center' },
  { postal: '212', street: 'Firehouse Lane', area: 'River City', x: 1720, z: 1820, description: 'River City Fire Station #1' },
  { postal: '213', street: 'Market Boulevard', area: 'River City', x: 1540, z: 2020, description: 'Downtown Market Row' },
  { postal: '214', street: 'Grand Avenue', area: 'River City', x: 1620, z: 1880, description: 'Grand Avenue Crossing' },
  { postal: '215', street: 'Cinema Way', area: 'River City', x: 1800, z: 1950, description: 'River City Theater & Cinema' },
  { postal: '216', street: 'Parkview Terrace', area: 'River City', x: 1490, z: 1900, description: 'River City Central Park' },
  { postal: '217', street: 'Metro Plaza', area: 'River City', x: 1560, z: 1950, description: 'Subway Station Entrance' },
  { postal: '218', street: 'Police Headquarters Blvd', area: 'River City', x: 1820, z: 1590, description: 'River City Police Dept (LCPD HQ)' },
  { postal: '219', street: 'Impound Lot Way', area: 'River City', x: 1910, z: 1540, description: 'LCPD Vehicle Impound' },
  { postal: '220', street: 'Waterfront Pier', area: 'River City Marina', x: 1960, z: 1800, description: 'Marina Pier & Boardwalk' },

  // ─── 300 Series: Commercial East & Suburbs ───
  { postal: '301', street: 'East River Drive', area: 'East Suburbs', x: 2150, z: 2100, description: 'East River Waterfront' },
  { postal: '302', street: 'Suburban Circle North', area: 'East Suburbs', x: 2280, z: 2250, description: 'North Suburban Neighborhood' },
  { postal: '303', street: 'Suburban Circle South', area: 'East Suburbs', x: 2320, z: 2420, description: 'South Suburban Estates' },
  { postal: '304', street: 'Dealership Parkway', area: 'Commercial East', x: 1280, z: 2380, description: 'Liberty Motors Dealership' },
  { postal: '305', street: 'Fast Food Lane', area: 'Commercial East', x: 1360, z: 2420, description: 'Burger & Diner Strip' },
  { postal: '306', street: 'Liberty Arms Way', area: 'Commercial East', x: 1420, z: 2460, description: 'Gun Store & Armory' },
  { postal: '307', street: 'Toolworks Blvd', area: 'Commercial East', x: 1480, z: 2510, description: 'Hardware & Tool Store' },
  { postal: '308', street: 'Auto Wash Crossing', area: 'Commercial East', x: 1550, z: 2560, description: 'Auto Care & Car Wash' },
  { postal: '309', street: 'Highway 11 East Interchange', area: 'East Corridor', x: 2100, z: 2600, description: 'Highway 11 East Junction' },
  { postal: '310', street: 'East Express Gas', area: 'Commercial East', x: 1620, z: 2620, description: 'East Highway Fueling' },
  { postal: '311', street: 'Schoolhouse Way', area: 'East District', x: 2200, z: 1850, description: 'Liberty School District Annex' },
  { postal: '312', street: 'Cul-de-sac Lane', area: 'East Suburbs', x: 2450, z: 2350, description: 'Residential Cul-de-sac' },
  { postal: '315', street: 'Willow Creek Drive', area: 'East Suburbs', x: 2380, z: 2050, description: 'Willow Creek Residential' },
  { postal: '320', street: 'East Lake View Rd', area: 'East Suburbs', x: 2550, z: 1900, description: 'East Lake Vista' },

  // ─── 400 Series: South Farmlands & Valley ───
  { postal: '401', street: 'Highway 11 South', area: 'South County', x: 2100, z: 3200, description: 'Highway 11 Southbound' },
  { postal: '402', street: 'Grain Silo Rd', area: 'South Farmlands', x: 2350, z: 3450, description: 'South County Grain Silos' },
  { postal: '403', street: 'Valley Creek Way', area: 'South Farmlands', x: 2500, z: 3700, description: 'Valley Creek Farmland' },
  { postal: '404', street: 'Farm Crossing Rd', area: 'South Farmlands', x: 2200, z: 3850, description: 'Farmland Level Crossing' },
  { postal: '405', street: 'South Service Route', area: 'South County', x: 1950, z: 3600, description: 'South Highway Service Station' },
  { postal: '406', street: 'Timberline Road', area: 'Logging Yard', x: 2800, z: 4100, description: 'Timber Logging Yard' },
  { postal: '407', street: 'South County Bridge', area: 'South Crossing', x: 1800, z: 3400, description: 'South Bridge Overpass' },
  { postal: '408', street: 'Railroad Access Rd', area: 'South Valley', x: 2600, z: 3950, description: 'Railroad Tracks Crossing' },
  { postal: '410', street: 'Old Mill Way', area: 'Historic District', x: 2750, z: 3600, description: 'Old Mill Historic Site' },
  { postal: '415', street: 'Orchard Valley Rd', area: 'South Farmlands', x: 2450, z: 4250, description: 'Valley View Apple Orchards' },
  { postal: '420', street: 'South Overpass Loop', area: 'South County', x: 1700, z: 3800, description: 'Highway 11 South Terminal' },

  // ─── 500 Series: Springfield, Sheriff LCSO, Prison & Lake Liberty ───
  { postal: '501', street: 'Springfield Center Way', area: 'Springfield', x: 3200, z: 1650, description: 'Springfield Town Center' },
  { postal: '502', street: 'Wildcat Way', area: 'Springfield', x: 3350, z: 1520, description: 'Springfield High School' },
  { postal: '503', street: 'Sheriff Boulevard', area: 'Springfield', x: 3100, z: 1800, description: 'Liberty County Sheriff (LCSO HQ)' },
  { postal: '504', street: 'DOT Depot Road', area: 'Springfield', x: 2950, z: 1950, description: 'Dept of Transportation Yard' },
  { postal: '505', street: 'Penitentiary Way', area: 'State Prison', x: 3800, z: 2200, description: 'Liberty County State Prison' },
  { postal: '506', street: 'Perimeter Watch Rd', area: 'State Prison', x: 3920, z: 2350, description: 'Prison Perimeter Patrol' },
  { postal: '507', street: 'Lakefront Park Rd', area: 'Lake Liberty', x: 3500, z: 1200, description: 'Lake Liberty Recreation Area' },
  { postal: '508', street: 'Boat Launch Way', area: 'Lake Liberty', x: 3650, z: 1100, description: 'Lake Liberty Marina & Docks' },
  { postal: '509', street: 'Mountain Trailhead', area: 'West Forest', x: 4100, z: 1400, description: 'West Mountain Trailhead' },
  { postal: '510', street: 'Springfield Fuel St', area: 'Springfield', x: 3250, z: 1850, description: 'Springfield Gas & Diner' },
  { postal: '511', street: 'Ranger Station Rd', area: 'County Forest', x: 4200, z: 1850, description: 'Forest Ranger Watchtower' },
  { postal: '512', street: 'Springfield Fire Rd', area: 'Springfield', x: 3050, z: 1700, description: 'Springfield Fire Station #2' },
  { postal: '515', street: 'County Line Highway', area: 'County Boundary', x: 4400, z: 2100, description: 'County Border Crossing' },
  { postal: '520', street: 'Radio Tower Summit', area: 'Summit Ridge', x: 4300, z: 950, description: 'Comms & Radio Tower Peak' },
];

/**
 * Reverse Geocoding: resolves nearest postal code, street name, and zone area
 * from ER:LC telemetry (LocationX, LocationZ) with Euclidean distance.
 */
export function resolvePostalAndStreet(
  lx: number,
  lz: number
): ErlcPostalMatch {
  if (ERLC_POSTALS.length === 0) {
    return {
      postal: '000',
      street: 'Liberty County',
      area: 'Liberty County',
      distance: 0,
    };
  }

  let nearest = ERLC_POSTALS[0];
  let minDistance = Infinity;

  for (let i = 0; i < ERLC_POSTALS.length; i++) {
    const p = ERLC_POSTALS[i];
    const dx = p.x - lx;
    const dz = p.z - lz;
    const dist = Math.hypot(dx, dz);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = p;
    }
  }

  return {
    postal: nearest.postal,
    street: nearest.street,
    area: nearest.area,
    distance: Math.round(minDistance),
  };
}

/**
 * Search postal points by code or street keyword
 */
export function searchPostals(query: string): ErlcPostal[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return ERLC_POSTALS;
  return ERLC_POSTALS.filter(
    (p) =>
      p.postal.toLowerCase().includes(clean) ||
      p.street.toLowerCase().includes(clean) ||
      p.area.toLowerCase().includes(clean) ||
      (p.description && p.description.toLowerCase().includes(clean))
  );
}

/**
 * Find postal by exact postal code string
 */
export function getPostalByCode(code: string): ErlcPostal | undefined {
  const clean = code.trim();
  return ERLC_POSTALS.find((p) => p.postal === clean);
}
