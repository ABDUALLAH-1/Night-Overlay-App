import { useState, useEffect, useRef } from 'react';
import {
  Plus,
  Trash2,
  ArrowLeft,
  CreditCard,
  Sparkles,
  CheckCircle2,
  Lock,
  Wallet,
  Landmark,
} from 'lucide-react';
import type { CharacterData } from '@/types';
import { createEmptyAvatarDraft, type AvatarDraft } from '@/shared/avatar';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useTranslation } from '@/i18n';

interface NightCharactersProps {
  characters: CharacterData[];
  selectedCharIndex: number;
  onSelectCharacter: (index: number) => void;
  onDeleteCharacter: (index: number) => void;
  onFinish: (
    char: CharacterData,
    avatarSetup?: { draft: AvatarDraft; userId: string }
  ) => void | Promise<void>;
  onPlay: () => void;
  robloxSession?: { robloxId?: string; robloxUsername?: string };
}

/**
 * NightCharacters — Elite Tactical RP Character Selector
 * Designed to fit standard & scaled viewports without vertical clipping.
 * Features keyboard navigation (Enter, 1, 2, Esc), instant responsive feedback,
 * and high-end dark luxury tactical aesthetics.
 */
export function NightCharacters({
  characters,
  selectedCharIndex,
  onSelectCharacter,
  onDeleteCharacter,
  onFinish,
  onPlay,
  robloxSession,
}: NightCharactersProps) {
  const { t, language } = useTranslation();
  const [viewMode, setViewMode] = useState<'select' | 'create'>(
    characters.length === 0 ? 'create' : 'select'
  );

  const [targetSlot, setTargetSlot] = useState<'main' | 'secondary'>(
    characters.length === 0 ? 'main' : 'secondary'
  );

  const userManuallyEnteredCreate = useRef(false);

  // Responsive state switch when characters arrive from MongoDB Atlas or list empties
  useEffect(() => {
    if (characters.length === 0) {
      setViewMode((cur) => (cur !== 'create' ? 'create' : cur));
      setTargetSlot((cur) => (cur !== 'main' ? 'main' : cur));
    } else if (!userManuallyEnteredCreate.current) {
      setViewMode((cur) => (cur !== 'select' ? 'select' : cur));
    }
  }, [characters.length]);

  const activeChar = characters[selectedCharIndex] || characters[0];

  // ─── Form State (Step 1: Identity & Step 2: Skin Selection) ───
  const [createStep, setCreateStep] = useState<'identity' | 'appearance'>('identity');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [age, setAge] = useState<number>(24);
  const [gender, setGender] = useState<'male' | 'female'>('male');
  const [validationError, setValidationError] = useState<string | null>(null);

  // Appearance customization
  const [editExistingSkin, setEditExistingSkin] = useState(false);
  const [manualShirtId, setManualShirtId] = useState('');
  const [manualPantsId, setManualPantsId] = useState('');
  const [manualHairId, setManualHairId] = useState('');

  const mainCharIndex = characters.findIndex(
    (c) => c.personaType === 'main' || (!c.personaType && characters.indexOf(c) === 0)
  );
  const secondaryCharIndex = characters.findIndex(
    (c, idx) => c.personaType === 'secondary' || (idx > 0 && c.personaType !== 'main')
  );

  const mainChar = mainCharIndex !== -1 ? characters[mainCharIndex] : null;
  const secondaryChar = secondaryCharIndex !== -1 ? characters[secondaryCharIndex] : null;

  // ─── Keyboard Controls: Enter to play, 1/2 to switch, Esc to cancel create ───
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      const isInputActive =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      if (viewMode === 'create') {
        if (e.key === 'Escape' && characters.length > 0) {
          e.preventDefault();
          userManuallyEnteredCreate.current = false;
          setViewMode('select');
        }
        return;
      }

      if (isInputActive) return;

      if (e.key === 'Enter' && activeChar) {
        e.preventDefault();
        onPlay();
      } else if (e.key === '1' && mainCharIndex !== -1) {
        e.preventDefault();
        onSelectCharacter(mainCharIndex);
      } else if (e.key === '2' && secondaryCharIndex !== -1) {
        e.preventDefault();
        onSelectCharacter(secondaryCharIndex);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [viewMode, activeChar, mainCharIndex, secondaryCharIndex, characters.length, onPlay, onSelectCharacter]);

  const openCreateMode = (slot: 'main' | 'secondary') => {
    userManuallyEnteredCreate.current = true;
    setTargetSlot(slot);
    setFirstName('');
    setLastName('');
    setAge(24);
    setGender('male');
    setCreateStep('identity');
    setEditExistingSkin(false);
    setValidationError(null);
    setViewMode('create');
  };

  const handleProceedToAppearance = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const fName = firstName.trim();
    const lName = lastName.trim();

    if (!fName || fName.length < 2) {
      setValidationError(
        language === 'ar'
          ? 'الاسم الأول يجب أن يكون حرفين على الأقل.'
          : 'First name must be at least 2 characters.'
      );
      return;
    }
    if (!lName || lName.length < 2) {
      setValidationError(
        language === 'ar'
          ? 'اسم العائلة يجب أن يكون حرفين على الأقل.'
          : 'Last name must be at least 2 characters.'
      );
      return;
    }
    if (age < 16 || age > 90) {
      setValidationError(
        language === 'ar'
          ? 'العمر يجب أن يكون بين 16 و 90 عاماً.'
          : 'Age must be between 16 and 90 years.'
      );
      return;
    }

    setValidationError(null);
    setCreateStep('appearance');
  };

  const handleSpawn = (mode: 'existing' | 'manual') => {
    const fName = firstName.trim();
    const lName = lastName.trim();
    const fullName = `${fName} ${lName}`;

    const newCitizen: CharacterData = {
      name: fullName,
      citizenId: String(Math.floor(100 + Math.random() * 900)),
      personaType: targetSlot,
      dateOfBirth: `${2026 - age}-01-01`,
      gender,
      cash: 500,
      bank: 5000,
    };

    setValidationError(null);
    const robloxId = robloxSession?.robloxId || '2823312235';
    const draft = createEmptyAvatarDraft(robloxId, mode === 'existing' ? 'imported' : 'manual');

    // If manual IDs were provided, apply to draft
    if (mode === 'manual' || editExistingSkin) {
      if (manualShirtId.trim()) {
        draft.assets.push({
          assetId: manualShirtId.trim(),
          name: 'Shirt',
          assetTypeId: 11,
          assetTypeName: 'Shirt',
          category: 'Shirt',
          classification: 'locked',
          classificationSource: 'explicit',
          provenance: 'manual',
          source: 'manual',
          note: null,
        });
      }
      if (manualPantsId.trim()) {
        draft.assets.push({
          assetId: manualPantsId.trim(),
          name: 'Pants',
          assetTypeId: 12,
          assetTypeName: 'Pants',
          category: 'Pants',
          classification: 'locked',
          classificationSource: 'explicit',
          provenance: 'manual',
          source: 'manual',
          note: null,
        });
      }
      if (manualHairId.trim()) {
        draft.properties.HairAccessory.value = {
          kind: 'asset_list',
          assetIds: [manualHairId.trim()],
          names: {},
        };
        draft.properties.HairAccessory.status = 'available';
        draft.properties.HairAccessory.state = 'locked';
      }
    }

    void onFinish(newCitizen, {
      draft,
      userId: robloxId,
    });
  };

  const liveDraftName =
    firstName.trim() || lastName.trim()
      ? `${firstName.trim()} ${lastName.trim()}`.trim()
      : 'New Character';

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((part) => part[0])
      .filter(Boolean)
      .join('')
      .slice(0, 2)
      .toUpperCase();
  };

  return (
    <div className="fixed inset-0 w-full h-full min-h-screen z-[9990] flex flex-col bg-background text-foreground font-sans select-none pointer-events-auto overflow-y-auto overflow-x-hidden">
      {/* ─── Ambient Atmospheric Backdrop with base-nova Primary glow ─── */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute -top-32 -left-32 size-[34rem] rounded-full bg-primary/10 blur-[140px]" />
        <div className="absolute -bottom-32 -right-32 size-[34rem] rounded-full bg-primary/10 blur-[150px]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,var(--primary),transparent_75%)] opacity-5" />
      </div>

      {/* ─── Top Bar (Compact 48px) ─── */}
      <header className="relative z-10 flex items-center justify-between px-6 h-12 bg-card/80 backdrop-blur-md border-b border-border flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="size-7 rounded-md bg-primary/15 border border-primary/30 flex items-center justify-center font-black text-primary text-xs shadow-sm">
            NT
          </div>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-xs text-foreground tracking-wide">Night Town RP</span>
            <span className="text-[11px] text-muted-foreground font-mono">• Persona Selection</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Badge
            variant="outline"
            className="font-mono text-[11px] gap-1.5 py-0.5 px-2.5 bg-card border-border text-foreground"
          >
            <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>{characters.length} / 2 Personas</span>
          </Badge>
        </div>
      </header>

      {/* ─── Main Viewport Container (Zero Vertical Cutoff, Centered on Full Viewport) ─── */}
      <main className="relative z-10 flex-1 min-h-[calc(100vh-3rem)] w-full overflow-y-auto overflow-x-hidden p-4 sm:p-6 flex flex-col items-center justify-center">
        {/* VIEW A: SELECT PERSONA */}
        {viewMode === 'select' && (
          <div className="w-full max-w-4xl my-auto py-2 grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
            {/* Left Column: Persona Slots */}
            <div className="md:col-span-5 flex flex-col gap-3">
              <div>
                <h1 className="text-lg font-bold text-foreground tracking-tight flex items-center gap-2">
                  <span>Choose Persona</span>
                  <Sparkles className="size-3.5 text-primary" />
                </h1>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Select your active character to enter Liberty County.
                </p>
              </div>

              {/* Slot 1: Main */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground uppercase px-1">
                  <span className="text-primary font-semibold">Slot 1 — Main [1]</span>
                </div>

                {mainChar ? (
                  <div
                    onClick={() => onSelectCharacter(mainCharIndex)}
                    className={`group relative flex items-center justify-between p-3 cursor-pointer transition-all duration-150 rounded-xl border ${
                      selectedCharIndex === mainCharIndex
                        ? 'border-primary bg-primary/10 shadow-md ring-1 ring-primary/30'
                        : 'border-border bg-card hover:bg-accent/40 hover:border-border/80'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar className="size-10 rounded-lg border border-border flex-shrink-0">
                        <AvatarFallback
                          className={`font-semibold text-xs transition-colors ${
                            selectedCharIndex === mainCharIndex
                              ? 'bg-primary text-primary-foreground font-bold'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {getInitials(mainChar.name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-xs text-foreground truncate">
                            {mainChar.name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-primary/20 text-primary border border-primary/30 font-medium">
                            Main
                          </span>
                          {mainChar.inGame && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-mono font-medium flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              IN GAME
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono mt-0.5 flex items-center gap-1.5">
                          <span>#{mainChar.citizenId}</span>
                          <span className="text-muted-foreground/60">•</span>
                          <span className="text-emerald-400 font-medium">
                            ${((mainChar.cash ?? 500) + (mainChar.bank ?? 5000)).toLocaleString()}
                          </span>
                          {typeof mainChar.playtimeMinutes === 'number' && mainChar.playtimeMinutes > 0 && (
                            <>
                              <span className="text-muted-foreground/60">•</span>
                              <span className="text-muted-foreground">
                                {Math.floor(mainChar.playtimeMinutes / 60)}h {mainChar.playtimeMinutes % 60}m
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {selectedCharIndex === mainCharIndex ? (
                        <div className="size-4 rounded-full bg-primary flex items-center justify-center text-primary-foreground shadow-sm">
                          <div className="size-1.5 rounded-full bg-primary-foreground" />
                        </div>
                      ) : (
                        <div className="size-4 rounded-full border border-border" />
                      )}

                      {secondaryChar && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteCharacter(mainCharIndex);
                          }}
                          className="opacity-0 group-hover:opacity-100 size-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity"
                          title="Delete Persona"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openCreateMode('main')}
                    className="w-full h-16 flex items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card/40 hover:border-primary/50 hover:bg-primary/5 text-muted-foreground hover:text-foreground text-xs font-medium transition-all"
                  >
                    <Plus className="size-3.5 text-primary" />
                    <span>Create Main Persona</span>
                  </Button>
                )}
              </div>

              {/* Slot 2: Secondary */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground uppercase px-1">
                  <span className="text-muted-foreground font-semibold">Slot 2 — Secondary [2]</span>
                </div>

                {secondaryChar ? (
                  <div
                    onClick={() => onSelectCharacter(secondaryCharIndex)}
                    className={`group relative flex items-center justify-between p-3 cursor-pointer transition-all duration-150 rounded-xl border ${
                      selectedCharIndex === secondaryCharIndex
                        ? 'border-primary bg-primary/10 shadow-md ring-1 ring-primary/30'
                        : 'border-border bg-card hover:bg-accent/40 hover:border-border/80'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar className="size-10 rounded-lg border border-border flex-shrink-0">
                        <AvatarFallback
                          className={`font-semibold text-xs transition-colors ${
                            selectedCharIndex === secondaryCharIndex
                              ? 'bg-primary text-primary-foreground font-bold'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {getInitials(secondaryChar.name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-xs text-foreground truncate">
                            {secondaryChar.name}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-secondary text-secondary-foreground border border-border font-medium">
                            Alt
                          </span>
                          {secondaryChar.inGame && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-mono font-medium flex items-center gap-1">
                              <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              IN GAME
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono mt-0.5 flex items-center gap-1.5">
                          <span>#{secondaryChar.citizenId}</span>
                          <span className="text-muted-foreground/60">•</span>
                          <span className="text-emerald-400 font-medium">
                            ${((secondaryChar.cash ?? 500) + (secondaryChar.bank ?? 5000)).toLocaleString()}
                          </span>
                          {typeof secondaryChar.playtimeMinutes === 'number' && secondaryChar.playtimeMinutes > 0 && (
                            <>
                              <span className="text-muted-foreground/60">•</span>
                              <span className="text-muted-foreground">
                                {Math.floor(secondaryChar.playtimeMinutes / 60)}h {secondaryChar.playtimeMinutes % 60}m
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {selectedCharIndex === secondaryCharIndex ? (
                        <div className="size-4 rounded-full bg-primary flex items-center justify-center text-primary-foreground shadow-sm">
                          <div className="size-1.5 rounded-full bg-primary-foreground" />
                        </div>
                      ) : (
                        <div className="size-4 rounded-full border border-border" />
                      )}

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCharacter(secondaryCharIndex);
                        }}
                        className="opacity-0 group-hover:opacity-100 size-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity"
                        title="Delete Persona"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openCreateMode('secondary')}
                    className="w-full h-16 flex items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card/40 hover:border-primary/50 hover:bg-primary/5 text-muted-foreground hover:text-foreground text-xs font-medium transition-all"
                  >
                    <Plus className="size-3.5 text-primary" />
                    <span>Create Secondary Persona</span>
                  </Button>
                )}
              </div>

              {/* Roleplay Advisory Notice */}
              <div className="bg-card border border-border rounded-xl p-2.5 flex items-center gap-2.5 text-muted-foreground mt-1">
                <Lock className="size-3.5 text-amber-400 flex-shrink-0" />
                <p className="text-[11px] leading-tight text-muted-foreground">
                  Persona locked upon entering town until next session reconnect.
                </p>
              </div>
            </div>

            {/* Right Column: Persona Dossier */}
            <Card className="md:col-span-7 bg-card/95 backdrop-blur-xl border-border rounded-2xl p-5 flex flex-col justify-between shadow-xl">
              {activeChar ? (
                <div className="flex flex-col gap-4">
                  {/* Persona Identity Header */}
                  <div className="flex items-center justify-between pb-3 border-b border-border">
                    <div className="flex items-center gap-3">
                      <Avatar className="size-13 rounded-xl border border-border shadow-md">
                        <AvatarFallback className="bg-primary text-primary-foreground text-lg font-bold">
                          {getInitials(activeChar.name)}
                        </AvatarFallback>
                      </Avatar>
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-xl font-bold text-foreground tracking-tight">
                            {activeChar.name}
                          </h2>
                          <Badge
                            variant={activeChar.personaType === 'secondary' ? 'outline' : 'blue'}
                            className="text-[10px] px-2 py-0.2"
                          >
                            {activeChar.personaType === 'secondary' ? 'Secondary' : 'Primary'}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground font-mono mt-0.5 flex items-center gap-2">
                          <span>Citizen ID: #{activeChar.citizenId}</span>
                          <span className="text-muted-foreground/60">•</span>
                          <span className="text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="size-3" />
                            <span>Authorized</span>
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Unified Financial Telemetry Bar (Ultra-Compact) */}
                  <div className="bg-muted/30 border border-border rounded-xl p-3 flex items-center justify-around text-center">
                    <div className="flex flex-col items-center">
                      <span className="text-[10px] font-mono text-muted-foreground uppercase flex items-center gap-1">
                        <Wallet className="size-2.5 text-emerald-400" />
                        <span>Cash</span>
                      </span>
                      <span className="text-sm font-bold text-emerald-400 font-mono mt-0.5">
                        ${(activeChar.cash ?? 500).toLocaleString()}
                      </span>
                    </div>

                    <div className="w-px h-7 bg-border" />

                    <div className="flex flex-col items-center">
                      <span className="text-[10px] font-mono text-muted-foreground uppercase flex items-center gap-1">
                        <Landmark className="size-2.5 text-sky-400" />
                        <span>Bank</span>
                      </span>
                      <span className="text-sm font-bold text-sky-400 font-mono mt-0.5">
                        ${(activeChar.bank ?? 5000).toLocaleString()}
                      </span>
                    </div>

                    <div className="w-px h-7 bg-border" />

                    <div className="flex flex-col items-center">
                      <span className="text-[10px] font-mono text-muted-foreground uppercase flex items-center gap-1">
                        <CreditCard className="size-2.5 text-amber-400" />
                        <span>Total Assets</span>
                      </span>
                      <span className="text-sm font-bold text-foreground font-mono mt-0.5">
                        ${((activeChar.cash ?? 500) + (activeChar.bank ?? 5000)).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {/* Resident Profile Details */}
                  <div className="bg-muted/20 border border-border rounded-xl p-3.5 flex flex-col gap-2">
                    <div className="text-[11px] font-mono text-muted-foreground uppercase tracking-wider flex items-center justify-between font-semibold">
                      <span>Citizen Dossier</span>
                      <span className="text-emerald-400 font-normal lowercase text-[10px]">● verified</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="flex justify-between items-center bg-card p-2 rounded-lg border border-border/60">
                        <span className="text-muted-foreground">Citizen ID</span>
                        <span className="font-mono text-foreground font-bold">#{activeChar.citizenId}</span>
                      </div>
                      <div className="flex justify-between items-center bg-card p-2 rounded-lg border border-border/60">
                        <span className="text-muted-foreground">State Phone</span>
                        <span className="font-mono text-foreground font-medium">Equipped</span>
                      </div>
                    </div>
                  </div>

                  {/* Primary Enter Button */}
                  <div className="pt-2">
                    <Button
                      type="button"
                      size="lg"
                      onClick={onPlay}
                      className="w-full h-11 text-sm font-bold transition-all bg-primary hover:bg-primary/90 text-primary-foreground shadow-md flex items-center justify-center gap-2 group active:scale-[0.98]"
                    >
                      <span>Enter Night Town RP</span>
                      <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-primary-foreground/20 text-primary-foreground rounded group-hover:bg-primary-foreground/30 transition-colors">
                        ↵ Enter
                      </kbd>
                    </Button>
                    <div className="text-center mt-2 text-[10px] text-muted-foreground font-mono">
                      Press [Enter] to spawn • [1-2] to switch persona
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-12 text-center text-muted-foreground text-xs">
                  No persona selected. Click an empty slot to create one.
                </div>
              )}
            </Card>
          </div>
        )}

        {/* VIEW B: CREATE PERSONA */}
        {viewMode === 'create' && (
          <div className="w-full max-w-4xl my-auto py-4 grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
            <Card className="md:col-span-7 bg-card/95 backdrop-blur-xl border-border rounded-2xl p-6 shadow-xl flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <h1 className="text-base font-bold text-foreground tracking-tight">
                      {targetSlot === 'main' ? 'Create Main Persona' : 'Create Secondary Persona'}
                    </h1>
                    <Badge variant="outline" className="text-[10px] font-mono border-border bg-card text-primary">
                      {createStep === 'identity' ? '1/2 Identity' : '2/2 Skin'}
                    </Badge>
                  </div>
                  {characters.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        userManuallyEnteredCreate.current = false;
                        setViewMode('select');
                      }}
                      className="gap-1.5 text-xs text-muted-foreground hover:text-foreground h-7 px-2"
                    >
                      <ArrowLeft className="size-3" />
                      <span>Back [Esc]</span>
                    </Button>
                  )}
                </div>

                {validationError && (
                  <div className="mt-3 p-2.5 bg-destructive/15 border border-destructive/30 text-destructive text-xs rounded-lg font-mono flex items-center gap-2">
                    <span className="size-1.5 rounded-full bg-destructive" />
                    <span>{validationError}</span>
                  </div>
                )}

                {/* ─── PHASE 1: IDENTITY ─── */}
                {createStep === 'identity' && (
                  <form onSubmit={handleProceedToAppearance} className="flex flex-col gap-4 mt-4">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[11px] font-medium text-foreground">{t('characters.first_name')} *</label>
                        <Input
                          type="text"
                          value={firstName}
                          onChange={(e) => {
                            setFirstName(e.target.value);
                            if (validationError) setValidationError(null);
                          }}
                          placeholder={language === 'ar' ? 'مثال: John' : 'e.g. John'}
                          className="h-10 text-xs bg-card border-border text-foreground placeholder:text-muted-foreground/60 focus-visible:border-primary"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[11px] font-medium text-foreground">{t('characters.last_name')} *</label>
                        <Input
                          type="text"
                          value={lastName}
                          onChange={(e) => {
                            setLastName(e.target.value);
                            if (validationError) setValidationError(null);
                          }}
                          placeholder={language === 'ar' ? 'مثال: Doe' : 'e.g. Doe'}
                          className="h-10 text-xs bg-card border-border text-foreground placeholder:text-muted-foreground/60 focus-visible:border-primary"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[11px] font-medium text-foreground">
                          {language === 'ar' ? 'العمر (سنوات) *' : 'Age (Years) *'}
                        </label>
                        <Input
                          type="number"
                          min={16}
                          max={90}
                          value={age}
                          onChange={(e) => {
                            setAge(Number(e.target.value) || 24);
                            if (validationError) setValidationError(null);
                          }}
                          className="h-10 text-xs bg-card border-border text-foreground font-mono"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[11px] font-medium text-foreground">{t('characters.gender')} *</label>
                        <div className="grid grid-cols-2 gap-2 h-10">
                          <button
                            type="button"
                            onClick={() => setGender('male')}
                            className={`rounded-md text-xs font-semibold border transition-all ${
                              gender === 'male'
                                ? 'bg-primary/20 border-primary text-primary font-bold'
                                : 'bg-card border-border text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {t('characters.male')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setGender('female')}
                            className={`rounded-md text-xs font-semibold border transition-all ${
                              gender === 'female'
                                ? 'bg-primary/20 border-primary text-primary font-bold'
                                : 'bg-card border-border text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {t('characters.female')}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border bg-muted/20 p-3 flex flex-col gap-1 text-[11px] text-muted-foreground">
                      <div className="flex items-center gap-2 font-semibold text-foreground">
                        <Sparkles className="size-3 text-primary" />
                        <span>{language === 'ar' ? 'معلومات الهوية المدنية' : 'Civilian Identity Verification'}</span>
                      </div>
                      <p>
                        {language === 'ar'
                          ? 'يتم إصدار رقم هوية وبطاقة صراف آلي وحساب بنكي فوري عند تأكيد الشخصية.'
                          : 'A citizen ID, bank account, and debit card are issued automatically upon confirmation.'}
                      </p>
                    </div>

                    <div className="pt-2">
                      <Button
                        type="submit"
                        size="default"
                        className="w-full h-11 text-xs font-bold bg-primary hover:bg-primary/90 text-primary-foreground shadow-md transition-all cursor-pointer active:scale-[0.98]"
                      >
                        <span>{language === 'ar' ? 'التالي: اختيار السكن والمظهر' : 'Next: Select Appearance & Outfit'}</span>
                        <ArrowLeft className="size-3.5 rotate-180" />
                      </Button>
                    </div>
                  </form>
                )}

                {/* ─── PHASE 2: SKIN & APPEARANCE ─── */}
                {createStep === 'appearance' && (
                  <div className="flex flex-col gap-4 mt-4">
                    {/* Back to Step 1 Button */}
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setCreateStep('identity')}
                        className="text-[11px] text-muted-foreground hover:text-foreground flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <ArrowLeft className="size-3" />
                        <span>{language === 'ar' ? 'تعديل الاسم والمعلومات' : 'Edit Identity Info'}</span>
                      </button>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        {firstName} {lastName} ({age} {language === 'ar' ? 'سنة' : 'yrs'})
                      </span>
                    </div>

                    {/* CHOICE 1 (THE HERO CARD - BIG, GLOWING, RECOMMENDED) */}
                    <div className="relative rounded-2xl border-2 border-primary bg-primary/10 p-4 shadow-lg flex flex-col gap-3 transition-all">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Sparkles className="size-4 text-primary" />
                          <span className="text-sm font-bold text-foreground tracking-wide">
                            {language === 'ar' ? 'استخدام سكن روبلوكس الحالي' : 'Use My Existing Roblox Skin'}
                          </span>
                        </div>
                        <Badge className="bg-primary text-primary-foreground font-bold text-[9px] hover:bg-primary">
                          🌟 {language === 'ar' ? 'موصى به' : 'RECOMMENDED'}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-3 bg-card p-2.5 rounded-xl border border-primary/20">
                        <div className="size-14 rounded-lg bg-background border border-primary/30 overflow-hidden flex items-center justify-center shrink-0">
                          <img
                            src={`https://thumbnails.roproxy.com/v1/users/avatar?userIds=${robloxSession?.robloxId || '2823312235'}&size=352x352&format=Png`}
                            alt="Roblox Avatar"
                            className="size-full object-contain"
                            onError={(e) => {
                              (e.target as HTMLElement).style.display = 'none';
                            }}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-foreground">
                            {language === 'ar' ? 'سكن حسابك في روبلوكس' : 'Current Roblox Avatar Skin'}
                          </div>
                          <div className="text-[11px] font-mono text-primary mt-0.5 truncate">
                            @{robloxSession?.robloxUsername || 'AlexGamer11233su'}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            {language === 'ar'
                              ? 'سحب فوري للملابس والإكسسوارات المعتمدة بحسابك'
                              : 'Instantly imports approved outfit assets from your Roblox account'}
                          </div>
                        </div>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditExistingSkin(!editExistingSkin)}
                          className="h-7 text-[10px] text-muted-foreground hover:text-foreground border border-border shrink-0"
                        >
                          {editExistingSkin
                            ? (language === 'ar' ? 'إخفاء التعديل' : 'Hide IDs')
                            : (language === 'ar' ? 'تعديل IDs' : 'Edit IDs')}
                        </Button>
                      </div>

                      {/* Optional IDs Override if player clicked edit */}
                      {editExistingSkin && (
                        <div className="p-3 bg-card rounded-xl border border-border grid grid-cols-2 gap-2 text-[10px]">
                          <div className="flex flex-col gap-1">
                            <label className="text-muted-foreground">Shirt ID</label>
                            <Input
                              type="text"
                              value={manualShirtId}
                              onChange={(e) => setManualShirtId(e.target.value)}
                              placeholder="Default"
                              className="h-8 text-[11px] bg-card border-border text-foreground"
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <label className="text-muted-foreground">Pants ID</label>
                            <Input
                              type="text"
                              value={manualPantsId}
                              onChange={(e) => setManualPantsId(e.target.value)}
                              placeholder="Default"
                              className="h-8 text-[11px] bg-card border-border text-foreground"
                            />
                          </div>
                        </div>
                      )}

                      {/* Primary Giant Action Button */}
                      <Button
                        type="button"
                        size="lg"
                        onClick={() => handleSpawn('existing')}
                        className="w-full h-12 bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer mt-1"
                      >
                        <Sparkles className="size-4" />
                        <span>
                          {language === 'ar'
                            ? 'تأكيد وبدء اللعب بسكن روبلوكس'
                            : 'Confirm & Spawn With My Roblox Skin'}
                        </span>
                      </Button>
                    </div>

                    {/* CHOICE 2 (SECONDARY SMALLER CARD - MANUAL SETUP) */}
                    <div className="rounded-xl border border-border bg-card p-3.5 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-foreground">
                          {language === 'ar'
                            ? 'تخصيص يدوي للملابس (Custom IDs)'
                            : 'Manually Configure Outfit (Custom IDs)'}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-mono">
                          {language === 'ar' ? 'خيار بديل' : 'Alternative'}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          type="text"
                          value={manualShirtId}
                          onChange={(e) => setManualShirtId(e.target.value)}
                          placeholder="Shirt ID"
                          className="h-8 text-[11px] bg-card border-border text-foreground"
                        />
                        <Input
                          type="text"
                          value={manualPantsId}
                          onChange={(e) => setManualPantsId(e.target.value)}
                          placeholder="Pants ID"
                          className="h-8 text-[11px] bg-card border-border text-foreground"
                        />
                        <Input
                          type="text"
                          value={manualHairId}
                          onChange={(e) => setManualHairId(e.target.value)}
                          placeholder="Hair ID"
                          className="h-8 text-[11px] bg-card border-border text-foreground"
                        />
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleSpawn('manual')}
                        className="w-full h-8 text-[11px] font-semibold border-border text-foreground hover:bg-muted active:scale-[0.98]"
                      >
                        {language === 'ar'
                          ? 'تأكيد وبدء اللعب بالملابس المخصصة'
                          : 'Confirm & Spawn With Custom Outfit'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </Card>

            {/* Preview Card */}
            <Card className="md:col-span-5 bg-card/95 backdrop-blur-xl border-border rounded-2xl p-6 shadow-xl flex flex-col justify-between">
              <div className="flex flex-col gap-3.5">
                <div className="text-[11px] font-mono text-muted-foreground uppercase tracking-wider font-semibold">
                  Live Preview
                </div>

                <div className="flex items-center gap-3 p-3 bg-muted/20 border border-border rounded-xl">
                  <div className="size-12 rounded-lg bg-background border border-border overflow-hidden flex items-center justify-center shrink-0">
                    <img
                      src={`https://thumbnails.roproxy.com/v1/users/avatar?userIds=${robloxSession?.robloxId || '2823312235'}&size=352x352&format=Png`}
                      alt="Avatar"
                      className="size-full object-contain"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-foreground truncate">{liveDraftName}</div>
                    <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                      {gender === 'male' ? t('characters.male') : t('characters.female')} • {age} {language === 'ar' ? 'سنة' : 'yrs'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="bg-muted/30 border border-border rounded-lg p-2.5">
                    <span className="text-[10px] font-mono text-muted-foreground block">Starting Cash</span>
                    <span className="text-xs font-bold text-emerald-400 font-mono mt-0.5 block">
                      $500
                    </span>
                  </div>
                  <div className="bg-muted/30 border border-border rounded-lg p-2.5">
                    <span className="text-[10px] font-mono text-muted-foreground block">Starting Bank</span>
                    <span className="text-xs font-bold text-sky-400 font-mono mt-0.5 block">
                      $5,000
                    </span>
                  </div>
                </div>

                <div className="bg-muted/20 border border-border rounded-xl p-3 flex flex-col gap-2">
                  <span className="text-[10px] font-mono text-muted-foreground uppercase font-semibold">
                    Persona Details
                  </span>
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-muted-foreground">Citizen Status</span>
                    <span className="text-emerald-400 font-semibold font-mono flex items-center gap-1">
                      <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      Active Citizen
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-muted-foreground">Jurisdiction</span>
                    <span className="text-foreground font-medium">Night Town • Los Santos</span>
                  </div>
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-muted-foreground">Linked Account</span>
                    <span className="text-primary font-mono truncate max-w-[150px]">
                      @{robloxSession?.robloxUsername || 'Verified'}
                    </span>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}
