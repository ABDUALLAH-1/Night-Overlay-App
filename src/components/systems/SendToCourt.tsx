import { useState, type FormEvent } from 'react';
import { Gavel, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation, type TranslationKey } from '@/i18n';

/** One MDT action, the way the terminal sends it (POST /api/mdt/action). */
async function mdtAction(citizenId: string, event: string, data: unknown): Promise<{ ok: boolean; body: unknown; error: string; message: string }> {
  try {
    const res = await fetch('/api/mdt/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-nightos-client': 'desktop', 'x-nightos-citizen': citizenId },
      body: JSON.stringify({ event, data }),
    });
    const body: unknown = await res.json().catch(() => null);
    const refused = body as { success?: boolean; error?: string; message?: string } | null;
    const ok = res.ok && body !== null && refused?.success !== false;
    return { ok, body, error: ok ? '' : String(refused?.error || 'request_failed'), message: ok ? '' : String(refused?.message || '') };
  } catch {
    return { ok: false, body: null, error: 'request_failed', message: '' };
  }
}

const ERRORS: Record<string, TranslationKey> = {
  report_not_found: 'court.report_not_found',
  suspect_not_found: 'court.suspect_not_found',
  case_exists: 'court.case_exists',
};

interface Report {
  reportId: string;
  title: string;
}

interface Suspect {
  citizenid: string;
  name: string;
}

/** The police side of the court: the terminal has no button for it, so this panel sits over it. */
export function SendToCourt({ citizenId, onClose }: { citizenId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [reports, setReports] = useState<Report[] | null>(null);
  const [picked, setPicked] = useState<{ report: Report; suspects: Suspect[] } | null>(null);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (error: string, message: string) =>
    setStatus({ text: ERRORS[error] ? t(ERRORS[error]) : message || t('ems.failed'), bad: true });

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatus(null);
    setPicked(null);
    const res = await mdtAction(citizenId, 'searchReports', { query: query.trim() });
    if (res.ok && Array.isArray(res.body)) setReports(res.body as Report[]);
    else fail(res.error, res.message);
    setBusy(false);
  };

  const open = async (report: Report) => {
    setStatus(null);
    const res = await mdtAction(citizenId, 'getReport', { reportId: report.reportId });
    if (!res.ok) return fail(res.error, res.message);
    const involved = (res.body as { data?: { involved?: (Suspect & { type: string })[] } }).data?.involved ?? [];
    setPicked({ report, suspects: involved.filter((p) => p.type === 'suspect' && p.citizenid) });
  };

  const send = async (suspect: Suspect) => {
    if (!picked) return;
    setBusy(true);
    const res = await mdtAction(citizenId, 'sendCaseToCourt', { reportId: picked.report.reportId, citizenId: suspect.citizenid });
    if (res.ok) setStatus({ text: t('court.sent', { name: suspect.name }), bad: false });
    else fail(res.error, res.message);
    setBusy(false);
  };

  return (
    <div role="dialog" aria-label={t('court.send')} className="absolute inset-y-0 end-0 z-50 w-[360px] max-w-full bg-card border-s border-border shadow-2xl p-4 flex flex-col gap-3 overflow-y-auto">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Gavel className="size-4 text-primary" />
          {t('court.send')}
        </p>
        <Button type="button" variant="ghost" size="icon" className="size-7" onClick={onClose} aria-label={t('common.close')}>
          <X className="size-3.5" />
        </Button>
      </div>
      <form onSubmit={(e) => void search(e)} className="flex gap-2">
        <Input maxLength={60} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('court.search_reports')} aria-label={t('court.search_reports')} />
        <Button type="submit" size="sm" disabled={busy}>
          {t('common.search')}
        </Button>
      </form>
      {status && (
        <p role="status" className={`text-xs ${status.bad ? 'text-destructive' : 'text-primary'}`}>
          {status.text}
        </p>
      )}
      {picked ? (
        <>
          <p className="text-xs font-semibold">{picked.report.title}</p>
          {picked.suspects.length === 0 && <p className="text-xs text-muted-foreground">{t('court.no_suspects')}</p>}
          {picked.suspects.map((s) => (
            <div key={s.citizenid} className="flex items-center justify-between gap-2 text-xs">
              <span>{s.name}</span>
              <Button type="button" size="sm" disabled={busy} onClick={() => void send(s)}>
                {t('court.send_suspect')}
              </Button>
            </div>
          ))}
        </>
      ) : (
        <>
          {reports?.length === 0 && <p className="text-xs text-muted-foreground">{t('court.no_reports')}</p>}
          {reports?.map((r) => (
            <Button key={r.reportId} type="button" variant="outline" className="justify-start" onClick={() => void open(r)}>
              <span className="truncate">{r.title}</span>
            </Button>
          ))}
        </>
      )}
    </div>
  );
}
