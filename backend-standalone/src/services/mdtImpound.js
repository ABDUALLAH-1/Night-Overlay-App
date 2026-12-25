// ============================================================
// Night Town API - MDT vehicle impound
// One `vehicle_impounds` record per impound (docs/DATA-PLAN.md 6c). The fee
// is an ordinary fine the owner pays from their phone: no second money path.
// ============================================================

const crypto = require('node:crypto');
const { issueFine, FINES } = require('./fines');

const IMPOUNDS = 'vehicle_impounds';
const PLATE = /^[A-Z0-9 -]{1,12}$/;
const MAX_FEE = 50_000;
const LIMIT = 100;
const DAY = 24 * 60 * 60 * 1000;

// What the impound window offers. No preset fees: the officer types the fee.
const REASONS = ['Illegal parking', 'Reckless driving', 'Used in a crime', 'Abandoned vehicle', 'Other'];
const LOTS = [{ id: 'police', label: 'Police Impound Lot' }];
const DURATIONS = [
  { id: 'immediate', label: 'No hold', ms: 0 },
  { id: '1d', label: 'Hold 24 hours', ms: DAY },
  { id: '3d', label: 'Hold 3 days', ms: 3 * DAY },
  { id: '7d', label: 'Hold 7 days', ms: 7 * DAY },
  { id: 'indefinite', label: 'Until a supervisor releases it', ms: null },
];

const ok = (body) => ({ status: 200, body: { success: true, ...body } });
const fail = (status, error, message) => ({ status, body: { success: false, error, message } });
const INVALID_PLATE = fail(400, 'invalid_plate', 'A valid plate is required.');
const NOT_HELD = fail(409, 'not_impounded', 'That vehicle is not impounded.');
const ALREADY_HELD = fail(409, 'already_impounded', 'That vehicle is already impounded.');

const text = (value, max) =>
  (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const plateOf = (data) => {
  const plate = text(data.plate, 20).toUpperCase();
  return PLATE.test(plate) ? plate : null;
};
const nameOf = (c) => String(c?.name || `${c?.firstName || ''} ${c?.lastName || ''}`).trim();
const officerOf = (o) => ({ robloxId: String(o.robloxId), citizenId: String(o.citizenId), name: nameOf(o) || 'Officer' });

/** Records with their fine, owner and vehicle, in the shape the terminal reads. */
async function views(db, records, session, now = Date.now()) {
  if (!records.length) return [];
  const [fines, owners, vehicles] = await Promise.all([
    db.collection(FINES).find({ fineId: { $in: records.map((r) => r.fineId).filter(Boolean) } }).toArray(),
    db.collection('characters').find({ citizenId: { $in: records.map((r) => r.ownerCitizenId) } }, { projection: { citizenId: 1, name: 1, firstName: 1, lastName: 1 } }).toArray(),
    db.collection('vehicles').find({ plate: { $in: records.map((r) => r.plate) } }).toArray(),
  ]);
  return records.map((record) => {
    const fine = fines.find((f) => f.fineId === record.fineId);
    const vehicle = vehicles.find((v) => v.plate === record.plate);
    const paid = !record.fee || fine?.status === 'paid' || fine?.status === 'void';
    const until = record.holdUntil ? new Date(record.holdUntil).getTime() : null;
    const left = until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
    const holdReason = record.holdType === 'indefinite'
      ? 'Held until a supervisor releases it.'
      : left > 0 ? 'The hold time has not ended.' : paid ? '' : 'The owner has not paid the impound fee.';
    const created = new Date(record.createdAt).getTime();
    const ended = record.releasedAt ? new Date(record.releasedAt).getTime() : null;
    return {
      id: record.impoundId,
      status: record.status === 'held' ? 'active' : 'released',
      department: record.department || 'police',
      plate: record.plate,
      model: vehicle?.label || vehicle?.model || '',
      owner: record.ownerCitizenId,
      owner_name: nameOf(owners.find((c) => c.citizenId === record.ownerCitizenId)),
      lot: record.lot,
      reason: record.reason,
      notes: record.notes || '',
      photo: record.photo || '',
      linkedreport: record.reportId || null,
      officer_name: record.impoundedBy?.name || 'Officer',
      time: created,
      released_at: ended,
      fee: record.fee,
      total: record.fee,
      storage: 0,
      fee_paid: paid,
      days_held: Math.floor(((ended || now) - created) / DAY),
      hold_type: record.holdType,
      hold_label: DURATIONS.find((d) => d.ms && until && created + d.ms === until)?.label || '',
      hold_until: until,
      hold_seconds_left: left,
      hold_releasable: record.status !== 'held' || !holdReason,
      hold_reason: holdReason,
    };
  });
}

async function getImpoundConfig() {
  return ok({
    reasons: REASONS.map((label) => ({ label, fee: 0 })),
    lots: LOTS,
    durations: DURATIONS.map(({ id, label }) => ({ id, label })),
    defaultDuration: 'immediate',
    defaultFee: 0,
    maxFee: MAX_FEE,
    requireFeePaid: true,
    storage: { perDay: 0, maxDays: 0 },
  });
}

async function getImpoundLot(db, officer, data, session) {
  const records = await db.collection(IMPOUNDS).find({ status: 'held' }).sort({ createdAt: -1 }).limit(LIMIT).toArray();
  return ok({ vehicles: await views(db, records, session) });
}

async function getImpoundHistory(db, officer, data, session) {
  const plate = plateOf(data);
  if (!plate) return INVALID_PLATE;
  const records = await db.collection(IMPOUNDS).find({ plate }).sort({ createdAt: -1 }).limit(LIMIT).toArray();
  return ok({ entries: await views(db, records, session) });
}

async function impoundVehicle(db, officer, data) {
  const plate = plateOf(data);
  if (!plate) return INVALID_PLATE;
  const reason = text(data.reason, 200);
  if (!reason) return fail(400, 'invalid_input', 'Pick an impound reason.');
  const fee = data.fee === undefined || data.fee === '' ? 0 : Number(data.fee);
  if (!Number.isInteger(fee) || fee < 0 || fee > MAX_FEE) return fail(400, 'invalid_amount', `The fee is a whole number from 0 to ${MAX_FEE}.`);
  const lot = LOTS.find((l) => l.id === (data.lot || LOTS[0].id));
  const duration = DURATIONS.find((d) => d.id === (data.duration || 'immediate'));
  if (!lot || !duration) return fail(400, 'invalid_input', 'Unknown impound lot or hold time.');
  const photo = text(data.photo, 500);
  if (photo && !/^https?:\/\//i.test(photo)) return fail(400, 'invalid_input', 'The photo must be a web link.');

  const vehicle = await db.collection('vehicles').findOne({ plate });
  if (!vehicle) return fail(404, 'vehicle_not_found', 'No vehicle has that plate.');
  const ownerCitizenId = String(vehicle.ownerCitizenId);
  if (await db.collection(IMPOUNDS).findOne({ plate, status: 'held' })) return ALREADY_HELD;
  if (fee > 0) {
    if (ownerCitizenId === String(officer.citizenId)) return fail(400, 'self_fine', 'Officers cannot fine themselves.');
    if (!(await db.collection('characters').findOne({ citizenId: ownerCitizenId }))) {
      return fail(404, 'citizen_not_found', 'This vehicle has no owner to charge. Impound it with no fee.');
    }
  }

  const now = new Date();
  const record = {
    impoundId: `imp_${crypto.randomBytes(6).toString('hex')}`,
    plate,
    ownerCitizenId,
    status: 'held',
    department: officer.job?.name === 'dot' ? 'dot' : 'police',
    reason,
    lot: lot.id,
    fee,
    holdType: duration.ms === null ? 'indefinite' : duration.ms ? 'timed' : 'immediate',
    ...(duration.ms ? { holdUntil: new Date(now.getTime() + duration.ms) } : {}),
    ...(text(data.notes, 2000) ? { notes: text(data.notes, 2000) } : {}),
    ...(photo ? { photo } : {}),
    impoundedBy: officerOf(officer),
    createdAt: now,
  };
  // The record goes first: the unique index lets only one officer hold a plate.
  try {
    await db.collection(IMPOUNDS).insertOne(record);
  } catch (err) {
    if (err.code === 11000) return ALREADY_HELD;
    throw err;
  }
  if (fee > 0) {
    const issued = await issueFine(db, officer, { citizenId: ownerCitizenId, amount: fee, reason: `Impound fee: ${plate}` });
    if (!issued.body.success) {
      await db.collection(IMPOUNDS).deleteOne({ impoundId: record.impoundId });
      return issued;
    }
    await db.collection(IMPOUNDS).updateOne({ impoundId: record.impoundId }, { $set: { fineId: issued.body.fine.id } });
  }
  await db.collection('vehicles').updateOne({ plate }, { $set: { state: 'impounded', updatedAt: now } });
  return ok({ message: fee > 0 ? `${plate} impounded. The owner owes a $${fee} fee.` : `${plate} impounded.` });
}

async function releaseImpound(db, officer, data, session) {
  const plate = plateOf(data);
  if (!plate) return INVALID_PLATE;
  const vehicle = await db.collection('vehicles').findOne({ plate });
  const record = await db.collection(IMPOUNDS).findOne({ plate, status: 'held' });
  if (!record && vehicle?.state !== 'impounded') return NOT_HELD;
  const owner = vehicle && (await db.collection('characters').findOne({ citizenId: String(vehicle.ownerCitizenId) }));
  if (owner && String(owner.robloxId) === String(officer.robloxId)) {
    return fail(403, 'own_vehicle', 'You cannot release your own vehicle.');
  }

  const override = data.override === true;
  const releaseReason = text(data.overrideReason, 200);
  if (record) {
    const [view] = await views(db, [record], session);
    if (!view.hold_releasable) {
      if (!override) return fail(409, 'held', view.hold_reason);
      if (!session.allowed('police.supervise')) return fail(403, 'permission_required', 'Only a supervisor can override a hold.');
      if (!releaseReason) return fail(400, 'invalid_input', 'Say why you are overriding the hold.');
    }
    const released = await db.collection(IMPOUNDS).findOneAndUpdate(
      { impoundId: record.impoundId, status: 'held' },
      {
        $set: {
          status: 'released',
          releasedBy: officerOf(officer),
          releasedAt: new Date(),
          override: override && !view.hold_releasable,
          ...(releaseReason ? { releaseReason } : {}),
        },
      },
      { returnDocument: 'after' }
    );
    if (!released) return NOT_HELD;
  }
  // The vehicle goes back to the garage; an unpaid fee stays owed.
  await db.collection('vehicles').updateOne({ plate, state: 'impounded' }, { $set: { state: 'stored', updatedAt: new Date() } });
  return ok({ message: `${plate} released.` });
}

/** DOT releases its own impounds, and police ones once paid and past their hold. */
const dotMayRelease = (view) => view.department === 'dot' || view.hold_releasable;

async function dotLot(db) {
  const { body } = await getImpoundLot(db);
  return ok({ vehicles: body.vehicles.map((v) => ({ ...v, hold_releasable: dotMayRelease(v) })) });
}

async function releaseByDot(db, worker, data) {
  const plate = plateOf(data);
  if (!plate) return INVALID_PLATE;
  const record = await db.collection(IMPOUNDS).findOne({ plate, status: 'held' });
  if (!record) return NOT_HELD;
  const vehicle = await db.collection('vehicles').findOne({ plate });
  const owner = vehicle && (await db.collection('characters').findOne({ citizenId: String(vehicle.ownerCitizenId) }));
  if (owner && String(owner.robloxId) === String(worker.robloxId)) {
    return fail(403, 'own_vehicle', 'You cannot release your own vehicle.');
  }
  const [view] = await views(db, [record]);
  // A supervisor hold is never DOT's to lift.
  if (record.holdType === 'indefinite' || !dotMayRelease(view)) return fail(409, 'held', view.hold_reason);
  const released = await db.collection(IMPOUNDS).findOneAndUpdate(
    { impoundId: record.impoundId, status: 'held' },
    { $set: { status: 'released', releasedBy: officerOf(worker), releasedAt: new Date(), override: false } },
    { returnDocument: 'after' }
  );
  if (!released) return NOT_HELD;
  await db.collection('vehicles').updateOne({ plate, state: 'impounded' }, { $set: { state: 'stored', updatedAt: new Date() } });
  return ok({ message: `${plate} released.` });
}

/** Officers never take the owner's money: the fee is a bill on the owner's phone. */
async function payImpoundFee() {
  return fail(409, 'owner_pays', 'The owner pays this fee from their phone (Bills).');
}

module.exports = {
  IMPOUNDS,
  getImpoundConfig,
  getImpoundLot,
  getImpoundHistory,
  impoundVehicle,
  releaseImpound,
  payImpoundFee,
  dotLot,
  releaseByDot,
};
