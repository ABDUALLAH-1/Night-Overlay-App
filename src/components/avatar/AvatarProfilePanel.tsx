/**
 * Settings panel for the avatar identity lock: OAuth connection, manual
 * identity validation, profile summary, verification, authorized update/reset
 * and audit history.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  Fingerprint,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldX,
  Unplug,
  UserRound,
} from 'lucide-react';
import type { CharacterData } from '@/types';
import type {
  AvatarDraft,
  AvatarOAuthStatus,
  AvatarProfile,
  AvatarProfileSummary,
  AvatarUser,
  AvatarVerificationResult,
  EnforcementPolicy,
} from '@/shared/avatar';
import { avatarApi, AvatarApiError, activateAvatarSession } from '@/lib/avatarApi';
import { AvatarSetupPanel, type AvatarSetupMode } from '@/components/avatar/AvatarSetupPanel';
import { AvatarVerificationDialog } from '@/components/avatar/AvatarVerificationDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';

interface AvatarProfilePanelProps {
  character?: CharacterData | null;
  robloxSession?: { robloxId?: string; robloxUsername?: string };
}

interface AuditEntry {
  id: string;
  action: string;
  actor: string;
  reason: string | null;
  summary: Record<string, unknown>;
  createdAt: string;
}

const POLICY_OPTIONS: EnforcementPolicy[] = ['warn', 'block', 'review'];

function errorMessage(err: unknown): string {
  if (err instanceof AvatarApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'The avatar request failed.';
}

function actionLabel(action: string): string {
  switch (action) {
    case 'baseline_created':
      return 'Baseline created';
    case 'baseline_updated':
      return 'Baseline updated';
    case 'baseline_reset':
      return 'Baseline reset';
    case 'policy_updated':
      return 'Policy updated';
    case 'verification':
      return 'Verification';
    case 'review_requested':
      return 'Review requested';
    default:
      return action;
  }
}

export function AvatarProfilePanel({ character, robloxSession }: AvatarProfilePanelProps) {
  const { language } = useTranslation();
  const [oauth, setOauth] = useState<AvatarOAuthStatus | null>(null);
  const [oauthPolling, setOauthPolling] = useState(false);
  const [summary, setSummary] = useState<AvatarProfileSummary | null>(null);
  const [profile, setProfile] = useState<AvatarProfile | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verification, setVerification] = useState<AvatarVerificationResult | null>(null);
  const [resetConfirm, setResetConfirm] = useState(false);

  const [manualId, setManualId] = useState(robloxSession?.robloxId || '');
  const [manualName, setManualName] = useState(robloxSession?.robloxUsername || '');
  const [resolvedUser, setResolvedUser] = useState<AvatarUser | null>(null);
  const [resolving, setResolving] = useState(false);

  const [setupOpen, setSetupOpen] = useState(false);
  const [setupMode, setSetupMode] = useState<AvatarSetupMode>('create');
  const [setupDraft, setSetupDraft] = useState<AvatarDraft | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupBusy, setSetupBusy] = useState(false);

  const citizenId = character?.citizenId || '';
  const robloxId = robloxSession?.robloxId || '';
  const robloxUsername = robloxSession?.robloxUsername || '';

  useEffect(() => {
    if (robloxSession?.robloxId) setManualId(robloxSession.robloxId);
    if (robloxSession?.robloxUsername) setManualName(robloxSession.robloxUsername);
  }, [robloxSession]);

  const loadOAuth = useCallback(async () => {
    try {
      const status = await avatarApi.getOAuthStatus();
      setOauth(status);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  const loadProfile = useCallback(async () => {
    if (!citizenId || !robloxId) {
      setSummary(null);
      setProfile(null);
      setAudit([]);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      await activateAvatarSession({
        citizenId,
        robloxId,
        robloxUsername,
      });
      const [nextSummary, nextProfile, nextAudit] = await Promise.all([
        avatarApi.getSummary(citizenId),
        avatarApi.getProfile(citizenId),
        avatarApi.getAudit(citizenId, 12),
      ]);
      setSummary(nextSummary);
      setProfile(nextProfile);
      setAudit(nextAudit);
    } catch (err) {
      setError(errorMessage(err));
      setSummary(null);
      setProfile(null);
      setAudit([]);
    } finally {
      setLoading(false);
    }
  }, [citizenId, robloxId, robloxUsername]);

  useEffect(() => {
    void loadOAuth();
  }, [loadOAuth]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (!oauthPolling) return;

    const interval = setInterval(() => {
      void avatarApi
        .getOAuthStatus()
        .then((status) => {
          setOauth(status);
          if (status.connected) {
            setOauthPolling(false);
            setNotice('Roblox account connected.');
          }
        })
        .catch(() => {});
    }, 2000);

    const timeout = setTimeout(() => setOauthPolling(false), 120_000);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [oauthPolling]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const started = await avatarApi.startOAuth();
      setNotice(
        started.opened
          ? 'Roblox authorization opened in your browser. Finish the consent screen and return here.'
          : 'Open the authorization URL shown in the browser to connect Roblox.'
      );
      setOauthPolling(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const status = await avatarApi.disconnectOAuth();
      setOauth(status);
      setOauthPolling(false);
      setNotice('Roblox account disconnected. Manual User ID entry remains available.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const resolveManual = async () => {
    setResolving(true);
    setError(null);
    setResolvedUser(null);
    try {
      const cleanId = manualId.trim();
      const cleanName = manualName.trim();
      const isDigitsOnly = /^\d+$/.test(cleanId);

      const user = await avatarApi.resolveUser({
        userId: isDigitsOnly ? cleanId : undefined,
        username: isDigitsOnly ? (cleanName || undefined) : (cleanId || cleanName || undefined),
      });
      setResolvedUser(user);
      setManualId(user.id);
      setManualName(user.name);

      // Auto-apply identity immediately on resolution
      if (window.electronAPI?.setPlayerIdentity) {
        window.electronAPI.setPlayerIdentity(user.name, user.id);
      }
      try {
        localStorage.setItem(
          'night_roblox_session',
          JSON.stringify({ robloxId: user.id, robloxUsername: user.name })
        );
        window.dispatchEvent(
          new CustomEvent('night:identity-updated', {
            detail: { robloxId: user.id, robloxUsername: user.name },
          })
        );
      } catch {}

      setNotice(
        language === 'ar'
          ? `تم ربط الحساب وتأكيده بنجاح: @${user.name} (${user.id})`
          : `Account verified and linked successfully: @${user.name} (${user.id})`
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setResolving(false);
    }
  };

  const applyManualIdentity = () => {
    if (!resolvedUser) return;
    if (window.electronAPI?.setPlayerIdentity) {
      window.electronAPI.setPlayerIdentity(resolvedUser.name, resolvedUser.id);
    }
    try {
      localStorage.setItem(
        'night_roblox_session',
        JSON.stringify({ robloxId: resolvedUser.id, robloxUsername: resolvedUser.name })
      );
      window.dispatchEvent(
        new CustomEvent('night:identity-updated', {
          detail: { robloxId: resolvedUser.id, robloxUsername: resolvedUser.name },
        })
      );
    } catch {}
    setNotice(
      language === 'ar'
        ? `تم ربط الحساب وتأكيده بنجاح: @${resolvedUser.name} (${resolvedUser.id})`
        : `Account verified and linked successfully: @${resolvedUser.name} (${resolvedUser.id})`
    );
  };

  const verifyNow = async () => {
    if (!citizenId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await avatarApi.verify(citizenId, { force: true });
      setVerification(result);
      await loadProfile();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openSetup = async (mode: AvatarSetupMode) => {
    if (!citizenId || !robloxId) return;
    setSetupError(null);
    setSetupMode(mode);

    if (mode === 'update') {
      let current = profile;
      if (!current) {
        try {
          current = await avatarApi.getProfile(citizenId);
        } catch (err) {
          setError(errorMessage(err));
          return;
        }
      }
      if (!current) {
        setError('This character has no approved baseline to update. Create one first.');
        return;
      }
      setSetupDraft(current.avatar);
    } else {
      setSetupDraft(null);
    }

    setSetupOpen(true);
  };

  const saveSetup = async (draft: AvatarDraft) => {
    if (!citizenId || !robloxId) return;
    setSetupBusy(true);
    setSetupError(null);
    try {
      if (setupMode === 'update') {
        await avatarApi.updateBaseline({
          citizenId,
          draft,
          characterName: character?.name,
          expectedRevision: profile?.avatar.revision,
          reason: 'Authorized avatar profile update from NightSettings.',
        });
      } else {
        await avatarApi.createBaseline({
          citizenId,
          userId: robloxId,
          draft,
          characterName: character?.name,
        });
      }
      setSetupOpen(false);
      setNotice(
        setupMode === 'update'
          ? 'Approved avatar baseline updated.'
          : 'Approved avatar baseline created.'
      );
      await loadProfile();
    } catch (err) {
      setSetupError(errorMessage(err));
    } finally {
      setSetupBusy(false);
    }
  };

  const reset = async () => {
    if (!citizenId) return;
    setBusy(true);
    setError(null);
    try {
      await avatarApi.resetBaseline(citizenId, 'Authorized profile reset from NightSettings.');
      setResetConfirm(false);
      setProfile(null);
      setNotice('Avatar baseline reset. Create a new baseline when ready.');
      await loadProfile();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const changePolicy = async (policy: EnforcementPolicy) => {
    if (!citizenId || !profile) return;
    setBusy(true);
    setError(null);
    try {
      await avatarApi.updatePolicy({
        citizenId,
        policy,
        expectedRevision: profile.avatar.revision,
      });
      setNotice(`Enforcement policy changed to ${policy}.`);
      await loadProfile();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 pt-1">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <Fingerprint className="size-3.5 text-primary" />
          Avatar Identity Lock
        </span>
        <Badge variant="outline" className="text-[10px] gap-1 py-0 px-2">
          <Lock className="size-3 text-primary" />
          {summary?.exists ? 'Baseline protected' : 'No baseline'}
        </Badge>
      </div>

      {(error || notice) && (
        <div
          className={`rounded-md border px-3 py-2 text-[11px] ${
            error
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-300'
          }`}
        >
          {error || notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <div className="rounded-lg border border-border bg-card/40 p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="size-8 rounded-md bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
                <UserRound className="size-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-foreground">Roblox OAuth</div>
                <div className="text-[10px] text-muted-foreground">
                  Authorization code + PKCE · tokens stay in the main process
                </div>
              </div>
            </div>
            {oauth?.connected ? (
              <Badge variant="success" className="text-[9px]">
                connected
              </Badge>
            ) : oauth?.configured ? (
              <Badge variant="warning" className="text-[9px]">
                not connected
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[9px]">
                not configured
              </Badge>
            )}
          </div>

          {oauth?.user && (
            <div className="rounded-md border border-border/60 bg-background/40 px-2 py-1.5 text-[10px] font-mono text-foreground">
              @{oauth.user.name} · UID {oauth.user.id}
              <div className="text-[9px] text-muted-foreground">
                storage: {oauth.storage}
                {oauth.expiresAt ? ` · expires ${new Date(oauth.expiresAt).toLocaleTimeString()}` : ''}
              </div>
            </div>
          )}

          {!oauth?.configured && (
            <div className="rounded-md border border-amber-500/25 bg-amber-500/[0.06] p-2 text-[10px] leading-snug text-amber-200/90">
              OAuth is not configured. Set <span className="font-mono">ROBLOX_OAUTH_CLIENT_ID</span>{' '}
              and register the loopback redirect URI to enable it. Manual User ID entry still works.
            </div>
          )}

          {oauth?.error && (
            <div className="text-[10px] text-amber-300/90">{oauth.error}</div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {oauth?.connected ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void disconnect()}
                disabled={busy}
                className="h-7 gap-1 text-[10px]"
              >
                <Unplug className="size-3" />
                Disconnect
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={() => void connect()}
                disabled={busy || !oauth?.configured}
                className="h-7 gap-1 bg-primary text-[10px] text-primary-foreground hover:bg-primary/90 font-semibold"
              >
                {busy || oauthPolling ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : (
                  <ExternalLink className="size-3" />
                )}
                {oauthPolling ? 'Waiting for consent…' : 'Connect Roblox'}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void loadOAuth()}
              className="h-7 gap-1 text-[10px]"
            >
              <RefreshCw className="size-3" />
              Refresh
            </Button>
          </div>

          {oauth?.redirectUri && (
            <div className="text-[9px] font-mono break-all text-muted-foreground">
              redirect: {oauth.redirectUri}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-card/40 p-3 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="size-8 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                <Database className="size-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-foreground">Manual User ID</div>
                <div className="text-[10px] text-muted-foreground">
                  Validate a numeric ID or username against Roblox
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <Input
              value={manualId}
              onChange={(event) => setManualId(event.target.value)}
              placeholder="User ID"
              className="h-7 font-mono text-[10px]"
            />
            <Input
              value={manualName}
              onChange={(event) => setManualName(event.target.value)}
              placeholder="Username"
              className="h-7 text-[10px]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void resolveManual()}
              disabled={resolving || (!manualId.trim() && !manualName.trim())}
              className="h-7 gap-1 text-[10px]"
            >
              {resolving ? <Loader2 className="size-3 animate-spin" /> : <CheckCircle2 className="size-3" />}
              Resolve
            </Button>
            {resolvedUser && (
              <Button
                type="button"
                size="sm"
                onClick={applyManualIdentity}
                className="h-7 text-[10px] bg-primary text-primary-foreground hover:bg-primary/90 font-semibold"
              >
                Apply identity
              </Button>
            )}
          </div>

          {resolvedUser && (
            <div className="rounded-md border border-emerald-500/20 bg-emerald-500/[0.05] px-2 py-1.5 text-[10px] text-emerald-200">
              Resolved @{resolvedUser.name} · UID {resolvedUser.id}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card/40 p-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-foreground">Character Baseline</div>
            <div className="text-[10px] text-muted-foreground">
              {character ? `${character.name} · Citizen #${character.citizenId}` : 'No active character'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void verifyNow()}
              disabled={busy || loading || !summary?.exists}
              className="h-7 gap-1 text-[10px]"
            >
              {busy ? <Loader2 className="size-3 animate-spin" /> : <ShieldCheck className="size-3" />}
              Verify now
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openSetup(summary?.exists ? 'update' : 'create')}
              disabled={busy || loading || !character || !robloxId}
              className="h-7 gap-1 text-[10px]"
            >
              <RefreshCw className="size-3" />
              {summary?.exists ? 'Update baseline' : 'Create baseline'}
            </Button>
            {summary?.exists && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setResetConfirm(true)}
                disabled={busy || loading}
                className="h-7 gap-1 text-[10px] text-amber-300 border-amber-500/30 hover:bg-amber-500/10"
              >
                <RotateCcw className="size-3" />
                Reset
              </Button>
            )}
          </div>
        </div>

        {!character && (
          <div className="rounded-md border border-dashed border-border px-3 py-3 text-[10px] text-muted-foreground">
            Select or create a character first. Avatar baselines are scoped to a citizen.
          </div>
        )}

        {loading && (
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <Loader2 className="size-3 animate-spin" />
            Loading profile…
          </div>
        )}

        {summary?.exists && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono">
              <div className="rounded-md border border-border/60 bg-background/40 px-2 py-1">
                <span className="text-muted-foreground">Locked</span>
                <div className="text-primary font-semibold">{summary.lockedCount}</div>
              </div>
              <div className="rounded-md border border-border/60 bg-background/40 px-2 py-1">
                <span className="text-muted-foreground">Changeable</span>
                <div className="text-emerald-400 font-semibold">{summary.changeableCount}</div>
              </div>
              <div className="rounded-md border border-border/60 bg-background/40 px-2 py-1">
                <span className="text-muted-foreground">Unable</span>
                <div className="text-amber-400 font-semibold">{summary.unavailableCount}</div>
              </div>
              <div className="rounded-md border border-border/60 bg-background/40 px-2 py-1">
                <span className="text-muted-foreground">Revision</span>
                <div className="text-zinc-200 font-semibold">{summary.revision}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[9px]">
              <Badge variant="outline" className="font-mono">
                {summary.creationMethod === 'imported' ? 'imported' : 'manual'}
              </Badge>
              <Badge variant="outline" className="font-mono">
                profile v{summary.profileVersion}
              </Badge>
              {summary.baselineCreatedAt && (
                <span className="text-muted-foreground">
                  approved {new Date(summary.baselineCreatedAt).toLocaleString()}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] text-muted-foreground">Policy</span>
              {POLICY_OPTIONS.map((policy) => (
                <button
                  key={policy}
                  type="button"
                  onClick={() => void changePolicy(policy)}
                  disabled={busy}
                  className={`rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
                    summary.enforcementPolicy === policy
                      ? 'border-primary/50 bg-primary/15 text-primary'
                      : 'border-border bg-background/40 text-muted-foreground hover:text-white'
                  }`}
                >
                  {policy}
                </button>
              ))}
            </div>
          </>
        )}

        {summary && !summary.exists && character && (
          <div className="rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-2 py-1.5 text-[10px] text-amber-200/90">
            This character has no approved avatar baseline. Create one from the current avatar or
            configure it manually.
          </div>
        )}

        {resetConfirm && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/[0.08] p-2.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-amber-200">
              <AlertTriangle className="size-3" />
              Reset the approved baseline?
            </div>
            <p className="mt-1 text-[9px] leading-snug text-amber-100/80">
              Verification will be unavailable until a new baseline is created. This is recorded in
              the audit log.
            </p>
            <div className="mt-2 flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                onClick={() => void reset()}
                disabled={busy}
                className="h-7 bg-amber-500 text-[10px] text-black hover:bg-amber-400"
              >
                Confirm reset
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setResetConfirm(false)}
                className="h-7 text-[10px]"
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-border bg-card/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-white">Audit log</div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void loadProfile()}
            disabled={loading}
            className="h-7 gap-1 text-[10px]"
          >
            <RefreshCw className="size-3" />
            Refresh
          </Button>
        </div>
        <div className="mt-2 space-y-1">
          {audit.length === 0 && (
            <div className="text-[10px] text-muted-foreground">No avatar audit entries yet.</div>
          )}
          {audit.map((entry) => (
            <div
              key={entry.id}
              className="flex items-start justify-between gap-2 rounded-md border border-border/50 bg-background/30 px-2 py-1.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {entry.action === 'verification' || entry.action === 'review_requested' ? (
                    <ShieldX className="size-3 text-amber-400" />
                  ) : (
                    <ShieldCheck className="size-3 text-emerald-400" />
                  )}
                  <span className="text-[10px] font-semibold text-white">
                    {actionLabel(entry.action)}
                  </span>
                  <span className="font-mono text-[8px] text-muted-foreground">{entry.actor}</span>
                </div>
                {entry.reason && (
                  <div className="mt-0.5 text-[9px] text-muted-foreground">{entry.reason}</div>
                )}
              </div>
              <span className="flex-shrink-0 font-mono text-[8px] text-muted-foreground">
                {new Date(entry.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {setupOpen && (
        <div className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0b0e14] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-white">
                  {setupMode === 'update' ? 'Authorized Baseline Update' : 'Create Avatar Baseline'}
                </h2>
                <p className="text-[10px] text-zinc-500">
                  Import the current avatar or configure every property manually.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSetupOpen(false)}
                className="rounded-md border border-white/[0.08] p-1.5 text-zinc-500 hover:text-white"
              >
                <Unplug className="size-3.5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <AvatarSetupPanel
                userId={robloxId}
                characterName={character?.name || ''}
                mode={setupMode}
                initialDraft={setupDraft}
                initialStep={setupMode === 'update' ? 'editor' : 'choice'}
                busy={setupBusy}
                error={setupError}
                onConfirm={saveSetup}
                onCancel={() => setSetupOpen(false)}
              />
            </div>
          </div>
        </div>
      )}

      <AvatarVerificationDialog
        result={verification}
        busy={busy}
        onClose={() => setVerification(null)}
        onContinue={() => setVerification(null)}
        onOpenProfile={() => {
          setVerification(null);
          void openSetup(summary?.exists ? 'update' : 'create');
        }}
      />
    </section>
  );
}
