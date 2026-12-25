// ============================================================
// Night Town API - Collections, indexes and validators
// One place that says what each collection holds. Run at startup: creating
// an index that exists is a no-op, and validators only warn, so a document
// that does not match is logged by MongoDB, never refused.
// See docs/DATA-PLAN.md.
// ============================================================

const logger = require('./logger');
const { MAPPING_TYPES } = require('./seeds/rolesData');
const { ensureSeeds } = require('./seeds');

const date = { bsonType: 'date' };
const str = (maxLength) => ({ bsonType: 'string', ...(maxLength ? { maxLength } : {}) });
const int = (minimum, maximum) => ({ bsonType: ['int', 'long', 'double'], minimum, maximum });
const officer = {
  bsonType: 'object',
  required: ['robloxId', 'citizenId'],
  properties: { robloxId: str(25), citizenId: str(12), name: str(80) },
};

const INDEXES = {
  characters: [
    [{ citizenId: 1 }, { unique: true }],
    [{ robloxId: 1, personaType: 1 }],
    [{ robloxId: 1 }],
    [{ 'job.name': 1, 'job.grade': -1 }],
    [{ 'gang.name': 1 }, { sparse: true }],
    // Transfers find their recipient by IBAN, so one IBAN must name one
    // citizen. Duplicate IBANs make this one fail alone; the rest still run.
    [{ iban: 1 }, { unique: true, sparse: true }],
  ],
  inventories: [
    [{ citizenId: 1 }, { unique: true }],
    [{ characterCitizenId: 1 }, { sparse: true }],
    // Who holds a phone. Old documents keep their items in `slots`.
    [{ 'items.metadata.deviceId': 1 }, { sparse: true }],
    [{ 'slots.metadata.deviceId': 1 }, { sparse: true }],
  ],
  vehicles: [[{ plate: 1 }, { unique: true }], [{ ownerCitizenId: 1 }]],
  devices: [
    [{ imei: 1 }, { sparse: true }],
    [{ originalOwnerCitizenId: 1 }],
    [{ phoneNumber: 1 }, { sparse: true }],
    // One phone per number and per device ID. Old data with a duplicate makes
    // only the unique index fail (a warning at startup); the plain one stays.
    [{ phoneNumber: 1 }, { name: 'phoneNumber_unique', unique: true, partialFilterExpression: { phoneNumber: { $type: 'string' } } }],
    [{ deviceId: 1 }, { unique: true, partialFilterExpression: { deviceId: { $type: 'string' } } }],
  ],
  bank_accounts: [[{ citizenId: 1 }, { unique: true }]],
  money_transfers: [[{ status: 1, createdAt: -1 }], [{ from: 1, createdAt: -1 }], [{ to: 1, createdAt: -1 }]],
  fines: [
    [{ fineId: 1 }, { unique: true }],
    [{ citizenId: 1, status: 1, createdAt: -1 }],
    [{ 'issuedBy.robloxId': 1, createdAt: -1 }],
  ],
  // Creating a channel counts the caller's own channels by owner.
  radio_channels: [[{ channelId: 1 }, { sparse: true }], [{ frequency: 1 }], [{ owner: 1 }]],
  police_shifts: [[{ robloxId: 1, status: 1 }], [{ citizenId: 1 }], [{ clockIn: -1 }]],
  police_officers: [[{ robloxId: 1, citizenId: 1 }, { unique: true }], [{ duty: 1 }], [{ updatedAt: -1 }]],
  mdt_incidents: [[{ incidentId: 1 }, { unique: true, sparse: true }], [{ createdAt: -1 }], [{ source: 1 }]],
  mdt_reports: [
    [{ reportId: 1 }, { unique: true }],
    [{ createdAt: -1 }],
    [{ status: 1, createdAt: -1 }],
    [{ 'suspects.citizenId': 1 }],
    [{ 'createdBy.name': 1 }],
    // A citizen's charge history is read from the reports that name them.
    [{ 'charges.citizenId': 1, createdAt: -1 }],
  ],
  mdt_warrants: [
    [{ status: 1, createdAt: -1 }],
    [{ citizenId: 1 }, { sparse: true }],
    [{ warrantId: 1 }, { unique: true, sparse: true }],
    [{ citizenId: 1, status: 1 }],
    // One active warrant per report and citizen, even when two issue at once.
    [{ reportId: 1, citizenId: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } }],
    // And one waiting for a judge.
    [{ reportId: 1, citizenId: 1 }, { name: 'reportId_citizenId_pending', unique: true, partialFilterExpression: { status: 'PENDING' } }],
  ],
  court_cases: [
    [{ caseId: 1 }, { unique: true }],
    [{ reportId: 1, 'defendant.citizenId': 1 }, { unique: true, partialFilterExpression: { status: 'open' } }],
    [{ status: 1, createdAt: -1 }],
    [{ 'defendant.citizenId': 1, createdAt: -1 }],
    // A lawyer lists only their clients' cases.
    [{ 'lawyer.citizenId': 1, createdAt: -1 }],
  ],
  mdt_bolos: [
    [{ status: 1, createdAt: -1 }],
    [{ plate: 1 }, { sparse: true }],
    [{ boloId: 1 }, { unique: true, sparse: true }],
    [{ status: 1, type: 1, createdAt: -1 }],
    [{ type: 1, subjectId: 1, status: 1 }],
  ],
  mdt_jail_records: [
    [{ recordId: 1 }, { unique: true }],
    [{ citizenId: 1, createdAt: -1 }],
    // The sweep for Jail roles still to add or remove; finished ones drop out.
    [{ roleStatus: 1, releaseAt: 1 }],
    // The Jail role is per account, so any character's open sentence counts.
    [{ robloxId: 1, releaseAt: -1 }],
  ],
  // The penal code. Deleting a charge only deactivates it.
  mdt_charges: [[{ code: 1 }, { unique: true }]],
  // One document per impound, kept as history; the vehicle only carries its state.
  vehicle_impounds: [
    [{ impoundId: 1 }, { unique: true }],
    // A vehicle is held at most once, even when two officers impound it at once.
    [{ plate: 1 }, { unique: true, partialFilterExpression: { status: 'held' } }],
    [{ plate: 1, createdAt: -1 }],
    [{ status: 1, createdAt: -1 }],
    [{ ownerCitizenId: 1, status: 1 }],
  ],
  phone_data: [[{ deviceId: 1, namespace: 1 }, { unique: true }], [{ citizenId: 1 }]],
  phone_calls: [
    [{ callId: 1 }, { unique: true }],
    [{ fromDeviceId: 1, startedAt: -1 }],
    [{ toDeviceId: 1, startedAt: -1 }],
    // A phone is in one live call at a time: `activeDevices` exists only then.
    [{ activeDevices: 1 }, { unique: true, partialFilterExpression: { activeDevices: { $exists: true } } }],
    [{ status: 1, startedAt: 1 }],
  ],
  phone_conversations: [
    [{ conversationId: 1 }, { unique: true }],
    [{ pairKey: 1 }, { unique: true }],
    [{ 'members.deviceId': 1, lastAt: -1 }],
  ],
  phone_messages: [[{ messageId: 1 }, { unique: true }], [{ conversationId: 1, createdAt: -1 }]],
  // Metadata of photos and voice notes; the files live on the server's disk.
  phone_media: [
    [{ mediaId: 1 }, { unique: true }],
    [{ deviceId: 1, kind: 1, createdAt: -1 }],
    // Oldest stored files first, for the disk cap.
    [{ stored: 1, createdAt: 1 }],
  ],
  dispatch_calls: [
    [{ callId: 1 }, { unique: true }],
    [{ status: 1, createdAt: -1 }],
    // The same in-game call is read on every poll and stored once.
    [{ erlcKey: 1 }, { unique: true, partialFilterExpression: { erlcKey: { $type: 'string' } } }],
    [{ 'caller.deviceId': 1, createdAt: -1 }],
    // A death screen call needs no phone, so a player's own call is found by account.
    [{ 'caller.robloxId': 1, createdAt: -1 }],
  ],
  news_articles: [[{ articleId: 1 }, { unique: true }], [{ status: 1, publishedAt: -1 }], [{ updatedAt: -1 }]],
  citywarn_alerts: [[{ alertId: 1 }, { unique: true }], [{ status: 1, expiresAt: -1 }], [{ createdAt: -1 }]],
  // One profile per character in each app; 7c adds a username and password.
  app_accounts: [
    [{ app: 1, citizenId: 1 }, { unique: true }],
    [{ accountId: 1 }, { unique: true, partialFilterExpression: { accountId: { $type: 'string' } } }],
    [{ app: 1, username: 1 }, { unique: true, partialFilterExpression: { username: { $type: 'string' } } }],
  ],
  // Which account a phone is signed in to, per app.
  app_sessions: [
    [{ deviceId: 1, app: 1 }, { unique: true }],
    [{ accountId: 1 }],
  ],
  social_posts: [
    [{ postId: 1 }, { unique: true }],
    [{ app: 1, kind: 1, status: 1, createdAt: -1 }],
    [{ authorId: 1, kind: 1, createdAt: -1 }],
    [{ parentId: 1, createdAt: 1 }],
  ],
  social_reactions: [
    [{ targetId: 1, accountId: 1, kind: 1 }, { unique: true }],
    [{ accountId: 1, kind: 1, createdAt: -1 }],
  ],
  social_follows: [
    [{ followerId: 1, targetId: 1, kind: 1 }, { unique: true }],
    [{ targetId: 1, kind: 1 }],
  ],
  app_activities: [[{ accountId: 1, createdAt: -1 }]],
  darkchat_conversations: [
    [{ conversationId: 1 }, { unique: true }],
    [{ pairKey: 1 }, { unique: true }],
    [{ members: 1, lastMessageAt: -1 }],
  ],
  darkchat_messages: [
    [{ messageId: 1 }, { unique: true }],
    [{ conversationId: 1, createdAt: -1 }],
  ],
  mail_messages: [[{ messageId: 1 }, { unique: true }]],
  mail_entries: [
    [{ accountId: 1, messageId: 1, folder: 1 }, { unique: true }],
    [{ accountId: 1, folder: 1, createdAt: -1 }],
  ],
  app_reports: [
    [{ reportId: 1 }, { unique: true }],
    [{ status: 1, createdAt: -1 }],
    [{ targetId: 1, reporterCitizenId: 1 }, { unique: true }],
  ],
  company_profiles: [[{ companyId: 1 }, { unique: true }]],
  company_requests: [
    [{ requestId: 1 }, { unique: true }],
    [{ companyId: 1, status: 1, createdAt: -1 }],
    [{ 'customer.citizenId': 1, createdAt: -1 }],
  ],
  // Adverts are removed 7 days after they are posted (owner's rule).
  market_listings: [
    [{ listingId: 1 }, { unique: true }],
    [{ createdAt: -1 }],
    [{ 'seller.citizenId': 1, createdAt: -1 }],
    [{ expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ],
  local_posts: [
    [{ postId: 1 }, { unique: true }],
    [{ createdAt: -1 }],
    [{ 'author.citizenId': 1, createdAt: -1 }],
    [{ expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ],
  crew_groups: [
    [{ groupId: 1 }, { unique: true }],
    [{ code: 1 }, { unique: true }],
    [{ 'members.citizenId': 1 }],
    [{ 'invites.citizenId': 1 }],
  ],
  map_regions: [[{ regionId: 1 }, { unique: true }]],
  map_interactives: [[{ pointId: 1 }, { unique: true }]],
  // Old Electron device tokens, still checked by hash when the
  // LEGACY_DEVICE_TOKENS switch is on. Not unique: old data may repeat a hash.
  auth_devices: [[{ tokenHash: 1 }]],
  avatar_baselines: [[{ citizenId: 1 }, { unique: true }], [{ robloxId: 1 }]],
  // The avatar store writes avatar_audits; avatar_audit_logs was indexed by
  // mistake and is left as it is.
  avatar_audit_logs: [[{ robloxId: 1, timestamp: -1 }]],
  avatar_audits: [[{ robloxId: 1, timestamp: -1 }]],
  // An account is keyed by its Discord user; the Roblox link is required and
  // just as unique, so one Roblox user can never sit in two accounts.
  accounts: [
    [{ accountId: 1 }, { unique: true }],
    [{ 'discord.id': 1 }, { unique: true }],
    [{ 'roblox.id': 1 }, { unique: true }],
    [{ status: 1 }],
    [{ staffRank: 1 }],
  ],
  sessions: [
    [{ tokenHash: 1 }, { unique: true }],
    [{ sessionId: 1 }, { unique: true }],
    [{ accountId: 1, revokedAt: 1 }],
    [{ expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ],
  login_requests: [
    [{ loginId: 1 }, { unique: true }],
    [{ 'roblox.state': 1 }, { sparse: true }],
    [{ 'discord.state': 1 }, { sparse: true }],
    [{ expiresAt: 1 }, { expireAfterSeconds: 0 }],
  ],
  account_audit: [[{ accountId: 1, createdAt: -1 }], [{ type: 1, createdAt: -1 }], [{ discordId: 1, createdAt: -1 }]],
  // Roles and permissions (docs/ROLES-PERMISSIONS.md section 8).
  staff_ranks: [[{ rankId: 1 }, { unique: true }], [{ level: -1 }]],
  jobs: [[{ jobId: 1 }, { unique: true }]],
  gangs: [[{ gangId: 1 }, { unique: true }]],
  // A seed row the server has no role for yet has no id; only real ids are unique.
  role_mappings: [
    [{ discordRoleId: 1 }, { unique: true, partialFilterExpression: { discordRoleId: { $type: 'string' } } }],
    [{ type: 1 }],
    [{ seedName: 1 }, { sparse: true }],
    [{ status: 1 }],
  ],
  entitlement_grants: [[{ accountId: 1, discordRoleId: 1 }, { unique: true }], [{ citizenId: 1 }]],
  items: [[{ itemId: 1 }, { unique: true }], [{ category: 1 }]],
  admin_audit: [[{ createdAt: -1 }], [{ 'target.id': 1, createdAt: -1 }], [{ 'actor.accountId': 1, createdAt: -1 }], [{ action: 1, createdAt: -1 }]],
};

// Only collections NightOS alone writes, and only the fields it relies on.
const VALIDATORS = {
  characters: {
    required: ['citizenId', 'robloxId'],
    properties: {
      citizenId: str(12),
      robloxId: str(25),
      cash: int(0, 1e12),
      bank: int(0, 1e12),
      pin: str(8),
      // Written by the MDT only; kept out of `metadata`, which the player can replace.
      mdtNotes: {
        bsonType: 'object',
        required: ['text', 'updatedBy', 'updatedAt'],
        properties: { text: str(2000), updatedBy: officer, updatedAt: date },
      },
      licences: {
        bsonType: 'object',
        properties: {
          driver: {
            bsonType: 'object',
            required: ['valid', 'updatedBy', 'updatedAt'],
            properties: { valid: { bsonType: 'bool' }, updatedBy: officer, updatedAt: date },
          },
        },
      },
      createdAt: date,
    },
  },
  fines: {
    required: ['fineId', 'citizenId', 'amount', 'reason', 'status', 'issuedBy', 'createdAt'],
    properties: {
      fineId: str(64),
      citizenId: str(12),
      amount: int(1, 1_000_000),
      reason: str(200),
      status: { enum: ['unpaid', 'paying', 'paid', 'void'] },
      issuedBy: officer,
      createdAt: date,
      paidAt: date,
      // Set when a judge reduces or cancels it; a cancelled fine is `void`.
      originalAmount: int(1, 1_000_000),
      revisedBy: officer,
      revisedAt: date,
      caseId: str(40),
      refundedAmount: int(0, 1_000_000),
      refundedAt: date,
    },
  },
  money_transfers: {
    required: ['from', 'to', 'amount', 'status', 'createdAt'],
    properties: { amount: int(1, 1e12), status: { enum: ['pending', 'completed', 'refunded', 'declined'] }, createdAt: date },
  },
  police_officers: {
    required: ['robloxId', 'citizenId', 'duty', 'createdAt'],
    properties: { robloxId: str(25), citizenId: str(12), callsign: str(12), duty: { bsonType: 'bool' }, createdAt: date },
  },
  mdt_reports: {
    required: ['reportId', 'createdBy', 'createdAt'],
    properties: { reportId: str(40), title: str(150), content: str(20000), createdBy: officer, createdAt: date },
  },
  mdt_charges: {
    required: ['code', 'label', 'type', 'fine', 'time', 'active', 'createdBy', 'createdAt'],
    properties: {
      code: str(20),
      label: str(120),
      type: { enum: ['felony', 'misdemeanor', 'infraction'] },
      category: str(60),
      fine: int(0, 1_000_000),
      time: int(0, 1000),
      color: str(7),
      description: str(500),
      active: { bsonType: 'bool' },
      createdBy: officer,
      updatedBy: officer,
      createdAt: date,
    },
  },
  // Records from before timed sentences have no releaseAt and jail nobody.
  mdt_jail_records: {
    required: ['recordId', 'citizenId', 'months', 'createdAt'],
    properties: {
      recordId: str(40),
      citizenId: str(12),
      robloxId: str(25),
      months: int(1, 1000),
      releaseAt: date,
      releasedAt: date,
      roleStatus: { enum: ['pending', 'added', 'failed', 'removed'] },
      roleAdded: { bsonType: 'bool' },
      roleAddedAt: date,
      resyncDue: { bsonType: 'bool' },
      // `court` sentences come from a judge; the rest are set when a judge changes one.
      source: { enum: ['mdt', 'court'] },
      caseId: str(40),
      originalMonths: int(1, 1000),
      revisedBy: officer,
      revisedAt: date,
      createdAt: date,
    },
  },
  // Warrants from the old apps have other shapes, so nothing is required.
  mdt_warrants: {
    properties: {
      status: { enum: ['PENDING', 'ACTIVE', 'CLOSED', 'REJECTED'] },
      approvedBy: officer,
      approvedAt: date,
      rejectedBy: officer,
      rejectedAt: date,
    },
  },
  // The charges stay on the report; sentences and fines stay in their own records.
  court_cases: {
    required: ['caseId', 'reportId', 'defendant', 'sentBy', 'status', 'createdAt'],
    properties: {
      caseId: str(40),
      reportId: str(40),
      defendant: officer,
      sentBy: officer,
      status: { enum: ['open', 'closed'] },
      lawyer: officer,
      verdicts: {
        bsonType: 'array',
        maxItems: 50,
        items: {
          bsonType: 'object',
          required: ['type', 'judge', 'createdAt'],
          properties: {
            type: { enum: ['sentence', 'jail_reduced', 'jail_cancelled', 'fine_reduced', 'fine_cancelled'] },
            judge: officer,
            months: int(0, 1000),
            amount: int(0, 1_000_000),
            jailRecordId: str(40),
            fineId: str(64),
            note: str(2000),
            createdAt: date,
          },
        },
      },
      closedBy: officer,
      closedAt: date,
      createdAt: date,
    },
  },
  vehicle_impounds: {
    required: ['impoundId', 'plate', 'ownerCitizenId', 'status', 'reason', 'lot', 'fee', 'holdType', 'impoundedBy', 'createdAt'],
    properties: {
      impoundId: str(40),
      plate: str(12),
      ownerCitizenId: str(12),
      status: { enum: ['held', 'released'] },
      // Who impounded it. Records without it are police impounds.
      department: { enum: ['police', 'dot'] },
      reason: str(200),
      lot: str(40),
      fee: int(0, 1_000_000),
      fineId: str(64),
      holdType: { enum: ['immediate', 'timed', 'indefinite'] },
      holdUntil: date,
      notes: str(2000),
      photo: str(500),
      reportId: str(40),
      impoundedBy: officer,
      releasedBy: officer,
      releasedAt: date,
      releaseReason: str(200),
      override: { bsonType: 'bool' },
      createdAt: date,
    },
  },
  // No required fields: records from the old apps have different shapes.
  devices: {
    properties: {
      deviceId: str(80),
      phoneNumber: { bsonType: ['string', 'null'], maxLength: 20 },
      unlockedBy: { bsonType: 'object', additionalProperties: { bsonType: 'bool' } },
    },
  },
  phone_calls: {
    required: ['callId', 'fromDeviceId', 'toDeviceId', 'fromNumber', 'toNumber', 'status', 'startedAt'],
    properties: {
      callId: str(40),
      fromDeviceId: str(80),
      toDeviceId: str(80),
      fromNumber: str(20),
      toNumber: str(20),
      status: { enum: ['ringing', 'active', 'ended', 'missed', 'declined', 'unavailable'] },
      activeDevices: { bsonType: 'array', maxItems: 2, items: str(80) },
      hiddenFor: { bsonType: 'array', maxItems: 2, items: str(80) },
      startedAt: date,
      answeredAt: date,
      endedAt: date,
    },
  },
  phone_conversations: {
    required: ['conversationId', 'pairKey', 'members', 'lastAt', 'createdAt'],
    properties: {
      conversationId: str(40),
      pairKey: str(161),
      members: {
        bsonType: 'array',
        minItems: 2,
        maxItems: 2,
        items: {
          bsonType: 'object',
          required: ['deviceId', 'number', 'unread'],
          properties: { deviceId: str(80), number: str(20), unread: int(0, 1e9), clearedAt: date },
        },
      },
      lastMessage: {
        bsonType: 'object',
        properties: { fromDeviceId: str(80), type: { enum: ['text', 'photo', 'voice'] }, text: str(100), createdAt: date },
      },
      lastAt: date,
      createdAt: date,
    },
  },
  phone_messages: {
    required: ['messageId', 'conversationId', 'fromDeviceId', 'type', 'text', 'createdAt'],
    properties: {
      messageId: str(40),
      conversationId: str(40),
      fromDeviceId: str(80),
      type: { enum: ['text', 'photo', 'voice'] },
      // Empty for a photo or voice note without a caption.
      text: str(1000),
      mediaId: str(40),
      deletedFor: { bsonType: 'array', maxItems: 2, items: str(80) },
      createdAt: date,
    },
  },
  phone_media: {
    required: ['mediaId', 'deviceId', 'kind', 'source', 'file', 'mime', 'bytes', 'stored', 'createdAt'],
    properties: {
      mediaId: str(40),
      deviceId: str(80),
      citizenId: str(12),
      kind: { enum: ['photo', 'voice'] },
      source: { enum: ['camera', 'memo', 'message'] },
      file: str(80),
      mime: { enum: ['image/jpeg', 'image/webp', 'audio/webm', 'audio/ogg'] },
      bytes: int(1, 1_048_576),
      width: int(1, 4096),
      height: int(1, 4096),
      durationMs: int(0, 300_000),
      waveform: { bsonType: 'array', maxItems: 64, items: { bsonType: ['double', 'int', 'long'] } },
      title: str(100),
      favorite: { bsonType: 'bool' },
      // Shown in a published post, so anyone may read it.
      public: { bsonType: 'bool' },
      sharedWith: { bsonType: 'array', maxItems: 100, items: str(80) },
      stored: { bsonType: 'bool' },
      deletedAt: date,
      purgedAt: date,
      createdAt: date,
    },
  },
  news_articles: {
    required: ['articleId', 'title', 'category', 'status', 'author', 'revision', 'createdAt', 'updatedAt'],
    properties: {
      articleId: str(40),
      title: str(160),
      body: str(12000),
      category: { enum: ['news', 'official', 'events', 'jobs', 'business'] },
      status: { enum: ['draft', 'published'] },
      imageMediaIds: { bsonType: 'array', maxItems: 6, items: str(40) },
      author: officer,
      revision: int(1, 1e9),
      publishedAt: date,
      deletedAt: date,
      createdAt: date,
      updatedAt: date,
    },
  },
  citywarn_alerts: {
    required: ['alertId', 'title', 'category', 'severity', 'area', 'status', 'createdBy', 'expiresAt', 'revision', 'createdAt'],
    properties: {
      alertId: str(40),
      title: str(120),
      body: str(2000),
      instructions: str(2000),
      category: { enum: ['public_safety', 'police', 'fire', 'medical', 'infrastructure', 'evacuation'] },
      severity: { enum: ['information', 'warning', 'danger', 'extreme'] },
      area: {
        bsonType: 'object',
        required: ['type'],
        properties: {
          type: { enum: ['radius', 'district', 'city'] },
          label: str(100),
          centerX: { bsonType: ['double', 'int', 'long', 'null'] },
          centerY: { bsonType: ['double', 'int', 'long', 'null'] },
          radius: { bsonType: ['double', 'int', 'long', 'null'], minimum: 0 },
        },
      },
      status: { enum: ['active', 'resolved'] },
      updates: {
        bsonType: 'array',
        maxItems: 50,
        items: { bsonType: 'object', required: ['message', 'createdAt'], properties: { id: str(40), kind: str(20), message: str(2000), actorName: str(80), createdAt: date } },
      },
      sourceLabel: str(80),
      createdBy: officer,
      revision: int(1, 1e9),
      expiresAt: date,
      resolvedAt: date,
      createdAt: date,
      updatedAt: date,
    },
  },
  app_accounts: {
    required: ['app', 'citizenId', 'createdAt'],
    properties: {
      accountId: str(40), app: str(20), citizenId: str(12), robloxId: str(25), username: str(30), passwordHash: str(200),
      failedAttempts: int(0, 1000), lockedUntil: date,
      private: { bsonType: 'bool' },
      contacts: { bsonType: 'array', maxItems: 100, items: { bsonType: 'object', required: ['accountId'], properties: { accountId: str(40), alias: str(32) } } },
      mailboxes: { bsonType: 'array', maxItems: 20, items: { bsonType: 'object', required: ['id', 'name'], properties: { id: str(40), name: str(50) } } },
      displayName: str(50), bio: str(160), avatarMediaId: str(40), createdAt: date, updatedAt: date,
    },
  },
  company_profiles: {
    required: ['companyId', 'updatedAt'],
    properties: {
      companyId: str(40),
      description: str(500),
      announcement: str(280),
      locationLabel: str(80),
      address: str(120),
      number: str(20),
      hours: { bsonType: 'array', maxItems: 7 },
      services: {
        bsonType: 'array',
        maxItems: 20,
        items: { bsonType: 'object', required: ['id', 'title'], properties: { id: str(40), title: str(80), description: str(240), price: str(40) } },
      },
      availability: { enum: ['available', 'busy', 'closed'] },
      updatedBy: officer,
      updatedAt: date,
    },
  },
  company_requests: {
    required: ['requestId', 'companyId', 'customer', 'status', 'revision', 'createdAt'],
    properties: {
      requestId: str(40),
      companyId: str(40),
      serviceId: str(40),
      subject: str(100),
      description: str(1200),
      mediaIds: { bsonType: 'array', maxItems: 3, items: str(40) },
      customer: officer,
      assignee: officer,
      // Where the customer was, when the game knows: DOT finds tow and road requests on the map.
      coords: { bsonType: 'object', required: ['x', 'y'], properties: { x: { bsonType: ['double', 'int', 'long'] }, y: { bsonType: ['double', 'int', 'long'] } } },
      street: str(100),
      postal: str(10),
      status: { enum: ['new', 'assigned', 'in_progress', 'waiting_customer', 'completed', 'cancelled'] },
      messages: {
        bsonType: 'array',
        maxItems: 50,
        items: { bsonType: 'object', required: ['from', 'text', 'createdAt'], properties: { from: officer, text: str(500), createdAt: date } },
      },
      revision: int(1, 1e9),
      createdAt: date,
      updatedAt: date,
    },
  },
  market_listings: {
    required: ['listingId', 'seller', 'title', 'createdAt', 'expiresAt'],
    properties: {
      listingId: str(40),
      seller: officer,
      title: str(70),
      description: str(2000),
      category: str(20),
      condition: { enum: ['new', 'very_good', 'used', 'defective'] },
      district: str(30),
      priceType: { enum: ['fixed', 'negotiable', 'free'] },
      price: int(0, 1e9),
      showPhone: { bsonType: 'bool' },
      number: str(20),
      imageMediaIds: { bsonType: 'array', maxItems: 6, items: str(40) },
      createdAt: date,
      expiresAt: date,
    },
  },
  local_posts: {
    required: ['postId', 'author', 'title', 'createdAt', 'expiresAt'],
    properties: {
      postId: str(40),
      author: officer,
      title: str(80),
      body: str(1500),
      category: str(20),
      listingId: str(40),
      imageMediaIds: { bsonType: 'array', maxItems: 6, items: str(40) },
      reactions: { bsonType: 'array', maxItems: 500, items: str(12) },
      createdAt: date,
      expiresAt: date,
    },
  },
  crew_groups: {
    required: ['groupId', 'name', 'code', 'members', 'createdAt'],
    properties: {
      groupId: str(40),
      name: str(32),
      code: str(8),
      members: {
        bsonType: 'array',
        maxItems: 50,
        items: {
          bsonType: 'object',
          required: ['citizenId', 'robloxId', 'role'],
          properties: { citizenId: str(12), robloxId: str(25), name: str(80), role: { enum: ['owner', 'coordinator', 'moderator', 'member', 'guest'] }, sharing: { bsonType: 'bool' }, joinedAt: date },
        },
      },
      invites: { bsonType: 'array', maxItems: 50, items: { bsonType: 'object', required: ['citizenId'], properties: { citizenId: str(12), invitedBy: str(12), createdAt: date } } },
      pings: {
        bsonType: 'array',
        maxItems: 20,
        items: { bsonType: 'object', required: ['id', 'type', 'createdAt'], properties: { id: str(40), type: { enum: ['meeting', 'danger', 'help', 'target', 'info'] }, label: str(48), createdBy: str(12), createdAt: date } },
      },
      revision: int(1, 1e9),
      createdAt: date,
      updatedAt: date,
    },
  },
  app_sessions: {
    required: ['deviceId', 'app', 'accountId', 'createdAt'],
    properties: { deviceId: str(80), app: str(20), accountId: str(40), createdAt: date },
  },
  social_posts: {
    required: ['postId', 'app', 'kind', 'authorId', 'actorCitizenId', 'status', 'createdAt'],
    properties: {
      postId: str(40),
      app: { enum: ['picstagram', 'feather'] },
      kind: { enum: ['post', 'story', 'comment'] },
      authorId: str(40),
      actorCitizenId: str(12),
      text: str(2200),
      location: str(80),
      mediaIds: { bsonType: 'array', maxItems: 10, items: str(40) },
      parentId: str(40),
      replyToId: str(40),
      commentsEnabled: { bsonType: 'bool' },
      status: { enum: ['published', 'archived', 'removed'] },
      likeCount: int(0, 1e9),
      replyCount: int(0, 1e9),
      createdAt: date,
    },
  },
  social_reactions: {
    required: ['targetId', 'accountId', 'kind', 'createdAt'],
    properties: { targetId: str(40), accountId: str(40), kind: { enum: ['like', 'save', 'view'] }, createdAt: date },
  },
  social_follows: {
    required: ['followerId', 'targetId', 'kind', 'createdAt'],
    properties: { followerId: str(40), targetId: str(40), kind: { enum: ['follow', 'block'] }, status: { enum: ['pending', 'accepted'] }, createdAt: date },
  },
  app_activities: {
    required: ['accountId', 'type', 'actorId', 'createdAt'],
    properties: { activityId: str(40), app: str(20), accountId: str(40), type: str(20), actorId: str(40), targetId: str(40), read: { bsonType: 'bool' }, createdAt: date },
  },
  darkchat_conversations: {
    required: ['conversationId', 'pairKey', 'members', 'createdAt'],
    properties: {
      conversationId: str(40), pairKey: str(100),
      members: { bsonType: 'array', minItems: 2, maxItems: 2, items: str(40) },
      lastMessageAt: date, createdAt: date,
    },
  },
  darkchat_messages: {
    required: ['messageId', 'conversationId', 'senderId', 'actorCitizenId', 'createdAt'],
    properties: { messageId: str(40), conversationId: str(40), senderId: str(40), actorCitizenId: str(12), body: str(1000), mediaId: str(40), replyToId: str(40), createdAt: date },
  },
  mail_messages: {
    required: ['messageId', 'fromId', 'actorCitizenId', 'createdAt'],
    properties: {
      messageId: str(40), fromId: str(40), actorCitizenId: str(12),
      recipients: { bsonType: 'array', maxItems: 10, items: str(80) },
      to: { bsonType: 'array', maxItems: 10, items: str(80) }, // usernames, on drafts and sent mail
      subject: str(120), body: str(5000), draft: { bsonType: 'bool' }, createdAt: date,
    },
  },
  mail_entries: {
    required: ['accountId', 'messageId', 'folder', 'createdAt'],
    properties: { accountId: str(40), messageId: str(40), folder: str(40), read: { bsonType: 'bool' }, createdAt: date },
  },
  app_reports: {
    required: ['reportId', 'app', 'targetType', 'targetId', 'reporterCitizenId', 'status', 'createdAt'],
    properties: {
      reportId: str(40), app: str(20), targetType: str(20), targetId: str(40), reporterCitizenId: str(12),
      reason: str(20), details: str(500),
      status: { enum: ['open', 'removed', 'dismissed'] },
      handledBy: officer, handledAt: date, createdAt: date,
    },
  },
  dispatch_calls: {
    required: ['callId', 'source', 'status', 'createdAt'],
    properties: {
      callId: str(40),
      source: { enum: ['phone', 'erlc', 'mdt'] },
      // Who answers. Calls without it are police calls.
      service: { enum: ['police', 'medical', 'dot'] },
      erlcKey: str(40),
      team: str(40),
      code: str(20),
      title: str(100),
      message: str(500),
      priority: int(1, 3),
      coords: { bsonType: 'object', required: ['x', 'y'], properties: { x: { bsonType: ['double', 'int', 'long'] }, y: { bsonType: ['double', 'int', 'long'] } } },
      street: str(100),
      postal: str(10),
      caller: {
        bsonType: 'object',
        properties: { robloxId: str(25), citizenId: str(12), name: str(80), number: str(20), deviceId: str(80) },
      },
      units: { bsonType: 'array', maxItems: 50, items: officer },
      note: { bsonType: 'object', required: ['text'], properties: { text: str(500), author: str(80), updatedAt: date } },
      status: { enum: ['open', 'closed'] },
      createdBy: officer,
      closedBy: officer,
      closedAt: date,
      // Set once, when an EMS member marks the patient treated.
      treatedAt: date,
      treatedBy: officer,
      patient: { bsonType: 'object', required: ['robloxId'], properties: { robloxId: str(25), citizenId: str(12), name: str(80) } },
      createdAt: date,
    },
  },
  phone_data: {
    required: ['deviceId', 'namespace', 'updatedAt'],
    properties: { deviceId: str(80), namespace: str(40), updatedAt: date },
  },
  accounts: {
    required: ['accountId', 'discord', 'roblox', 'roles', 'status', 'createdAt'],
    properties: {
      accountId: str(40),
      discord: { bsonType: 'object', required: ['id'], properties: { id: str(25) } },
      roblox: { bsonType: 'object', required: ['id'], properties: { id: str(25) } },
      roles: { bsonType: 'array', items: { enum: ['player', 'staff', 'admin'] } },
      status: { enum: ['active', 'banned'] },
      staffRank: str(40),
      discordRoles: { bsonType: 'array', items: str(25) },
      permissionOverrides: {
        bsonType: 'object',
        properties: { grant: { bsonType: 'array', items: str(80) }, deny: { bsonType: 'array', items: str(80) } },
      },
      createdAt: date,
    },
  },
  staff_ranks: {
    required: ['rankId', 'label', 'level', 'permissions'],
    properties: { rankId: str(40), label: str(60), level: int(0, 100), permissions: { bsonType: 'array', items: str(80) } },
  },
  jobs: {
    required: ['jobId', 'label', 'category', 'grades'],
    properties: {
      jobId: str(40),
      label: str(80),
      category: { enum: ['police', 'doj', 'ems', 'news', 'government', 'business', 'civilian'] },
      grades: {
        bsonType: 'array',
        minItems: 1,
        items: {
          bsonType: 'object',
          required: ['grade', 'id', 'label', 'permissions'],
          properties: { grade: int(0, 100), id: str(40), label: str(60), salary: int(0, 1e9), isBoss: { bsonType: 'bool' }, permissions: { bsonType: 'array', items: str(80) } },
        },
      },
    },
  },
  gangs: {
    required: ['gangId', 'label', 'grades'],
    properties: { gangId: str(40), label: str(80), grades: { bsonType: 'array', minItems: 1 } },
  },
  role_mappings: {
    required: ['discordRoleName', 'type', 'target', 'status'],
    properties: {
      discordRoleId: { bsonType: ['string', 'null'], maxLength: 25 },
      discordRoleName: str(100),
      type: { enum: MAPPING_TYPES },
      target: { bsonType: 'object' },
      status: { enum: ['mapped', 'unmatched'] },
    },
  },
  entitlement_grants: {
    required: ['discordRoleId', 'accountId', 'kind', 'ref', 'grantedAt'],
    properties: { discordRoleId: str(25), accountId: str(40), citizenId: str(12), kind: { enum: ['item', 'vehicle'] }, grantedAt: date, revokedAt: date },
  },
  items: {
    required: ['itemId', 'label', 'category', 'active'],
    properties: {
      itemId: str(40), label: str(80), category: str(40), stackable: { bsonType: 'bool' }, maxStack: int(1, 1000),
      unique: { bsonType: 'bool' }, usable: { bsonType: 'bool' }, starter: { bsonType: 'bool' }, active: { bsonType: 'bool' },
    },
  },
  admin_audit: {
    required: ['actor', 'action', 'target', 'createdAt'],
    properties: { actor: { bsonType: 'object', required: ['accountId'] }, action: str(80), target: { bsonType: 'object' }, reason: str(500), createdAt: date },
  },
  sessions: {
    required: ['sessionId', 'tokenHash', 'accountId', 'expiresAt', 'createdAt'],
    properties: { sessionId: str(40), tokenHash: str(64), accountId: str(40), expiresAt: date, createdAt: date },
  },
};

async function ensureIndexes(db) {
  let failed = 0;
  for (const [name, specs] of Object.entries(INDEXES)) {
    for (const [key, options = {}] of specs) {
      try {
        await db.collection(name).createIndex(key, options);
      } catch (err) {
        failed++;
        logger.warn(`[DB] Index ${name} ${JSON.stringify(key)} not created:`, { error: err.message });
      }
    }
  }
  return failed;
}

async function ensureValidators(db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  let failed = 0;
  for (const [name, schema] of Object.entries(VALIDATORS)) {
    const options = {
      validator: { $jsonSchema: { bsonType: 'object', ...schema } },
      validationLevel: 'moderate',
      validationAction: 'warn',
    };
    try {
      if (existing.has(name)) await db.command({ collMod: name, ...options });
      else await db.createCollection(name, options);
    } catch (err) {
      // The database user may lack collMod; validators are a safety net only.
      failed++;
      logger.warn(`[DB] Validator for ${name} not set:`, { error: err.message });
    }
  }
  return failed;
}

async function ensureSchema(db) {
  const indexFailures = await ensureIndexes(db);
  const validatorFailures = await ensureValidators(db).catch((err) => {
    logger.warn('[DB] Validators skipped:', { error: err.message });
    return Object.keys(VALIDATORS).length;
  });
  const seeded = await ensureSeeds(db).catch((err) => {
    logger.warn('[DB] Seeding skipped:', { error: err.message });
    return null;
  });
  logger.info('[DB] Schema checked.', { indexFailures, validatorFailures, seeded });
}

module.exports = { INDEXES, VALIDATORS, ensureSchema, ensureIndexes, ensureValidators };
