import type { ComponentType } from 'react';
import type { ModuleId } from './manifest';
import type { ModuleRendererProps } from './context';
import { InventoryModule } from './inventory';
import { PhoneModule } from './phone';
import { RadioModule } from './radio';
import { PoliceHubModule } from './policeHub';
import { MdtModule } from './mdt';

/**
 * Renderer per module id. A renderer always mounts and decides from
 * `ctx.isOpen(id)` what to show, exactly as App did before.
 */
export const MODULE_RENDERERS: Partial<Record<ModuleId, ComponentType<ModuleRendererProps>>> = {
  inventory: InventoryModule,
  phone: PhoneModule,
  radio: RadioModule,
  policeHub: PoliceHubModule,
  mdt: MdtModule,
};
