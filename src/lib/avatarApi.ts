/**
 * Renderer client for `/api/avatar/*`.
 *
 * The renderer never sees OAuth tokens, client secrets or raw Roblox
 * responses. It sends draft data to the main-process server and receives
 * validated, normalized contracts.
 */

import type {
  AvatarApiErrorBody,
  AvatarApiErrorCode,
  AvatarDraft,
  AvatarOAuthStatus,
  AvatarProfile,
  AvatarProfileSummary,
  AvatarUser,
  AvatarVerificationResult,
  EnforcementPolicy,
} from '@/shared/avatar';

export class AvatarApiError extends Error {
  code: AvatarApiErrorCode;
  status: number;
  retryAfterSeconds?: number;

  constructor(
    code: AvatarApiErrorCode,
    message: string,
    status = 0,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'AvatarApiError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const CSRF_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-NightOS-Request': 'avatar',
};

interface ApiEnvelope {
  success?: boolean;
  error?: string;
  message?: string;
  retryAfterSeconds?: number;
}

async function request<T>(
  path: string,
  init: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown } = {}
): Promise<T> {
  const method = init.method ?? 'GET';
  const headers = method === 'GET' ? undefined : CSRF_HEADERS;

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new AvatarApiError(
      'network_error',
      'Could not reach the NightOS avatar service. Check that the overlay server is running.'
    );
  }

  let payload: (T & ApiEnvelope) | null = null;
  try {
    payload = (await response.json()) as T & ApiEnvelope;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const body = payload as AvatarApiErrorBody | null;
    throw new AvatarApiError(
      (body?.error as AvatarApiErrorCode) || 'server_error',
      body?.message || `The avatar service returned HTTP ${response.status}.`,
      response.status,
      body?.retryAfterSeconds
    );
  }

  if (!payload || payload.success === false) {
    throw new AvatarApiError(
      (payload?.error as AvatarApiErrorCode) || 'server_error',
      payload?.message || 'The avatar service returned an invalid response.'
    );
  }

  return payload as T;
}

export interface ImportedAvatar {
  user: AvatarUser;
  draft: AvatarDraft;
  source: string;
  authMode: string;
  warnings: string[];
}

export const avatarApi = {
  getOAuthStatus: async (): Promise<AvatarOAuthStatus> => {
    const data = await request<{ status: AvatarOAuthStatus }>('/api/avatar/oauth/status');
    return data.status;
  },

  startOAuth: async (): Promise<{
    authorizationUrl: string;
    redirectUri: string;
    opened: boolean;
  }> => {
    return request('/api/avatar/oauth/start', { method: 'POST', body: {} });
  },

  disconnectOAuth: async (): Promise<AvatarOAuthStatus> => {
    const data = await request<{ status: AvatarOAuthStatus }>(
      '/api/avatar/oauth/disconnect',
      { method: 'POST', body: {} }
    );
    return data.status;
  },

  resolveUser: async (input: {
    userId?: string;
    username?: string;
  }): Promise<AvatarUser> => {
    const data = await request<{ user: AvatarUser }>('/api/avatar/resolve-user', {
      method: 'POST',
      body: input,
    });
    return data.user;
  },

  importAvatar: async (input: {
    userId?: string;
    username?: string;
    force?: boolean;
  }): Promise<ImportedAvatar> => {
    return request<ImportedAvatar>('/api/avatar/import', {
      method: 'POST',
      body: input,
    });
  },

  getProfile: async (citizenId: string): Promise<AvatarProfile | null> => {
    const data = await request<{ profile: AvatarProfile | null }>(
      `/api/avatar/profile?citizenId=${encodeURIComponent(citizenId)}`
    );
    return data.profile;
  },

  getSummary: async (citizenId: string): Promise<AvatarProfileSummary> => {
    const data = await request<{ summary: AvatarProfileSummary }>(
      `/api/avatar/summary?citizenId=${encodeURIComponent(citizenId)}`
    );
    return data.summary;
  },

  createBaseline: async (input: {
    citizenId: string;
    userId: string;
    draft: AvatarDraft;
    characterName?: string;
  }): Promise<{ profile: AvatarProfile; summary: AvatarProfileSummary }> => {
    return request('/api/avatar/baseline', {
      method: 'POST',
      body: input,
    });
  },

  updateBaseline: async (input: {
    citizenId: string;
    draft: AvatarDraft;
    characterName?: string;
    expectedRevision?: number;
    reason: string;
  }): Promise<{ profile: AvatarProfile; summary: AvatarProfileSummary }> => {
    return request('/api/avatar/baseline', {
      method: 'PUT',
      body: input,
    });
  },

  resetBaseline: async (citizenId: string, reason: string): Promise<void> => {
    await request('/api/avatar/baseline', {
      method: 'DELETE',
      body: { citizenId, reason },
    });
  },

  updatePolicy: async (input: {
    citizenId: string;
    policy: EnforcementPolicy;
    expectedRevision?: number;
  }): Promise<{ profile: AvatarProfile; summary: AvatarProfileSummary }> => {
    return request('/api/avatar/policy', {
      method: 'PUT',
      body: input,
    });
  },

  verify: async (
    citizenId: string,
    options: { force?: boolean } = {}
  ): Promise<AvatarVerificationResult> => {
    const data = await request<{ result: AvatarVerificationResult }>(
      '/api/avatar/verify',
      {
        method: 'POST',
        body: { citizenId, force: options.force === true },
      }
    );
    return data.result;
  },

  getAudit: async (
    citizenId: string,
    limit = 20
  ): Promise<
    Array<{
      id: string;
      action: string;
      actor: string;
      reason: string | null;
      summary: Record<string, unknown>;
      createdAt: string;
    }>
  > => {
    const data = await request<{ entries: Array<{
      id: string;
      action: string;
      actor: string;
      reason: string | null;
      summary: Record<string, unknown>;
      createdAt: string;
    }> }>(
      `/api/avatar/audit?citizenId=${encodeURIComponent(citizenId)}&limit=${limit}`
    );
    return data.entries;
  },
};

/**
 * Activates the signed same-origin session before avatar verification. The
 * server checks that the Roblox account actually owns the character.
 */
export async function activateAvatarSession(input: {
  citizenId: string;
  robloxId: string;
  robloxUsername?: string;
}): Promise<void> {
  let response: Response;
  try {
    response = await fetch('/api/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new AvatarApiError(
      'network_error',
      'Could not reach the NightOS session service.'
    );
  }

  if (!response.ok) {
    let message = `Session activation failed with HTTP ${response.status}.`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body?.error === 'character_not_owned') {
        message = 'This character belongs to a different Roblox account.';
      } else if (body?.error === 'character_not_found') {
        message = 'The character was not found in the identity database.';
      } else if (body?.error === 'database_unavailable') {
        message = 'The identity database is unavailable.';
      }
    } catch {
      // Keep the generic message.
    }
    throw new AvatarApiError('forbidden', message, response.status);
  }
}
