/**
 * The phone's Companies app (docs/PHONE.md, part 7b): the server's companies
 * and service requests in the app's words.
 */

export type Row = Record<string, unknown>;

const rows = (value: unknown): Row[] => (Array.isArray(value) ? value : []);
const str = (value: unknown) => String(value ?? '');

/** The statuses a worker may set, as the server takes them. */
const WORK_STATUSES = ['in_progress', 'waiting_customer', 'completed', 'cancelled'];

export function toAppCompany(c: Row) {
  const number = str(c.number);
  const hasPlace = Boolean(c.locationLabel || c.address);
  return {
    ...c,
    categoryName: str(c.categoryId),
    phoneNumber: number || null,
    canCall: Boolean(number),
    canMessage: Boolean(number),
    acceptsRequests: c.availability !== 'closed',
    announcement: c.announcement ? { body: str(c.announcement) } : null,
    location: hasPlace ? { label: str(c.locationLabel), address: str(c.address), district: '' } : null,
    hours: rows(c.hours),
    services: rows(c.services).map((s) => ({ ...s, priceText: str(s.price) || null, active: true, acceptsRequests: true })),
  };
}

export type CompanyFilter = { search?: unknown; categoryId?: unknown; availability?: unknown };

/** The server answers every company at once, so the app's filters run here. */
export function companyDirectory(companies: Row[], filter: CompanyFilter) {
  const all = companies.map(toAppCompany) as Row[];
  const search = str(filter.search).trim().toLowerCase();
  const categories = [...new Set(all.map((c) => str(c.categoryId)).filter(Boolean))].map((id) => ({ id, name: id }));
  return {
    categories,
    nextCursor: null,
    companies: all.filter(
      (c) =>
        (!search || `${str(c.name)} ${str(c.nameAr)} ${str(c.description)}`.toLowerCase().includes(search)) &&
        (!filter.categoryId || c.categoryId === filter.categoryId) &&
        (!filter.availability || c.availability === filter.availability)
    ),
  };
}

export function toAppRequest(r: Row, images: { id: string; url: string }[] = [], company?: Row) {
  const service = rows(company?.services).find((s) => s.id === r.serviceId);
  return {
    ...r,
    serviceName: service ? str(service.title) : '',
    media: images,
    // The server keeps no history of status changes, only the current one.
    events: [],
    unreadCount: 0,
    messages: rows(r.messages).map((m, index) => ({
      ...m,
      id: `${str(r.id)}:${index}`,
      authorLabel: m.isMine ? 'you' : !r.isMine && m.authorName === r.customerName ? 'customer' : 'company',
    })),
    actions: {
      canCall: Boolean(r.canMessage),
      canReply: Boolean(r.canMessage),
      canCancel: Boolean(r.canCancel),
      canClaim: Boolean(r.canClaim),
      canAssign: Boolean(r.canAssign),
      allowedStatuses: r.canUpdateStatus ? WORK_STATUSES.filter((s) => s !== r.status) : [],
    },
  };
}

/** The work page: what the job may do, and how many requests sit where. */
export function toAppWork(context: Row, company: Row, open: Row[], closed: Row[], mine: Row[], now = Date.now()) {
  const manage = Boolean(context.canManage);
  const today = new Date(now).toDateString();
  return {
    authorized: true,
    role: manage ? 'manager' : 'member',
    company: toAppCompany(company),
    permissions: {
      canManageProfile: manage,
      canManageHours: manage,
      canManageServices: manage,
      canManageAnnouncement: manage,
      canSetAvailability: manage,
      canTakeCalls: false,
    },
    metrics: {
      new: Number(context.newCount) || 0,
      assigned: mine.length,
      waiting: open.filter((r) => r.status === 'waiting_customer').length,
      completedToday: closed.filter((r) => r.status === 'completed' && new Date(Number(r.updatedAt)).toDateString() === today).length,
    },
    unreadCount: 0,
    callAvailable: false,
    // The app's work page lists these and keeps them current.
    ownRequests: mine.map((r) => toAppRequest(r, [], company)),
    recentRequests: open.map((r) => toAppRequest(r, [], company)),
  };
}
