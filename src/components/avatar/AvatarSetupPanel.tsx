/**
 * Two-path avatar baseline setup:
 *   1. Import the current Roblox avatar, preview it and review the lock rules.
 *   2. Configure every supported property manually.
 *
 * The panel never saves by itself. The parent owns persistence so first-time
 * character creation can create the character and its baseline atomically
 * enough to avoid an unauthorized or orphaned profile.
 */

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
  PenLine,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import {
  createEmptyAvatarDraft,
  countDraftStates,
  type AvatarDraft,
} from '@/shared/avatar';
import { avatarApi, AvatarApiError } from '@/lib/avatarApi';
import { AvatarIdentityEditor } from '@/components/avatar/AvatarIdentityEditor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export type AvatarSetupMode = 'create' | 'update';

interface AvatarSetupPanelProps {
  userId: string;
  characterName: string;
  mode: AvatarSetupMode;
  initialDraft?: AvatarDraft | null;
  initialStep?: 'choice' | 'editor';
  busy?: boolean;
  error?: string | null;
  onConfirm: (draft: AvatarDraft) => void | Promise<void>;
  onCancel: () => void;
}

function messageOf(err: unknown): string {
  if (err instanceof AvatarApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'The avatar request failed.';
}

export function AvatarSetupPanel({
  userId,
  characterName,
  mode,
  initialDraft,
  initialStep = 'choice',
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: AvatarSetupPanelProps) {
  const [step, setStep] = useState<'choice' | 'editor'>(
    initialDraft ? initialStep : 'choice'
  );
  const [draft, setDraft] = useState<AvatarDraft | null>(initialDraft ?? null);
  const [importing, setImporting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const identityMissing = !/^\d{1,25}$/.test(userId);
  const counts = draft ? countDraftStates(draft) : null;
  const isBusy = busy || importing || submitting;

  const startManual = () => {
    setDraft(createEmptyAvatarDraft(userId, 'manual'));
    setStep('editor');
    setConfirmed(false);
    setLocalError(null);
  };

  const importCurrent = async () => {
    if (identityMissing) {
      setLocalError(
        'A verified Roblox User ID is required. Open NightSettings and enter your identity first.'
      );
      return;
    }

    setImporting(true);
    setLocalError(null);
    try {
      const imported = await avatarApi.importAvatar({ userId });
      setDraft(imported.draft);
      setStep('editor');
      setConfirmed(false);
    } catch (err) {
      setLocalError(messageOf(err));
    } finally {
      setImporting(false);
    }
  };

  const confirm = async () => {
    if (!draft || !confirmed || isBusy) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      await onConfirm(draft);
    } catch (err) {
      setLocalError(messageOf(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (step === 'choice') {
    return (
      <div className="flex flex-col gap-3">
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0e14] p-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-primary" />
            <div>
              <h3 className="text-xs font-bold text-white">Avatar Identity Lock</h3>
              <p className="mt-0.5 text-[10px] leading-snug text-zinc-500">
                Choose how {characterName || 'this character'} gets its approved appearance. This
                baseline is only created during first-time character setup, not on every launch.
              </p>
            </div>
          </div>
        </div>

        {identityMissing && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-2.5 text-[10px] text-amber-200">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="size-3" />
              Roblox identity required
            </div>
            <p className="mt-1 leading-snug text-amber-100/80">
              Open NightSettings and enter a Roblox User ID (or connect Roblox with OAuth) before
              setting an avatar baseline.
            </p>
          </div>
        )}

        {(localError || error) && (
          <div className="rounded-lg border border-red-500/25 bg-red-500/[0.08] p-2.5 text-[10px] text-red-300">
            {localError || error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void importCurrent()}
            disabled={isBusy}
            className="group rounded-xl border border-primary/30 bg-primary/[0.06] p-3 text-left transition-colors hover:border-primary/60 hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <div className="flex items-center gap-2 text-primary">
              {importing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <UserRound className="size-4" />
              )}
              <span className="text-xs font-bold">
                {importing ? 'Importing avatar…' : 'Use My Existing Roblox Avatar'}
              </span>
            </div>
            <p className="mt-1.5 text-[10px] leading-snug text-zinc-400">
              Import the current avatar, preview every property, review the lock rules, then confirm
              the baseline.
            </p>
            <div className="mt-2 text-[9px] font-mono text-primary/80">
              GET avatar.roblox.com/v4/avatar/users/{userId || '{userId}'}
            </div>
          </button>

          <button
            type="button"
            onClick={startManual}
            disabled={isBusy}
            className="group rounded-xl border border-white/[0.09] bg-white/[0.02] p-3 text-left transition-colors hover:border-white/20 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <div className="flex items-center gap-2 text-zinc-200">
              <PenLine className="size-4" />
              <span className="text-xs font-bold">Create Character Manually</span>
            </div>
            <p className="mt-1.5 text-[10px] leading-snug text-zinc-400">
              Configure every supported property yourself, including body parts, colors, scales,
              animations, accessories and clothing. Unavailable fields stay explicitly unknown.
            </p>
            <div className="mt-2 text-[9px] font-mono text-zinc-600">
              Manual values are recorded with manual provenance.
            </div>
          </button>
        </div>

        <div className="flex justify-end">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} className="h-8 text-xs">
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {mode === 'create' && (
            <button
              type="button"
              onClick={() => {
                setStep('choice');
                setDraft(null);
                setConfirmed(false);
                setLocalError(null);
              }}
              className="rounded-md border border-white/[0.08] p-1.5 text-zinc-400 hover:text-white"
              title="Back to setup choices"
            >
              <ArrowLeft className="size-3.5" />
            </button>
          )}
          <div>
            <h3 className="text-xs font-bold text-white">
              {mode === 'update' ? 'Update Approved Baseline' : 'Review & Confirm Baseline'}
            </h3>
            <p className="text-[10px] font-mono text-zinc-500">
              {characterName || 'Character'} · Roblox UID {userId || 'missing'}
            </p>
          </div>
        </div>

        {draft && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="blue" className="text-[9px]">
              {draft.creationMethod === 'imported' ? 'Imported' : 'Manual'}
            </Badge>
            <Badge variant="outline" className="text-[9px] font-mono">
              {counts?.locked ?? 0} locked
            </Badge>
            <Badge variant="outline" className="text-[9px] font-mono">
              {counts?.unavailable ?? 0} unable
            </Badge>
            <Badge variant="outline" className="text-[9px] font-mono">
              policy: {draft.enforcementPolicy}
            </Badge>
          </div>
        )}
      </div>

      {(localError || error) && (
        <div className="rounded-lg border border-red-500/25 bg-red-500/[0.08] p-2.5 text-[10px] text-red-300">
          {localError || error}
        </div>
      )}

      {draft && (
        <div className="max-h-[52vh] overflow-y-auto pr-1">
          <AvatarIdentityEditor draft={draft} onChange={setDraft} />
        </div>
      )}

      <label className="flex items-start gap-2 rounded-lg border border-white/[0.08] bg-[#0b0e14] p-2.5 text-[10px] text-zinc-300">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)}
          className="mt-0.5 size-3.5 accent-sky-500"
        />
        <span className="leading-snug">
          I reviewed the locked identity fields, per-asset classifications and enforcement policy.
          I confirm this as the approved avatar baseline for {characterName || 'this character'}.
        </span>
      </label>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[9px] text-zinc-500">
          <CheckCircle2 className="size-3 text-emerald-400" />
          {mode === 'update'
            ? 'This replaces the approved baseline and records an audit entry.'
            : 'The baseline is immutable until an authorized update or reset.'}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel} className="h-8 text-xs">
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void confirm()}
            disabled={!confirmed || isBusy}
            className="h-8 gap-1.5 bg-primary text-xs font-bold text-black hover:bg-primary/90"
          >
            {isBusy ? <Loader2 className="size-3 animate-spin" /> : <ShieldCheck className="size-3" />}
            {mode === 'update' ? 'Save Approved Baseline' : 'Confirm Baseline'}
          </Button>
        </div>
      </div>
    </div>
  );
}
