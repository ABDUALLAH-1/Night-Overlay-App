import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Gavel, X } from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useFrameCloseKeys, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';
import { Button } from '@/components/ui/button';
import { isPanelKeybind } from '@/lib/settingsStore';
import { usePermissions } from '@/lib/permissions';
import { useTranslation } from '@/i18n';
import { useGameStore } from '@/lib/gameStore';
import { MyCaseLink } from '@/components/department/MyCaseLink';
import { SendToCourt } from './SendToCourt';

/** The keys the terminal's changes can need (see public/mdt/api-shim.js). */
const MDT_WRITE_KEYS = ['mdt.write', 'mdt.warrant.issue', 'fines.issue'];

/** A fine the server saved after a citation was given in the MDT. */
export interface IssuedFine {
  id: string;
  amount: number;
  reason: string;
  officerName: string;
  department: string;
  issuedAt: string;
  paid: boolean;
  citizenId?: string;
}

interface NightMDTProps {
  isOpen: boolean;
  onClose: () => void;
  serverPort?: number;
  onFineIssued?: (fine: IssuedFine) => void;
  onMyCase?: () => void;
}

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

// The message comes from the same-origin terminal page; it is still checked
// field by field before the overlay shows anything from it.
function toIssuedFine(value: unknown): IssuedFine | null {
  if (!value || typeof value !== 'object') return null;
  const fine = value as Record<string, unknown>;
  if (
    !isText(fine.id, 60) ||
    typeof fine.amount !== 'number' ||
    !Number.isInteger(fine.amount) ||
    fine.amount < 1 ||
    !isText(fine.reason, 200) ||
    !isText(fine.officerName, 80) ||
    !isText(fine.department, 80) ||
    !isText(fine.issuedAt, 40) ||
    typeof fine.paid !== 'boolean' ||
    (fine.citizenId !== undefined && !isText(fine.citizenId, 12))
  ) {
    return null;
  }
  return {
    id: fine.id,
    amount: fine.amount,
    reason: fine.reason,
    officerName: fine.officerName,
    department: fine.department,
    issuedAt: fine.issuedAt,
    paid: fine.paid,
    ...(fine.citizenId !== undefined ? { citizenId: fine.citizenId as string } : {}),
  };
}

const isMdtCloseKey = (e: KeyboardEvent) =>
  e.key === 'Escape' || e.key.toLowerCase() === 'x' || isPanelKeybind(e);
// The overlay's key handler toggles a panel on its own key, but it cannot
// see keys pressed inside the iframe, so there the panel key closes too.
const isMdtFrameCloseKey = (e: KeyboardEvent) => isMdtCloseKey(e) || isPanelKeybind(e, 'mdt');

/**
 * NightMDT (Mobile Data Terminal) for Night Town RP
 * Clean, borderless police terminal interface without redundant title bars or portal navigation.
 */
export function NightMDT({ isOpen, onClose, onFineIssued, onMyCase }: NightMDTProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const { t } = useTranslation();
  const { permissions, can } = usePermissions();
  const citizenId = useGameStore().activeCharacter.citizenId;
  // Without keys from the server (older backend, offline) nothing is limited
  // here; the server still refuses what the officer may not do.
  const heldKeys = permissions.length ? MDT_WRITE_KEYS.filter(can) : null;
  const readOnly = heldKeys !== null && heldKeys.length === 0;

  const [courtOpen, setCourtOpen] = useState(false);
  const maySend = heldKeys === null || heldKeys.includes('mdt.write');

  useRegisterWidgetRect('mdt-window', isOpen, containerRef);

  // The terminal stays mounted after its first open so reopening is instant;
  // while closed it is hidden, its rect is unregistered and listeners are off.
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) setHasOpened(true);

  useEffect(() => {
    if (!isOpen) return;

    const handler = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if (isMdtCloseKey(e)) {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handler, { capture: true });
    return () => window.removeEventListener('keydown', handler, { capture: true });
  }, [isOpen, onClose]);

  const attachFrameCloseKeys = useFrameCloseKeys(isMdtFrameCloseKey, onClose);

  // The terminal is same-origin and may ask its parent to close it. Accept the
  // FiveM-style `closeUI` message plus a namespaced variant; unknown payloads
  // are ignored so the SSE/UI messages keep working.
  const onMessage = useCallback(
    (data: FrameMessage) => {
      if (data.action === 'closeUI' || data.type === 'closeUI' || data.action === 'mdt:close') {
        onClose();
        return;
      }

      if (data.type === 'fine:issued') {
        const fine = toIssuedFine(data.fine);
        if (fine) onFineIssued?.(fine);
      }
    },
    [onClose, onFineIssued]
  );

  useFrameMessages(iframeRef, isOpen, onMessage);

  if (!hasOpened) return null;

  return (
    <AnimatePresence>
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        style={isOpen ? undefined : { display: 'none' }}
        className="fixed inset-0 z-[7500] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none p-4 font-sans"
      >
        <motion.div
          ref={containerRef}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="relative w-[1180px] max-w-[96vw] h-[760px] max-h-[92vh] bg-card border border-border text-card-foreground rounded-lg overflow-hidden shadow-2xl flex flex-col"
        >
          {/* Minimal Floating Close Button */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="absolute top-2.5 right-2.5 z-50 size-7 rounded-md bg-card/80 backdrop-blur border border-border text-muted-foreground hover:text-foreground hover:bg-card shadow-sm"
            title="Close NightMDT (X or Esc)"
          >
            <X className="size-3.5" />
          </Button>

          <div className="absolute bottom-3 right-3 z-40 flex items-center gap-2">
            {/* Mounted only while open, so it asks again each time the terminal is shown. */}
            {isOpen && citizenId && onMyCase && <MyCaseLink citizenId={citizenId} onOpen={onMyCase} className="h-8 bg-card/80 backdrop-blur shadow-sm" />}
            {maySend && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCourtOpen((open) => !open)}
                aria-expanded={courtOpen}
                className="h-8 rounded-md bg-card/80 backdrop-blur border border-border text-xs text-muted-foreground hover:text-foreground hover:bg-card shadow-sm"
              >
                <Gavel className="size-3.5" />
                {t('court.send')}
              </Button>
            )}
          </div>
          {maySend && courtOpen && citizenId && <SendToCourt citizenId={citizenId} onClose={() => setCourtOpen(false)} />}

          {readOnly && (
            <div role="status" className="shrink-0 border-b border-border bg-amber-500/15 px-3 py-1.5 text-center text-xs text-amber-300">
              {t('ui.mdt_module.read_only')}
            </div>
          )}

          {/* Iframe directly loading NightMDT without any portal wrapper */}
          <div className="relative w-full flex-1 min-h-0 bg-[#080a0e] overflow-hidden">
            <iframe
              ref={iframeRef}
              data-mdt-citizen={citizenId || undefined}
              data-mdt-keys={heldKeys?.join(' ')}
              data-mdt-refusal={t('ui.mdt_module.not_allowed')}
              src="./mdt/index.html#/mdt"
              className="w-full h-full border-none"
              title="NightMDT • NightOS"
              style={{ background: '#080a0e', backgroundColor: '#080a0e' }}
              onLoad={attachFrameCloseKeys}
            />
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
