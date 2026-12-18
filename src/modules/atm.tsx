import { AnimatePresence } from 'framer-motion';
import { NightATM } from '@/components/systems/NightATM';
import { dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import type { ModuleRendererProps } from './context';

/** Banking ATM, opened only near an ATM. */
export function AtmModule({ ctx }: ModuleRendererProps) {
  const { t, notify, game } = ctx;
  const { activeCharacter: character, updatePin, withdrawMoney, depositMoney, transferMoney } = game;
  const atmOpen = ctx.isOpen('atm');
  const setAtmOpen = ctx.set('atm');
  return (
    <>
      <AnimatePresence>
        {atmOpen && (
          <NightATM
            key="atm-modal"
            balance={character?.bank ?? 0}
            cash={character?.cash ?? 0}
            characterName={character?.name ?? 'Citizen'}
            citizenId={character?.citizenId ?? '000'}
            iban={character?.iban}
            pin={character?.pin || '1234'}
            onClose={() => setAtmOpen(false)}
            onPinChange={(newPin) => {
              updatePin(newPin);
              notify({
                title: 'NightATM',
                description: t('ui.atm_module.card_pin_updated_successfully_new', { new_pin: newPin }),
                type: 'success',
              });
            }}
            onTransaction={async (type, amount, targetId) => {
              if (type === 'withdraw') {
                const res = await withdrawMoney(amount);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: t('ui.atm_module.withdrew_amount_successfully', { amount: amount.toLocaleString() }),
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: t('ui.atm_module.atm_cash_withdrawal'),
                    subtitle: t('ui.atm_module.withdrew_amount_from_atm_card', { amount: amount.toLocaleString() }),
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || t('ui.atm_module.withdrawal_failed'),
                    type: 'error',
                  });
                }
              } else if (type === 'deposit') {
                const res = await depositMoney(amount);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: t('ui.atm_module.deposited_amount_successfully', { amount: amount.toLocaleString() }),
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: t('ui.atm_module.atm_bank_deposit'),
                    subtitle: t('ui.atm_module.deposited_amount_to_your_bank', { amount: amount.toLocaleString() }),
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || t('ui.atm_module.deposit_failed'),
                    type: 'error',
                  });
                }
              } else if (type === 'transfer') {
                if (!targetId) {
                  notify({
                    title: 'NightATM',
                    description: t('ui.atm_module.please_enter_a_valid_recipient'),
                    type: 'error',
                  });
                  return;
                }
                const res = await transferMoney(amount, targetId);
                if (res.success) {
                  notify({
                    title: 'NightATM',
                    description: t('ui.atm_module.transferred_amount_to_citizen_target', { amount: amount.toLocaleString(), target_id: targetId }),
                    type: 'success',
                  });
                  dispatchPhoneNotification({
                    app: 'banking',
                    title: t('ui.atm_module.outgoing_atm_wire'),
                    subtitle: t('ui.atm_module.transferred_amount_to_account_target', { amount: amount.toLocaleString(), target_id: targetId }),
                  });
                } else {
                  notify({
                    title: 'NightATM',
                    description: res.error || t('ui.atm_module.wire_transfer_failed'),
                    type: 'error',
                  });
                }
              }
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
