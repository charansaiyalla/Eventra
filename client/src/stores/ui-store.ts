import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Client-only UI preferences. Server data never lives here (that is TanStack
 * Query's job), and neither do tokens.
 */
interface UiState {
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
    }),
    {
      name: 'eventra-ui',
      // A non-sensitive layout preference; storage failures fall back to memory.
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
