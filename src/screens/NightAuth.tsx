import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  X,
} from 'lucide-react';
import { authApi, type DiscordUser, type RobloxIdentity } from '@/lib/authApi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { toast } from 'sonner';
import { useTranslation } from '@/i18n';

interface NightAuthProps {
  onAuthenticated: (identity: {
    robloxId: string;
    robloxUsername: string;
    robloxDisplayName?: string;
    discordUser?: DiscordUser;
  }) => void;
}

export function NightAuth({ onAuthenticated }: NightAuthProps) {
  const { language } = useTranslation();
  const [step, setStep] = useState<'discord' | 'roblox'>('discord');

  // Discord State
  const [discordUser, setDiscordUser] = useState<DiscordUser | null>(null);
  const [isDiscordBusy, setIsDiscordBusy] = useState(false);
  const [discordError, setDiscordError] = useState<string | null>(null);

  // Quick dev Discord input toggle
  const [devDiscordUsername, setDevDiscordUsername] = useState('AlexGamer');

  // Roblox State
  const [robloxUsername, setRobloxUsername] = useState('');
  const [resolvedRoblox, setResolvedRoblox] = useState<RobloxIdentity | null>(null);
  const [isRobloxBusy, setIsRobloxBusy] = useState(false);
  const [robloxError, setRobloxError] = useState<string | null>(null);

  // Device HWID
  const [deviceHwid, setDeviceHwid] = useState<string>('');

  useEffect(() => {
    if (window.nightosAPI?.auth?.getHwid) {
      window.nightosAPI.auth.getHwid().then((hwid) => setDeviceHwid(hwid)).catch(() => {});
    }
  }, []);

  // Listen for OAuth message callbacks from browser popup
  useEffect(() => {
    const handleAuthMessage = (e: MessageEvent) => {
      if (e.data?.type === 'DISCORD_AUTH_COMPLETE') {
        const dUser: DiscordUser = e.data.discordUser;
        const linkedRoblox: RobloxIdentity | null = e.data.linkedRoblox;

        setDiscordUser(dUser);
        setIsDiscordBusy(false);

        if (linkedRoblox?.robloxId) {
          // Returning player on a new device!
          toast.success(language === 'ar' ? 'مرحباً بك مجدداً!' : 'Welcome Back!', {
            description:
              language === 'ar'
                ? `تم التعرف على حسابك @${linkedRoblox.robloxUsername} وتوثيق جهازك بنجاح!`
                : `Recognized account @${linkedRoblox.robloxUsername}. Device authorized!`,
          });

          authApi.setStoredSession({
            verified: true,
            discordUser: dUser,
            robloxUser: linkedRoblox,
            deviceHwid,
          });

          setTimeout(() => {
            onAuthenticated({
              robloxId: linkedRoblox.robloxId,
              robloxUsername: linkedRoblox.robloxUsername,
              robloxDisplayName: linkedRoblox.robloxDisplayName,
              discordUser: dUser,
            });
          }, 600);
        } else {
          // New player -> go to step 2 (Roblox linking)
          setStep('roblox');
        }
      }
    };

    window.addEventListener('message', handleAuthMessage);
    return () => window.removeEventListener('message', handleAuthMessage);
  }, [deviceHwid, onAuthenticated, language]);

  // ─── Step 1: Discord Authentication ───
  const handleDiscordClick = async () => {
    setIsDiscordBusy(true);
    setDiscordError(null);

    try {
      const res = await authApi.startDiscord();
      if (res.configured && res.authUrl) {
        if (window.nightosAPI?.auth?.openExternal) {
          window.nightosAPI.auth.openExternal(res.authUrl);
        } else {
          window.open(res.authUrl, '_blank', 'width=500,height=700');
        }
      } else {
        // Dev fallback: auto dev login
        await handleDevDiscordLogin();
      }
    } catch (err: any) {
      setDiscordError(
        err?.message || (language === 'ar' ? 'تعذر بدء تسجيل الدخول عبر ديسكورد' : 'Failed to start Discord authentication')
      );
      setIsDiscordBusy(false);
    }
  };

  const handleDevDiscordLogin = async () => {
    setIsDiscordBusy(true);
    setDiscordError(null);
    try {
      const res = await authApi.devDiscordLogin(devDiscordUsername);
      setDiscordUser(res.discordUser);
      setIsDiscordBusy(false);

      if (res.linkedRoblox?.robloxId) {
        toast.success(language === 'ar' ? 'مرحباً بك مجدداً!' : 'Welcome Back!', {
          description:
            language === 'ar'
              ? `تم التعرف على حسابك @${res.linkedRoblox.robloxUsername} وتوثيق جهازك بنجاح!`
              : `Recognized account @${res.linkedRoblox.robloxUsername}. Device authorized!`,
        });

        authApi.setStoredSession({
          verified: true,
          discordUser: res.discordUser,
          robloxUser: res.linkedRoblox,
          deviceHwid,
        });

        setTimeout(() => {
          onAuthenticated({
            robloxId: res.linkedRoblox!.robloxId,
            robloxUsername: res.linkedRoblox!.robloxUsername,
            robloxDisplayName: res.linkedRoblox!.robloxDisplayName,
            discordUser: res.discordUser,
          });
        }, 600);
      } else {
        setStep('roblox');
      }
    } catch (err: any) {
      setDiscordError(err?.message || (language === 'ar' ? 'فشل التوثيق' : 'Authentication failed'));
      setIsDiscordBusy(false);
    }
  };

  // ─── Step 2: Roblox Authentication ───
  const handleVerifyRoblox = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!robloxUsername.trim()) {
      setRobloxError(language === 'ar' ? 'يرجى كتابة اسم مستخدم روبلوكس' : 'Please enter your Roblox username');
      return;
    }

    setIsRobloxBusy(true);
    setRobloxError(null);

    try {
      const res = await authApi.verifyRoblox(robloxUsername.trim(), discordUser!, deviceHwid);
      if (res.user) {
        setResolvedRoblox(res.user);
      } else if (res.error) {
        setRobloxError(res.error);
      }
    } catch (err: any) {
      setRobloxError(err?.message || (language === 'ar' ? 'تعذر التحقق من حساب روبلوكس' : 'Failed to verify Roblox account'));
    } finally {
      setIsRobloxBusy(false);
    }
  };

  const handleConfirmRoblox = () => {
    if (!resolvedRoblox) return;

    authApi.setStoredSession({
      verified: true,
      discordUser: discordUser!,
      robloxUser: resolvedRoblox,
      deviceHwid,
    });

    toast.success(language === 'ar' ? 'تم التوثيق بنجاح' : 'Verification Successful', {
      description:
        language === 'ar'
          ? `تم توثيق جهازك وربطه بـ @${resolvedRoblox.robloxUsername}`
          : `Device verified and linked to @${resolvedRoblox.robloxUsername}`,
    });

    onAuthenticated({
      robloxId: resolvedRoblox.robloxId,
      robloxUsername: resolvedRoblox.robloxUsername,
      robloxDisplayName: resolvedRoblox.robloxDisplayName,
      discordUser: discordUser!,
    });
  };

  return (
    <div className="fixed inset-0 w-full h-full min-h-screen z-[9995] flex flex-col items-center justify-center bg-background text-foreground font-sans select-none pointer-events-auto p-4 sm:p-6 overflow-y-auto">
      {/* Ambient background glows with base-nova primary token */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute -top-32 -left-32 size-[34rem] rounded-full bg-primary/10 blur-[140px]" />
        <div className="absolute -bottom-32 -right-32 size-[34rem] rounded-full bg-primary/10 blur-[150px]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,var(--primary),transparent_75%)] opacity-5" />
      </div>

      {/* Top Bar Quick Controls (Quit Window) */}
      <div className="fixed top-4 right-4 z-50 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (window.nightosAPI?.quit) {
              window.nightosAPI.quit();
            } else {
              window.close();
            }
          }}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 bg-[#0b0e14]/90 text-xs font-semibold text-zinc-400 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 transition-colors shadow-lg"
          title="Quit NightOS"
        >
          <X className="size-3.5" />
          <span>{language === 'ar' ? 'إغلاق البرنامج' : 'Quit'}</span>
        </button>
      </div>

      <div className="relative z-10 w-full max-w-lg my-auto flex flex-col items-center">
        {/* Brand Header */}
        <div className="flex flex-col items-center mb-6 text-center">
          <div className="size-12 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center font-black text-primary text-base shadow-sm mb-3">
            NT
          </div>
          <h1 className="text-xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <span>Night Town RP</span>
            <Badge variant="outline" className="text-[10px] font-mono border-border bg-card/60 text-muted-foreground">
              Identity Portal
            </Badge>
          </h1>
          <p className="text-xs text-muted-foreground mt-1 max-w-xs">
            {language === 'ar'
              ? 'بوابة تسجيل الدخول وتوثيق الهوية الرقمية لمواطني Night Town RP'
              : 'Official gateway and digital identity authorization for Night Town RP citizens'}
          </p>
        </div>

        {/* Multi-step Onboarding Card */}
        <Card className="w-full bg-card/95 backdrop-blur-2xl border-border rounded-2xl p-6 sm:p-7 shadow-2xl">
          {/* Progress Indicators */}
          <div className="flex items-center justify-between pb-5 mb-5 border-b border-border">
            <div className="flex items-center gap-3">
              <div
                className={`size-6 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                  discordUser
                    ? 'bg-emerald-500 text-white'
                    : step === 'discord'
                    ? 'bg-primary text-primary-foreground ring-4 ring-primary/20'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {discordUser ? <CheckCircle2 className="size-3.5" /> : '1'}
              </div>
              <span className={`text-xs font-semibold ${step === 'discord' ? 'text-foreground' : 'text-muted-foreground'}`}>
                Discord
              </span>
            </div>

            <div className="h-[1px] flex-1 mx-4 bg-border" />

            <div className="flex items-center gap-3">
              <div
                className={`size-6 rounded-full flex items-center justify-center text-xs font-bold transition-all ${
                  resolvedRoblox
                    ? 'bg-emerald-500 text-white'
                    : step === 'roblox'
                    ? 'bg-primary text-primary-foreground ring-4 ring-primary/20'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {resolvedRoblox ? <CheckCircle2 className="size-3.5" /> : '2'}
              </div>
              <span className={`text-xs font-semibold ${step === 'roblox' ? 'text-foreground' : 'text-muted-foreground'}`}>
                Roblox
              </span>
            </div>
          </div>

          <AnimatePresence mode="wait">
            {/* ─── STEP 1: DISCORD ─── */}
            {step === 'discord' && (
              <motion.div
                key="step-discord"
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 16 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col gap-4"
              >
                <div>
                  <h2 className="text-sm font-bold text-foreground">
                    {language === 'ar' ? 'الخطوة الأولى: تسجيل الدخول عبر Discord' : 'Step 1: Sign in with Discord'}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {language === 'ar'
                      ? 'يتم استخدام حساب الديسكورد للتحقق من رتبتك وصلاحياتك وتوثيق جهازك لحفظ أمان بياناتك.'
                      : 'Discord authenticates your citizen whitelist, active roles, and securely authorizes your gaming device.'}
                  </p>
                </div>

                {discordError && (
                  <div className="p-3 rounded-lg bg-destructive/15 border border-destructive/30 text-destructive text-xs flex items-center gap-2 font-mono">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{discordError}</span>
                  </div>
                )}

                {/* Primary Discord OAuth Button */}
                <Button
                  type="button"
                  size="lg"
                  disabled={isDiscordBusy}
                  onClick={handleDiscordClick}
                  className="w-full h-12 bg-[#5865F2] hover:bg-[#4752C4] text-white font-bold text-xs shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-3 cursor-pointer"
                >
                  {isDiscordBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <svg className="size-4 fill-current" viewBox="0 0 127.14 96.36">
                      <path d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53s5-12.74,11.43-12.74S54,46,53.86,53,48.81,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.74,11.44-12.74S96.23,46,96.12,53,91.08,65.69,84.69,65.69Z" />
                    </svg>
                  )}
                  <span>{language === 'ar' ? 'المتابعة عبر Discord' : 'Continue With Discord'}</span>
                </Button>

                {/* Instant Dev/Testing Login Option */}
                <div className="pt-2 border-t border-border flex flex-col gap-2">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                    <span>{language === 'ar' ? 'تسجيل دخول سريع للتجربة:' : 'Quick Developer Login:'}</span>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      type="text"
                      value={devDiscordUsername}
                      onChange={(e) => setDevDiscordUsername(e.target.value)}
                      placeholder="Discord Username"
                      className="h-9 text-xs bg-card border-border text-foreground"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDevDiscordLogin}
                      disabled={isDiscordBusy}
                      className="h-9 text-xs border-border text-muted-foreground hover:text-foreground shrink-0"
                    >
                      {language === 'ar' ? 'دخول تجريبي' : 'Fast Login'}
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ─── STEP 2: ROBLOX LINK ─── */}
            {step === 'roblox' && (
              <motion.div
                key="step-roblox"
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={{ duration: 0.2 }}
                className="flex flex-col gap-4"
              >
                {/* Discord Verified Badge */}
                {discordUser && (
                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-card border border-border">
                    <div className="flex items-center gap-2.5">
                      <Avatar className="size-7 rounded-lg">
                        <AvatarImage src={discordUser.avatarUrl} />
                        <AvatarFallback className="bg-[#5865F2] text-[10px] text-white font-bold">
                          {discordUser.username.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-foreground truncate">@{discordUser.username}</div>
                        <div className="text-[10px] font-mono text-emerald-400">✓ Discord Verified</div>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setStep('discord')}
                      className="h-6 text-[10px] text-muted-foreground hover:text-foreground px-2"
                    >
                      {language === 'ar' ? 'تغيير' : 'Change'}
                    </Button>
                  </div>
                )}

                <div>
                  <h2 className="text-sm font-bold text-foreground">
                    {language === 'ar' ? 'الخطوة الثانية: ربط حساب Roblox' : 'Step 2: Link Roblox Account'}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {language === 'ar'
                      ? 'اربط حساب روبلوكس الخاص بك لمزامنة هويتك ومظهرك داخل المدينة:'
                      : 'Connect your Roblox account to synchronize your in-game citizen identity and skin:'}
                  </p>
                </div>

                {robloxError && (
                  <div className="p-3 rounded-lg bg-destructive/15 border border-destructive/30 text-destructive text-xs flex items-center gap-2 font-mono">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{robloxError}</span>
                  </div>
                )}

                {/* Option B: (-13 / Quick Username verification) */}
                <form onSubmit={handleVerifyRoblox} className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-foreground">
                        {language === 'ar' ? 'اسم مستخدم روبلوكس (Roblox Username)' : 'Roblox Username'}
                      </label>
                      <Badge variant="outline" className="text-[9px] font-mono bg-emerald-500/10 text-emerald-400 border-emerald-500/25">
                        {language === 'ar' ? 'خيار -13 السريع' : 'Fast Verification'}
                      </Badge>
                    </div>
                    <div className="flex gap-2">
                      <Input
                        type="text"
                        value={robloxUsername}
                        onChange={(e) => {
                          setRobloxUsername(e.target.value);
                          if (robloxError) setRobloxError(null);
                        }}
                        placeholder="AlexGamer11233su"
                        className="h-10 text-xs bg-card border-border text-foreground placeholder:text-muted-foreground/60 focus-visible:border-primary"
                      />
                      <Button
                        type="submit"
                        disabled={isRobloxBusy}
                        className="h-10 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 shrink-0 px-4 active:scale-[0.98]"
                      >
                        {isRobloxBusy ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : language === 'ar' ? (
                          'فحص الحساب'
                        ) : (
                          'Verify Account'
                        )}
                      </Button>
                    </div>
                  </div>
                </form>

                {/* Resolved Account Card Preview */}
                {resolvedRoblox && (
                  <div className="p-3.5 rounded-xl bg-primary/10 border border-primary/30 flex items-center justify-between gap-3 shadow-md">
                    <div className="flex items-center gap-3">
                      <Avatar className="size-11 rounded-lg border border-primary/30 shrink-0 bg-background">
                        <AvatarImage src={resolvedRoblox.robloxThumbnail} />
                        <AvatarFallback className="bg-primary text-primary-foreground font-bold text-xs">
                          {resolvedRoblox.robloxUsername.slice(0, 2).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-foreground truncate">
                          {resolvedRoblox.robloxDisplayName || resolvedRoblox.robloxUsername}
                        </div>
                        <div className="text-[11px] font-mono text-muted-foreground">
                          @{resolvedRoblox.robloxUsername} • ID: {resolvedRoblox.robloxId}
                        </div>
                      </div>
                    </div>
                    <div className="size-6 rounded-full bg-emerald-400/20 text-emerald-400 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="size-4" />
                    </div>
                  </div>
                )}

                {/* Action Button */}
                {resolvedRoblox ? (
                  <Button
                    type="button"
                    size="lg"
                    onClick={handleConfirmRoblox}
                    className="w-full h-11 bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer mt-1"
                  >
                    <span>
                      {language === 'ar'
                        ? 'تأكيد والدخول لاختيار الشخصية'
                        : 'Confirm & Proceed to Characters'}
                    </span>
                    <ArrowRight className="size-3.5" />
                  </Button>
                ) : (
                  <div className="text-[10px] text-muted-foreground font-mono text-center pt-1">
                    {language === 'ar'
                      ? 'سيتم حفظ هذا الجهاز تلقائياً ولن تحتاج لإعادة التوثيق مرة أخرى.'
                      : 'This device will be remembered automatically for seamless future logins.'}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </Card>
      </div>
    </div>
  );
}
