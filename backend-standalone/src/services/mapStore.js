// ============================================================
// Night Town API - Map regions and interactive points
// World data every player reads (zone alerts, ATMs, shops). Only the
// development map editor writes it, so writes are refused in production.
// ============================================================

const KINDS = {
  regions: {
    collection: 'map_regions',
    idField: 'regionId',
    types: ['safe', 'red', 'police', 'hospital', 'custom'],
  },
  interactives: {
    collection: 'map_interactives',
    idField: 'pointId',
    types: ['atm', 'vehicleshop', 'service', 'gas', 'police', 'hospital', 'custom'],
  },
};
const CATEGORIES = ['atms', 'services', 'dealerships', 'gas', 'police', 'hospital', 'custom'];
const MAX_POLYGON = 200;
const COORD_LIMIT = 1e6;

const fail = (status, error, message) => ({ status, body: { success: false, error, message } });

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const coord = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= COORD_LIMIT;
const optionalNumber = (v) => (coord(v) ? v : undefined);

function cleanRegion(raw) {
  const zone = {
    id: text(raw.id, 64),
    type: raw.type,
    name: text(raw.name, 64),
    label: text(raw.label, 64),
    minX: raw.minX,
    maxX: raw.maxX,
    minZ: raw.minZ,
    maxZ: raw.maxZ,
  };
  if (!zone.id || !zone.name || !KINDS.regions.types.includes(zone.type)) return null;
  if (![zone.minX, zone.maxX, zone.minZ, zone.maxZ].every(coord) || zone.minX > zone.maxX || zone.minZ > zone.maxZ) return null;
  if (raw.polygon !== undefined) {
    if (!Array.isArray(raw.polygon) || raw.polygon.length > MAX_POLYGON) return null;
    const polygon = raw.polygon.map((p) => (p && coord(p.x) && coord(p.z) ? { x: p.x, z: p.z } : null));
    if (polygon.includes(null)) return null;
    zone.polygon = polygon;
  }
  const area = optionalNumber(raw.areaStuds);
  if (area !== undefined) zone.areaStuds = area;
  const postal = text(raw.postalCode, 12);
  if (postal) zone.postalCode = postal;
  if (typeof raw.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.color)) zone.color = raw.color;
  return zone;
}

function cleanInteractive(raw) {
  const point = {
    id: text(raw.id, 64),
    type: raw.type,
    category: raw.category,
    name: text(raw.name, 64),
    label: text(raw.label, 64),
    x: raw.x,
    z: raw.z,
    radius: raw.radius,
  };
  if (!point.id || !point.name || !KINDS.interactives.types.includes(point.type) || !CATEGORIES.includes(point.category)) return null;
  if (![point.x, point.z].every(coord) || typeof point.radius !== 'number' || !(point.radius > 0 && point.radius <= 10000)) return null;
  for (const key of ['pctX', 'pctY', 'worldX', 'worldZ']) {
    const value = optionalNumber(raw[key]);
    if (value !== undefined) point[key] = value;
  }
  const postal = text(raw.postalCode, 12);
  if (postal) point.postalCode = postal;
  return point;
}

function kindOf(name) {
  return Object.prototype.hasOwnProperty.call(KINDS, name) ? KINDS[name] : null;
}

async function listItems(db, kindName) {
  const kind = kindOf(kindName);
  const docs = await db.collection(kind.collection).find({}).sort({ createdAt: 1 }).limit(2000).toArray();
  return docs.map(({ _id, [kind.idField]: _key, createdAt, updatedAt, createdBy, updatedBy, ...item }) => item);
}

async function saveItem(db, kindName, raw, robloxId) {
  const kind = kindOf(kindName);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail(400, 'invalid_body', 'A JSON object is required.');
  const item = kindName === 'regions' ? cleanRegion(raw) : cleanInteractive(raw);
  if (!item) return fail(400, 'invalid_item', `Invalid ${kindName === 'regions' ? 'region' : 'point'}.`);
  const now = new Date();
  await db.collection(kind.collection).updateOne(
    { [kind.idField]: item.id },
    {
      $set: { ...item, [kind.idField]: item.id, updatedAt: now, updatedBy: String(robloxId) },
      $setOnInsert: { createdAt: now, createdBy: String(robloxId) },
    },
    { upsert: true }
  );
  return { status: 200, body: { success: true } };
}

async function deleteItem(db, kindName, id) {
  const kind = kindOf(kindName);
  const key = text(id, 64);
  if (!key) return fail(400, 'invalid_id', 'An id is required.');
  const { deletedCount } = await db.collection(kind.collection).deleteOne({ [kind.idField]: key });
  return deletedCount ? { status: 200, body: { success: true } } : fail(404, 'not_found', 'Not found.');
}

module.exports = { KINDS, kindOf, listItems, saveItem, deleteItem, cleanRegion, cleanInteractive };
