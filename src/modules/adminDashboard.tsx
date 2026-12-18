import { lazy, Suspense } from 'react';
import type { ModuleRendererProps } from './context';

// Staff only and rarely opened: loaded on demand.
const OwnerDashboard = lazy(() =>
  import('@/components/admin/OwnerDashboard').then((m) => ({ default: m.OwnerDashboard }))
);

/** Owner / staff dashboard (docs/ROLES-PERMISSIONS.md section 10). */
export function AdminDashboardModule({ ctx }: ModuleRendererProps) {
  const open = ctx.isOpen('adminDashboard');
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <OwnerDashboard isOpen={open} onClose={() => ctx.set('adminDashboard')(false)} />
    </Suspense>
  );
}
