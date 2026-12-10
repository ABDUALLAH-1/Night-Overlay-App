/**
 * In-app verification warning / block / review dialog.
 *
 * Confirmed mismatches list exact expected and current values. Unavailable
 * fields are shown separately as "Unable to Verify" and are never counted as
 * changes.
 */

import {
  AlertTriangle,
  ArrowRight,
  EyeOff,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  X,
} from 'lucide-react';
import type { AvatarVerificationResult } from '@/shared/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/i18n';

interface AvatarVerificationDialogProps {
  result: AvatarVerificationResult | null;
  busy?: boolean;
  onClose: () => void;
  onContinue: () => void;
  onOpenProfile?: () => void;
}

function statusMeta(status: AvatarVerificationResult['status']) {
  switch (status) {
    case 'match':
      return {
        icon: ShieldCheck,
        title: 'Avatar identity verified',
        color: 'text-emerald-400',
        badge: 'success' as const,
      };
    case 'mismatch':
      return {
        icon: ShieldX,
        title: 'Avatar identity mismatch',
        color: 'text-red-400',
        badge: 'destructive' as const,
      };
    case 'partial':
      return {
        icon: ShieldAlert,
        title: 'Partially verified',
        color: 'text-amber-400',
        badge: 'warning' as const,
      };
    case 'unavailable':
      return {
        icon: EyeOff,
        title: 'Unable to Verify',
        color: 'text-amber-400',
        badge: 'warning' as const,
      };
  }
}

export function AvatarVerificationDialog({
  result,
  busy = false,
  onClose,
  onContinue,
  onOpenProfile,
}: AvatarVerificationDialogProps) {
  const { language } = useTranslation();
  if (!result) return null;

  const meta = statusMeta(result.status);
  const Icon = meta.icon;
  const canContinue = result.enforcement.canContinue;

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0b0e14] shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.08] p-4">
          <div className="flex items-start gap-3">
            <div className={`mt-0.5 rounded-lg border border-white/[0.08] bg-white/[0.03] p-2 ${meta.color}`}>
              <Icon className="size-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-white">{meta.title}</h2>
                <Badge variant={meta.badge} className="text-[9px]">
                  policy: {result.policy}
                </Badge>
                {result.enforcement.requiresReview && (
                  <Badge variant="warning" className="text-[9px]">
                    review recorded
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-[10px] font-mono text-zinc-500">
                Citizen #{result.citizenId} · Roblox UID {result.userId} ·{' '}
                {new Date(result.checkedAt).toLocaleString()}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-white/[0.08] p-1.5 text-zinc-500 hover:text-white"
            title="Close"
          >
            <X className="size-3.5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-4">
          <div className="grid grid-cols-4 gap-1.5 text-center">
            {[
              ['Checked', result.summary.checked, 'text-white'],
              ['Matched', result.summary.matched, 'text-emerald-400'],
              ['Mismatched', result.summary.mismatched, 'text-red-400'],
              ['Unable', result.summary.unable, 'text-amber-400'],
            ].map(([label, value, color]) => (
              <div key={String(label)} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2">
                <div className="text-[9px] font-mono uppercase text-zinc-500">{label}</div>
                <div className={`mt-0.5 text-sm font-bold font-mono ${color}`}>{value}</div>
              </div>
            ))}
          </div>

          <div
            className={`mt-3 rounded-lg border p-2.5 text-[10px] leading-relaxed ${
              result.status === 'mismatch'
                ? 'border-red-500/25 bg-red-500/[0.07] text-red-200'
                : result.status === 'match'
                  ? 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200'
                  : 'border-amber-500/25 bg-amber-500/[0.07] text-amber-100'
            }`}
          >
            {result.enforcement.message}
          </div>

          {result.differences.length > 0 && (
            <section className="mt-3">
              <h3 className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                Confirmed differences
              </h3>
              <div className="mt-1.5 overflow-hidden rounded-lg border border-white/[0.07]">
                <div className="grid grid-cols-[1.2fr_1fr_1fr] gap-2 bg-white/[0.03] px-2.5 py-1.5 text-[9px] font-mono uppercase text-zinc-500">
                  <span>Field</span>
                  <span>Approved</span>
                  <span>Current</span>
                </div>
                {result.differences.map((difference) => (
                  <div
                    key={difference.key}
                    className="grid grid-cols-[1.2fr_1fr_1fr] gap-2 border-t border-white/[0.05] px-2.5 py-2 text-[10px]"
                  >
                    <div>
                      <div className="font-semibold text-white">{difference.label}</div>
                      <div className="font-mono text-[8px] text-zinc-600">{difference.group}</div>
                    </div>
                    <div className="break-words font-mono text-emerald-300/90">{difference.expected}</div>
                    <div className="break-words font-mono text-red-300/90">{difference.current}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {result.unableToVerify.length > 0 && (
            <section className="mt-3">
              <h3 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                <EyeOff className="size-3" />
                Unable to Verify
              </h3>
              <p className="mt-0.5 text-[9px] text-zinc-500">
                These fields are not reported as changes. Roblox did not expose enough data to
                compare them.
              </p>
              <div className="mt-1.5 space-y-1">
                {result.unableToVerify.map((entry) => (
                  <div
                    key={entry.key}
                    className="rounded-md border border-amber-500/20 bg-amber-500/[0.05] px-2 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-amber-100">{entry.label}</span>
                      <span className="font-mono text-[8px] text-amber-400/70">{entry.group}</span>
                    </div>
                    <p className="mt-0.5 text-[9px] leading-snug text-amber-200/70">{entry.reason}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {result.fetch.warnings.length > 0 && (
            <section className="mt-3">
              <h3 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                <AlertTriangle className="size-3" />
                Avatar API warnings
              </h3>
              <ul className="mt-1 space-y-0.5 text-[9px] leading-snug text-zinc-500">
                {result.fetch.warnings.slice(0, 6).map((warning) => (
                  <li key={warning}>• {warning}</li>
                ))}
              </ul>
            </section>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2 text-[9px] font-mono text-zinc-600">
            <span>source: {result.fetch.source}</span>
            <span>·</span>
            <span>auth: {result.fetch.authMode}</span>
            <span>·</span>
            <span>profile revision: {result.profileVersion}</span>
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] p-3">
          <div className="flex items-center gap-2">
            {onOpenProfile && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenProfile}
                className="h-8 gap-1.5 text-[10px]"
              >
                Open Profile Settings
                <ArrowRight className="size-3" />
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-8 text-[10px]"
            >
              Return to Approved Appearance
            </Button>
            {canContinue ? (
              <Button
                type="button"
                size="sm"
                onClick={onContinue}
                disabled={busy}
                className="h-8 bg-primary text-[10px] font-bold text-black hover:bg-primary/90"
              >
                {result.status === 'mismatch' ? 'Continue with Warning' : 'Continue'}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={onContinue}
                disabled={busy}
                className="h-8 bg-amber-500/20 border border-amber-500/30 text-[10px] font-bold text-amber-200 hover:bg-amber-500/30"
              >
                {language === 'ar' ? 'الدخول المؤقت (تخطي التحذير)' : 'Temporary Bypass (Proceed)'}
              </Button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
