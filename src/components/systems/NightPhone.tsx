import { useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { soundManager } from '@/lib/soundManager';
import type { CharacterData, OwnedVehicle } from '@/types';

interface NightPhoneProps {
  isOpen: boolean;
  onClose: () => void;
  character: CharacterData;
  onTransaction?: (
    type: 'withdraw' | 'deposit' | 'transfer',
    amount: number,
    target?: string
  ) => { success: boolean; error?: string };
  onPayFine?: (fineId: string, amount?: number) => { success: boolean; error?: string };
  onValetRequest?: (plate: string) => { success: boolean; error?: string };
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

  const sendOpenData = useCallback(() => {
    if (!iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      {
        type: 'OPEN_PHONE',
        action: 'open',
        character,
        contacts: DEFAULT_CONTACTS,
        apps: DEFAULT_PHONE_APPS,
        banking: getBankingOverview(character),
        garage: getGarageOverview(character.vehicles || []),
      },
      '*'
    );
  }, [character]);

  useEffect(() => {
    if (isOpen) {
      sendOpenData();
      const timer = setTimeout(sendOpenData, 250);
      return () => clearTimeout(timer);
    }
  }, [isOpen, sendOpenData]);

  // Close via Escape, X, F8 or M
  useEffect(() => {
    if (!isOpen) return;

    const handler = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if (e.key === 'Escape' || e.key.toLowerCase() === 'x' || e.key === 'F8') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  // Handle postMessage events from the Sky Phone Vue app
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return;
      const data = e.data;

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
      if (data.action === 'banking:transfer' || data.type === 'banking:transfer') {
        const res = onTransaction?.('transfer', data.amount || 0, data.target || '');
        if (data.id && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            { type: 'NUI_RESPONSE', id: data.id, response: { success: res?.success ?? true } },
            '*'
          );
        }
      } else if (data.action === 'banking:withdraw' || data.type === 'banking:withdraw') {
        const res = onTransaction?.('withdraw', data.amount || 0);
        if (data.id && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            { type: 'NUI_RESPONSE', id: data.id, response: { success: res?.success ?? true } },
            '*'
          );
        }
      } else if (data.action === 'banking:deposit' || data.type === 'banking:deposit') {
        const res = onTransaction?.('deposit', data.amount || 0);
        if (data.id && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            { type: 'NUI_RESPONSE', id: data.id, response: { success: res?.success ?? true } },
            '*'
          );
        }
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
        const res = onPayFine?.(fineId, Number(data.amount || 0));
        if (data.id && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            {
              type: 'NUI_RESPONSE',
              id: data.id,
              response: {
                success: res?.success ?? true,
                ok: res?.success ?? true,
                error: res?.error,
              },
            },
            '*'
          );
        }
        setTimeout(sendOpenData, 120);
      }

      // Garage Valet
      if (data.action === 'garage:valet' || data.type === 'garage:valet') {
        const res = onValetRequest?.(data.plate || '');
        if (data.id && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            { type: 'NUI_RESPONSE', id: data.id, response: { success: res?.success ?? true } },
            '*'
          );
        }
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
        window.electronAPI
          ?.takeCameraPhoto?.()
          .then((photoUrl) => {
            if (iframeRef.current?.contentWindow) {
              iframeRef.current.contentWindow.postMessage(
                {
                  type: 'NUI_RESPONSE',
                  id: data.id,
                  response: { success: true, ok: true, url: photoUrl, photo: photoUrl, data: { url: photoUrl } },
                },
                '*'
              );
              iframeRef.current.contentWindow.postMessage(
                {
                  type: 'CAMERA_PHOTO_TAKEN',
                  url: photoUrl,
                  photo: photoUrl,
                },
                '*'
              );
            }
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
        if (data.id && iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            { type: 'NUI_RESPONSE', id: data.id, response: { success: true } },
            '*'
          );
        }
      }

      // Universal NUI_CALL responder
      if (data.type === 'NUI_CALL' && data.id && iframeRef.current?.contentWindow) {
        iframeRef.current.contentWindow.postMessage(
          {
            type: 'NUI_RESPONSE',
            id: data.id,
            response: { success: true, ok: true, data: { saved: true } },
          },
          '*'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onClose, onTransaction, onValetRequest, onStartCall, onEndCall, onPayFine, sendOpenData]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          ref={containerRef}
          initial={{ opacity: 0, y: 120, scale: 0.92 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 120, scale: 0.92 }}
          transition={{ type: 'spring', damping: 26, stiffness: 280 }}
          className="fixed z-[6000] w-[390px] h-[844px] bottom-5 right-5 flex flex-col pointer-events-auto select-none rounded-[52px] overflow-hidden"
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
            allowTransparency={true}
            style={{
              background: 'transparent',
              backgroundColor: 'transparent',
              overflow: 'hidden',
            }}
            onLoad={() => {
              sendOpenData();
              setTimeout(sendOpenData, 200);
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
