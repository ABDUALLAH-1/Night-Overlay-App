import { departmentRequest } from './department';

/** The DOT routes (backend-standalone/src/routes/dot.js). The server checks job, duty and ownership. */
export interface DotRequest {
  id: string;
  /** A company request from the phone, or an in-game call. */
  source: 'request' | 'call';
  subject: string;
  description: string;
  customer: string;
  takenBy: string[];
  mine: boolean;
  time: number;
  coords?: { x: number; y: number };
  street?: string;
  postal?: string;
}

export interface DotImpound {
  id: string;
  plate: string;
  model: string;
  owner_name: string;
  department: 'police' | 'dot';
  reason: string;
  notes: string;
  officer_name: string;
  time: number;
  released_at: number | null;
  status: 'active' | 'released';
  fee: number;
  fee_paid: boolean;
  hold_type: 'immediate' | 'timed' | 'indefinite';
  hold_seconds_left: number;
  /** Whether DOT may release it now. */
  hold_releasable: boolean;
}

export interface NewImpound {
  plate: string;
  reason: string;
  fee?: number;
  notes?: string;
}

const dot = (citizenId: string, path: string, method?: string, data?: unknown) =>
  departmentRequest(`/api/dot/${encodeURIComponent(citizenId)}/${path}`, method, data);

const request = (id: string) => `requests/${encodeURIComponent(id)}`;

export const dotApi = {
  requests: (citizenId: string) => dot(citizenId, 'requests'),
  take: (citizenId: string, id: string) => dot(citizenId, `${request(id)}/take`, 'POST'),
  drop: (citizenId: string, id: string) => dot(citizenId, `${request(id)}/take`, 'DELETE'),
  close: (citizenId: string, id: string) => dot(citizenId, `${request(id)}/close`, 'POST'),
  impounds: (citizenId: string) => dot(citizenId, 'impounds'),
  config: (citizenId: string) => dot(citizenId, 'impounds/config'),
  history: (citizenId: string, plate: string) => dot(citizenId, `impounds/history?plate=${encodeURIComponent(plate)}`),
  impound: (citizenId: string, data: NewImpound) => dot(citizenId, 'impounds', 'POST', data),
  release: (citizenId: string, plate: string) => dot(citizenId, 'impounds/release', 'POST', { plate }),
};
