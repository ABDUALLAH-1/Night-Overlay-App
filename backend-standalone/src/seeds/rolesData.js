// ============================================================
// Night Town API - First-start data for roles and permissions
// docs/ROLES-PERMISSIONS.md sections 5 to 8 (approved by the owner on
// 18 December 2026). Seeding only inserts what is missing, so anything the
// owner changes later in the dashboard is never overwritten.
// ============================================================

// ---------- Staff ranks (section 5.1). Each rank holds only its own extra
// keys; the permission engine adds every rank below it. ----------
const STAFF_RANKS = [
  { rankId: 'owner', label: 'Owner', labelAr: 'المالك', level: 100, permissions: ['*'], color: '#f5c542' },
  {
    rankId: 'head_management', label: 'Head Management', labelAr: 'الإدارة العليا', level: 90, color: '#e74c3c',
    permissions: ['admin.roles.edit', 'admin.mappings.edit', 'admin.jobs.edit', 'admin.items.edit', 'money.adjust', 'admin.unban'],
  },
  {
    rankId: 'supervisor', label: 'Supervisor', labelAr: 'مشرف', level: 80, color: '#e67e22',
    permissions: ['admin.ban', 'characters.edit', 'jobs.assign.any', 'items.grant.any', 'items.remove.any', 'server.command.admin'],
  },
  { rankId: 'head_moderator', label: 'Head Moderator', labelAr: 'رئيس المشرفين', level: 70, color: '#9b59b6', permissions: ['admin.kick', 'items.grant.basic', 'admin.audit.view'] },
  { rankId: 'admin', label: 'Admin', labelAr: 'أدمن', level: 60, color: '#3498db', permissions: ['admin.warn', 'server.command.police', 'admin.notes'] },
  { rankId: 'moderator', label: 'Moderator', labelAr: 'مودريتور', level: 40, color: '#1abc9c', permissions: ['server.command.basic', 'admin.players.view'] },
  { rankId: 'helper', label: 'Helper', labelAr: 'مساعد', level: 30, color: '#2ecc71', permissions: ['admin.dashboard'] },
  { rankId: 'support', label: 'Support', labelAr: 'دعم', level: 20, color: '#95a5a6', permissions: ['admin.dashboard'] },
  { rankId: 'trial', label: 'Trial', labelAr: 'تحت التجربة', level: 10, color: '#7f8c8d', permissions: ['admin.dashboard'] },
  { rankId: 'player', label: 'Player', labelAr: 'لاعب', level: 0, color: '#bdc3c7', permissions: [] },
];

// ---------- Jobs (sections 5.3 to 5.8). Each grade lists all of its keys,
// so a grade never depends on the grades below it. ----------
const g = (grade, id, label, labelAr, permissions = [], isBoss = false) => ({ grade, id, label, labelAr, salary: 0, isBoss, permissions });
const u = (unitId, label, permissions = [], leadPermissions = []) => ({ unitId, label, permissions, leadPermissions });

// ER:LC server commands are staff-only (owner, 18 Dec); ranks get them from the dashboard.
const LE_OFFICER = ['police.powers', 'mdt.read', 'mdt.write', 'fines.issue'];
const LE_BOSS = [...LE_OFFICER, 'police.supervise', 'mdt.warrant.issue', 'jobs.assign.own'];
const LE_TOP = [...LE_BOSS, 'jobs.assign.law_enforcement'];
// Units shared by every law-enforcement job (section 5.5).
const LE_SHARED_UNITS = [
  u('dispatch', 'Dispatch', ['dispatch.console']),
  u('swat', 'S.W.A.T', ['items.grant.swat_equipment']),
  u('interceptor', 'Interceptor'),
  u('watch_commander', 'Watch Commander Wing', ['mdt.warrant.issue', 'police.supervise']),
  u('negotiation', 'Negotiation'),
];

const JOBS = [
  {
    jobId: 'unemployed', label: 'Civilian', labelAr: 'مدني', category: 'civilian', erlcTeam: 'Civilian',
    grades: [g(0, 'citizen', 'Citizen', 'مواطن')], units: [],
  },
  {
    jobId: 'police', label: 'Los Santos Police Department', labelAr: 'شرطة لوس سانتوس', category: 'police', erlcTeam: 'Police',
    grades: [
      g(0, 'cadet', 'Cadet', 'طالب أكاديمية', ['mdt.read']),
      g(1, 'officer', 'Officer', 'ضابط', LE_OFFICER),
      g(2, 'senior_officer', 'Senior Officer', 'ضابط أول', LE_OFFICER),
      g(3, 'corporal', 'Corporal', 'عريف', LE_OFFICER),
      g(4, 'sergeant', 'Sergeant', 'رقيب', [...LE_OFFICER, 'police.supervise']),
      g(5, 'lieutenant', 'Lieutenant', 'ملازم', [...LE_OFFICER, 'police.supervise', 'mdt.warrant.issue']),
      g(6, 'captain', 'Captain', 'نقيب', [...LE_OFFICER, 'police.supervise', 'mdt.warrant.issue']),
      g(7, 'lspd_deputy_chief', 'LSPD Deputy Chief', 'نائب قائد LSPD', LE_BOSS, true),
      g(8, 'lspd_chief', 'LSPD Chief', 'قائد LSPD', LE_BOSS, true),
      g(9, 'deputy_chief_of_police', 'Deputy Chief of Police', 'نائب مدير الشرطة', LE_TOP, true),
      g(10, 'chief_of_police', 'Chief of Police', 'مدير الشرطة', LE_TOP, true),
    ],
    units: [
      u('internal_affairs', 'Internal Affairs', [], ['ia.investigate']),
      u('academy', 'Police Academy'),
      u('trainer', 'Trainer'),
      u('rctu', 'RiverCity Task Unit'),
      ...LE_SHARED_UNITS,
    ],
  },
  {
    jobId: 'sheriff', label: 'Sheriff Department', labelAr: 'إدارة الشريف', category: 'police', erlcTeam: 'Sheriff',
    grades: [
      g(0, 'cadet', 'Cadet', 'طالب أكاديمية', ['mdt.read']),
      g(1, 'deputy', 'Deputy', 'نائب شريف', LE_OFFICER),
      g(2, 'senior_deputy', 'Senior Deputy', 'نائب شريف أول', LE_OFFICER),
      g(3, 'sergeant', 'Sergeant', 'رقيب', [...LE_OFFICER, 'police.supervise']),
      g(4, 'lieutenant', 'Lieutenant', 'ملازم', [...LE_OFFICER, 'police.supervise', 'mdt.warrant.issue']),
      g(5, 'captain', 'Captain', 'نقيب', [...LE_OFFICER, 'police.supervise', 'mdt.warrant.issue']),
      g(6, 'undersheriff', 'Undersheriff', 'وكيل الشريف', LE_BOSS, true),
      g(7, 'sheriff', 'Sheriff', 'الشريف', LE_BOSS, true),
    ],
    units: [u('internal_affairs', 'Internal Affairs', [], ['ia.investigate']), u('trainer', 'Trainer'), ...LE_SHARED_UNITS],
  },
  {
    jobId: 'doj', label: 'Department of Justice', labelAr: 'وزارة العدل', category: 'doj', erlcTeam: 'Civilian',
    grades: [
      g(0, 'doj_staff', 'DOJ Staff', 'موظف عدل', ['mdt.read']),
      g(1, 'judge', 'Judge', 'قاضي', ['mdt.read', 'mdt.warrant.approve', 'court.verdict']),
      g(2, 'appellate_judge', 'Appellate Judge', 'قاضي استئناف', ['mdt.read', 'mdt.warrant.approve', 'court.verdict', 'court.appeal']),
      g(3, 'deputy_chief_justice', 'Deputy Chief Justice', 'نائب رئيس القضاء', ['mdt.read', 'mdt.warrant.approve', 'court.verdict', 'court.appeal', 'jobs.assign.own'], true),
      g(4, 'chief_justice', 'Chief Justice', 'رئيس القضاء', ['mdt.read', 'mdt.warrant.approve', 'court.verdict', 'court.appeal', 'jobs.assign.own'], true),
    ],
    units: [u('court_security', 'Court Security')],
  },
  {
    jobId: 'lawyer', label: 'Lawyer', labelAr: 'محامي', category: 'civilian', erlcTeam: 'Civilian',
    grades: [g(0, 'lawyer', 'Lawyer', 'محامي')], units: [],
  },
  {
    jobId: 'ems', label: 'Emergency Medical Services', labelAr: 'الإسعاف', category: 'ems', erlcTeam: 'Fire',
    grades: [
      g(0, 'trainee', 'Trainee', 'متدرب', ['ems.powers']),
      g(1, 'paramedic', 'Paramedic', 'مسعف', ['ems.powers']),
      g(2, 'doctor', 'Doctor', 'طبيب', ['ems.powers', 'items.grant.medical']),
      g(3, 'deputy_chief', 'Deputy Chief of EMS', 'نائب رئيس الإسعاف', ['ems.powers', 'items.grant.medical', 'jobs.assign.own'], true),
      g(4, 'chief', 'Chief of EMS', 'رئيس الإسعاف', ['ems.powers', 'items.grant.medical', 'jobs.assign.own'], true),
    ],
    units: [],
  },
  {
    jobId: 'weazel_news', label: 'Weazel News', labelAr: 'أخبار ويزل', category: 'news', erlcTeam: 'Civilian',
    grades: [
      g(0, 'reporter', 'Reporter', 'مراسل', ['news.draft']),
      g(1, 'co_manager', 'Co-Manager', 'نائب المدير', ['news.draft', 'news.publish', 'jobs.assign.own'], true),
      g(2, 'manager', 'Manager', 'المدير', ['news.draft', 'news.publish', 'jobs.assign.own'], true),
    ],
    units: [],
  },
  {
    jobId: 'dot', label: 'Department of Transportation', labelAr: 'إدارة النقل', category: 'government', erlcTeam: 'DOT',
    grades: [g(0, 'worker', 'Worker', 'عامل', ['dot.powers'])], units: [],
  },
  {
    jobId: 'bank', label: 'Bank', labelAr: 'البنك', category: 'business', erlcTeam: 'Civilian',
    grades: [g(0, 'employee', 'Employee', 'موظف'), g(1, 'manager', 'Manager', 'مدير', ['bank.manage', 'jobs.assign.own'], true)], units: [],
  },
  {
    jobId: 'la_mesa', label: 'La Mesa', labelAr: 'لا ميسا', category: 'business', erlcTeam: 'Civilian',
    grades: [g(0, 'employee', 'Employee', 'موظف'), g(1, 'ceo', 'CEO', 'المدير التنفيذي', ['jobs.assign.own'], true)], units: [],
  },
];

// ---------- Gangs (section 5.9) ----------
const gangGrades = () => [
  g(0, 'member', 'Member', 'عضو', ['gang.stash']),
  g(1, 'co_boss', 'Co-Boss', 'نائب الزعيم', ['gang.stash', 'gang.manage'], true),
  g(2, 'boss', 'Boss', 'الزعيم', ['gang.stash', 'gang.manage'], true),
];
const GANGS = [
  { gangId: 'grove_street', label: 'Grove Street', labelAr: 'جروف ستريت', grades: gangGrades() },
  { gangId: 'familia', label: 'Familia', labelAr: 'فاميليا', grades: gangGrades() },
  { gangId: 'mundo', label: 'Mundo', labelAr: 'موندو', grades: gangGrades() },
];

// ---------- Item catalogue (sections 7 and 12: the items the app uses) ----------
const item = (itemId, label, labelAr, category, extra = {}) => ({
  itemId, label, labelAr, category, stackable: false, maxStack: 1, unique: false, usable: false, metadataKeys: [], starter: false, active: true, ...extra,
});
const ITEMS = [
  item('phone', 'NightPhone 15 Pro', 'هاتف', 'phone', { unique: true, usable: true, starter: true, metadataKeys: ['deviceId', 'imei', 'phoneNumber', 'ownerCitizenId', 'label'] }),
  item('radio', 'NightRadio', 'راديو', 'basic', { usable: true, starter: true, metadataKeys: ['frequency', 'channel'] }),
  item('bank_card', 'NightTown Visa Debit', 'بطاقة بنكية', 'card', { unique: true, usable: true, starter: true, metadataKeys: ['cardNumber', 'iban', 'accountHolder'] }),
  item('id_card', 'Night Town ID Card', 'بطاقة هوية', 'document', { unique: true, usable: true, starter: true, metadataKeys: ['citizenId', 'holderName', 'dateOfBirth', 'gender'] }),
  item('police_badge', 'Official Police Badge', 'شارة الشرطة', 'police_equipment', {
    unique: true, usable: true, metadataKeys: ['badgeNumber', 'officerName', 'department', 'rank', 'callsign', 'issueDate'],
  }),
  item('handcuffs', 'Handcuffs', 'أصفاد', 'police_equipment', { usable: true }),
  item('water', 'Water Bottle', 'زجاجة مياه', 'basic', { stackable: true, maxStack: 10, usable: true, starter: true }),
  item('burger', 'Burger', 'برجر', 'basic', { stackable: true, maxStack: 10, usable: true, starter: true }),
  item('medkit', 'First Aid Kit', 'حقيبة إسعافات', 'medical', { stackable: true, maxStack: 5, usable: true }),
  item('repairkit', 'Repair Kit', 'عدة تصليح', 'basic', { stackable: true, maxStack: 3, usable: true }),
  item('lockpick', 'Lockpick', 'أداة فتح الأقفال', 'basic', { stackable: true, maxStack: 10, usable: true }),
  item('beretta_m9', 'Beretta M9', 'بيريتا M9', 'weapon', { unique: true, metadataKeys: ['serial'] }),
];

// ---------- Discord role mappings (section 5), by role name. The seed finds
// each name's id on the server once; see seedRoleMappings. ----------
const m = (type, target, ...names) => names.map((discordRoleName) => ({ discordRoleName, type, target }));
const STAFF_DENY = ['admin.*', 'server.command.*', 'dev.tools', 'events.*', 'applications.review', 'money.adjust', 'characters.edit', 'jobs.assign.*', 'items.*'];
const VEHICLES = [
  'Stuttgart Executive 2021', 'Chevlon Captain 2009', 'Navara Imperium 2020', 'Chevlon Commuter Van 2006', 'Chevlon Camion 2018',
  'Bullhorn Pueblo V6 2022', 'Bullhorn Prancer C/T 2020', 'Chevlon Camion 2021', 'Chevlon Amigo S 2016', 'Bullhorn Determinator C/T 2022',
  'Overland Apache SFP 2020', 'Falcon Stallion 350 2015', 'Terrain Traveller 2022', 'Falcon Prime Eques 2003',
];

const ROLE_MAPPINGS = [
  // 5.1 staff ranks
  ...m('staff_rank', { rankId: 'owner' }, 'ᴺᵀ OwnerShip', 'ᴺᵀ Founders'),
  ...m('staff_rank', { rankId: 'head_management' }, 'ᴺᵀ Head Of Strategy', 'ᴺᵀ Head Of Management', 'ᴺᵀ High Management'),
  ...m('staff_rank', { rankId: 'supervisor' }, 'ᴺᵀ Supervisor', 'ᴺᵀ Leader'),
  ...m('staff_rank', { rankId: 'head_moderator' }, 'ᴺᵀ Head Moderater'),
  ...m('staff_rank', { rankId: 'admin' }, 'ᴺᵀ Admin', 'ᴺᵀ -(Full) Access'),
  ...m('staff_rank', { rankId: 'moderator' }, 'ᴺᵀ Moderator'),
  ...m('staff_rank', { rankId: 'helper' }, 'ᴺᵀ Helper'),
  ...m('staff_rank', { rankId: 'support' }, 'ᴺᵀ Support'),
  ...m('staff_rank', { rankId: 'trial' }, 'ᴺᵀ Trial'),
  // 5.2 staff functions, modifiers, records and badges
  ...m('staff_function', { permissions: ['dev.tools'] }, 'ᴺᵀ Developer'),
  ...m('staff_function', { permissions: ['events.host', 'events.manage', 'server.command.basic'] }, 'ᴺᵀ Hosts Manager', 'ᴺᵀ MapDesign Manager'),
  ...m('staff_function', { permissions: ['events.host', 'server.command.basic'] }, 'ᴺᵀ Host RA', 'ᴺᵀ Map Host', 'ᴺᵀ Scenario Organizer'),
  ...m('staff_function', { permissions: ['applications.review'] }, 'ᴺᵀ Apply Team'),
  ...m('badge', { badge: 'staff' }, 'ᴺᵀ Management'),
  // On vacation: the same powers stop as when fired, but the rank is kept.
  ...m('modifier', { deny: STAFF_DENY }, 'ᴺᵀ Vacation From Management'),
  ...m('modifier', { deny: STAFF_DENY, dropStaffRank: true }, 'ᴺᵀ Fired From Management'),
  ...[1, 2, 3].flatMap((level) => m('record', { record: 'staffWarn', level }, `ᴺᵀ Staff Warning ${level}`)),
  ...m('badge', { badge: 'admin_of_the_week' }, 'ᴺᵀ Admin Of The Week'),
  ...m('badge', { badge: 'host_of_the_week' }, 'ᴺᵀ Host Of The Week'),
  ...m('badge', { badge: 'accepted_in_management' }, 'ᴺᵀ Accepted In Management'),
  ...m('badge', { badge: 'socialist' }, 'ᴺᵀ Socialist'),
  ...m('badge', { badge: 'photographer' }, 'ᴺᵀ Photographer'),
  // 5.3 police
  ...m('job_grade', { jobId: 'police', grade: 10 }, '👮🏻〡Police Chief'),
  ...m('job_grade', { jobId: 'police', grade: 9 }, '👮🏻〡Deputy Police Chief'),
  ...m('job_grade', { jobId: 'police', grade: 8 }, '👮🏻〡l LSPD Chief'),
  ...m('job_grade', { jobId: 'police', grade: 7 }, '👮🏻〡LSPD D.Chief'),
  ...m('job_grade', { jobId: 'police', grade: 1 }, '👮🏻〡Los Santos Poilce Department'),
  ...m('job_grade', { jobId: 'police', grade: 0 }, '👮🏻〡Police Academy'),
  ...m('job_unit', { jobId: 'police', unitId: 'internal_affairs', lead: true }, '👮🏻〡Head Of I.A', '👮🏻〡D.Head of I.A'),
  ...m('job_unit', { jobId: 'police', unitId: 'internal_affairs', lead: false }, '👮🏻〡Internal Affairs'),
  ...m('job_unit', { jobId: 'police', unitId: 'academy', lead: true }, '👮🏻〡Chief Of P.A', '👮🏻〡D.Chief of P.A'),
  ...m('job_unit', { jobId: 'police', unitId: 'trainer', lead: false }, '👮🏻〡Trainer'),
  ...m('job_unit', { jobId: 'police', unitId: 'rctu', lead: false }, '💂♂〡RiverCity Task Unit'),
  // 5.4 sheriff
  ...m('job_grade', { jobId: 'sheriff', grade: 7 }, '🌟〡Sheriff Chief'),
  ...m('job_grade', { jobId: 'sheriff', grade: 6 }, '🌟〡Sheriff D.Chief'),
  ...m('job_grade', { jobId: 'sheriff', grade: 1 }, '🌟〡 Sheriff Department', '・ Sheriff Department'),
  ...m('job_grade', { jobId: 'sheriff', grade: 0 }, '🌟〡Sheriff Academy'),
  ...m('job_unit', { jobId: 'sheriff', unitId: 'internal_affairs', lead: false }, '🌟〡Internal Affairs'),
  ...m('job_unit', { jobId: 'sheriff', unitId: 'trainer', lead: false }, '🌟〡Trainer'),
  // 5.5 shared law-enforcement units: attach to the character's police or sheriff job
  ...m('job_unit', { jobId: null, jobCategory: 'police', unitId: 'dispatch', lead: false }, '🎖〡Dispatch'),
  ...m('job_unit', { jobId: null, jobCategory: 'police', unitId: 'swat', lead: false }, '🎖〡S.W.A.T'),
  ...m('job_unit', { jobId: null, jobCategory: 'police', unitId: 'interceptor', lead: false }, '🎖〡Interceptor'),
  ...m('job_unit', { jobId: null, jobCategory: 'police', unitId: 'watch_commander', lead: false }, '🎖〡Watch Commander Wing'),
  ...m('job_unit', { jobId: null, jobCategory: 'police', unitId: 'negotiation', lead: false }, '🎖〡Negotiation'),
  // 5.6 police discipline
  ...[1, 2, 3].flatMap((level) => m('record', { record: 'pdWarn', level }, `PD Warn [ ${level} ]`)),
  ...m('modifier', { deny: ['police.*', 'mdt.*', 'fines.issue', 'server.command.police'] }, 'Suspended From Police'),
  ...m('modifier', { deny: [], removeJobs: ['police', 'sheriff'] }, 'Fired From Police', 'Retired From Police'),
  // 5.7 justice
  ...m('job_grade', { jobId: 'doj', grade: 4 }, 'ᴺᵀ Chief of Justice'),
  ...m('job_grade', { jobId: 'doj', grade: 3 }, 'ᴺᵀ Deputy Chief of Justice'),
  ...m('job_grade', { jobId: 'doj', grade: 2 }, 'ᴺᵀ Appellate Judge'),
  ...m('job_grade', { jobId: 'doj', grade: 1 }, 'ᴺᵀ Judge'),
  ...m('job_grade', { jobId: 'doj', grade: 0 }, 'ᴺᵀ Department of Justice'),
  ...m('job_unit', { jobId: 'doj', unitId: 'court_security', lead: false }, 'Court Security'),
  ...m('licence', { licence: 'bar', jobId: 'lawyer', grade: 0 }, 'ᴺᵀ Lawyer'),
  // 5.8 emergency, news, government and business
  ...m('job_grade', { jobId: 'ems', grade: 4 }, 'ᴺᵀ Chief of EMS'),
  ...m('job_grade', { jobId: 'ems', grade: 3 }, 'ᴺᵀ Deputy Chief of EMS'),
  ...m('job_grade', { jobId: 'ems', grade: 2 }, 'ᴺᵀ Doctor'),
  ...m('job_grade', { jobId: 'ems', grade: 1 }, 'ᴺᵀ Paramedic'),
  ...m('job_grade', { jobId: 'ems', grade: 0 }, 'ᴺᵀ EMS'),
  ...m('job_grade', { jobId: 'weazel_news', grade: 2 }, 'ᴺᵀ News Manager'),
  ...m('job_grade', { jobId: 'weazel_news', grade: 1 }, 'ᴺᵀ News Co Manger'),
  ...m('job_grade', { jobId: 'weazel_news', grade: 0 }, 'ᴺᵀ Weazle News'),
  ...m('job_grade', { jobId: 'dot', grade: 0 }, 'DOT'),
  ...m('job_grade', { jobId: 'bank', grade: 1 }, 'Bank Manager'),
  ...m('job_grade', { jobId: 'la_mesa', grade: 1 }, 'LA MESA CEO'),
  ...m('job_grade', { jobId: 'la_mesa', grade: 0 }, 'LA MESA employee'),
  // 5.9 gangs
  ...[['grove_street', 'Grove Street'], ['familia', 'Familia'], ['mundo', 'Mundo']].flatMap(([gangId, name]) => [
    ...m('gang_grade', { gangId, grade: 2 }, `ᴺᵀ ${name} Boss`),
    ...m('gang_grade', { gangId, grade: 1 }, `ᴺᵀ ${name} Co Boss`),
    ...m('gang_grade', { gangId, grade: 0 }, `ᴺᵀ ${name} Member`),
  ]),
  // 5.10 citizen moderation and sign-in gate
  ...m('gate', { gate: 'whitelist' }, 'ᴺᵀ Whitelisted'),
  ...m('gate', { gate: 'blocked' }, 'Banned', 'Ban Perm', 'ᴺᵀ Not Whitelist', 'ᴺᵀ Roblox Unlinked', 'ᴺᵀ Rejected From Verification'),
  ...[1, 2, 3].flatMap((level) => m('record', { record: 'warn', level }, `ᴺᵀ Warn ${level}`)),
  ...m('modifier', { deny: ['phone.call', 'vehicle.spawn'], flag: 'jailed' }, 'Jail'),
  ...m('modifier', { deny: ['priority.request'] }, 'Priorities Blacklisted'),
  ...m('ignore', {}, 'ᴺᵀ Roblox Linked', 'ᴺᵀ In-Group', 'ᴺᵀ In-Game'),
  // 5.11 licences, characters and perks
  ...m('licence', { licence: 'weapon' }, 'ᴺᵀ Gun Holder'),
  ...m('entitlement', { kind: 'item', itemId: 'beretta_m9' }, 'ᴺᵀ Berratta M9'),
  ...m('character_slots', { slots: 1 }, 'ᴺᵀ Character'),
  ...m('character_slots', { slots: 2 }, 'ᴺᵀ Character 2'),
  ...m('badge', { badge: 'supporter' }, 'ᴺᵀ VIP', 'ᴺᵀ Donater', 'ᴺᵀ Night Booster'),
  ...m('badge', { badge: 'event_winner' }, 'ᴺᵀ Event Winner'),
  ...m('badge', { badge: 'friend' }, 'ᴺᵀ Friends'),
  ...m('badge', { badge: 'youtube' }, 'ᴺᵀ YouTube'),
  ...m('badge', { badge: 'kick' }, 'ᴺᵀ Kick'),
  ...m('badge', { badge: '3d_modeler' }, 'ᴺᵀ 3D Modeler'),
  ...m('badge', { badge: 'beta_tester', permissions: ['app.beta'] }, 'Beta Tester'),
  // 5.12 owned vehicles
  ...VEHICLES.flatMap((model) => m('entitlement', { kind: 'vehicle', model }, model)),
  // 5.13 ignored
  ...m('ignore', {},
    'NightBot', 'ᴺᵀ System Bot', 'ᴺᵀ - Bots', 'ᴺᵀ Private Bots', 'TempVoice', 'Security', 'Melonly', 'ProBot ✨', 'Sapphire',
    'Boomerang', 'Gangs Manager', 'ChannelBot', 'Statbot', 'Night Town ᴿᴾ', 'Boogie', 'ᴺᵀ Host Summon'),
];

const MAPPING_TYPES = [
  'staff_rank', 'staff_function', 'job_grade', 'job_unit', 'gang_grade', 'modifier', 'record',
  'gate', 'licence', 'entitlement', 'character_slots', 'badge', 'ignore',
];

module.exports = { STAFF_RANKS, JOBS, GANGS, ITEMS, ROLE_MAPPINGS, MAPPING_TYPES };
