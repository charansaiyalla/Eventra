import { usePlatformStatus } from './api';

/** Shown everywhere while a super admin has maintenance mode on. */
export function MaintenanceBanner() {
  const { data } = usePlatformStatus();
  if (!data?.maintenanceMode) return null;
  return (
    <div role="status" className="bg-warning/15 px-4 py-2 text-center text-sm text-warning">
      {data.maintenanceMessage ??
        'Eventra is undergoing maintenance. You can browse, but changes are paused.'}
    </div>
  );
}
