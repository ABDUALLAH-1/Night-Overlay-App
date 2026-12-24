import { useEffect, useRef } from 'react';
import { Phone, PhoneOff } from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useTranslation } from '@/i18n';
import type { PhoneCall } from '@/lib/phoneCall';

interface IncomingCallBannerProps {
  /** The ringing call, or null when nothing rings. */
  call: PhoneCall | null;
  /** The phone app is running and rings with the player's own ringtone. */
  silent: boolean;
  onAnswer: (callId: string) => void;
  onDecline: (callId: string) => void;
}

/** Rings while the phone is closed or open. Alt + click answers or declines. */
export function IncomingCallBanner({ call, silent, onAnswer, onDecline }: IncomingCallBannerProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const ringingId = call?.id;
  useRegisterWidgetRect('incoming-call', Boolean(call), ref, ringingId);

  useEffect(() => {
    if (!ringingId || silent) return;
    const tone = new Audio('./phone/sounds/vibration-call.mp3');
    tone.loop = true;
    tone.volume = 0.6;
    tone.play().catch(() => {});
    return () => tone.pause();
  }, [ringingId, silent]);

  if (!call) return null;

  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-label={t('ui.incoming_call.title')}
      // Below the notification pill, so one never hides the other.
      className="fixed top-24 left-1/2 -translate-x-1/2 z-[9999] pointer-events-auto flex items-center gap-4 bg-black/90 border border-white/15 rounded-full px-5 py-2.5 shadow-2xl select-none"
    >
      <div className="flex flex-col max-w-[260px]">
        <span className="text-white text-xs font-medium truncate">{call.number}</span>
        <span className="text-muted-foreground text-[11px]">
          {t('ui.incoming_call.title')} · {t('ui.incoming_call.hint')}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onDecline(call.id)}
        aria-label={t('ui.incoming_call.decline')}
        title={t('ui.incoming_call.decline')}
        className="size-9 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
      >
        <PhoneOff className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => onAnswer(call.id)}
        aria-label={t('ui.incoming_call.answer')}
        title={t('ui.incoming_call.answer')}
        className="size-9 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center cursor-pointer"
      >
        <Phone className="size-4 animate-bounce" />
      </button>
    </div>
  );
}
