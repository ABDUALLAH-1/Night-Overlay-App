export type AppState = 'LOADING' | 'SIGN_IN' | 'SELECT_CHARACTER' | 'CREATE_CHARACTER' | 'IN_GAME';

export type ZoneType = 'safe' | 'red' | 'police' | 'hospital' | 'neutral' | 'danger' | 'custom' | null;

export interface GameSession {
  gameActive: boolean;
  placeId: string | null;
  jobId: string | null;
  serverType: string | null;
  isTargetActive?: boolean;
}
