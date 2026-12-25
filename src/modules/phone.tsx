import { EmergencyChoice, type EmergencyService } from '@/components/systems/EmergencyChoice';
import { NightPhone } from '@/components/systems/NightPhone';
import { watchAlerts, watchReminders, watchRequests } from '@/lib/phoneApps';
import { dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import { soundManager } from '@/lib/soundManager';
import { permissionStore } from '@/lib/permissions';
import { activePhone, heldPhones, phoneDeviceId } from '@/lib/activePhone';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { IncomingCallBanner } from '@/components/systems/IncomingCallBanner';
import { callCenter } from '@/lib/phoneCall';
import { NEW_MESSAGE_EVENT, watchInbox } from '@/lib/phoneMessages';
import type { TranslationKey } from '@/i18n';
import type { ModuleRendererProps } from './context';

/** Why the server would not dial, where the phone app has no words for it. */
const CALL_REFUSALS: Record<string, TranslationKey> = {
  jailed: 'ui.incoming_call.jailed',
  passcode_required: 'ui.incoming_call.locked',
};

/** Night Phone (vendored iframe app; unchanged). */
export function PhoneModule({ ctx }: ModuleRendererProps) {
  const { appState, t, notify, game } = ctx;
  const { activeCharacter: character, withdrawMoney, depositMoney, transferMoney, payFine } = game;
  const phoneOpen = ctx.isOpen('phone');
  const setPhoneOpen = ctx.set('phone');
  // Set while a dialled 911 waits for "police or ambulance".
  const [emergency, setEmergency] = useState<((service: EmergencyService) => void) | null>(null);
  // Given away or taken: the phone closes with the item.
  const lost = phoneOpen && heldPhones(character).length === 0;
  useEffect(() => {
    if (lost) setPhoneOpen(false);
  }, [lost, setPhoneOpen]);
  // Calls reach a living character who holds a phone, open or not.
  const citizenId = String(character.citizenId || '');
  const reachable = appState === 'IN_GAME' && Boolean(citizenId) && !ctx.isOpen('death') && heldPhones(character).length > 0;
  useEffect(() => {
    if (reachable) return callCenter.watch(citizenId);
  }, [reachable, citizenId]);
  // New messages on the phone in use, announced even while it is closed.
  const deviceId = phoneDeviceId(activePhone(character));
  useEffect(() => {
    if (!reachable) return;
    return watchInbox(citizenId, deviceId, (from, text) => {
      dispatchPhoneNotification({ app: 'messages', title: from, subtitle: text });
      window.dispatchEvent(new CustomEvent(NEW_MESSAGE_EVENT));
    });
  }, [reachable, citizenId, deviceId]);
  // Calendar reminders and city alerts, also while the phone is closed.
  useEffect(() => {
    if (!reachable) return;
    const stopReminders = watchReminders(citizenId, deviceId, (title, startsAt) => {
      const time = new Date(startsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      dispatchPhoneNotification({ app: 'general', title, subtitle: time });
    });
    const stopAlerts = watchAlerts(citizenId, deviceId, (title, text) =>
      dispatchPhoneNotification({ app: 'citywarn', title, subtitle: text })
    );
    const stopRequests = watchRequests(citizenId, deviceId, () =>
      dispatchPhoneNotification({ app: 'general', title: 'Companies', subtitle: t('ui.companies.new_request') })
    );
    return () => {
      stopRequests();
      stopReminders();
      stopAlerts();
    };
  }, [reachable, citizenId, deviceId, t]);
  const call = useSyncExternalStore(callCenter.subscribe, callCenter.current);
  const [appRings, setAppRings] = useState(false);
  const ringing = call?.direction === 'in' && call.status === 'ringing' ? call : null;
  useEffect(() => {
    callCenter.onAudioError = () => notify({ title: 'Night Phone', description: t('ui.incoming_call.no_audio'), type: 'error' });
  }, [notify, t]);
  const rang = useRef<string | null>(null);
  useEffect(() => {
    if (ringing) rang.current = ringing.id;
    else if (call?.status === 'missed' && rang.current === call.id) {
      rang.current = null;
      dispatchPhoneNotification({ app: 'calls', title: t('ui.incoming_call.missed'), subtitle: call.number });
    }
  }, [ringing, call, t]);
  // Jail and the like: the role's deny, said out loud.
  const blocked = (key: string) => {
    if (!permissionStore.denies(key)) return false;
    notify({ title: 'Night Phone', description: t('ui.phone_module.blocked_by_role'), type: 'error' });
    return true;
  };
  return (
    <>
      {/* With the phone open, its own call screen answers. */}
      <IncomingCallBanner
        call={phoneOpen ? null : ringing}
        silent={appRings}
        onAnswer={(id) => {
          void callCenter.act('answer', id);
          setPhoneOpen(true);
        }}
        onDecline={(id) => void callCenter.act('decline', id)}
      />
      {appState === 'IN_GAME' && emergency && (
        <EmergencyChoice
          onCancel={() => setEmergency(null)}
          onPick={(service) => {
            emergency(service);
            setEmergency(null);
          }}
        />
      )}
      {appState === 'IN_GAME' && (
        <NightPhone
          isOpen={phoneOpen}
          onClose={() => setPhoneOpen(false)}
          character={character}
          canCall={() => !blocked('phone.call')}
          onCallRefused={(error) => {
            if (Object.hasOwn(CALL_REFUSALS, error))
              notify({ title: 'Night Phone', description: t(CALL_REFUSALS[error]), type: 'error' });
          }}
          onRinger={setAppRings}
          onEmergency={(error) => {
            const description = t(
              !error
                ? 'ui.incoming_call.emergency_sent'
                : error === 'too_many_calls'
                  ? 'ui.incoming_call.emergency_wait'
                  : error === 'jailed'
                    ? 'ui.incoming_call.jailed'
                    : 'ui.incoming_call.emergency_failed'
            );
            notify({ title: '911', description, type: error ? 'error' : 'success' });
          }}
          onPickEmergency={(send) => setEmergency(() => send)}
          onTransaction={async (type, amount, target) => {
            if (type === 'withdraw') {
              const res = await withdrawMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: t('ui.phone_module.withdrew_amount_from_bank', { amount: amount.toLocaleString() }),
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.phone_module.cash_withdrawal'),
                  subtitle: t('ui.phone_module.withdrew_amount_from_account', { amount: amount.toLocaleString() }),
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || t('ui.phone_module.withdrawal_failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'deposit') {
              const res = await depositMoney(amount);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: t('ui.phone_module.deposited_amount_to_bank', { amount: amount.toLocaleString() }),
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.phone_module.bank_deposit'),
                  subtitle: t('ui.phone_module.deposited_amount_to_bank_account', { amount: amount.toLocaleString() }),
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || t('ui.phone_module.deposit_failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            } else if (type === 'transfer' && target) {
              const res = await transferMoney(amount, target);
              if (res.success) {
                notify({
                  title: 'Night Phone Pay',
                  description: t('ui.phone_module.transferred_amount_to_citizen_target', { amount: amount.toLocaleString(), target }),
                  type: 'success',
                });
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.phone_module.outgoing_wire_transfer'),
                  subtitle: t('ui.phone_module.transferred_amount_to_citizen_target', { amount: amount.toLocaleString(), target }),
                });
                return { success: true };
              } else {
                notify({
                  title: 'Night Phone Pay',
                  description: res.error || t('ui.phone_module.transfer_failed'),
                  type: 'error',
                });
                return { success: false, error: res.error };
              }
            }
            return { success: false, error: 'unknown_type' };
          }}
          onPayFine={async (fineId) => {
            const res = await payFine(fineId);
            if (res.success && res.fine) {
              soundManager.cash();
              notify({
                title: t('ui.phone_module.citation_paid'),
                description: t('ui.phone_module.successfully_paid_citation_reason_for', { reason: res.fine.reason, amount: res.fine.amount.toLocaleString() }),
                type: 'success',
              });
              dispatchPhoneNotification({
                app: 'banking',
                title: t('ui.phone_module.invoice_paid'),
                subtitle: t('ui.phone_module.deducted_amount_for_citation_payment', { amount: res.fine.amount.toLocaleString() }),
              });
              return { success: true };
            } else {
              notify({
                title: t('ui.phone_module.payment_failed'),
                description: res.error || t('ui.phone_module.could_not_pay_citation'),
                type: 'error',
              });
              return { success: false, error: res.error };
            }
          }}
        />
      )}
    </>
  );
}
