import { NightMDT } from '@/components/systems/NightMDT';
import { dispatchPhoneNotification } from '@/components/systems/DynamicIslandNotification';
import { soundManager } from '@/lib/soundManager';
import type { ModuleRendererProps } from './context';

/** Mobile data terminal (vendored iframe app; unchanged). */
export function MdtModule({ ctx }: ModuleRendererProps) {
  const { appState, t, notify, game } = ctx;
  const { activeCharacter: character, refreshFines } = game;
  const mdtOpen = ctx.isOpen('mdt');
  const setMdtOpen = ctx.set('mdt');
  return (
    <>
      {appState === 'IN_GAME' && (
        <NightMDT
          isOpen={mdtOpen}
          onClose={() => setMdtOpen(false)}
          onMyCase={() => {
            setMdtOpen(false);
            ctx.set('courtLaptop')(true);
          }}
          onFineIssued={(fine) => {
            // The server already saved the fine; tell the officer, and refresh
            // the list when the fined citizen is one of this account's characters.
            soundManager.dispatchChime();
            notify({
              title: 'MDT • Citation Issued',
              description: `Citation #${fine.id.slice(-4)} issued${fine.citizenId ? ` to Citizen #${fine.citizenId}` : ''} for $${fine.amount.toLocaleString()}`,
              type: 'success',
            });
            if (fine.citizenId) {
              void refreshFines(fine.citizenId);
              if (character.citizenId === fine.citizenId) {
                dispatchPhoneNotification({
                  app: 'banking',
                  title: t('ui.mdt_module.new_citation_issued'),
                  subtitle: `${fine.reason} - $${fine.amount.toLocaleString()}`,
                });
              }
            }
          }}
        />
      )}
    </>
  );
}
