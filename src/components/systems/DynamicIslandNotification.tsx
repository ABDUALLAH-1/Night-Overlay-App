import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { MessageCircle, Landmark, Tag, Siren, Bell, ChevronRight, Phone } from 'lucide-react';
import { sound } from '@/lib/soundManager';
import { useTranslation } from '@/i18n';

export interface PhoneNotificationData {
  id?: string;
  app: 'messages' | 'banking' | 'citymarkt' | 'citywarn' | 'calls' | 'general';
  title: string;
  subtitle: string;
  details?: string;
  avatar?: string;
  onClick?: () => void;
  durationMs?: number;
}

export function dispatchPhoneNotification(data: PhoneNotificationData) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('night:phone-notification', { detail: data }));
  }
}

interface DynamicIslandNotificationProps {
  onOpenPhone?: (targetApp?: string) => void;
}

export function DynamicIslandNotification({ onOpenPhone }: DynamicIslandNotificationProps) {
  const { language } = useTranslation();
  const [current, setCurrent] = useState<PhoneNotificationData | null>(null);

  useEffect(() => {
    const handleNotification = (e: Event) => {
      const customEvent = e as CustomEvent<PhoneNotificationData>;
      if (!customEvent.detail) return;

      const data = customEvent.detail;
      setCurrent(data);

      // Play gentle notification sound and vibration effect
      try {
        sound.play('./phone/sounds/vibration-notification.mp3', 0.8);
        setTimeout(() => {
          sound.play('./atm/assets/okok/popup.mp3', 0.4);
        }, 120);
      } catch {}

      // Auto dismiss
      const timer = setTimeout(() => {
        setCurrent((prev) => (prev?.title === data.title ? null : prev));
      }, data.durationMs || 5500);

      return () => clearTimeout(timer);
    };

    window.addEventListener('night:phone-notification', handleNotification);
    return () => window.removeEventListener('night:phone-notification', handleNotification);
  }, []);

  if (!current) return null;

  const getAppIcon = () => {
    switch (current.app) {
      case 'messages':
        return <MessageCircle className="size-4 text-emerald-400" />;
      case 'banking':
        return <Landmark className="size-4 text-amber-400" />;
      case 'citymarkt':
        return <Tag className="size-4 text-sky-400" />;
      case 'citywarn':
        return <Siren className="size-4 text-rose-500 animate-pulse" />;
      case 'calls':
        return <Phone className="size-4 text-blue-400 animate-bounce" />;
      default:
        return <Bell className="size-4 text-primary" />;
    }
  };

  const getAppBadgeColor = () => {
    switch (current.app) {
      case 'messages':
        return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
      case 'banking':
        return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
      case 'citymarkt':
        return 'bg-sky-500/20 text-sky-300 border-sky-500/30';
      case 'citywarn':
        return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
      default:
        return 'bg-primary/20 text-primary border-primary/30';
    }
  };

  return (
    <AnimatePresence>
      {current && (
        <motion.div
          initial={{ opacity: 0, y: -60, scale: 0.85 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -40, scale: 0.88 }}
          transition={{ type: 'spring', damping: 22, stiffness: 350 }}
          className="fixed top-5 left-1/2 -translate-x-1/2 z-[9999] pointer-events-auto cursor-pointer"
          onClick={() => {
            sound.click();
            if (current.onClick) current.onClick();
            if (onOpenPhone) onOpenPhone(current.app);
            setCurrent(null);
          }}
        >
          <div className="relative group flex items-center gap-3.5 bg-black/90 backdrop-blur-2xl border border-white/15 px-5 py-2.5 rounded-full shadow-[0_12px_45px_rgba(0,0,0,0.85)] hover:border-primary/50 transition-all duration-300 select-none">
            {/* Pulsing indicator pill */}
            <div className="relative flex items-center justify-center size-8 rounded-full bg-white/5 border border-white/10 shrink-0">
              {getAppIcon()}
              <span className="absolute -top-0.5 -right-0.5 flex size-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full size-2.5 bg-emerald-500"></span>
              </span>
            </div>

            {/* Notification Text */}
            <div className="flex flex-col text-left max-w-[340px] truncate">
              <div className="flex items-center gap-2">
                <span className="text-white font-medium text-xs truncate">{current.title}</span>
                <span className={`text-[9px] px-1.5 py-0.2 border rounded-full font-mono uppercase ${getAppBadgeColor()}`}>
                  {current.app}
                </span>
              </div>
              <span className="text-muted-foreground text-[11px] truncate mt-0.5">{current.subtitle}</span>
            </div>

            {/* Click to open badge */}
            <div className="flex items-center gap-1 text-[10px] text-muted-foreground group-hover:text-white transition-colors pl-1">
              <span>{language === 'ar' ? 'فتح' : 'Open'}</span>
              <ChevronRight className="size-3.5" />
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
