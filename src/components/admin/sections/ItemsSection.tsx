import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTranslation, type TranslationKey } from '@/i18n';
import { configApi, type CatalogueItem } from '@/lib/adminApi';
import { LoadState, Pill, failureText, useApi, useLocalLabel } from '../common';

const FLAGS = ['stackable', 'unique', 'usable', 'starter', 'active'] as const;
type Flag = (typeof FLAGS)[number];
const FLAG_LABEL: Record<Flag, TranslationKey> = {
  stackable: 'admin.item_stackable',
  unique: 'admin.item_unique',
  usable: 'admin.item_usable',
  starter: 'admin.item_starter',
  active: 'admin.item_active',
};

const BLANK: CatalogueItem = {
  itemId: '',
  label: '',
  labelAr: '',
  category: 'basic',
  stackable: false,
  maxStack: 1,
  unique: false,
  usable: false,
  starter: false,
  active: true,
};

/**
 * Item catalogue: what exists, its category (which decides the
 * `items.grant.<category>` key needed to give it) and its flags. The server
 * owns the list; an item is never deleted here, only made inactive.
 */
export function ItemsSection() {
  const { t } = useTranslation();
  const label = useLocalLabel();
  const { data, error, loading, reload } = useApi(() => configApi.items(), []);
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <LoadState loading={loading && !data} error={error} onRetry={reload}>
      <div className="flex flex-col gap-3">
        <Button
          size="sm"
          variant={editing === '' ? 'secondary' : 'outline'}
          className="h-8 text-xs self-start"
          onClick={() => setEditing(editing === '' ? null : '')}
        >
          <Plus className="size-3.5" /> {t('admin.item_new')}
        </Button>
        {editing === '' && (
          <ItemForm
            item={BLANK}
            isNew
            onSaved={() => {
              setEditing(null);
              void reload();
            }}
          />
        )}
        <table className="w-full text-xs">
          <thead className="text-muted-foreground text-left">
            <tr className="border-b border-border">
              <th className="py-2 font-medium">{t('admin.item_name')}</th>
              <th className="py-2 font-medium">{t('admin.item_category')}</th>
              <th className="py-2 font-medium">{t('admin.item_flags')}</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {(data ?? []).map((item) => (
              <ItemRow
                key={item.itemId}
                item={item}
                name={label(item)}
                open={editing === item.itemId}
                onToggle={() => setEditing(editing === item.itemId ? null : item.itemId)}
                onSaved={() => {
                  setEditing(null);
                  void reload();
                }}
              />
            ))}
          </tbody>
        </table>
      </div>
    </LoadState>
  );
}

function ItemRow({
  item,
  name,
  open,
  onToggle,
  onSaved,
}: {
  item: CatalogueItem;
  name: string;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <tr className={`border-b border-border/40 ${item.active ? '' : 'opacity-50'}`}>
        <td className="py-2 pr-2">
          <span className="text-foreground font-medium">{name}</span>{' '}
          <span className="font-mono text-muted-foreground">{item.itemId}</span>
        </td>
        <td className="py-2 pr-2 font-mono">{item.category}</td>
        <td className="py-2 pr-2">
          <div className="flex flex-wrap gap-1">
            {FLAGS.filter((f) => item[f] && f !== 'active').map((f) => (
              <Pill key={f}>{f === 'stackable' ? `${t(FLAG_LABEL[f])} ×${item.maxStack}` : t(FLAG_LABEL[f])}</Pill>
            ))}
            {!item.active && <Pill color="#e74c3c">{t('admin.item_inactive')}</Pill>}
          </div>
        </td>
        <td className="py-2 text-right">
          <Button size="sm" variant={open ? 'secondary' : 'ghost'} className="h-7 text-xs" onClick={onToggle}>
            {t('admin.map_edit')}
          </Button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={4} className="pb-3">
            <ItemForm item={item} onSaved={onSaved} />
          </td>
        </tr>
      )}
    </>
  );
}

function ItemForm({ item, isNew = false, onSaved }: { item: CatalogueItem; isNew?: boolean; onSaved: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<CatalogueItem>(item);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CatalogueItem>(k: K, v: CatalogueItem[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const idOk = /^[a-z][a-z0-9_]{0,39}$/;
  const valid =
    idOk.test(draft.itemId) && idOk.test(draft.category) && draft.label.trim().length > 0 && reason.trim().length >= 3;

  const submit = async () => {
    setBusy(true);
    const res = await configApi.saveItem({ ...draft, maxStack: draft.stackable ? draft.maxStack : 1 }, reason.trim());
    setBusy(false);
    if (res.ok) onSaved();
    else setError(failureText(t, res));
  };

  return (
    <form
      className="flex flex-col gap-2 p-3 rounded-lg border border-border bg-muted/20"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) void submit();
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label={t('admin.item_id')}
          value={draft.itemId}
          disabled={!isNew}
          onChange={(e) => set('itemId', e.target.value.toLowerCase())}
          placeholder={t('admin.item_id')}
          className="h-8 text-xs w-40 font-mono"
        />
        <Input
          aria-label={t('admin.item_label')}
          value={draft.label}
          onChange={(e) => set('label', e.target.value)}
          placeholder={t('admin.item_label')}
          className="h-8 text-xs w-48"
        />
        <Input
          aria-label={t('admin.item_label_ar')}
          value={draft.labelAr}
          onChange={(e) => set('labelAr', e.target.value)}
          placeholder={t('admin.item_label_ar')}
          className="h-8 text-xs w-48"
          dir="auto"
        />
        <Input
          aria-label={t('admin.item_category')}
          value={draft.category}
          onChange={(e) => set('category', e.target.value.toLowerCase())}
          placeholder={t('admin.item_category')}
          className="h-8 text-xs w-32 font-mono"
        />
      </div>
      <div className="flex flex-wrap gap-3 items-center text-xs">
        {FLAGS.map((f) => (
          <label key={f} className="flex items-center gap-1">
            <input type="checkbox" checked={draft[f]} onChange={(e) => set(f, e.target.checked)} />
            {t(FLAG_LABEL[f])}
          </label>
        ))}
        {draft.stackable && (
          <Input
            aria-label={t('admin.item_max_stack')}
            value={String(draft.maxStack)}
            onChange={(e) => set('maxStack', Math.min(1000, Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1)))}
            className="h-7 text-xs w-20"
            inputMode="numeric"
          />
        )}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <Input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('admin.reason')}
          className="h-8 text-xs flex-1 min-w-[200px]"
        />
        <Button type="submit" size="sm" className="h-8 text-xs" disabled={busy || !valid}>
          {t('admin.confirm')}
        </Button>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
    </form>
  );
}
