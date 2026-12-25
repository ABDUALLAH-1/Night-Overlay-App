import { departmentRequest } from './department';

/** The EMS routes (backend-standalone/src/routes/ems.js). The server checks job, duty and distance. */
export interface EmsCall {
  id: string;
  message: string;
  coords?: { x: number; y: number };
  street?: string;
  postal?: string;
  time?: number | string;
  units: { citizenId: string; name: string }[];
  patient: string;
  mine: boolean;
}

/** Sent by the voice room when the server says this character was treated. */
export const EMS_SIGNAL_EVENT = 'night:ems-signal';

const ems = (citizenId: string, path: string, method?: string, data?: unknown) =>
  departmentRequest(`/api/ems/${encodeURIComponent(citizenId)}/${path}`, method, data);

const call = (id: string) => `calls/${encodeURIComponent(id)}`;

export const emsApi = {
  calls: (citizenId: string) => ems(citizenId, 'calls'),
  take: (citizenId: string, id: string) => ems(citizenId, `${call(id)}/take`, 'POST'),
  drop: (citizenId: string, id: string) => ems(citizenId, `${call(id)}/take`, 'DELETE'),
  treated: (citizenId: string, id: string) => ems(citizenId, `${call(id)}/treated`, 'POST'),
  down: (citizenId: string, message: string) => ems(citizenId, 'down', 'POST', { message }),
  treatment: (citizenId: string, since: number) => ems(citizenId, `treatment?since=${since}`),
};
