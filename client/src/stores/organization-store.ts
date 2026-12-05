import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Which organization the organizer area last showed. A UI preference only:
 * the ID is re-checked against the user's memberships (and by the API) every
 * time it is used, so a stale or tampered value grants nothing.
 */
interface OrganizationState {
  activeOrganizationId: string | null;
  setActiveOrganization: (id: string | null) => void;
}

export const useOrganizationStore = create<OrganizationState>()(
  persist(
    (set) => ({
      activeOrganizationId: null,
      setActiveOrganization: (id) => set({ activeOrganizationId: id }),
    }),
    { name: 'eventra-organization', storage: createJSONStorage(() => localStorage) },
  ),
);
