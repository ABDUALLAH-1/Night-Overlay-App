import { useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from '@/i18n';
import { usePermissions, permissionStore } from '@/lib/permissions';
import { apiRequest } from '@/lib/adminApi';
import type { CharacterData } from '@/types/character';

type Kind = 'job' | 'gang';
const NOT_PICKED = '';

/** `police_dept` → `Police Dept`, used when no character holds the job yet to give its name. */
const pretty = (id: string) => id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function labelOf(kind: Kind, id: string, characters: CharacterData[]): string {
  for (const c of characters) {
    const held = (kind === 'job' ? c.job : (c as { gang?: unknown }).gang) as { name?: string; label?: string } | string | undefined;
    if (held && typeof held === 'object' && held.name === id && held.label) return held.label;
  }
  return pretty(id);
}

/**
 * The job or gang a player's Discord roles give goes to one of their
 * characters; they pick which one here (PUT /api/me/job-character). The
 * server sets the grade from Discord and steps the old holder down.
 */
export function RoleCharacterPicker({
  characters,
  robloxId,
  onChanged,
}: {
  characters: CharacterData[];
  robloxId?: string;
  onChanged?: (robloxId: string) => void | Promise<unknown>;
}) {
  const { t, language } = useTranslation();
  const { discordJobs, discordGangs, discordGroups, roleCharacters, citizenId } = usePermissions();
  const [busy, setBusy] = useState<string | null>(null);
  const rows = [
    ...Object.keys(discordJobs).map((id) => ({ kind: 'job' as Kind, id })),
    ...Object.keys(discordGangs).map((id) => ({ kind: 'gang' as Kind, id })),
  ];
  if (rows.length === 0 || characters.length === 0) return null;

  const pick = async (kind: Kind, id: string, target: string) => {
    const key = `${kind}:${id}`;
    setBusy(key);
    const res = await apiRequest<unknown>('PUT', '/api/me/job-character', { kind, id, citizenId: target });
    setBusy(null);
    if (!res.ok) {
      toast.error(t('ui.role_picker.failed'), { description: res.message || res.error });
      return;
    }
    toast.success(t('ui.role_picker.saved'));
    await permissionStore.refresh(citizenId);
    if (robloxId) await onChanged?.(robloxId);
  };

  return (
    <div className="bg-card border border-border rounded-xl p-3 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <BadgeCheck className="size-3.5 text-primary" />
        <span className="text-xs font-semibold text-foreground">{t('ui.role_picker.title')}</span>
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground">{t('ui.role_picker.hint')}</p>
      {rows.map(({ kind, id }) => {
        const key = `${kind}:${id}`;
        const group = discordGroups.find((g) => g.kind === kind && g.id === id);
        const ar = language !== 'en';
        const name = group ? (ar && group.labelAr) || group.label : labelOf(kind, id, characters);
        const gradeName = group ? (ar && group.gradeLabelAr) || group.gradeLabel : undefined;
        const label = gradeName ? `${name} · ${gradeName}` : name;
        return (
          <label key={key} className="flex items-center justify-between gap-2 text-xs">
            <span className="text-foreground truncate">{label}</span>
            <select
              aria-label={label}
              value={roleCharacters[key] ?? NOT_PICKED}
              disabled={busy !== null}
              onChange={(e) => e.target.value && void pick(kind, id, e.target.value)}
              className="h-7 max-w-[60%] rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value={NOT_PICKED} disabled>
                {t('ui.role_picker.choose')}
              </option>
              {characters.map((c) => (
                <option key={c.citizenId} value={c.citizenId}>
                  {c.name} #{c.citizenId}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </div>
  );
}
