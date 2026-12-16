import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import {
  Settings,
  LogIn,
  LogOut,
  Edit3,
  Plane,
  Radio,
  Clock,
  IdCard,
} from 'lucide-react';
import { isPanelKeybind } from '@/lib/settingsStore';
import { gameStore } from '@/lib/gameStore';
import './policehub.css';

interface NightPoliceHubProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Officer {
  pid: string;
  name: string;
  grade: string;
  callsign: string;
  channel: string;
  commander: boolean;
  dispatch: boolean;
  onDuty: boolean;
  onBreak: boolean;
  breakEnd: number | null;
  status?: string;
  department?: string;
  subdivision?: string;
  self?: boolean;
}

function policeHeaders(citizenId: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-nightos-client': 'desktop',
    ...(citizenId ? { 'x-nightos-citizen': citizenId } : {}),
  };
}

interface DialogField {
  key: string;
  label: string;
  type?: string;
  value: string;
  min?: number;
  max?: number;
}

interface ActiveDialog {
  title: string;
  fields: DialogField[];
  submitLabel?: string;
  onSubmit: (values: Record<string, string>) => Promise<boolean>;
}

export function NightPoliceHub({ isOpen, onClose }: NightPoliceHubProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ startX: number; startY: number; posX: number; posY: number } | null>(null);

  const widgetW = 340;
  const widgetH = 540;

  const [position, setPosition] = useState(() => ({
    x: Math.max(20, Math.floor(((typeof window !== 'undefined' ? window.innerWidth : 1920) - widgetW) / 2)),
    y: Math.max(20, Math.floor(((typeof window !== 'undefined' ? window.innerHeight : 1080) - widgetH) / 2)),
  }));

  const [officers, setOfficers] = useState<Officer[]>([]);
  const [me, setMe] = useState<Officer | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [dialog, setDialog] = useState<ActiveDialog | null>(null);
  const [dialogValues, setDialogValues] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ message: string; tone: string } | null>(null);

  useRegisterWidgetRect('policeHub', isOpen, containerRef, `${position.x}-${position.y}`);

  const showToast = useCallback((message: string, tone = 'primary') => {
    setToast({ message, tone });
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 3500);
  }, []);

  const applyState = useCallback((payload: { officers?: Officer[]; me?: Officer | null }) => {
    const currentMe = payload.me || null;
    setOfficers((payload.officers || []).map((o) => ({ ...o, self: o.pid === currentMe?.pid })));
    setMe(currentMe);
  }, []);

  // The proxy forwards the device cookie; robloxId only serves the local dev
  // login path, and the citizen header picks the active police character.
  const apiCall = useCallback(async (endpoint: string, body?: Record<string, unknown>) => {
    const char = gameStore.getActiveCharacter();
    try {
      const res = await fetch(`/api/police/${endpoint}`, {
        method: 'POST',
        headers: policeHeaders(char.citizenId),
        body: JSON.stringify({ ...body, robloxId: char.robloxId }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.message) {
        showToast(data.message, data.tone || (res.ok ? 'primary' : 'error'));
      }
      return { ok: res.ok, data };
    } catch (err) {
      showToast((err as Error).message || 'Network error', 'error');
      return { ok: false, data: null };
    }
  }, [showToast]);

  // Connect to SSE
  useEffect(() => {
    if (!isOpen) return;

    const char = gameStore.getActiveCharacter();
    const query = new URLSearchParams({ robloxId: char.robloxId || '', citizenId: char.citizenId || '' });

    fetch(`/api/police/config?${query}`, { headers: policeHeaders(char.citizenId) })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (r.ok) applyState(data);
        else if (data.message) showToast(data.message, 'error');
      })
      .catch(() => showToast('Police server unreachable', 'error'));

    // EventSource cannot send headers, so the character goes in the query.
    const sse = new EventSource(`/api/police/events?${query}`);

    sse.addEventListener('state', (e: MessageEvent) => {
      try {
        applyState(JSON.parse(e.data));
      } catch (err) {
        console.error('[PoliceHub SSE parse error]', err);
      }
    });

    sse.addEventListener('notify', (e: MessageEvent) => {
      try {
        const payload = JSON.parse(e.data);
        if (payload.message) showToast(payload.message, payload.tone || 'primary');
      } catch (err) {
        console.error('[PoliceHub notify error]', err);
      }
    });

    return () => {
      sse.close();
    };
  }, [isOpen, showToast, applyState]);

  // Keyboard shortcut handlers
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (isInputActive) return;

      if ((e.key.toLowerCase() === 'x' || isPanelKeybind(e) || e.key === 'Escape') && isOpen) {
        if (dialog) {
          setDialog(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isOpen, onClose, dialog]);

  // Drag handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragState.current = {
      startX: e.clientX,
      startY: e.clientY,
      posX: position.x,
      posY: position.y,
    };

    const handleMouseMove = (ev: MouseEvent) => {
      if (!dragState.current || !containerRef.current) return;
      const dx = ev.clientX - dragState.current.startX;
      const dy = ev.clientY - dragState.current.startY;
      const newX = Math.max(0, Math.min(window.innerWidth - 60, dragState.current.posX + dx));
      const newY = Math.max(0, Math.min(window.innerHeight - 60, dragState.current.posY + dy));
      containerRef.current.style.left = `${newX}px`;
      containerRef.current.style.top = `${newY}px`;
    };

    const handleMouseUp = (ev: MouseEvent) => {
      if (dragState.current) {
        const dx = ev.clientX - dragState.current.startX;
        const dy = ev.clientY - dragState.current.startY;
        setPosition({
          x: Math.max(0, Math.min(window.innerWidth - 60, dragState.current.posX + dx)),
          y: Math.max(0, Math.min(window.innerHeight - 60, dragState.current.posY + dy)),
        });
      }
      dragState.current = null;
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Option Action handlers
  const handleToggleDuty = () => {
    void apiCall('duty');
  };

  const handleCallsignClick = () => {
    const current = me?.callsign || '';
    setDialogValues({ callsign: current });
    setDialog({
      title: 'Change Callsign',
      fields: [{ key: 'callsign', label: 'Callsign', value: current }],
      submitLabel: 'Save',
      onSubmit: async (vals) => {
        const res = await apiCall('callsign', { callsign: vals.callsign });
        return res.ok;
      },
    });
  };

  const handleCommanderClick = () => {
    void apiCall('commander');
  };

  const handleDispatchClick = () => {
    void apiCall('dispatch');
  };

  const handleBreakClick = () => {
    if (me?.onBreak) {
      void apiCall('break', { end: true });
      return;
    }
    setDialogValues({ minutes: '5' });
    setDialog({
      title: 'Take a Break',
      fields: [
        {
          key: 'minutes',
          label: 'Duration (Minutes)',
          type: 'number',
          value: '5',
          min: 1,
          max: 120,
        },
      ],
      submitLabel: 'Start Break',
      onSubmit: async (vals) => {
        const res = await apiCall('break', { minutes: Number(vals.minutes) });
        return res.ok;
      },
    });
  };

  const handleProfileClick = () => {
    const currentCallsign = me?.callsign || '';
    const currentChannel = me?.channel || 'OFF';
    setDialogValues({ callsign: currentCallsign, channel: currentChannel });
    setDialog({
      title: 'Edit Officer Profile',
      fields: [
        { key: 'callsign', label: 'Callsign', value: currentCallsign },
        { key: 'channel', label: 'Radio Channel', value: currentChannel },
      ],
      submitLabel: 'Save Profile',
      onSubmit: async (vals) => {
        const res = await apiCall('profile', {
          callsign: vals.callsign,
          channel: vals.channel,
        });
        return res.ok;
      },
    });
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          ref={containerRef}
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ type: 'spring', damping: 24, stiffness: 320 }}
          data-interactive="true"
          className="fixed z-[7000] pointer-events-auto select-none flex flex-col"
          style={{
            left: `${position.x}px`,
            top: `${position.y}px`,
            width: `${widgetW}px`,
            height: `${widgetH}px`,
            background: 'transparent',
          }}
        >
          {/* Toast Notification */}
          <AnimatePresence>
            {toast && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className={`Police-Toast ${toast.tone === 'error' ? 'error' : ''}`}
              >
                {toast.message}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Dedicated Drag Pill Handle */}
          <div
            className="flex items-center justify-center w-full cursor-grab active:cursor-grabbing shrink-0 mb-1"
            style={{ height: '14px', background: 'transparent' }}
            onMouseDown={handleMouseDown}
            title="Drag NightPoliceHub"
          >
            <div
              style={{
                width: '44px',
                height: '4px',
                borderRadius: '2px',
                background: 'rgba(255,255,255,0.22)',
              }}
            />
          </div>

          {/* Native Police Hub Terminal Frame */}
          <div className="Police-Cointer">
            {/* Header */}
            <div className="Police-Header">
              <h5 className="Police-Header-Text">Police Department</h5>
              <button
                type="button"
                className={`Police-Header-Option ${showOptions ? 'Checked' : ''}`}
                onClick={() => setShowOptions(!showOptions)}
                title="Toggle Management Options"
              >
                <span className="Police-Header-Option-Text-Count">{officers.length}</span>
                <span className="Police-Header-Option-Hover-Icon">
                  <Settings className="w-3.5 h-3.5" />
                </span>
              </button>
            </div>

            {/* Content: Either Options Panel or Officer Roster */}
            {showOptions ? (
              <div className="Police-Options">
                <div
                  className="Police-Option"
                  onClick={handleToggleDuty}
                >
                  {me?.onDuty || me?.onBreak ? (
                    <LogOut className="w-4 h-4 text-rose-400" />
                  ) : (
                    <LogIn className="w-4 h-4 text-emerald-400" />
                  )}
                  <h4>{me?.onDuty || me?.onBreak ? 'Go Off Duty' : 'Toggle Duty'}</h4>
                </div>

                <div
                  className="Police-Option"
                  onClick={handleCallsignClick}
                >
                  <Edit3 className="w-4 h-4 text-sky-400" />
                  <h4>Change Callsign</h4>
                </div>

                <div
                  className="Police-Option"
                  onClick={handleCommanderClick}
                >
                  <Plane className="w-4 h-4 text-[#3d65e8]" />
                  <h4>{me?.commander ? 'Leave Commander' : 'Take Commander'}</h4>
                </div>

                <div
                  className="Police-Option"
                  onClick={handleDispatchClick}
                >
                  <Radio className="w-4 h-4 text-purple-400" />
                  <h4>{me?.dispatch ? 'Leave Dispatch' : 'Take Dispatch'}</h4>
                </div>

                <div
                  className="Police-Option"
                  onClick={handleBreakClick}
                >
                  <Clock className="w-4 h-4 text-amber-400" />
                  <h4>{me?.onBreak ? 'End Break' : 'Take a Break'}</h4>
                </div>

                <div
                  className="Police-Option"
                  onClick={handleProfileClick}
                >
                  <IdCard className="w-4 h-4 text-indigo-400" />
                  <h4>Edit Profile</h4>
                </div>
              </div>
            ) : (
              <div className="Police-Officers">
                {officers.length === 0 ? (
                  <div className="Police-Officer Empty">
                    <h5>No officers on duty</h5>
                  </div>
                ) : (
                  officers.map((officer) => {
                    const statusClass = officer.commander
                      ? 'Commander'
                      : officer.dispatch
                        ? 'Dispatch'
                        : officer.onBreak
                          ? 'Break'
                          : 'Duty';

                    return (
                      <div
                        key={officer.pid}
                        className={`Police-Officer ${statusClass} ${officer.self ? 'Self' : ''}`}
                      >
                        <div className="Police-Officer-Text">
                          <h5 className="Police-Officer-Callisign">{officer.callsign}</h5>
                          <div className="Police-Officer-Name_Grade">
                            <h5 className="Police-Officer-Name">{officer.name}</h5>
                            <h5 className="Police-Officer-Grade">{officer.grade}</h5>
                          </div>
                        </div>
                        <h5 className="Police-Officer-Radio">{officer.channel}</h5>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Modal Dialog */}
          <AnimatePresence>
            {dialog && (
              <div
                className="Dialog-Backdrop"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setDialog(null);
                }}
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  className="Dialog"
                >
                  <h4>{dialog.title}</h4>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const success = await dialog.onSubmit(dialogValues);
                      if (success) setDialog(null);
                    }}
                    className="flex flex-col gap-3"
                  >
                    {dialog.fields.map((f) => (
                      <label key={f.key}>
                        <span>{f.label}</span>
                        <input
                          type={f.type || 'text'}
                          min={f.min}
                          max={f.max}
                          value={dialogValues[f.key] ?? ''}
                          onChange={(ev) =>
                            setDialogValues((prev) => ({ ...prev, [f.key]: ev.target.value }))
                          }
                          autoFocus
                          required
                        />
                      </label>
                    ))}
                    <div className="Dialog-Actions">
                      <button type="button" onClick={() => setDialog(null)}>
                        Cancel
                      </button>
                      <button type="submit" className="Primary">
                        {dialog.submitLabel || 'Confirm'}
                      </button>
                    </div>
                  </form>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
