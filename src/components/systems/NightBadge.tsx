import { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck, X, Sparkles, User, Fingerprint, Award } from 'lucide-react';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import type { CharacterData } from '@/types';
import { useTranslation } from '@/i18n';
import './badge.css';

interface NightBadgeProps {
  isOpen: boolean;
  character: CharacterData;
  onClose: () => void;
  rank?: string;
  isPolice?: boolean;
}

/**
 * NightBadge Component — 100% Native React System.
 * - If isPolice: Displays realistic 3D metallic Police Badge (native 3D physics & shine).
 * - If civilian: Displays official luxury National ID Card.
 */
export function NightBadge({
  isOpen,
  character,
  onClose,
  rank,
  isPolice = false,
}: NightBadgeProps) {
  const { language } = useTranslation();
  const cardRef = useRef<HTMLDivElement>(null);

  // Only the civilian ID card takes clicks (close button); the police badge is pointer-events-none.
  useRegisterWidgetRect('badge', isOpen && !isPolice, cardRef);

  // Auto-dismiss after 5s for Police Badge, 7s for Civilian ID
  useEffect(() => {
    if (!isOpen) return;

    const duration = isPolice ? 5000 : 7000;
    const timer = setTimeout(() => {
      onClose();
    }, duration);

    return () => clearTimeout(timer);
  }, [isOpen, isPolice, onClose]);

  // Close badge / ID with 'X' or Escape
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if ((e.key.toLowerCase() === 'x' || e.key === 'Escape') && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // 1. Police Badge Mode (3D Metallic Shield)
  if (isPolice) {
    return (
      <div className="fixed inset-0 z-[8500] pointer-events-none flex items-center justify-center overflow-hidden">
        {/* Ambient Glow */}
        <div className="police-badge-glow" />

        {/* 3D Shield Container */}
        <motion.div
          initial={{ opacity: 0, y: 70, rotateX: 58, scale: 0.88 }}
          animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
          exit={{ opacity: 0, y: 50, rotateX: -40, scale: 0.92 }}
          transition={{ duration: 0.75, ease: [0.2, 0.85, 0.25, 1] }}
          className="relative w-[700px] h-[700px]"
          style={{ transformStyle: 'preserve-3d', perspective: 1400 }}
        >
          {/* Officer Photo */}
          <img
            id="background-img"
            src={`/api/avatar/image?player=${encodeURIComponent(character.citizenId)}`}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = './police_badge/img/none.png';
            }}
            alt="Officer Photo"
            className="absolute top-[210px] left-[165px] w-[130px] h-[130px] object-cover rounded shadow-md pointer-events-none"
          />

          {/* Badge Image */}
          <img
            id="badge-img"
            src="./police_badge/img/badge.png"
            alt="Police Badge"
            className="absolute inset-0 w-full h-full pointer-events-none"
          />

          {/* Metallic Sweep Shine */}
          <div className="police-badge-shine" />

          {/* Info: Rank and Officer Name */}
          <div className="absolute top-[280px] right-[237px] w-[400px] h-[100px] text-center pointer-events-none">
            <p className="absolute left-[27%] top-[96px] -translate-x-1/2 font-sans text-[25px] font-bold text-black whitespace-nowrap">
              {rank || (typeof character.job === 'object' ? character.job.gradeName : character.job) || 'OFFICER'}
            </p>
            <p className="absolute left-[27%] top-[120px] -translate-x-1/2 font-sans text-[25px] font-bold text-black whitespace-nowrap">
              {character.name}
            </p>
          </div>

          {/* 5-second Progress Bar */}
          <div className="absolute left-1/2 bottom-[112px] -translate-x-1/2 w-[320px] flex flex-col gap-1.5 opacity-90">
            <div className="h-[5px] rounded-full bg-white/15 overflow-hidden">
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 5, ease: 'linear' }}
                className="h-full w-full bg-[#3d65e8] shadow-[0_0_10px_#3d65e8] origin-left"
              />
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  // 2. Civilian National ID Card Mode
  const fullNationalId = `1${character.citizenId.padStart(9, '0')}`;
  const initials = character.name
    .split(' ')
    .map((p) => p[0])
    .filter(Boolean)
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[8500] flex items-center justify-center pointer-events-auto bg-black/40 backdrop-blur-[2px]">
        <motion.div
          ref={cardRef}
          initial={{ opacity: 0, scale: 0.85, y: 30, rotateX: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0, rotateX: 0 }}
          exit={{ opacity: 0, scale: 0.9, y: 20 }}
          transition={{ type: 'spring', damping: 22, stiffness: 280 }}
          className="relative w-[500px] h-[300px] rounded-2xl p-5 border border-amber-500/35 bg-gradient-to-br from-[#0b1219] via-[#080d12] to-[#040608] shadow-[0_20px_60px_-15px_rgba(217,119,6,0.25)] overflow-hidden select-none"
          style={{
            backgroundImage:
              'radial-gradient(ellipse at 80% 20%, rgba(245, 158, 11, 0.08), transparent 60%), radial-gradient(ellipse at 20% 80%, rgba(16, 185, 129, 0.06), transparent 60%)',
          }}
        >
          {/* Subtle Security Guilloche Pattern Overlay */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.015)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.015)_1px,transparent_1px)] bg-[size:1.5rem_1.5rem] opacity-30 pointer-events-none" />

          {/* Golden Security Seal Header */}
          <div className="relative z-10 flex items-center justify-between border-b border-amber-500/25 pb-3">
            <div className="flex items-center gap-3">
              <div className="size-9 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shadow-sm">
                <Award className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-bold tracking-wider text-amber-200">
                    {language === 'ar' ? 'ولاية سان أندرياس' : 'STATE OF SAN ANDREAS'}
                  </h3>
                  <span className="text-[10px] font-mono text-zinc-400">• Night Town RP</span>
                </div>
                <p className="text-[10px] text-amber-400/80 font-mono tracking-wide">
                  {language === 'ar'
                    ? 'بطاقة الهوية الوطنية'
                    : 'DEPARTMENT OF JUSTICE · IDENTIFICATION CARD'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="size-7 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition-colors"
              title="Close"
            >
              <X className="size-3.5" />
            </button>
          </div>

          {/* Card Body */}
          <div className="relative z-10 mt-4 grid grid-cols-12 gap-4 items-center">
            {/* Avatar Photo Frame */}
            <div className="col-span-4 flex flex-col items-center gap-1.5">
              <div className="relative size-24 rounded-xl border-2 border-amber-500/40 bg-[#0e1620] shadow-inner flex items-center justify-center overflow-hidden">
                <div className="size-full bg-gradient-to-tr from-amber-500/10 to-primary/10 flex items-center justify-center font-bold text-xl text-amber-300">
                  {initials || <User className="size-10 text-zinc-500" />}
                </div>

                {/* Holographic Verification Badge */}
                <div className="absolute bottom-1 right-1 size-5 rounded-full bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center text-emerald-400 backdrop-blur-sm">
                  <ShieldCheck className="size-3" />
                </div>
              </div>

              <div className="flex items-center gap-1 text-[9px] font-mono text-emerald-400">
                <Sparkles className="size-2.5 animate-pulse" />
                <span>{language === 'ar' ? 'مواطن معتمد' : 'VERIFIED CITIZEN'}</span>
              </div>
            </div>

            {/* Civilian Information Fields (Protected values like character name, DOB, ID, nationality stay English/raw!) */}
            <div className={`col-span-8 flex flex-col gap-2 font-sans ${language === 'ar' ? 'text-right' : 'text-left'}`} dir={language === 'ar' ? 'rtl' : 'ltr'}>
              <div>
                <span className="text-[9px] font-mono text-zinc-400 block">
                  {language === 'ar' ? 'الاسم الكامل' : 'FULL NAME'}
                </span>
                <span className="text-sm font-bold text-white tracking-wide block truncate">
                  {character.name}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[9px] font-mono text-zinc-400 block">
                    {language === 'ar' ? 'رقم الهوية' : 'CITIZEN ID'}
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-300 block tracking-wider" dir="ltr">
                    {fullNationalId}
                  </span>
                </div>
                <div>
                  <span className="text-[9px] font-mono text-zinc-400 block">
                    {language === 'ar' ? 'الجنسية' : 'NATIONALITY'}
                  </span>
                  <span className="text-xs font-bold text-zinc-200 block" dir="ltr">
                    {character.nationality || 'American'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="text-[9px] font-mono text-zinc-400 block">
                    {language === 'ar' ? 'المهنة' : 'OCCUPATION'}
                  </span>
                  <span className="text-xs font-medium text-zinc-300 block truncate">
                    {typeof character.job === 'object' && character.job ? character.job.label : (language === 'ar' ? 'مدني' : 'Civilian')}
                  </span>
                </div>
                <div>
                  <span className="text-[9px] font-mono text-zinc-400 block">
                    {language === 'ar' ? 'فصيلة الدم' : 'BLOOD TYPE'}
                  </span>
                  <span className="text-xs font-mono font-bold text-red-400 block">O+</span>
                </div>
              </div>
            </div>
          </div>

          {/* Card Footer: Electronic Chip & MRZ */}
          <div className="relative z-10 mt-3 pt-2 border-t border-white/[0.08] flex items-center justify-between text-[9px] font-mono text-zinc-500">
            <div className="flex items-center gap-2">
              <Fingerprint className="size-3.5 text-amber-500/60" />
              <span className="tracking-widest">IDSAU&lt;&lt;{character.citizenId}&lt;&lt;&lt;&lt;&lt;&lt;01</span>
            </div>
            <span className="text-zinc-600">
              {language === 'ar' ? 'اضغط [X] للإغلاق · تغلق تلقائياً' : 'Press [X] or Esc to close'}
            </span>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
