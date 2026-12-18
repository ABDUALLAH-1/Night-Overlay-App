import { useState, useRef, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { useTranslation } from '@/i18n';
import { atmPinApi, type PinFailure } from '@/lib/atmPinApi';
import { CreditCard, Shield, ArrowDown, Lock, Download, Upload, ArrowRightLeft, Key, LogOut } from 'lucide-react';
import './atm.css';

interface NightATMProps {
  balance: number;
  cash?: number;
  characterName?: string;
  citizenId?: string;
  iban?: string;
  onClose: () => void;
  onTransaction: (
    type: 'withdraw' | 'deposit' | 'transfer',
    amount: number,
    targetCitizenId?: string
  ) => void;
  /** The server stored a new PIN (first set or change); revision is the inventory's. */
  onPinSaved?: (result: { first: boolean; revision?: string | null }) => void;
}

/** CHECKING: asking the server whether a PIN is set. SET_PIN/CONFIRM_PIN: first PIN. */
type AtmPhase = 'INSERT_CARD' | 'CHECKING' | 'ENTER_PIN' | 'SET_PIN' | 'CONFIRM_PIN' | 'LOCKED' | 'BANKING';
type BankingTab = 'overview' | 'withdraw' | 'deposit' | 'transfer' | 'pin';

/**
 * NightATM — 100% Native React Banking ATM Terminal for Night Town RP.
 * Completely eliminates the legacy iframe while preserving 1:1 mechanical & visual parity.
 *
 * Features:
 * - 1:1 Realistic Physical ATM Chassis & metallic buttons.
 * - Interactive card insertion animation with mechanical sound effects.
 * - Hardware PIN Pad (on-screen buttons + physical keyboard number input).
 * - Real-time banking overview, withdraw with cash dispense animation, deposit, and transfers.
 * - Native click-through boundary tracking via useRegisterWidgetRect.
 */
export function NightATM({
  balance,
  cash = 0,
  characterName = 'Citizen',
  citizenId = '101',
  iban,
  onClose,
  onTransaction,
  onPinSaved,
}: NightATMProps) {
  const { language, t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);

  // States
  const [phase, setPhase] = useState<AtmPhase>('INSERT_CARD');
  const [cardInserted, setCardInserted] = useState<boolean>(false);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinStatus, setPinStatus] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [pinFeedback, setPinFeedback] = useState<string>('');
  const [activeTab, setActiveTab] = useState<BankingTab>('overview');

  // Transaction Inputs
  const [amountInput, setAmountInput] = useState<string>('');
  const [transferTarget, setTransferTarget] = useState<string>('');
  const [newPinInput, setNewPinInput] = useState<string>('');
  const [currentPinInput, setCurrentPinInput] = useState<string>('');
  const [pinChangeFeedback, setPinChangeFeedback] = useState<string>('');
  const [pinBusy, setPinBusy] = useState<boolean>(false);
  // The first PIN typed while setting one, until it is confirmed.
  const firstPinRef = useRef<string>('');
  const [dispensingMoney, setDispensingMoney] = useState<boolean>(false);

  // Register interactive rect so mouse clicks are cleanly captured in Tauri overlay
  useRegisterWidgetRect('atm', true, containerRef);

  // Sound playback helper
  const playSound = useCallback((type: 'click' | 'insert' | 'money' | 'correct' | 'wrong' | 'popup') => {
    try {
      const sounds: Record<string, string> = {
        click: './atm/assets/sounds/click.ogg',
        insert: './atm/assets/sounds/insert.ogg',
        money: './atm/assets/sounds/money.ogg',
        correct: './atm/assets/okok/correct.mp3',
        wrong: './atm/assets/okok/wrong.mp3',
        popup: './atm/assets/okok/popup.mp3',
      };
      const audio = new Audio(sounds[type]);
      audio.volume = 0.45;
      audio.play().catch(() => {});
    } catch {
      /* ignore audio playback failure */
    }
  }, []);

  // Card insertion handler
  const handleInsertCard = useCallback(() => {
    if (cardInserted || phase !== 'INSERT_CARD') return;
    playSound('insert');
    setCardInserted(true);

    setPhase('CHECKING');
    const started = Date.now();
    void atmPinApi.state(citizenId).then((res) => {
      // Keep the card animation's 700 ms even when the server answers sooner.
      setTimeout(() => {
        playSound('popup');
        setPinInput('');
        setPinStatus('idle');
        if (res.ok && res.locked) {
          setPinFeedback(t('atm_pin.locked'));
          setPhase('LOCKED');
        } else if (res.ok && !res.pinSet) {
          firstPinRef.current = '';
          setPinFeedback('');
          setPhase('SET_PIN');
        } else if (res.ok) {
          setPinFeedback('');
          setPhase('ENTER_PIN');
        } else {
          setPinFeedback(t('atm_pin.offline'));
          setPhase('LOCKED');
        }
      }, Math.max(0, 700 - (Date.now() - started)));
    });
  }, [cardInserted, phase, playSound, citizenId, t]);

  /** Text for a refusal from the PIN routes. */
  const pinFailureText = useCallback(
    (failure: PinFailure): string => {
      switch (failure.error) {
        case 'pin_incorrect':
          return failure.attemptsLeft != null
            ? t('atm_pin.incorrect_attempts', { attempts: failure.attemptsLeft })
            : t('atm_pin.incorrect');
        case 'pin_locked':
          return t('atm_pin.locked');
        case 'invalid_pin':
          return t('atm_pin.invalid');
        case 'pin_not_set':
          return t('atm_pin.not_set');
        case 'offline':
          return t('atm_pin.offline');
        default:
          return failure.message || t('atm_pin.failed');
      }
    },
    [t]
  );

  const showWrong = useCallback(
    (text: string, clearAfter = true) => {
      playSound('wrong');
      setPinStatus('wrong');
      setPinFeedback(text);
      if (clearAfter) {
        setTimeout(() => {
          setPinInput('');
          setPinStatus('idle');
        }, 1000);
      }
    },
    [playSound]
  );

  const enterBanking = useCallback(() => {
    playSound('correct');
    setPinStatus('correct');
    setPinFeedback(t('atm_pin.accepted'));
    setTimeout(() => {
      setPhase('BANKING');
      playSound('popup');
    }, 600);
  }, [playSound, t]);

  // A full 4-digit entry: checked or stored by the server, never compared here.
  const submitPin = useCallback(
    async (candidate: string) => {
      if (pinBusy) return;

      if (phase === 'SET_PIN') {
        firstPinRef.current = candidate;
        playSound('popup');
        setPinInput('');
        setPinFeedback('');
        setPhase('CONFIRM_PIN');
        return;
      }

      setPinBusy(true);
      try {
        if (phase === 'CONFIRM_PIN') {
          if (candidate !== firstPinRef.current) {
            firstPinRef.current = '';
            showWrong(t('atm_pin.mismatch'));
            setPhase('SET_PIN');
            return;
          }
          const saved = await atmPinApi.set(citizenId, candidate);
          firstPinRef.current = '';
          if (!saved.ok) {
            showWrong(pinFailureText(saved));
            setPhase(saved.error === 'pin_locked' ? 'LOCKED' : 'SET_PIN');
            return;
          }
          onPinSaved?.({ first: true, revision: saved.revision });
          // Opens the ATM session with the PIN just set.
          const opened = await atmPinApi.verify(citizenId, candidate);
          if (opened.ok) enterBanking();
          else {
            showWrong(pinFailureText(opened));
            setPhase(opened.error === 'pin_locked' ? 'LOCKED' : 'ENTER_PIN');
          }
          return;
        }

        if (phase === 'ENTER_PIN') {
          const res = await atmPinApi.verify(citizenId, candidate);
          if (res.ok) {
            enterBanking();
          } else if (res.error === 'pin_not_set') {
            setPinInput('');
            setPinFeedback('');
            setPhase('SET_PIN');
          } else {
            showWrong(pinFailureText(res));
            if (res.error === 'pin_locked') setPhase('LOCKED');
          }
        }
      } finally {
        setPinBusy(false);
      }
    },
    [phase, pinBusy, citizenId, playSound, showWrong, enterBanking, pinFailureText, onPinSaved, t]
  );

  const isPinEntry = phase === 'ENTER_PIN' || phase === 'SET_PIN' || phase === 'CONFIRM_PIN';

  // Keypad button click
  const handleKeypadPress = useCallback((digit: string) => {
    playSound('click');
    if (!isPinEntry || pinBusy || pinInput.length >= 4) return;

    // The submit stays outside the state updater: React may run updaters twice,
    // which would send the PIN to the server twice.
    const next = pinInput + digit;
    setPinInput(next);
    if (next.length === 4) {
      setTimeout(() => void submitPin(next), 50);
    }
  }, [isPinEntry, pinBusy, pinInput, playSound, submitPin]);

  // Keypad action (Cancel, Clear, Done)
  const handleKeypadAction = useCallback((action: 'cancel' | 'wrong' | 'done') => {
    playSound('click');

    if (action === 'cancel') {
      if (phase === 'BANKING') {
        // Eject card
        setCardInserted(false);
        setPhase('INSERT_CARD');
        setPinInput('');
        setPinStatus('idle');
      } else {
        onClose();
      }
      return;
    }

    if (action === 'wrong') {
      setPinInput('');
      setPinStatus('idle');
      setPinFeedback('');
      return;
    }

    if (action === 'done' && pinInput.length === 4) {
      void submitPin(pinInput);
    }
  }, [phase, pinInput, playSound, onClose, submitPin]);

  // Keyboard navigation & numpad listeners
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      if (e.key === 'Escape' || (!isInputActive && (e.key.toLowerCase() === 'x' || e.key.toLowerCase() === 'e'))) {
        onClose();
        return;
      }

      if (isPinEntry && !isInputActive) {
        if (/^[0-9]$/.test(e.key)) {
          handleKeypadPress(e.key);
        } else if (e.key === 'Backspace') {
          handleKeypadAction('wrong');
        } else if (e.key === 'Enter') {
          handleKeypadAction('done');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPinEntry, onClose, handleKeypadPress, handleKeypadAction]);

  // Submit transactions
  const handleExecuteTransaction = () => {
    const amount = Number(amountInput);
    if (!amount || amount <= 0) return;

    if (activeTab === 'withdraw') {
      if (amount > balance) {
        playSound('wrong');
        return;
      }
      playSound('money');
      setDispensingMoney(true);
      setTimeout(() => setDispensingMoney(false), 2400);
      onTransaction('withdraw', amount);
      setAmountInput('');
    } else if (activeTab === 'deposit') {
      if (amount > cash) {
        playSound('wrong');
        return;
      }
      playSound('correct');
      onTransaction('deposit', amount);
      setAmountInput('');
    } else if (activeTab === 'transfer') {
      if (amount > balance || !transferTarget.trim()) {
        playSound('wrong');
        return;
      }
      playSound('correct');
      onTransaction('transfer', amount, transferTarget.trim());
      setAmountInput('');
      setTransferTarget('');
    }
  };

  const handleExecutePinChange = async () => {
    if (pinBusy || !/^\d{4}$/.test(currentPinInput) || !/^\d{4}$/.test(newPinInput)) {
      playSound('wrong');
      return;
    }
    setPinBusy(true);
    try {
      const saved = await atmPinApi.set(citizenId, newPinInput, currentPinInput);
      if (!saved.ok) {
        playSound('wrong');
        setPinChangeFeedback(pinFailureText(saved));
        return;
      }
      playSound('correct');
      onPinSaved?.({ first: false, revision: saved.revision });
      setPinChangeFeedback('');
      setCurrentPinInput('');
      setNewPinInput('');
      setActiveTab('overview');
    } finally {
      setPinBusy(false);
    }
  };


  const playerIban = iban || `OK${citizenId.padStart(6, '0')}`;

  return (
    <div className="fixed inset-0 z-[7200] flex items-center justify-center pointer-events-none">
      <motion.div
        ref={containerRef}
        initial={{ opacity: 0, scale: 0.85, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.85, y: 20 }}
        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
        className="relative flex flex-col items-center justify-center pointer-events-auto"
        style={{ width: 800, height: 950 }}
      >
        <div className="atm-wrapper" style={{ display: 'block' }}>
          {/* Top Close Button */}
          <button
            className="atm-close-btn"
            type="button"
            title="Close ATM (Esc or X)"
            onClick={onClose}
          >
            ✕
          </button>

          {/* Mechanical PIN Pad */}
          <div className="atm-code-pad" style={{ display: isPinEntry ? 'block' : 'none' }}>
            <h1>{'*'.repeat(pinInput.length)}</h1>
            <ul className="atm-keypad-small">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '-', '0', '+'].map((val, idx) => (
                <li
                  key={idx}
                  className="atm-keypad-btn"
                  onClick={() => /^[0-9]$/.test(val) && handleKeypadPress(val)}
                >
                  {val}
                </li>
              ))}
            </ul>
            <ul className="atm-keypad-large">
              <li
                className="atm-keypad-action-btn atm-btn-cancel"
                onClick={() => handleKeypadAction('cancel')}
                title="Cancel"
              />
              <li
                className="atm-keypad-action-btn atm-btn-wrong"
                onClick={() => handleKeypadAction('wrong')}
                title="Clear"
              />
              <li
                className="atm-keypad-action-btn atm-btn-done"
                onClick={() => handleKeypadAction('done')}
                title="Enter"
              />
            </ul>
          </div>

          {/* Screen Viewport */}
          <div className="atm-screen-viewport">
            {/* View 1: Insert Card Screen */}
            {phase === 'INSERT_CARD' && (
              <div className="atm-view-insert-card" onClick={handleInsertCard}>
                <div className="atm-insert-header">
                  <img src="./atm/logo.png" className="atm-insert-logo" alt="Bank Logo" />
                  <div className="atm-insert-status-pill">
                    <span className="atm-pulse-dot" /> {language === 'ar' ? 'متصل ONLINE' : 'ONLINE'}
                  </div>
                </div>

                <div className="atm-insert-card-content">
                  <div className="atm-card-chip-box">
                    <CreditCard className="size-6 animate-pulse" />
                  </div>
                  <h2 className="atm-insert-main-title">{language === 'ar' ? 'أدخل بطاقتك البنكية' : 'INSERT YOUR DEBIT CARD'}</h2>
                  <p className="atm-insert-en-title">{language === 'ar' ? 'PLEASE INSERT YOUR DEBIT CARD' : 'NIGHT TOWN NATIONAL BANK'}</p>
                  <div className="atm-insert-instruction-box">
                    <span className="atm-ar-hint">{language === 'ar' ? 'اضغط على الشاشة أو البطاقة بالأسفل للبدء' : 'Click screen or debit card below to insert'}</span>
                    <span className="atm-en-hint">{language === 'ar' ? 'Click screen or debit card below to insert' : 'ATM Terminal Ready'}</span>
                  </div>
                  <div className="mt-2 text-blue-400">
                    <ArrowDown className="size-4 animate-bounce mx-auto" />
                  </div>
                </div>

                <div className="atm-insert-footer">
                  <img src="./atm/visa_white.svg" className="atm-visa-badge" alt="Visa" />
                  <span className="atm-secure-badge">
                    <Shield className="size-3" /> {language === 'ar' ? 'تشفير آمن 256-BIT' : '256-BIT ENCRYPTED'}
                  </span>
                </div>
              </div>
            )}

            {/* View 2: Security PIN Entry Screen */}
            {(isPinEntry || phase === 'CHECKING' || phase === 'LOCKED') && (
              <div className="atm-view-screen-pin">
                <div className="atm-pin-screen-header">
                  <img src="./atm/logo.png" className="atm-insert-logo" alt="Bank Logo" />
                  <span className="atm-pin-badge">
                    <Shield className="size-2.5 inline mr-1" /> SECURITY PIN
                  </span>
                </div>

                <div className="atm-pin-screen-center">
                  <div className="atm-pin-lock-icon">
                    <Lock className="size-5" />
                  </div>
                  <h3 className="atm-pin-screen-title">
                    {phase === 'SET_PIN'
                      ? t('atm_pin.set_title')
                      : phase === 'CONFIRM_PIN'
                        ? t('atm_pin.confirm_title')
                        : phase === 'LOCKED'
                          ? t('atm_pin.locked_title')
                          : phase === 'CHECKING'
                            ? t('atm_pin.checking')
                            : language === 'ar' ? 'أدخل الرقم السري للبطاقة' : 'ENTER CARD PIN'}
                  </h3>
                  <p className="atm-pin-screen-sub">
                    {phase === 'SET_PIN'
                      ? t('atm_pin.set_sub')
                      : phase === 'CONFIRM_PIN'
                        ? t('atm_pin.confirm_sub')
                        : language === 'ar' ? 'ENTER YOUR 4-DIGIT PIN CODE' : '4-DIGIT SECURITY CODE REQUIRED'}
                  </p>

                  <div className="atm-screen-dots">
                    {[0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className={`dot ${i < pinInput.length ? 'active' : ''} ${
                          pinStatus === 'correct' ? 'correct' : pinStatus === 'wrong' ? 'wrong' : ''
                        }`}
                      />
                    ))}
                  </div>

                  <p className="atm-pin-keypad-hint">{language === 'ar' ? 'استخدم لوحة المفاتيح أو الأزرار بالأسفل' : 'Use your keyboard or keypad below'}</p>
                  <p
                    className="atm-pin-feedback"
                    style={{
                      color: pinStatus === 'correct' ? '#4ade80' : pinStatus === 'wrong' ? '#f87171' : '#94a3b8',
                    }}
                  >
                    {pinFeedback}
                  </p>
                </div>

                <div className="atm-insert-footer">
                  <img src="./atm/visa_white.svg" className="atm-visa-badge" alt="Visa" />
                  <span className="atm-secure-badge">
                    <Shield className="size-3" /> CHIP & PIN ENCRYPTED
                  </span>
                </div>
              </div>
            )}

            {/* View 3: Native Banking Screen */}
            {phase === 'BANKING' && (
              <div className="atm-view-banking">
                {/* Header */}
                <div className="atm-banking-top">
                  <div className="atm-banking-user-info">
                    <span className="atm-banking-user-name">{characterName}</span>
                    <span className="atm-banking-citizen-id">IBAN: {playerIban}</span>
                  </div>
                  <div className="atm-banking-balances">
                    <div className="atm-balance-pill">
                      <span className="atm-balance-label">Bank</span>
                      <span className="atm-balance-value">${balance.toLocaleString()}</span>
                    </div>
                    <div className="atm-balance-pill">
                      <span className="atm-balance-label">Cash</span>
                      <span className="atm-balance-value atm-cash-value">${cash.toLocaleString()}</span>
                    </div>
                  </div>
                </div>

                {/* Sub-view / Tab content */}
                {activeTab === 'overview' && (
                  <div className="flex flex-col h-full justify-between">
                    <div className="atm-actions-grid">
                      <button
                        className="atm-action-btn"
                        onClick={() => {
                          playSound('click');
                          setActiveTab('withdraw');
                        }}
                      >
                        <Download className="size-4 text-sky-400" />
                        <span>{language === 'ar' ? 'سحب نقدي (Withdraw)' : 'Withdraw Cash'}</span>
                      </button>

                      <button
                        className="atm-action-btn"
                        onClick={() => {
                          playSound('click');
                          setActiveTab('deposit');
                        }}
                      >
                        <Upload className="size-4 text-emerald-400" />
                        <span>{language === 'ar' ? 'إيداع كاش (Deposit)' : 'Deposit Cash'}</span>
                      </button>

                      <button
                        className="atm-action-btn"
                        onClick={() => {
                          playSound('click');
                          setActiveTab('transfer');
                        }}
                      >
                        <ArrowRightLeft className="size-4 text-violet-400" />
                        <span>{language === 'ar' ? 'تحويل بنكي (Transfer)' : 'Wire Transfer'}</span>
                      </button>

                      <button
                        className="atm-action-btn"
                        onClick={() => {
                          playSound('click');
                          setActiveTab('pin');
                        }}
                      >
                        <Key className="size-4 text-amber-400" />
                        <span>{language === 'ar' ? 'تغيير الرمز (Change PIN)' : 'Change PIN'}</span>
                      </button>
                    </div>

                    <div className="flex justify-end mt-auto pt-2 border-t border-white/10">
                      <button
                        className="flex items-center gap-1.5 text-xs text-rose-400 hover:text-rose-300 font-bold px-3 py-1.5 rounded bg-rose-500/10 hover:bg-rose-500/20"
                        onClick={() => handleKeypadAction('cancel')}
                      >
                        <LogOut className="size-3.5" />
                        <span>{language === 'ar' ? 'خروج واسترجاع البطاقة (Eject)' : 'Eject Card & Exit'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Withdraw / Deposit / Transfer / PIN Modals */}
                {activeTab !== 'overview' && (
                  <div className="atm-banking-modal-box">
                    <div className="atm-modal-title">
                      <span>
                        {activeTab === 'withdraw' && (language === 'ar' ? 'سحب نقدي من الحساب' : 'Withdraw from Account')}
                        {activeTab === 'deposit' && (language === 'ar' ? 'إيداع أموال نقدية' : 'Deposit Cash')}
                        {activeTab === 'transfer' && (language === 'ar' ? 'تحويل إلى حساب آخر' : 'Transfer to Another Account')}
                        {activeTab === 'pin' && (language === 'ar' ? 'تغيير الرقم السري' : 'Change Security PIN')}
                      </span>
                      <button
                        className="text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded bg-slate-800"
                        onClick={() => {
                          playSound('click');
                          setActiveTab('overview');
                        }}
                      >
                        {language === 'ar' ? 'رجوع ↩' : 'Back ↩'}
                      </button>
                    </div>

                    {activeTab === 'pin' ? (
                      <div className="flex flex-col gap-2">
                        <input
                          type="password"
                          maxLength={4}
                          className="atm-amount-input"
                          placeholder={t('atm_pin.current_placeholder')}
                          value={currentPinInput}
                          onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, ''))}
                        />
                        <input
                          type="password"
                          maxLength={4}
                          className="atm-amount-input"
                          placeholder={language === 'ar' ? 'الرقم السري الجديد (4 أرقام)' : 'New PIN (4 digits)'}
                          value={newPinInput}
                          onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, ''))}
                        />
                        <button
                          className="atm-submit-btn"
                          disabled={pinBusy || newPinInput.length !== 4 || currentPinInput.length !== 4}
                          onClick={() => void handleExecutePinChange()}
                        >
                          {language === 'ar' ? 'تأكيد وتحديث الرمز' : 'Confirm & Update PIN'}
                        </button>
                        {pinChangeFeedback && (
                          <p className="text-[11px] text-red-400">{pinChangeFeedback}</p>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {activeTab === 'transfer' && (
                          <input
                            type="text"
                            className="atm-amount-input"
                            placeholder={language === 'ar' ? 'رقم المواطن المستلم (Citizen ID / IBAN)' : 'Recipient Citizen ID / IBAN'}
                            value={transferTarget}
                            onChange={(e) => setTransferTarget(e.target.value)}
                          />
                        )}
                        <input
                          type="number"
                          className="atm-amount-input"
                          placeholder={language === 'ar' ? 'المبلغ بالدولار ($)' : 'Amount in USD ($)'}
                          value={amountInput}
                          onChange={(e) => setAmountInput(e.target.value)}
                        />
                        <div className="flex gap-2">
                          {[500, 1000, 5000].map((quick) => (
                            <button
                              key={quick}
                              type="button"
                              className="text-[10px] bg-slate-800 hover:bg-slate-700 text-slate-300 px-2 py-1 rounded"
                              onClick={() => setAmountInput(String(quick))}
                            >
                              +${quick}
                            </button>
                          ))}
                        </div>
                        <button
                          className="atm-submit-btn"
                          disabled={!amountInput || Number(amountInput) <= 0}
                          onClick={handleExecuteTransaction}
                        >
                          {language === 'ar' ? 'تنفيذ المعاملة' : 'Submit Transaction'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ATM Hardware Elements */}
          <div id="bank">
            <div
              className="atm-hardware-card-slot"
              title="Insert Card Slot"
              onClick={handleInsertCard}
            />
            <div
              className={`atm-hardware-card ${cardInserted ? 'inserted' : ''}`}
              title="Click to insert card"
              onClick={handleInsertCard}
            />
            {dispensingMoney && (
              <img
                className="atm-hardware-money"
                src="./atm/assets/images/money.gif"
                alt="Cash Dispensing"
              />
            )}
            <img
              className="atm-cardflash"
              src="./atm/assets/images/cardflash.gif"
              alt="Card Slot Flashing"
              onClick={handleInsertCard}
            />
          </div>
        </div>
      </motion.div>
    </div>
  );
}
