import { departmentRequest } from './department';

/** The court routes (backend-standalone/src/routes/court.js). The server decides the role. */
export type CourtRole = 'judge' | 'lawyer' | 'citizen';

export interface CourtPerson {
  citizenId: string;
  name: string;
}

export interface CourtCaseSummary {
  id: string;
  reportId: string;
  title: string;
  status: 'open' | 'closed';
  defendant: CourtPerson;
  lawyer: CourtPerson | null;
  sentBy: string;
  isDefendant: boolean;
  createdAt: number;
}

export interface CourtCase extends CourtCaseSummary {
  content: string;
  charges: { charge: string; count: number; time: number; fine: number }[];
  evidence: { title?: string; type?: string; notes: string; images: string[] }[];
  sentences: { id: string; months: number; source: 'mdt' | 'court'; releaseAt: number; active: boolean }[];
  fines: { id: string; amount: number; reason: string; status: string }[];
  verdicts: { type: string; judge: string; months: number | null; amount: number | null; note: string; createdAt: number }[];
}

export interface CourtWarrant {
  id: string;
  citizenId: string;
  name: string;
  reportId: string;
  requestedBy: string;
  createdAt: number;
}

const court = (citizenId: string, path: string, data?: unknown) =>
  departmentRequest(`/api/court/${encodeURIComponent(citizenId)}/${path}`, data ? 'POST' : 'GET', data);

const caseUrl = (id: string) => `cases/${encodeURIComponent(id)}`;
const noted = (note: string) => (note.trim() ? { note: note.trim() } : {});

export const courtApi = {
  me: (citizenId: string) => court(citizenId, 'me'),
  cases: (citizenId: string) => court(citizenId, 'cases'),
  case: (citizenId: string, id: string) => court(citizenId, caseUrl(id)),
  lawyers: (citizenId: string) => court(citizenId, 'lawyers'),
  pickLawyer: (citizenId: string, id: string, lawyerId: string) => court(citizenId, `${caseUrl(id)}/lawyer`, { lawyerId }),
  sentence: (citizenId: string, id: string, months: number, note: string) =>
    court(citizenId, `${caseUrl(id)}/sentence`, { months, ...noted(note) }),
  changeSentence: (citizenId: string, id: string, recordId: string, months: number, note: string) =>
    court(citizenId, `${caseUrl(id)}/sentences/${encodeURIComponent(recordId)}`, { months, ...noted(note) }),
  changeFine: (citizenId: string, id: string, fineId: string, amount: number, note: string) =>
    court(citizenId, `${caseUrl(id)}/fines/${encodeURIComponent(fineId)}`, { amount, ...noted(note) }),
  close: (citizenId: string, id: string) => court(citizenId, `${caseUrl(id)}/close`, {}),
  warrants: (citizenId: string) => court(citizenId, 'warrants'),
  decideWarrant: (citizenId: string, id: string, approve: boolean) =>
    court(citizenId, `warrants/${encodeURIComponent(id)}`, { approve }),
};
