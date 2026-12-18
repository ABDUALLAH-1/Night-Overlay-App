import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Keyboard,
  Lock,
  RotateCcw,
  Volume2,
  Mic,
  Radio,
  Smartphone,
  Backpack,
  MapPin,
  Shield,
  Laptop,
  Layers,
  Sliders,
  Info,
  User,
  Check,
  Languages,
  Monitor,
  LogOut,
  AlertTriangle,
  Copy,
} from 'lucide-react';
import type { DisplayConfig } from '@/overlayApi';
import {
  useSettingsStore,
  settingsStore,
  formatKeyDisplay,
  normalizeKey,
  isGlobalCapableKey,
  isRobloxReservedKey,
  GLOBAL_HOTKEY_ACTIONS,
  type KeybindAction,
  type KeybindItem,
} from '@/lib/settingsStore';
import { useRegisterWidgetRect } from '@/hooks/useRegisterWidgetRect';
import { sound } from '@/lib/soundManager';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { AvatarProfilePanel } from '@/components/avatar/AvatarProfilePanel';
import { useTranslation } from '@/i18n';
import type { CharacterData } from '@/types';
import type { Account } from '@/lib/authApi';

interface NightSettingsProps {
  isOpen: boolean;
  onClose: () => void;
  robloxSession?: { robloxId?: string; robloxUsername?: string };
  character?: CharacterData | null;
  account?: Account | null;
  onLogout?: () => void;
  onLogoutEverywhere?: () => void;
}

export function NightSettings({
  isOpen,
  onClose,
  robloxSession,
  character,
  account,
  onLogout,
  onLogoutEverywhere,
}: NightSettingsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { keybinds, preferences } = useSettingsStore();
  const { t, language, setLanguage } = useTranslation();

  const [recordingAction, setRecordingAction] = useState<KeybindAction | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [displayConfig, setDisplayConfig] = useState<DisplayConfig | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const api = window.nightosAPI;
    if (!api?.getDisplays) return;

    api.getDisplays().then((cfg) => setDisplayConfig(cfg)).catch(console.error);

    if (api.onDisplaysChanged) {
      const unsub = api.onDisplaysChanged((cfg) => setDisplayConfig(cfg));
      return unsub;
    }
  }, [isOpen]);

  const handleSelectDisplay = async (id: number | 'auto') => {
    sound.click();
    const api = window.nightosAPI;
    if (!api?.setDisplay) return;
    try {
      const updated = await api.setDisplay(id);
      setDisplayConfig(updated);
      toast.success(language === 'ar' ? 'تم تحديث الشاشة' : 'Display Updated', {
        description:
          id === 'auto'
            ? (language === 'ar' ? 'تم ضبط الاكتشاف التلقائي وفقاً لنافذة اللعبة' : 'Set to auto-detect game window')
            : (language === 'ar' ? `تم ربط الواجهة بالشاشة #${id}` : `Overlay locked to Display #${id}`),
      });
    } catch (err) {
      console.error('Failed to set display:', err);
    }
  };

  const handleCopyDiagnostics = async () => {
    sound.click();
    try {
      const diagnostics = await window.nightosAPI?.getDiagnostics?.();
      if (!diagnostics) throw new Error('unavailable');
      await navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
      toast.success('Diagnostics copied', {
        description: diagnostics.logDir ? `Logs: ${diagnostics.logDir}` : 'Paste them into your support request.',
      });
    } catch {
      toast.error('Diagnostics unavailable', {
        description: 'Diagnostics could not be read or copied. They are only available in the desktop app.',
      });
    }
  };

  useRegisterWidgetRect('settings', isOpen, containerRef);

  useEffect(() => {
    if (errorMessage) {
      const timer = setTimeout(() => setErrorMessage(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [errorMessage]);

  useEffect(() => {
    if (!isOpen) {
      setRecordingAction((cur) => (cur ? null : cur));
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (recordingAction) {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === 'Escape') {
          sound.click();
          setRecordingAction(null);
          return;
        }

        const res = settingsStore.setKeybind(recordingAction, e.key);
        if (!res.success) {
          setErrorMessage(res.message || 'Key cannot be assigned.');
          toast.error('Conflict', {
            description: res.message || 'Key cannot be assigned.',
          });
        } else {
          setErrorMessage(null);
          toast.success('Updated', {
            description: `Assigned to [${formatKeyDisplay(e.key)}].`,
          });
        }

        setRecordingAction(null);
        return;
      }

      if (e.key === 'Escape' || e.key.toLowerCase() === 'x') {
        const activeTag = document.activeElement?.tagName;
        const isInputActive =
          activeTag === 'INPUT' ||
          activeTag === 'TEXTAREA' ||
          (document.activeElement as HTMLElement)?.isContentEditable;
        if (!isInputActive) {
          e.preventDefault();
          sound.click();
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, recordingAction, onClose]);

  if (!isOpen) return null;

  const getActionIcon = (action: KeybindAction) => {
    switch (action) {
      case 'phone':
        return <Smartphone className="size-4 text-primary" />;
      case 'inventory':
        return <Backpack className="size-4 text-muted-foreground" />;
      case 'radio':
        return <Radio className="size-4 text-primary" />;
      case 'map':
        return <MapPin className="size-4 text-muted-foreground" />;
      case 'policeHub':
        return <Shield className="size-4 text-primary" />;
      case 'mdt':
        return <Laptop className="size-4 text-muted-foreground" />;
      case 'voicePtt':
        return <Mic className="size-4 text-primary" />;
      case 'radioPtt':
        return <Volume2 className="size-4 text-muted-foreground" />;
      case 'voiceRange':
        return <Layers className="size-4 text-primary" />;
      case 'atm':
        return <Lock className="size-4 text-amber-500" />;
      case 'vehicleShop':
        return <Lock className="size-4 text-amber-500" />;
      case 'closeActive':
        return <X className="size-4 text-muted-foreground" />;
      case 'settings':
        return <Keyboard className="size-4 text-primary" />;
    }
  };

  // setKeybind rejects duplicates, but older stored settings may still hold some.
  // The locked [E] interactions share their key on purpose.
  const labelsByKey = new Map<string, string[]>();
  for (const item of Object.values(keybinds)) {
    if (item.isLocked) continue;
    const key = normalizeKey(item.currentKey);
    labelsByKey.set(key, [...(labelsByKey.get(key) ?? []), item.label]);
  }
  const keyConflicts = [...labelsByKey].filter(([, labels]) => labels.length > 1);

  // setKeybind refuses these, but settings saved before may still use them.
  const robloxReservedBinds = Object.values(keybinds).filter(
    (item) => !item.isLocked && isRobloxReservedKey(item.currentKey)
  );

  const windowOnlyBinds = GLOBAL_HOTKEY_ACTIONS.map((id) => keybinds[id]).filter((item) =>
    !isGlobalCapableKey(item.currentKey)
  );

  const keybindCategories: { title: string; category: KeybindItem['category']; isLocked?: boolean }[] = [
    { title: 'General Roleplay', category: 'general' },
    { title: 'Voice & Radios', category: 'voice' },
    { title: 'Law Enforcement', category: 'police' },
    { title: 'World Interactions', category: 'world', isLocked: true },
  ];

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm flex items-center justify-center pointer-events-auto select-none font-sans p-4">
        <motion.div
          ref={containerRef}
          initial={{ opacity: 0, scale: 0.95, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 12 }}
          transition={{ type: 'spring', damping: 28, stiffness: 320 }}
          className="w-[840px] max-w-[96vw] max-h-[88vh] bg-card border border-border text-card-foreground rounded-2xl flex flex-col overflow-hidden shadow-2xl"
        >
          {/* Header */}
          <header className="h-14 flex-shrink-0 px-6 flex items-center justify-between border-b border-border bg-card">
            <div className="flex items-center gap-3">
              <div className="size-8 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shadow-sm">
                <Sliders className="size-4" />
              </div>
              <div>
                <h1 className="text-base font-semibold text-foreground">{t('settings.title')}</h1>
                <p className="text-xs text-muted-foreground">{t('settings.subtitle')}</p>
              </div>
            </div>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                sound.click();
                onClose();
              }}
              className="size-8 rounded-md text-muted-foreground hover:text-foreground"
              title="Close (Esc)"
            >
              <X className="size-4" />
            </Button>
          </header>

          {/* Error Message */}
          {errorMessage && (
            <div className="mx-6 mt-3 p-3 rounded-md bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2 flex-shrink-0">
              <span className="size-1.5 rounded-full bg-destructive" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Single Unified Page Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-6">
            {/* 0. LANGUAGE & LOCALIZATION SECTION */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                <Languages className="size-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">{t('settings.language')}</h2>
              </div>

              <Card className="bg-card border-border">
                <CardContent className="p-4 flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-semibold text-foreground">{t('settings.language')}</span>
                    <span className="text-[11px] text-muted-foreground">{t('settings.language_desc')}</span>
                  </div>

                  <div className="flex items-center gap-1.5 p-1 bg-muted/40 border border-border rounded-xl">
                    <button
                      type="button"
                      onClick={() => {
                        sound.click();
                        setLanguage('en');
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        language === 'en'
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      English (US)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        sound.click();
                        setLanguage('ar');
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        language === 'ar'
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {t('settings.lang_ar')}
                    </button>
                  </div>
                </CardContent>
              </Card>
            </section>

            {/* 1. DISPLAY & MONITORS SECTION */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                <Monitor className="size-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">{t('settings.display_section')}</h2>
              </div>

              <Card className="bg-card border-border">
                <CardContent className="p-4 flex flex-col gap-3">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-semibold text-foreground">{t('settings.display_section')}</span>
                    <span className="text-[11px] text-muted-foreground">{t('settings.display_desc')}</span>
                  </div>

                  <div className="grid grid-cols-1 gap-2 pt-1">
                    {/* Auto-Detect Mode */}
                    <div
                      onClick={() => handleSelectDisplay('auto')}
                      className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-3 ${
                        displayConfig?.currentDisplayId === 'auto'
                          ? 'bg-primary/10 border-primary shadow-sm'
                          : 'bg-muted/20 border-border hover:bg-muted/40'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`size-8 rounded-lg flex items-center justify-center ${
                            displayConfig?.currentDisplayId === 'auto'
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-secondary text-muted-foreground'
                          }`}
                        >
                          <Monitor className="size-4" />
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs font-semibold text-foreground flex items-center gap-2">
                            {t('settings.display_auto')}
                            <Badge variant="outline" className="text-[10px] text-primary border-primary/30 py-0 px-1.5">
                              Recommended
                            </Badge>
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {t('settings.display_auto_desc')}
                          </span>
                        </div>
                      </div>
                      {displayConfig?.currentDisplayId === 'auto' && (
                        <Check className="size-4 text-primary flex-shrink-0" />
                      )}
                    </div>

                    {/* Individual Displays */}
                    {displayConfig?.displays.map((disp) => {
                      const isSelected = displayConfig.currentDisplayId === disp.id;
                      const scalePercent = Math.round(disp.scaleFactor * 100);

                      return (
                        <div
                          key={disp.id}
                          onClick={() => handleSelectDisplay(disp.id)}
                          className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-primary/10 border-primary shadow-sm'
                              : 'bg-muted/20 border-border hover:bg-muted/40'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className={`size-8 rounded-lg flex items-center justify-center ${
                                isSelected
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-secondary text-muted-foreground'
                              }`}
                            >
                              <Monitor className="size-4" />
                            </div>
                            <div className="flex flex-col">
                              <span className="text-xs font-semibold text-foreground flex items-center gap-2">
                                {disp.name}
                                {disp.isPrimary && (
                                  <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                                    {t('settings.display_primary')}
                                  </Badge>
                                )}
                              </span>
                              <span className="text-[11px] text-muted-foreground font-mono">
                                {disp.bounds.width}×{disp.bounds.height} • {t('settings.display_scale')}: {scalePercent}% • (x: {disp.bounds.x}, y: {disp.bounds.y})
                              </span>
                            </div>
                          </div>
                          {isSelected && (
                            <Check className="size-4 text-primary flex-shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </section>

            {/* 2. AUDIO & SOUND SECTION */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                <Volume2 className="size-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">Audio & Voice</h2>
              </div>

              {/* Master Volume Card */}
              <Card className="bg-card border-border">
                <CardContent className="p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">Master Volume</span>
                    <span className="text-xs font-semibold text-primary">
                      {Math.round(preferences.masterVolume * 100)}%
                    </span>
                  </div>
                  <Slider
                    value={[preferences.masterVolume * 100]}
                    max={100}
                    step={5}
                    onValueChange={(val) => {
                      const next = val[0] / 100;
                      settingsStore.setPreferences({ masterVolume: next });
                    }}
                    className="cursor-pointer"
                  />
                </CardContent>
              </Card>

              {/* Audio Toggles Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {[
                  { label: 'UI Sounds', key: 'uiSounds' as const },
                  { label: 'Radio Squelch', key: 'radioCues' as const },
                  { label: 'Spatial Audio', key: 'spatialAudio' as const },
                  { label: 'Zone Alerts', key: 'zoneAlerts' as const },
                ].map(({ label, key }) => (
                  <Card key={key} className="bg-card border-border">
                    <CardContent className="p-3.5 flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-foreground">{label}</span>
                      <Switch
                        checked={(preferences as any)[key]}
                        onCheckedChange={(v) => {
                          sound.click();
                          settingsStore.setPreferences({ [key]: v });
                        }}
                      />
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>

            {/* 2. KEYBIND CONTROLS SECTION */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center gap-2 pb-1 border-b border-border/50">
                <Keyboard className="size-4 text-primary" />
                <h2 className="text-sm font-semibold text-foreground">Keybind Controls</h2>
              </div>

              {keyConflicts.map(([key, labels]) => (
                <div
                  key={key}
                  className="p-3 rounded-md bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2"
                >
                  <AlertTriangle className="size-3.5 flex-shrink-0" />
                  <span>
                    Key [{formatKeyDisplay(key)}] is assigned to {labels.join(', ')}. Rebind all but one so the
                    key does what you expect.
                  </span>
                </div>
              ))}

              {robloxReservedBinds.length > 0 && (
                <div className="p-3 rounded-md bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2">
                  <AlertTriangle className="size-3.5 flex-shrink-0" />
                  <span>
                    {robloxReservedBinds.map((item) => `${item.label} [${formatKeyDisplay(item.currentKey)}]`).join(', ')}{' '}
                    {robloxReservedBinds.length === 1 ? 'uses a key' : 'use keys'} Roblox also reacts to (F9 console, F11
                    fullscreen, F12). Rebind to another F-key.
                  </span>
                </div>
              )}

              {windowOnlyBinds.length > 0 && (
                <div className="p-3 rounded-md bg-muted/30 border border-border text-[11px] text-muted-foreground flex items-start gap-2">
                  <Info className="size-3.5 flex-shrink-0 mt-px" />
                  <span>
                    {windowOnlyBinds.map((item) => `${item.label} [${formatKeyDisplay(item.currentKey)}]`).join(', ')}{' '}
                    only work while NightOS is focused: only F-keys are global, so typing in Roblox chat cannot
                    trigger a system. Bind an F-key to use a system while Roblox is in front.
                  </span>
                </div>
              )}

              <div className="flex flex-col gap-3">
                {keybindCategories.map((group) => {
                  const items = Object.values(keybinds).filter(
                    (k) => k.category === group.category
                  );
                  if (items.length === 0) return null;

                  return (
                    <Card key={group.category} className="bg-card border-border">
                      <CardHeader className="py-2.5 px-4 flex flex-row items-center justify-between border-b border-border/50">
                        <CardTitle className="text-xs font-semibold uppercase tracking-wider text-foreground">
                          {group.title}
                        </CardTitle>
                        {group.isLocked && (
                          <Badge variant="warning" className="text-xs gap-1">
                            <Lock className="size-3" />
                            <span>[E] Fixed</span>
                          </Badge>
                        )}
                      </CardHeader>

                      <CardContent className="p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {items.map((item) => {
                          const isRecordingThis = recordingAction === item.id;

                          return (
                            <div
                              key={item.id}
                              className="bg-muted/30 hover:bg-muted/60 border border-border/70 rounded-lg p-2.5 flex items-center justify-between gap-3 transition-colors"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="size-8 rounded-md bg-secondary border border-border flex items-center justify-center flex-shrink-0">
                                  {getActionIcon(item.id)}
                                </div>
                                <div className="text-xs font-medium text-foreground truncate">
                                  {item.label}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                {item.isLocked ? (
                                  <Badge variant="secondary" className="text-xs gap-1">
                                    <Lock className="size-3 text-amber-400" />
                                    <span>[E]</span>
                                  </Badge>
                                ) : isRecordingThis ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setRecordingAction(null)}
                                    className="text-xs border-primary bg-primary/20 text-primary animate-pulse h-8 px-2.5"
                                  >
                                    Press Key...
                                  </Button>
                                ) : (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      sound.click();
                                      setErrorMessage(null);
                                      setRecordingAction(item.id);
                                    }}
                                    className="text-xs h-8 px-3 bg-card border-border text-foreground hover:border-primary hover:text-primary transition-colors"
                                  >
                                    {formatKeyDisplay(item.currentKey)}
                                  </Button>
                                )}

                                {!item.isLocked && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={() => {
                                      sound.click();
                                      settingsStore.resetKeybind(item.id);
                                    }}
                                    className="size-8 text-muted-foreground hover:text-foreground"
                                    title="Reset"
                                  >
                                    <RotateCcw className="size-3.5" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </section>

            {/* 3. ACCOUNT: Discord + Roblox, signed in together */}
            {account && (
              <section className="flex flex-col gap-2 pt-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <User className="size-3.5 text-primary" />
                  {t('auth.account')}
                </span>

                <Card className="bg-card border-border">
                  <CardContent className="p-3.5 flex flex-col gap-3 text-xs">
                    <p className="text-[11px] text-muted-foreground">{t('auth.account_desc')}</p>

                    <div className="flex items-center gap-3">
                      {account.picture ? (
                        <img src={account.picture} alt="" className="size-10 rounded-lg border border-border bg-background object-cover" />
                      ) : (
                        <div className="size-10 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-bold text-sm">
                          {account.username.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="flex min-w-0 flex-col">
                        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('auth.roblox_account')}</span>
                        <span className="truncate text-sm font-medium text-foreground">{account.displayName}</span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          @{account.username} · {account.robloxId}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 border-t border-border/50 pt-3">
                      <div className="size-10 rounded-lg bg-[#5865F2]/15 border border-[#5865F2]/30 flex items-center justify-center text-[#8b93ff] font-bold text-sm">
                        {account.discord.username.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex min-w-0 flex-col">
                        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('auth.discord_account')}</span>
                        <span className="truncate text-sm font-medium text-foreground">
                          {account.discord.globalName || account.discord.username}
                        </span>
                        <span className="truncate font-mono text-[11px] text-muted-foreground">@{account.discord.username}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-3">
                      {onLogout && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            sound.click();
                            onLogout();
                          }}
                          className="gap-2 text-xs"
                        >
                          <LogOut className="size-3.5" />
                          {t('auth.sign_out')}
                        </Button>
                      )}
                      {onLogoutEverywhere && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            sound.click();
                            if (window.confirm(t('auth.sign_out_everywhere_confirm'))) onLogoutEverywhere();
                          }}
                          className="gap-2 text-xs text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
                        >
                          <LogOut className="size-3.5" />
                          {t('auth.sign_out_everywhere')}
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </section>
            )}

            {/* 4. AVATAR IDENTITY LOCK */}
            <AvatarProfilePanel character={character} robloxSession={robloxSession} />

            {/* 5. SYSTEM INFO SECTION */}
            <section className="flex flex-col gap-2 pt-1">
              <Card className="bg-card border-border">
                <CardContent className="p-3.5 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <Info className="size-4 text-muted-foreground" />
                    <span className="text-foreground font-medium">NightOS</span>
                    <span className="text-muted-foreground">• Night Town RP</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleCopyDiagnostics}
                      className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
                    >
                      <Copy className="size-3.5" />
                      Copy diagnostics
                    </Button>
                    <Badge variant="outline" className="text-xs text-muted-foreground">
                      v1.0.0
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            </section>
          </div>

          {/* Footer */}
          <footer className="h-14 flex-shrink-0 bg-card border-t border-border px-6 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  sound.click();
                  settingsStore.resetKeybindsToDefaults();
                }}
                className="gap-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive border-destructive/30"
              >
                <RotateCcw className="size-3.5" />
                <span>{t('settings.reset_defaults')}</span>
              </Button>

            </div>

            <Button
              size="sm"
              onClick={() => {
                sound.click();
                onClose();
              }}
              className="text-xs font-semibold px-6 bg-primary hover:bg-primary/90 text-primary-foreground shadow-sm"
            >
              {t('common.save')} &amp; {t('common.close')}
            </Button>
          </footer>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
