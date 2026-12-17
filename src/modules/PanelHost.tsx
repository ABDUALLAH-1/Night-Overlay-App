import { MODULE_MANIFEST } from './manifest';
import { MODULE_RENDERERS } from './registry';
import { ModuleErrorBoundary } from './ModuleErrorBoundary';
import type { ModuleContext } from './context';

/** Renders every registered module, each inside its own error boundary. */
export function PanelHost({ ctx, late = false }: { ctx: ModuleContext; late?: boolean }) {
  return (
    <>
      {MODULE_MANIFEST.map((module) => {
        if (Boolean((module as { late?: boolean }).late) !== late) return null;
        const Renderer = MODULE_RENDERERS[module.id];
        if (!Renderer) return null;
        return (
          <ModuleErrorBoundary
            key={module.id}
            moduleId={module.id}
            title={ctx.t(module.title)}
            failedText={ctx.t('modules.failed')}
            closeText={ctx.t('common.close')}
            resetKey={ctx.isOpen(module.id)}
            onClose={() => ctx.set(module.id)(false)}
          >
            <Renderer ctx={ctx} />
          </ModuleErrorBoundary>
        );
      })}
    </>
  );
}
