// ============================================================
// Night Town API - Playtime Accumulator & Auto-Shift Salary Engine
// Automatically clocks in police/first responders, tracks time, and deposits salaries
// ============================================================

const { getDb } = require('../db');
const logger = require('../logger');

const POLICE_TEAMS = new Set(['police', 'sheriff', 'state police', 'state trooper', 'highway patrol', 'swat']);
const EMS_TEAMS = new Set(['fire', 'ems', 'medical', 'paramedic']);

// Pay rates per minute ($420/hr for police = $7/min; $360/hr for EMS = $6/min)
const POLICE_RATE_PER_MIN = 7;
const EMS_RATE_PER_MIN = 6;
const MINIMUM_SHIFT_MINUTES = 3; // Minimum 3 mins to qualify for paycheck

class ErlcShiftEngine {
  constructor() {
    this.activeShifts = new Map(); // robloxId -> shiftDoc
    this.minuteCounter = 0;
  }

  isDutyTeam(teamName) {
    if (!teamName || typeof teamName !== 'string') return false;
    const lower = teamName.toLowerCase().trim();
    return POLICE_TEAMS.has(lower) || EMS_TEAMS.has(lower);
  }

  getPayRate(teamName) {
    const lower = (teamName || '').toLowerCase().trim();
    if (POLICE_TEAMS.has(lower)) return POLICE_RATE_PER_MIN;
    if (EMS_TEAMS.has(lower)) return EMS_RATE_PER_MIN;
    return 5;
  }

  // Called on each State Diffing tick (every 15s)
  async handleTick({ currentMap, joined, left }) {
    this.minuteCounter++;

    // 1. Process leaves: end active shifts for players who left the game
    for (const player of left) {
      await this.endShift(player.robloxId, 'DISCONNECTED');
    }

    // 2. Process active players
    for (const [robloxId, player] of currentMap.entries()) {
      const onDuty = this.isDutyTeam(player.team);

      if (onDuty) {
        if (!this.activeShifts.has(robloxId)) {
          await this.startShift(player);
        } else {
          // Update active shift ping
          const shift = this.activeShifts.get(robloxId);
          shift.lastActiveAt = new Date();
        }
      } else {
        // Player is in game but switched to Civilian team
        if (this.activeShifts.has(robloxId)) {
          await this.endShift(robloxId, 'TEAM_SWITCH_OFF_DUTY');
        }
      }
    }

    // 3. Every 4 ticks (~1 minute), update cumulative playtime in MongoDB
    if (this.minuteCounter % 4 === 0 && currentMap.size > 0) {
      await this._accumulatePlaytime(Array.from(currentMap.keys()));
    }
  }

  async startShift(player) {
    try {
      const db = getDb();
      if (!db) return;

      const character = await db.collection('characters').findOne({ robloxId: player.robloxId });
      const citizenId = character ? character.citizenId : (player.robloxId.slice(-6) || 'CIT-000');
      const characterName = character ? (character.fullName || `${character.firstName || ''} ${character.lastName || ''}`.trim() || character.name) : player.username;

      const now = new Date();
      const shiftDoc = {
        robloxId: player.robloxId,
        citizenId,
        characterName,
        team: player.team,
        callSign: player.callSign || '10-4',
        status: 'ACTIVE',
        clockIn: now,
        lastActiveAt: now,
        payRatePerMin: this.getPayRate(player.team),
      };

      const result = await db.collection('police_shifts').insertOne(shiftDoc);
      shiftDoc._id = result.insertedId;
      this.activeShifts.set(player.robloxId, shiftDoc);

      logger.info(`[ERLC-Shift] Auto-ClockIn: ${characterName} (${player.robloxId}) on team "${player.team}"`);
    } catch (err) {
      logger.warn('[ERLC-Shift] Failed to start shift:', { error: err.message });
    }
  }

  async endShift(robloxId, reason = 'LOGGED_OFF') {
    const shift = this.activeShifts.get(robloxId);
    if (!shift) return;

    this.activeShifts.delete(robloxId);

    try {
      const db = getDb();
      if (!db) return;

      const now = new Date();
      const durationMs = now.getTime() - new Date(shift.clockIn).getTime();
      const durationMinutes = Math.max(1, Math.round(durationMs / 60000));
      const payRate = shift.payRatePerMin || 7;
      const earnings = durationMinutes >= MINIMUM_SHIFT_MINUTES ? durationMinutes * payRate : 0;

      // Update shift document
      await db.collection('police_shifts').updateOne(
        { _id: shift._id },
        {
          $set: {
            status: 'COMPLETED',
            clockOut: now,
            durationMinutes,
            earnings,
            completionReason: reason,
          },
        }
      );

      // Deposit salary into Bank Account
      if (earnings > 0 && shift.citizenId) {
        await this._depositSalary(shift.citizenId, earnings, durationMinutes, shift.team);
      }

      logger.info(`[ERLC-Shift] Auto-ClockOut: ${shift.characterName} | Duration: ${durationMinutes}m | Paycheck: $${earnings} (${reason})`);
    } catch (err) {
      logger.warn('[ERLC-Shift] Failed to end shift:', { error: err.message });
    }
  }

  async _depositSalary(citizenId, amount, minutes, teamName) {
    try {
      const db = getDb();
      if (!db) return;

      const bankAccounts = db.collection('bank_accounts');
      const now = new Date();
      const transaction = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'deposit',
        amount,
        description: `Duty Paycheck: ${minutes} min shift (${teamName})`,
        source: 'CITY_PAYROLL',
        timestamp: now,
      };

      // Find account or create if missing
      await bankAccounts.updateOne(
        { citizenId },
        {
          $inc: { balance: amount },
          $set: { updatedAt: now },
          $push: {
            transactions: {
              $each: [transaction],
              $slice: -50, // Keep last 50 transactions
            },
          },
        },
        { upsert: true }
      );

      logger.info(`[ERLC-Shift] Direct Deposit: $${amount} credited to citizen ${citizenId}`);
    } catch (err) {
      logger.warn('[ERLC-Shift] Salary deposit failed:', { error: err.message });
    }
  }

  async _accumulatePlaytime(robloxIds) {
    try {
      const db = getDb();
      if (!db || robloxIds.length === 0) return;

      const characters = db.collection('characters');
      await characters.updateMany(
        { robloxId: { $in: robloxIds } },
        {
          $inc: { playtimeMinutes: 1 },
          $set: { inGame: true, lastSeenAt: new Date() },
        }
      );
    } catch (err) {
      logger.warn('[ERLC-Shift] Playtime accumulation warning:', { error: err.message });
    }
  }

  getActiveShifts() {
    return Array.from(this.activeShifts.values());
  }
}

const erlcShiftEngine = new ErlcShiftEngine();

module.exports = {
  ErlcShiftEngine,
  erlcShiftEngine,
};
