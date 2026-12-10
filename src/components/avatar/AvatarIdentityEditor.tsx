/**
 * Full avatar identity editor used during first-time creation, authorized
 * profile updates and settings. Every supported property exposes the same four
 * controls: Lock, Changeable, Set Manually and Ignore.
 */

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  ASSET_CATEGORY_DEFINITIONS,
  ASSET_CATEGORY_KEYS,
  ASSET_TYPE_ID_BY_IDENTITY_FIELD,
  IDENTITY_FIELD_DEFINITIONS,
  IDENTITY_FIELD_KEYS,
  IDENTITY_GROUP_DEFINITIONS,
  ROBLOX_ASSET_TYPE_NAMES,
  addDraftAsset,
  clearDraftFieldValue,
  countDraftStates,
  formatFieldValue,
  isAssetCategoryKey,
  normalizeAssetIdString,
  normalizeColorHex,
  normalizeScale,
  removeDraftAsset,
  scaleLimitsForField,
  setDraftAssetClassification,
  setDraftCategoryState,
  uniqueAssetIds,
  updateDraftFieldState,
  updateDraftFieldValue,
  updateDraftPolicy,
  type AssetCategoryKey,
  type AvatarAsset,
  type AvatarDraft,
  type AvatarFieldValue,
  type AvatarIdentityField,
  type EnforcementPolicy,
  type IdentityFieldGroup,
  type IdentityFieldKey,
  type LockState,
} from '@/shared/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface AvatarIdentityEditorProps {
  draft: AvatarDraft;
  onChange: (draft: AvatarDraft) => void;
}

const GROUP_ORDER: IdentityFieldGroup[] = [
  'head_face',
  'hair',
  'beard',
  'scar',
  'body_parts',
  'proportions',
  'body_colors',
  'animations',
  'avatar_type',
];

const POLICY_COPY: Record<EnforcementPolicy, { label: string; description: string }> = {
  warn: {
    label: 'Warn',
    description:
      'Show every confirmed difference, but let the player continue after reviewing the warning.',
  },
  block: {
    label: 'Block',
    description:
      'Block entry until the approved appearance is restored or an authorized profile update is approved.',
  },
  review: {
    label: 'Review',
    description:
      'Block entry, record a review request, and require staff approval through an authorized profile update.',
  },
};

function statusBadge(field: AvatarIdentityField) {
  if (field.status === 'unavailable') {
    return (
      <Badge variant="warning" className="text-[9px] px-1.5 py-0 gap-1">
        <AlertTriangle className="size-2.5" />
        Unable to Verify
      </Badge>
    );
  }
  if (field.status === 'manual') {
    return (
      <Badge variant="blue" className="text-[9px] px-1.5 py-0 gap-1">
        <Check className="size-2.5" />
        Manual
      </Badge>
    );
  }
  return (
    <Badge variant="success" className="text-[9px] px-1.5 py-0 gap-1">
      <Check className="size-2.5" />
      Roblox
    </Badge>
  );
}

function stateButtonClass(active: boolean): string {
  return active
    ? 'bg-primary/20 border-primary/50 text-primary'
    : 'bg-white/[0.02] border-white/[0.08] text-zinc-500 hover:text-zinc-200 hover:border-white/20';
}

function StateButtons({
  state,
  onChange,
}: {
  state: LockState;
  onChange: (state: LockState) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      {(
        [
          { value: 'locked', label: 'Lock', icon: Lock },
          { value: 'changeable', label: 'Changeable', icon: Unlock },
          { value: 'ignored', label: 'Ignore', icon: AlertTriangle },
        ] as const
      ).map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          onClick={() => onChange(value)}
          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[9px] font-medium transition-colors ${stateButtonClass(
            state === value
          )}`}
          title={label}
        >
          <Icon className="size-2.5" />
          {label}
        </button>
      ))}
    </div>
  );
}

function fieldInputValue(field: AvatarIdentityField): string {
  const value = field.value;
  switch (value.kind) {
    case 'asset':
      return value.assetId ?? '';
    case 'asset_list':
      return value.assetIds.join(', ');
    case 'color':
      return value.hex ?? '';
    case 'scale':
      return value.value === null ? '' : String(value.value);
    case 'animation':
      return value.assetId ?? '';
    case 'avatar_type':
      return value.value === null ? '' : String(value.value);
  }
}

function FieldEditor({
  draft,
  fieldKey,
  onChange,
}: {
  draft: AvatarDraft;
  fieldKey: IdentityFieldKey;
  onChange: (draft: AvatarDraft) => void;
}) {
  const field = draft.properties[fieldKey];
  const definition = IDENTITY_FIELD_DEFINITIONS[fieldKey];
  const scaleLimits = definition.kind === 'scale' ? scaleLimitsForField(fieldKey) : null;
  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(() => fieldInputValue(field));

  useEffect(() => {
    setInput(fieldInputValue(field));
  }, [field]);

  const applyManual = () => {
    let value: AvatarFieldValue | null = null;

    switch (definition.kind) {
      case 'asset': {
        const assetId = normalizeAssetIdString(input);
        if (!assetId) return;
        const typeId = ASSET_TYPE_ID_BY_IDENTITY_FIELD[fieldKey] ?? null;
        value = {
          kind: 'asset',
          assetId,
          name: null,
          assetTypeId: typeId,
          assetTypeName: typeId ? ROBLOX_ASSET_TYPE_NAMES[typeId] || null : null,
        };
        break;
      }
      case 'asset_list': {
        const assetIds = uniqueAssetIds(input.split(/[\s,]+/));
        value = { kind: 'asset_list', assetIds, names: {} };
        break;
      }
      case 'color': {
        const hex = normalizeColorHex(input);
        if (!hex) return;
        value = { kind: 'color', hex, raw: hex };
        break;
      }
      case 'scale': {
        if (!input.trim()) return;
        const numeric = Number(input);
        const normalized = normalizeScale(numeric, fieldKey);
        if (normalized === null) return;
        value = { kind: 'scale', value: normalized };
        break;
      }
      case 'animation': {
        const assetId = normalizeAssetIdString(input);
        if (!assetId) return;
        value = { kind: 'animation', assetId, name: null };
        break;
      }
      case 'avatar_type': {
        const numeric = Number(input);
        if (numeric !== 1 && numeric !== 3) return;
        value = { kind: 'avatar_type', value: numeric, label: null };
        break;
      }
    }

    if (!value) return;
    onChange(updateDraftFieldValue(draft, fieldKey, value));
    setEditing(false);
  };

  return (
    <div className="rounded-lg border border-white/[0.07] bg-[#0b0e14]/80 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-white">{definition.shortLabel}</span>
            {statusBadge(field)}
          </div>
          <div className="text-[10px] font-mono text-zinc-400 mt-1 break-words">
            {formatFieldValue(field)}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StateButtons
          state={field.state}
          onChange={(state) => onChange(updateDraftFieldState(draft, fieldKey, state))}
        />
        <button
          type="button"
          onClick={() => setEditing((value) => !value)}
          className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.02] px-1.5 py-1 text-[9px] font-medium text-zinc-400 hover:text-white hover:border-white/20"
        >
          {editing ? <ChevronUp className="size-2.5" /> : <ChevronDown className="size-2.5" />}
          Set Manually
        </button>
        <button
          type="button"
          onClick={() => onChange(clearDraftFieldValue(draft, fieldKey))}
          className="rounded-md border border-white/[0.08] bg-white/[0.02] px-1.5 py-1 text-[9px] font-medium text-zinc-500 hover:text-amber-300 hover:border-amber-500/30"
        >
          Clear
        </button>
      </div>

      {editing && (
        <div className="mt-2 flex flex-col gap-1.5">
          {definition.kind === 'avatar_type' ? (
            <select
              value={input}
              onChange={(event) => setInput(event.target.value)}
              className="h-7 rounded-md border border-white/10 bg-[#121620] px-2 font-mono text-[11px] text-white focus:border-primary focus:outline-none"
            >
              <option value="">Unknown / not configured</option>
              <option value="1">1 (raw Roblox value)</option>
              <option value="3">3 (raw Roblox value)</option>
            </select>
          ) : definition.kind === 'color' ? (
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                value={normalizeColorHex(input) ?? '#ffffff'}
                onChange={(event) => setInput(event.target.value.toUpperCase())}
                className="h-7 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
              />
              <Input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="#A1B2C3"
                className="h-7 flex-1 font-mono text-[11px] bg-[#121620] border-white/10 text-white"
              />
            </div>
          ) : (
            <Input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  applyManual();
                }
              }}
              placeholder={
                definition.kind === 'scale'
                  ? scaleLimits?.max === 1
                    ? '0.0 – 1.0'
                    : 'Multiplier, e.g. 1.0 or 1.3'
                  : definition.kind === 'asset_list'
                    ? 'Asset IDs separated by commas'
                    : definition.kind === 'animation'
                      ? 'Animation asset ID'
                      : 'Roblox asset ID'
              }
              className="h-7 font-mono text-[11px] bg-[#121620] border-white/10 text-white placeholder:text-zinc-600"
            />
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-[9px] text-zinc-600">
              {definition.kind === 'scale'
                ? scaleLimits?.max === 1
                  ? '0–1 field; normalized to four decimals. Verification tolerance is 0.005.'
                  : 'Multiplier field (default 1); values above 1 are valid. Verification tolerance is 0.005.'
                : definition.kind === 'avatar_type'
                  ? 'The R6/R15 mapping is not assumed or displayed.'
                  : 'Manual values are marked as manual provenance.'}
            </span>
            <Button
              type="button"
              size="sm"
              onClick={applyManual}
              className="h-6 px-2 text-[10px] bg-primary hover:bg-primary/90 text-black"
            >
              Apply
            </Button>
          </div>
        </div>
      )}

      {field.note && field.status === 'unavailable' && (
        <p className="mt-1.5 text-[9px] leading-snug text-amber-400/80">{field.note}</p>
      )}
    </div>
  );
}

function SourceSummary({ draft }: { draft: AvatarDraft }) {
  const counts = countDraftStates(draft);
  const completeness = draft.source.completeness;

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#0b0e14] p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="blue" className="text-[10px]">
          {draft.creationMethod === 'imported' ? 'Imported from Roblox' : 'Configured manually'}
        </Badge>
        <Badge variant="outline" className="text-[10px] font-mono">
          {draft.source.api}
        </Badge>
        <Badge variant="outline" className="text-[10px] font-mono">
          auth: {draft.source.authMode}
        </Badge>
        <Badge variant="outline" className="text-[10px] font-mono">
          {draft.source.assetCount} assets
        </Badge>
      </div>

      <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono">
        <div className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">
          <span className="text-zinc-500">Locked</span>
          <div className="text-primary font-semibold">{counts.locked}</div>
        </div>
        <div className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">
          <span className="text-zinc-500">Changeable</span>
          <div className="text-emerald-400 font-semibold">{counts.changeable}</div>
        </div>
        <div className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">
          <span className="text-zinc-500">Ignored</span>
          <div className="text-zinc-300 font-semibold">{counts.ignored}</div>
        </div>
        <div className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">
          <span className="text-zinc-500">Unable</span>
          <div className="text-amber-400 font-semibold">{counts.unavailable}</div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5 text-[9px] font-mono">
        {[
          ['Assets', completeness.assets],
          ['Body colors', completeness.bodyColors],
          ['Scales', completeness.scales],
          ['Avatar type', completeness.avatarType],
        ].map(([label, complete]) => (
          <span
            key={String(label)}
            className={`rounded border px-1.5 py-0.5 ${
              complete
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400'
                : 'border-amber-500/25 bg-amber-500/10 text-amber-400'
            }`}
          >
            {String(label)}: {complete ? 'complete' : 'unavailable'}
          </span>
        ))}
      </div>

      {draft.source.warnings.length > 0 && (
        <div className="mt-2 rounded-md border border-amber-500/20 bg-amber-500/[0.06] p-2">
          <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-300">
            <AlertTriangle className="size-3" />
            Import warnings
          </div>
          <ul className="mt-1 space-y-0.5 text-[9px] leading-snug text-amber-200/80">
            {draft.source.warnings.slice(0, 4).map((warning) => (
              <li key={warning}>• {warning}</li>
            ))}
          </ul>
          {draft.source.warnings.length > 4 && (
            <div className="mt-1 text-[9px] text-amber-200/60">
              +{draft.source.warnings.length - 4} more warning(s)
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AssetRow({
  draft,
  asset,
  onChange,
}: {
  draft: AvatarDraft;
  asset: AvatarAsset;
  onChange: (draft: AvatarDraft) => void;
}) {
  return (
    <div className="rounded-lg border border-white/[0.07] bg-[#0b0e14]/80 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-white truncate">
              {asset.name || `Asset ${asset.assetId}`}
            </span>
            <Badge variant="outline" className="text-[9px] font-mono px-1.5 py-0">
              {asset.assetTypeName || (asset.assetTypeId ? `type ${asset.assetTypeId}` : 'type unknown')}
            </Badge>
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
            ID {asset.assetId} · {asset.category === 'unknown' ? 'unclassified' : asset.category}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onChange(removeDraftAsset(draft, asset.assetId))}
          className="rounded-md border border-white/[0.08] p-1 text-zinc-500 hover:text-red-400 hover:border-red-500/30"
          title="Remove asset"
        >
          <Trash2 className="size-3" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StateButtons
          state={asset.classification}
          onChange={(state) => onChange(setDraftAssetClassification(draft, asset.assetId, state))}
        />
        <select
          value={asset.category}
          onChange={(event) => {
            const next = event.target.value;
            if (!isAssetCategoryKey(next)) return;
            onChange(
              addDraftAsset(draft, {
                assetId: asset.assetId,
                name: asset.name,
                category: next,
                state: asset.classification,
              })
            );
          }}
          className="h-6 rounded-md border border-white/10 bg-[#121620] px-1.5 text-[9px] text-zinc-300 focus:border-primary focus:outline-none"
        >
          <option value="unknown">Unclassified</option>
          {ASSET_CATEGORY_KEYS.map((key) => (
            <option key={key} value={key}>
              {ASSET_CATEGORY_DEFINITIONS[key].label}
            </option>
          ))}
        </select>
      </div>

      {asset.note && <p className="mt-1.5 text-[9px] leading-snug text-zinc-500">{asset.note}</p>}
    </div>
  );
}

function AddAssetForm({
  draft,
  onChange,
}: {
  draft: AvatarDraft;
  onChange: (draft: AvatarDraft) => void;
}) {
  const [assetId, setAssetId] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<AssetCategoryKey | 'unknown'>('unknown');
  const [state, setState] = useState<LockState>('changeable');

  const add = () => {
    const id = normalizeAssetIdString(assetId);
    if (!id) return;
    onChange(
      addDraftAsset(draft, {
        assetId: id,
        name,
        category,
        state,
      })
    );
    setAssetId('');
    setName('');
  };

  return (
    <div className="rounded-lg border border-dashed border-white/15 bg-white/[0.02] p-2.5">
      <div className="text-[10px] font-semibold text-zinc-300">Add a Roblox asset</div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <Input
          value={assetId}
          onChange={(event) => setAssetId(event.target.value)}
          placeholder="Asset ID"
          className="h-7 font-mono text-[10px] bg-[#121620] border-white/10 text-white"
        />
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Optional name"
          className="h-7 text-[10px] bg-[#121620] border-white/10 text-white"
        />
        <select
          value={category}
          onChange={(event) => {
            const value = event.target.value;
            setCategory(isAssetCategoryKey(value) ? value : 'unknown');
          }}
          className="h-7 rounded-md border border-white/10 bg-[#121620] px-2 text-[10px] text-zinc-300 focus:border-primary focus:outline-none"
        >
          <option value="unknown">Unclassified</option>
          {ASSET_CATEGORY_KEYS.map((key) => (
            <option key={key} value={key}>
              {ASSET_CATEGORY_DEFINITIONS[key].label}
            </option>
          ))}
        </select>
        <select
          value={state}
          onChange={(event) => {
            const value = event.target.value;
            if (value === 'locked' || value === 'changeable' || value === 'ignored') setState(value);
          }}
          className="h-7 rounded-md border border-white/10 bg-[#121620] px-2 text-[10px] text-zinc-300 focus:border-primary focus:outline-none"
        >
          <option value="locked">Locked identity</option>
          <option value="changeable">Changeable cosmetic</option>
          <option value="ignored">Ignored</option>
        </select>
      </div>
      <Button
        type="button"
        size="sm"
        onClick={add}
        className="mt-2 h-7 w-full gap-1 bg-primary text-[10px] text-black hover:bg-primary/90"
      >
        <Plus className="size-3" />
        Add asset
      </Button>
    </div>
  );
}

export function AvatarIdentityEditor({ draft, onChange }: AvatarIdentityEditorProps) {
  const [tab, setTab] = useState<'identity' | 'assets' | 'policy'>('identity');

  const knownAssetIds = new Set(draft.assets.map((asset) => asset.assetId));
  const unclassifiedAssets = draft.assets.filter((asset) => asset.category === 'unknown');
  const categoryAssets = (category: AssetCategoryKey) =>
    draft.assets.filter((asset) => asset.category === category);

  return (
    <div className="flex flex-col gap-3">
      <SourceSummary draft={draft} />

      <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#0b0e14] p-1">
        {(
          [
            ['identity', 'Locked Identity'],
            ['assets', 'Accessories & Clothing'],
            ['policy', 'Enforcement'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            className={`flex-1 rounded-md px-2 py-1.5 text-[10px] font-semibold transition-colors ${
              tab === value
                ? 'bg-primary/20 text-primary border border-primary/30'
                : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'identity' && (
        <div className="flex flex-col gap-3">
          {GROUP_ORDER.map((group) => {
            const fields = IDENTITY_FIELD_KEYS.filter(
              (key) => IDENTITY_FIELD_DEFINITIONS[key].group === group
            );
            if (fields.length === 0) return null;

            return (
              <section key={group} className="rounded-xl border border-white/[0.07] bg-[#0b0e14] p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                      {IDENTITY_GROUP_DEFINITIONS[group].label}
                    </h3>
                    <p className="mt-0.5 text-[9px] leading-snug text-zinc-500">
                      {IDENTITY_GROUP_DEFINITIONS[group].description}
                    </p>
                  </div>
                  <Badge variant="outline" className="text-[9px] font-mono">
                    {fields.length} field{fields.length === 1 ? '' : 's'}
                  </Badge>
                </div>

                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {fields.map((key) => (
                    <FieldEditor key={key} draft={draft} fieldKey={key} onChange={onChange} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {tab === 'assets' && (
        <div className="flex flex-col gap-3">
          <section className="rounded-xl border border-white/[0.07] bg-[#0b0e14] p-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
              Category defaults
            </h3>
            <p className="mt-0.5 text-[9px] leading-snug text-zinc-500">
              Category defaults apply only to assets without an explicit per-asset decision. Roblox
              categories are not reliable semantic labels: a beard can arrive as a face accessory.
            </p>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {ASSET_CATEGORY_KEYS.map((key) => {
                const category = draft.categories[key];
                return (
                  <div
                    key={key}
                    className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-white">
                        {ASSET_CATEGORY_DEFINITIONS[key].label}
                      </span>
                      <Badge
                        variant={category.status === 'available' ? 'outline' : 'warning'}
                        className="text-[8px] px-1.5 py-0"
                      >
                        {category.status === 'available' ? 'verifiable' : 'unable'}
                      </Badge>
                    </div>
                    <div className="mt-1.5">
                      <StateButtons
                        state={category.state}
                        onChange={(state) => onChange(setDraftCategoryState(draft, key, state))}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl border border-white/[0.07] bg-[#0b0e14] p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                  Imported assets
                </h3>
                <p className="mt-0.5 text-[9px] text-zinc-500">
                  {draft.assets.length} asset{draft.assets.length === 1 ? '' : 's'} ·{' '}
                  {unclassifiedAssets.length} unclassified
                </p>
              </div>
              <Badge variant="outline" className="text-[9px] font-mono">
                {knownAssetIds.size} known IDs
              </Badge>
            </div>

            <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-1.5">
              {draft.assets.map((asset) => (
                <AssetRow key={asset.assetId} draft={draft} asset={asset} onChange={onChange} />
              ))}
              {draft.assets.length === 0 && (
                <div className="col-span-full rounded-lg border border-dashed border-white/10 p-4 text-center text-[10px] text-zinc-500">
                  No accessories or clothing were returned. Add assets manually if this character
                  uses any.
                </div>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-white/[0.07] bg-[#0b0e14] p-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
              Per-category assets
            </h3>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
              {ASSET_CATEGORY_KEYS.map((key) => {
                const assets = categoryAssets(key);
                if (assets.length === 0) return null;
                return (
                  <div key={key} className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2">
                    <div className="text-[10px] font-semibold text-zinc-300">
                      {ASSET_CATEGORY_DEFINITIONS[key].label}
                    </div>
                    <div className="mt-1 space-y-0.5 font-mono text-[9px] text-zinc-500">
                      {assets.map((asset) => (
                        <div key={asset.assetId} className="truncate">
                          {asset.name || 'Unnamed'} · {asset.assetId}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-2">
              <AddAssetForm draft={draft} onChange={onChange} />
            </div>
          </section>
        </div>
      )}

      {tab === 'policy' && (
        <div className="flex flex-col gap-3">
          <section className="rounded-xl border border-white/[0.07] bg-[#0b0e14] p-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-3.5 text-primary" />
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                Enforcement policy
              </h3>
            </div>
            <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {(Object.keys(POLICY_COPY) as EnforcementPolicy[]).map((policy) => (
                <button
                  key={policy}
                  type="button"
                  onClick={() => onChange(updateDraftPolicy(draft, policy))}
                  className={`rounded-lg border p-2 text-left transition-colors ${
                    draft.enforcementPolicy === policy
                      ? 'border-primary/50 bg-primary/10'
                      : 'border-white/[0.07] bg-white/[0.02] hover:border-white/20'
                  }`}
                >
                  <div className="text-[10px] font-bold text-white">{POLICY_COPY[policy].label}</div>
                  <p className="mt-0.5 text-[9px] leading-snug text-zinc-500">
                    {POLICY_COPY[policy].description}
                  </p>
                </button>
              ))}
            </div>
          </section>

          <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-3">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-amber-300">
              <AlertTriangle className="size-3.5" />
              Enforcement boundary
            </div>
            <p className="mt-1 text-[9px] leading-relaxed text-amber-100/80">
              NightOS can warn, block entry to this overlay, or record a review request. It cannot
              kick or modify a player inside an arbitrary Roblox experience. Real in-game
              enforcement requires server-side code in an authorized Roblox experience.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
