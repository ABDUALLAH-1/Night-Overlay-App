import { useCallback, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { soundManager } from '@/lib/soundManager';
import { useFrameCloseKeys, useFrameMessages, type FrameMessage } from '@/lib/frameBridge';
import type { CharacterData } from '@/types';

interface NightDealershipProps {
  isOpen: boolean;
  onClose: () => void;
  character?: CharacterData;
  onBuy?: (data: { type: string; vehicle: string; price: number }) => void;
}

const isDealershipCloseKey = (e: KeyboardEvent) =>
  e.key.toLowerCase() === 'x' || e.key.toLowerCase() === 'e';

/**
 * NightDealership —Vehicle Showroom & Dealership for Night Town RP
 */
export function NightDealership({
  isOpen,
  onClose,
  character,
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
        const { type, vehicle, price } = data;
        if (character) {
          const balance = type === 'cash' ? character.cash : character.bank;
          if (balance < price) {
            toast.error(`Insufficient ${type} funds ($${price.toLocaleString()} required)`);
            return;
          }
        }
        soundManager.play('./atm/assets/sounds/money.ogg');
        toast.success(`Vehicle ${vehicle.toUpperCase()} purchased successfully! Delivered to garage.`);
        onBuy?.({ type, vehicle, price });
      } else if (data.action === 'testDrive') {
        toast.info(`Test Drive preview initiated for ${data.vehicle?.toUpperCase() || 'vehicle'}`);
      }
    },
    [onClose, onBuy, character]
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
            allowTransparency={true}
            style={{ width: '100%', height: '100%', background: 'transparent', backgroundColor: 'transparent' }}
            onLoad={attachFrameCloseKeys}
          />
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
