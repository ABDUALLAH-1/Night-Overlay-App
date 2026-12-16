import { useEffect, useRef, useCallback, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { soundManager } from '@/lib/soundManager';
import { postToFrame, useFrameCloseKeys, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';
import type { CharacterData, OwnedVehicle } from '@/types';
import { isPanelKeybind } from '@/lib/settingsStore';

interface MoneyCallbackResult {
  success: boolean;
  error?: string;
}

interface NightPhoneProps {
  isOpen: boolean;
  onClose: () => void;
  character: CharacterData;
  onTransaction?: (
    type: 'withdraw' | 'deposit' | 'transfer',
    amount: number,
    target?: string
  ) => Promise<MoneyCallbackResult>;
  onPayFine?: (fineId: string) => Promise<MoneyCallbackResult>;
  onValetRequest?: (plate: string) => Promise<MoneyCallbackResult>;
  onStartCall?: (phoneNumber: string) => void;
  onEndCall?: () => void;
}

const DEFAULT_PHONE_APPS = {
  claimedApps: [
    'banking',
    'garage',
    'billing',
    'crypto',
    'citymarkt',
    'skyride',
    'housing',
    'companies',
    'weather',
    'health',
    'citywarn',
    'fliptok',
    'picstagram',
    'music',
    'feather',
    'crewlink',
    'weazel-news',
    'darkchat',
    'snake',
    'memory',
    'number-merge',
    'minesweeper',
    'tower-stack',
    'sky-flappy',
    'neon-drop',
  ],
  homeLayout: null,
  launchCounts: {},
  uninstalledApps: [],
};

const DEFAULT_CONTACTS = [
  { id: '1', name: 'Emergency 911', number: '911', favorite: true },
  { id: '2', name: 'Police Dispatch', number: '555-NTPD', favorite: true },
  { id: '3', name: 'EMS Medical Services', number: '555-MEDIC', favorite: false },
  { id: '4', name: "Benny's Customs Repair", number: '555-MOTO', favorite: false },
  { id: '5', name: 'Downtown Cab Co.', number: '555-TAXI', favorite: false },
];

function getGarageOverview(vehicles: OwnedVehicle[]) {
  return {
    valet: {
      enabled: true,
      price: 250,
      account: 'bank',
      vehicleTypes: {
        car: true,
        bike: true,
        boat: false,
        helicopter: false,
        plane: false,
      },
    },
    vehicles: (vehicles || []).map((v) => ({
      id: v.id,
      plate: v.plate,
      model: v.model,
      name: v.label,
      nickname: v.label,
      kind:
        v.category === 'bike' || v.category === 'motorcycles'
          ? 'bike'
          : v.category === 'boat'
            ? 'boat'
            : v.category === 'helicopter' || v.category === 'plane'
              ? 'helicopter'
              : 'car',
      status: v.state === 'stored' ? 'garaged' : v.state === 'impounded' ? 'impounded' : 'out',
      location: v.garage || 'Night Town Central Garage',
      engine: Math.min(100, Math.round((v.engine || 1000) / 10)),
      body: Math.min(100, Math.round((v.body || 1000) / 10)),
    })),
  };
}

function getBankingOverview(char: CharacterData) {
  const jobDesc =
    typeof char.job === 'object' && char.job
      ? `${char.job.label} - ${char.job.gradeName}`
      : typeof char.job === 'string'
        ? char.job
        : 'Civilian';

  const fines = char.fines || [];

  return {
    playerName: char.name,
    playerId: char.citizenId,
    bank: char.bank,
    cash: char.cash,
    currency: '$',
    fines: fines.map((f) => ({
      id: f.id,
      label: f.reason,
      title: f.reason,
      amount: f.amount,
      author: f.officerName,
      createdAt: f.issuedAt,
      status: f.paid ? 'paid' : 'unpaid',
    })),
    invoices: fines.map((f) => ({
      id: f.id,
      label: `Citation: ${f.reason}`,
      amount: f.amount,
      sender: f.officerName || 'Police Dept (LCPD)',
      paid: f.paid,
      date: f.issuedAt,
    })),
    transactions: [
      {
        id: 'tx_salary',
        kind: 'deposit',
        amount: 1500,
        createdAt: new Date().toISOString(),
        title: 'Salary Deposit',
        description: jobDesc,
      },
    ],
  };
}

const isPhoneCloseKey = (e: KeyboardEvent) =>
  e.key === 'Escape' || e.key.toLowerCase() === 'x' || isPanelKeybind(e);
// The overlay's key handler toggles a panel on its own key, but it cannot
// see keys pressed inside the iframe, so there the panel key closes too.
const isPhoneFrameCloseKey = (e: KeyboardEvent) => isPhoneCloseKey(e) || isPanelKeybind(e, 'phone');

/**
 * NightPhone — Official Sky Phone OS Embed for Night Town RP.
 * Directly runs the compiled Vue 3 + Pinia Smartphone OS from public/phone/index.html.
 */
export function NightPhone({
  isOpen,
  onClose,
  character,
  onTransaction,
  onValetRequest,
  onStartCall,
  onEndCall,
  onPayFine,
}: NightPhoneProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useRegisterWidgetRect('phone', isOpen, containerRef);

  // The phone OS stays mounted after its first open so reopening is instant;
  // while closed it animates out, then is hidden and ignores the mouse.
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) setHasOpened(true);

  const sendOpenData = useCallback(() => {
    postToFrame(iframeRef.current, {
      type: 'OPEN_PHONE',
      action: 'open',
      character,
      contacts: DEFAULT_CONTACTS,
      apps: DEFAULT_PHONE_APPS,
      banking: getBankingOverview(character),
      garage: getGarageOverview(character.vehicles || []),
    });
  }, [character]);

  useEffect(() => {
    if (isOpen) {
      sendOpenData();
      const timer = setTimeout(sendOpenData, 250);
      return () => clearTimeout(timer);
    }
  }, [isOpen, sendOpenData]);

  // Close via Escape, X or the close key (the phone key is the overlay's toggle)
  useEffect(() => {
    if (!isOpen) return;

    const handler = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if (isPhoneCloseKey(e)) {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  const attachFrameCloseKeys = useFrameCloseKeys(isPhoneFrameCloseKey, onClose);

  // Handle postMessage events from the Sky Phone Vue app
  const handleMessage = useCallback(
    (data: FrameMessage) => {
      const respond = (id: unknown, response: Record<string, unknown>) =>
        postToFrame(iframeRef.current, { type: 'NUI_RESPONSE', id, response });

      // Close actions
      if (
        data.action === 'close' ||
        data.action === 'phone:close' ||
        data.type === 'close' ||
        data.type === 'phone:close'
      ) {
        onClose();
        return;
      }

      // Banking
      // The phone waits for the server's answer before showing the result.
      // Every request id gets an answer, or the phone app waits forever.
      const respondWith = (pending: Promise<MoneyCallbackResult> | undefined) => {
        (pending ?? Promise.resolve({ success: false, error: 'unavailable' }))
          .catch(() => ({ success: false, error: 'request_failed' }))
          .then((res: MoneyCallbackResult) => {
            if (data.id) respond(data.id, { success: res.success, ok: res.success, error: res.error });
          });
      };
      if (data.action === 'banking:transfer' || data.type === 'banking:transfer') {
        respondWith(onTransaction?.('transfer', data.amount || 0, data.target || ''));
      } else if (data.action === 'banking:withdraw' || data.type === 'banking:withdraw') {
        respondWith(onTransaction?.('withdraw', data.amount || 0));
      } else if (data.action === 'banking:deposit' || data.type === 'banking:deposit') {
        respondWith(onTransaction?.('deposit', data.amount || 0));
      }

      // Fines & Citations payment (MDT & Invoices Loop)
      if (
        data.action === 'billing:pay' ||
        data.action === 'fine:pay' ||
        data.action === 'invoices:pay' ||
        data.action === 'payInvoice' ||
        data.action === 'payFine' ||
        data.type === 'billing:pay' ||
        data.type === 'fine:pay' ||
        data.type === 'invoices:pay' ||
        data.type === 'payInvoice' ||
        data.type === 'payFine'
      ) {
        const fineId = String(data.fineId || data.invoiceId || data.citationId || data.id || '');
        const pending = onPayFine?.(fineId);
        respondWith(pending);
        pending?.finally(() => setTimeout(sendOpenData, 120)).catch(() => {});
      }

      // Garage Valet
      if (data.action === 'garage:valet' || data.type === 'garage:valet') {
        respondWith(onValetRequest?.(data.plate || ''));
      }

      // Calls
      if (data.action === 'call:start' || data.type === 'call:start') {
        onStartCall?.(data.number || data.phoneNumber || '');
      } else if (data.action === 'call:end' || data.type === 'call:end') {
        onEndCall?.();
      }

      // Camera / Photo capture via native Rust GDI screen capture
      if (
        data.action === 'takePhoto' ||
        data.action === 'camera:takePhoto' ||
        data.action === 'camera:takePicture' ||
        data.type === 'takePhoto' ||
        data.type === 'camera:takePhoto' ||
        data.type === 'camera:takePicture'
      ) {
        soundManager.click();
        window.nightosAPI
          ?.takeCameraPhoto?.()
          .then((photoUrl) => {
            respond(data.id, { success: true, ok: true, url: photoUrl, photo: photoUrl, data: { url: photoUrl } });
            postToFrame(iframeRef.current, {
              type: 'CAMERA_PHOTO_TAKEN',
              url: photoUrl,
              photo: photoUrl,
            });
            toast.success('Photo saved to NightOS Phone Gallery');
          })
          .catch((err) => {
            console.warn('[NightPhone] Camera capture error:', err);
            toast.error('Failed to capture in-game photo');
          });
      }

      // GPS waypoint setting
      if (data.action === 'gps:setWaypoint' || data.type === 'gps:setWaypoint') {
        toast.info(data.label ? `GPS destination set: ${data.label}` : 'GPS waypoint marked on NightOS Map');
        if (data.id) respond(data.id, { success: true });
      }

      // Universal NUI_CALL responder
      if (data.type === 'NUI_CALL' && data.id) {
        respond(data.id, { success: true, ok: true, data: { saved: true } });
      }

      // The phone OS hides its own UI after a successful `close` call, so the
      // widget must close too or an empty phone frame stays on screen.
      if (data.type === 'NUI_CALL' && data.endpoint === 'close') {
        onClose();
      }
    },
    [onClose, onTransaction, onValetRequest, onStartCall, onEndCall, onPayFine, sendOpenData]
  );

  useFrameMessages(iframeRef, isOpen, handleMessage);

  if (!hasOpened) return null;

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0, y: 120, scale: 0.92 }}
      animate={
        isOpen
          ? { opacity: 1, y: 0, scale: 1, visibility: 'visible' }
          : { opacity: 0, y: 120, scale: 0.92, transitionEnd: { visibility: 'hidden' } }
      }
      transition={{ type: 'spring', damping: 26, stiffness: 280 }}
      aria-hidden={!isOpen}
      className={`fixed z-[6000] w-[390px] h-[844px] bottom-5 right-5 flex flex-col select-none rounded-[52px] overflow-hidden ${isOpen ? 'pointer-events-auto' : 'pointer-events-none'}`}
      data-interactive="true"
      style={{
        transformOrigin: 'bottom right',
        filter: 'drop-shadow(0 24px 48px rgba(0, 0, 0, 0.7))',
        background: 'transparent',
        backgroundColor: 'transparent',
      }}
    >
      <iframe
        ref={iframeRef}
        src="./phone/index.html?browserPreview=1&apiBase=/"
        className="w-full h-full border-none"
        title="NightPhone • NightOS"
        allow="microphone; camera"
        style={{
          background: 'transparent',
          backgroundColor: 'transparent',
          overflow: 'hidden',
        }}
        onLoad={(e) => {
          attachFrameCloseKeys(e);
          sendOpenData();
          setTimeout(sendOpenData, 200);
        }}
      />
    </motion.div>
  );
}
