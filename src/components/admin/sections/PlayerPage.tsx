import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/i18n';
import { usePermissions } from '@/lib/permissions';
import { dashboardApi, type PlayerCharacter } from '@/lib/adminApi';
import { LoadState, Pill, SectionTitle, failureText, formatDate, useApi, useLocalLabel } from '../common';
import { CharacterActions } from './CharacterActions';

type Action = 'warn' | 'kick' | 'ban' | 'unban' | 'notes';
const ACTION_KEY: Record<Action, string> = {
  warn: 'admin.warn',
  kick: 'admin.kick',
  ban: 'admin.ban',
  unban: 'admin.unban',
  notes: 'admin.notes',
};

/** One player: account, characters, records, notes, history and moderation. */
export function PlayerPage({ accountId, onBack }: { accountId: string; onBack: () => void }) {
  const { t, language } = useTranslation();
  const { can } = usePermissions();
  const localLabel = useLocalLabel();
  const { data: p, error, loading, reload } = useApi(() => dashboardApi.player(accountId), [accountId]);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Ban or unban, never both: whichever matches the account's state.
  const actions: Action[] = (['warn', 'kick', 'ban', 'unban', 'notes'] as Action[])
    .filter((a) => (a === 'ban' ? !p?.ban && !p?.banned : a === 'unban' ? Boolean(p?.ban || p?.banned) : true))
    .filter((a) => can(ACTION_KEY[a]));
  const money = (n: number | undefined) => `$${(n ?? 0).toLocaleString()}`;

  const submit = async () => {
    if (!action || reason.trim().length < 3) return;
    setBusy(true);
    // Ban: days left out = permanent (server allows 1 to 3650).
    const input =
      action === 'ban' && days.trim()
        ? { reason: reason.trim(), days: Math.min(3650, Math.max(1, Number(days))) }
        : { reason: reason.trim() };
    const res = await dashboardApi.moderate(accountId, action, input);
    setBusy(false);
    setResult(res.ok ? { ok: true, text: t('admin.done') } : { ok: false, text: failureText(t, res) });
    if (res.ok) {
      setAction(null);
      setReason('');
      setDays('');
      void reload();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Button size="sm" variant="ghost" className="self-start h-7 text-xs" onClick={onBack}>
        <ArrowLeft className="size-3.5" /> {t('admin.back')}
      </Button>
      <LoadState loading={loading && !p} error={error} onRetry={reload}>
        {p && (
          <>
            <header className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-foreground">{p.displayName || p.username}</h3>
              <span className="text-xs text-muted-foreground">@{p.username}</span>
              {p.staffRank && p.staffRank.level > 0 && (
                <Pill color={p.staffRank.color}>{localLabel(p.staffRank)}</Pill>
              )}
              {(p.badges ?? []).map((b) => (
                <Pill key={b}>{b}</Pill>
              ))}
              {p.ban && <Pill color="#e74c3c">{t('admin.player_ban', { reason: p.ban.reason ?? '' })}</Pill>}
            </header>

            <dl className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
              <Field label="Roblox" value={p.robloxId} />
              <Field label="Discord" value={p.discordUsername ?? p.discordId} />
              <Field label={t('admin.warn_level', { count: p.warnLevel ?? 0 })} value="" />
              <Field label={t('admin.player_licences')} value={(p.licences ?? []).join(', ') || t('admin.none')} />
            </dl>

            {actions.length > 0 && (
              <section className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {actions.map((a) => (
                    <Button
                      key={a}
                      size="sm"
                      variant={a === 'ban' || a === 'kick' ? 'destructive' : action === a ? 'secondary' : 'outline'}
                      className="h-7 text-xs"
                      onClick={() => {
                        setAction(action === a ? null : a);
                        setResult(null);
                      }}
                    >
                      {t(a === 'notes' ? 'admin.action_note' : `admin.action_${a}`)}
                    </Button>
                  ))}
                </div>
                {action && (
                  <form
                    className="flex flex-wrap gap-2 items-center p-3 rounded-lg border border-border bg-muted/20"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submit();
                    }}
                  >
                    <Input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t(action === 'notes' ? 'admin.note_text' : 'admin.reason')}
                      className="h-8 text-xs flex-1 min-w-[220px]"
                      autoFocus
                    />
                    {action === 'ban' && (
                      <Input
                        value={days}
                        onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))}
                        placeholder={t('admin.ban_days')}
                        className="h-8 text-xs w-48"
                        inputMode="numeric"
                      />
                    )}
                    <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy || reason.trim().length < 3}>
                      {t('admin.confirm')}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setAction(null)}>
                      {t('admin.cancel')}
                    </Button>
                  </form>
                )}
                {result && (
                  <p className={`text-xs ${result.ok ? 'text-emerald-400' : 'text-destructive'}`}>{result.text}</p>
                )}
              </section>
            )}

            <section className="flex flex-col gap-2">
              <SectionTitle>{t('admin.player_characters')}</SectionTitle>
              {p.characterList.length === 0 && <p className="text-xs text-muted-foreground">{t('admin.none')}</p>}
              <div className="grid md:grid-cols-2 gap-3">
                {p.characterList.map((c) => (
                  <CharacterCard key={c.citizenId} c={c} money={money} onChanged={reload} />
                ))}
              </div>
            </section>

            <section className="flex flex-col gap-2">
              <SectionTitle>{t('admin.player_notes')}</SectionTitle>
              {(p.notes ?? []).length === 0 && <p className="text-xs text-muted-foreground">{t('admin.none')}</p>}
              <ul className="flex flex-col gap-1 text-xs">
                {(p.notes ?? []).map((n, i) => (
                  <li key={i} className="text-foreground">
                    {n.text} <span className="text-muted-foreground">· {n.by} {formatDate(n.createdAt, language)}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="flex flex-col gap-2">
              <SectionTitle>{t('admin.player_history')}</SectionTitle>
              {p.audit.length === 0 && <p className="text-xs text-muted-foreground">{t('admin.none')}</p>}
              <ul className="flex flex-col gap-1 text-xs">
                {p.audit.map((e, i) => (
                  <li key={e.id ?? i}>
                    <span className="text-muted-foreground">{formatDate(e.createdAt, language)}</span>{' '}
                    <span className="font-mono">{e.action}</span> {(e.actor?.username || e.actor?.accountId) && `· ${e.actor?.username || e.actor?.accountId}`}{' '}
                    {e.reason && <span className="text-muted-foreground">· {e.reason}</span>}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </LoadState>
    </div>
  );
}

function Field({ label, value }: { label: string; value?: string }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 px-3 py-2 min-w-0">
      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground truncate">{label}</dt>
      {value !== '' && <dd className="text-foreground truncate">{value || '—'}</dd>}
    </div>
  );
}

function CharacterCard({ c, money, onChanged }: { c: PlayerCharacter; money: (n?: number) => string; onChanged: () => void }) {
  const { t } = useTranslation();
  const localLabel = useLocalLabel();
  const items = (c.inventory ?? []).filter((i): i is NonNullable<typeof i> => Boolean(i));
  return (
    <div className="rounded-xl border border-border bg-muted/10 p-3 flex flex-col gap-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-foreground">{c.name}</span>
        <span className="font-mono text-muted-foreground">#{c.citizenId}</span>
      </div>
      <div className="text-muted-foreground">{t('admin.player_money', { cash: money(c.cash), bank: money(c.bank) })}</div>
      <div>
        <span className="text-muted-foreground">{t('admin.player_job')}: </span>
        {c.job ? `${localLabel({ label: c.job.label ?? c.job.name, labelAr: c.job.labelAr })} · ${c.job.gradeLabel ?? c.job.grade}` : t('admin.none')}
        {c.job?.source === 'discord' && <Pill>{t('admin.char_from_discord')}</Pill>}
        {(c.job?.units ?? []).map((u) => (
          <Pill key={u}>{u}</Pill>
        ))}
      </div>
      <div>
        <span className="text-muted-foreground">{t('admin.player_gang')}: </span>
        {c.gang ? `${localLabel({ label: c.gang.label ?? c.gang.name, labelAr: c.gang.labelAr })} · ${c.gang.gradeLabel ?? c.gang.grade}` : t('admin.none')}
        {c.gang?.source === 'discord' && <Pill>{t('admin.char_from_discord')}</Pill>}
      </div>
      {c.inventory && (
      <div>
        <span className="text-muted-foreground">{t('admin.player_inventory')}: </span>
        {items.length ? items.map((i) => `${i.label} ×${i.count}`).join(', ') : t('admin.none')}
      </div>
      )}
      {c.vehicles && (
      <div>
        <span className="text-muted-foreground">{t('admin.player_vehicles')}: </span>
        {c.vehicles.length ? c.vehicles.map((v) => `${v.model} [${v.plate}]`).join(', ') : t('admin.none')}
      </div>
      )}
      <CharacterActions c={c} onDone={onChanged} />
    </div>
  );
}
