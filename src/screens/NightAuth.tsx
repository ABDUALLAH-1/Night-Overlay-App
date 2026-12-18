import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, X } from 'lucide-react';
import { authApi, serverMessage, type Account, type LoginStart } from '@/lib/authApi';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useTranslation } from '@/i18n';
import type { TranslationKey } from '@/i18n';

const POLL_INTERVAL_MS = 2000;

interface NightAuthProps {
  onAuthenticated: (account: Account) => void;
  /** Why the player is here: the server's refusal, already in their language. */
  reason?: string | null;
}

type Steps = { discord: boolean; roblox: boolean };

interface Waiting {
  login: LoginStart;
  steps: Steps;
  stepError: string | null;
  connectionLost: boolean;
}

function formatRemaining(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function StepRow({ label, hint, done, t }: { label: string; hint: string; done: boolean; t: (key: TranslationKey) => string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card/60 p-3">
      <div className="min-w-0">
        <div className="text-sm font-bold text-foreground">{label}</div>
        <div className="text-[11px] text-muted-foreground">{hint}</div>
      </div>
      <div
        className={`flex shrink-0 items-center gap-1.5 text-[11px] font-semibold ${done ? 'text-emerald-400' : 'text-muted-foreground'}`}
      >
        {done ? <CheckCircle2 className="size-4" /> : <Loader2 className="size-4 animate-spin" />}
        <span>{done ? t('auth.step_done') : t('auth.step_waiting')}</span>
      </div>
    </div>
  );
}

export function NightAuth({ onAuthenticated, reason = null }: NightAuthProps) {
  const { t, language } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(reason);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Bumped on cancel or finish so a poll already in flight is ignored.
  const attemptRef = useRef(0);

  useEffect(() => setError(reason), [reason]);

  const stop = useCallback(() => {
    attemptRef.current += 1;
    setWaiting(null);
    setBusy(false);
  }, []);

  useEffect(() => stop, [stop]);

  /** Polls until the login completes, fails, expires or is cancelled. */
  const pollUntilDone = async (login: LoginStart, attempt: number) => {
    const isCurrent = () => attempt === attemptRef.current;
    const expiresAt = Date.parse(login.expiresAt);

    while (isCurrent()) {
      await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS));
      if (!isCurrent()) return;
      if (Date.now() >= expiresAt) {
        stop();
        setError(t('auth.expired'));
        return;
      }

      try {
        const result = await authApi.pollLogin(login);
        if (!isCurrent()) return;

        if (result.status === 'complete') {
          stop();
          onAuthenticated(result.account);
          return;
        }
        if (result.status === 'error') {
          stop();
          setError(serverMessage(result, language) ?? t('auth.start_failed'));
          return;
        }
        setWaiting((current) =>
          current && {
            ...current,
            steps: result.steps,
            stepError: serverMessage(result.lastError, language),
            connectionLost: false,
          }
        );
      } catch (err: any) {
        if (!isCurrent()) return;
        // 404/410: this login is gone for good (expired or already used).
        if (err?.status === 404 || err?.status === 410) {
          stop();
          setError(t('auth.expired'));
          return;
        }
        setWaiting((current) => current && { ...current, connectionLost: true });
      }
    }
  };

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const handleSignIn = async () => {
    setBusy(true);
    setError(null);
    const attempt = ++attemptRef.current;
    try {
      const login = await authApi.startLogin();
      if (attempt !== attemptRef.current) return;
      setWaiting({ login, steps: { discord: false, roblox: false }, stepError: null, connectionLost: false });
      setNow(Date.now());
      await authApi.openSignInPage(login.url);
      void pollUntilDone(login, attempt);
    } catch (err: any) {
      if (attempt !== attemptRef.current) return;
      stop();
      setError(serverMessage(err?.body, language) ?? t('auth.start_failed'));
    }
  };

  const handleReopen = () => {
    if (waiting) authApi.openSignInPage(waiting.login.url).catch(() => setError(t('auth.start_failed')));
  };

  const quit = () => {
    if (window.nightosAPI?.quit) window.nightosAPI.quit();
    else window.close();
  };

  const remaining = waiting ? Date.parse(waiting.login.expiresAt) - now : 0;

  return (
    <div className="fixed inset-0 z-[9995] flex min-h-screen w-full flex-col items-center justify-center overflow-y-auto bg-background p-4 font-sans text-foreground select-none pointer-events-auto sm:p-6">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-32 size-[34rem] rounded-full bg-primary/10 blur-[140px]" />
        <div className="absolute -right-32 -bottom-32 size-[34rem] rounded-full bg-primary/10 blur-[150px]" />
      </div>

      <div className="fixed top-4 right-4 z-50">
        <button
          type="button"
          onClick={quit}
          className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0b0e14]/90 px-3 py-1.5 text-xs font-semibold text-zinc-400 shadow-lg transition-colors hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300"
        >
          <X className="size-3.5" />
          <span>{t('auth.quit')}</span>
        </button>
      </div>

      <div className="relative z-10 my-auto flex w-full max-w-md flex-col items-center">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex size-12 items-center justify-center rounded-xl border border-primary/30 bg-primary/15 text-base font-black text-primary shadow-sm">
            NT
          </div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">{t('auth.title')}</h1>
          <p className="mt-1 max-w-xs text-xs text-muted-foreground">{t('auth.subtitle')}</p>
        </div>

        <Card className="flex w-full flex-col gap-4 rounded-2xl border-border bg-card/95 p-6 shadow-2xl backdrop-blur-2xl sm:p-7">
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/15 p-3 text-xs text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {waiting ? (
            <>
              <StepRow label={t('auth.step_discord')} hint={t('auth.step_discord_desc')} done={waiting.steps.discord} t={t} />
              <StepRow label={t('auth.step_roblox')} hint={t('auth.step_roblox_desc')} done={waiting.steps.roblox} t={t} />

              {waiting.stepError && (
                <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-300">
                  {waiting.stepError}
                </div>
              )}

              <p className="text-center text-xs text-muted-foreground" aria-live="polite">
                {waiting.connectionLost ? t('auth.poll_failed') : t('auth.browser_hint')}
              </p>
              <p className="text-center font-mono text-[11px] text-muted-foreground">
                {t('auth.expires_in', { time: formatRemaining(remaining) })}
              </p>

              <div className="flex gap-2">
                <Button type="button" variant="outline" className="flex-1" onClick={handleReopen}>
                  <ExternalLink className="size-3.5" />
                  {t('auth.reopen_browser')}
                </Button>
                <Button type="button" variant="ghost" className="flex-1" onClick={stop}>
                  {t('common.cancel')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs leading-relaxed text-muted-foreground">{t('auth.sign_in_desc')}</p>
              <Button
                type="button"
                size="lg"
                disabled={busy}
                onClick={handleSignIn}
                className="h-12 w-full text-sm font-bold active:scale-[0.98]"
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                {t('auth.sign_in')}
              </Button>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
