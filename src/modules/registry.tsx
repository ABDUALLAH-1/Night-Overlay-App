import type { ComponentType } from 'react';
import type { ModuleId } from './manifest';
import type { ModuleRendererProps } from './context';
import { InventoryModule } from './inventory';
import { PhoneModule } from './phone';
import { RadioModule } from './radio';
import { PoliceHubModule } from './policeHub';
import { MdtModule } from './mdt';
import { EmsHubModule } from './emsHub';
import { DotMdtModule } from './dotMdt';
import { CourtLaptopModule } from './courtLaptop';
import { DeathModule } from './death';
import { BadgeModule } from './badge';
import { AtmModule } from './atm';
import { VehicleShopModule } from './vehicleShop';
import { MapModule } from './map';
import { PauseMenuModule } from './pauseMenu';
import { SettingsModule } from './settings';
import { DevMenuModule } from './devMenu';
import { MapEditorModule } from './mapEditor';
import { AdminDashboardModule } from './adminDashboard';
import { BossMenuModule } from './bossMenu';

/**
 * Renderer per module id. A renderer always mounts and decides from
 * `ctx.isOpen(id)` what to show, exactly as App did before.
 */
export const MODULE_RENDERERS: Record<ModuleId, ComponentType<ModuleRendererProps>> = {
  inventory: InventoryModule,
  phone: PhoneModule,
  radio: RadioModule,
  policeHub: PoliceHubModule,
  mdt: MdtModule,
  emsHub: EmsHubModule,
  dotMdt: DotMdtModule,
  courtLaptop: CourtLaptopModule,
  death: DeathModule,
  badge: BadgeModule,
  atm: AtmModule,
  vehicleShop: VehicleShopModule,
  map: MapModule,
  pauseMenu: PauseMenuModule,
  settings: SettingsModule,
  adminDashboard: AdminDashboardModule,
  bossMenu: BossMenuModule,
  devMenu: DevMenuModule,
  mapEditor: MapEditorModule,
};
