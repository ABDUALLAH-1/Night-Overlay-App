import { useCallback, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useFrameCloseKeys, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';
import { isPanelKeybind } from '@/lib/settingsStore';

interface NightDealershipProps {
  isOpen: boolean;
  onClose: () => void;
  onBuy?: (data: { type: 'cash' | 'bank'; vehicle: string }) => void;
}

const isDealershipCloseKey = (e: KeyboardEvent) =>
  e.key.toLowerCase() === 'x' || e.key.toLowerCase() === 'e' || isPanelKeybind(e);

/**
 * NightDealership —Vehicle Showroom & Dealership for Night Town RP
 */
export function NightDealership({
  isOpen,
  onClose,
  onBuy,
}: NightDealershipProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useRegisterWidgetRect('vehicleshop', isOpen, containerRef);

  const handleMessage = useCallback(
    (data: FrameMessage) => {
      if (data.action === 'close') {
        onClose();
      } else if (data.action === 'buy') {
        // Price and balance are decided by the backend; the result is announced
        // by the caller once the server has answered.
        if (typeof data.vehicle === 'string' && data.vehicle) {
          onBuy?.({ type: data.type === 'cash' ? 'cash' : 'bank', vehicle: data.vehicle });
        }
      } else if (data.action === 'testDrive') {
        toast.info(`Test Drive preview initiated for ${data.vehicle?.toUpperCase() || 'vehicle'}`);
      }
    },
    [onClose, onBuy]
  );

  useFrameMessages(iframeRef, isOpen, handleMessage);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (isDealershipCloseKey(e) && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const attachFrameCloseKeys = useFrameCloseKeys(isDealershipCloseKey, onClose);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-[8000] flex items-center justify-center pointer-events-auto"
        style={{ width: '100vw', height: '100vh', background: 'transparent' }}
      >
        <motion.div
          ref={containerRef}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="relative w-full h-full overflow-hidden"
          style={{ background: 'transparent' }}
        >
          <iframe
            ref={iframeRef}
            src="./vehicleshop/index.html"
            className="w-full h-full border-none"
            title="NightDealership • Night Town RP"
            style={{ width: '100%', height: '100%', background: 'transparent', backgroundColor: 'transparent' }}
            onLoad={attachFrameCloseKeys}
          />
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
