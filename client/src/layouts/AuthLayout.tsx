import { motion } from 'motion/react';
import { Outlet } from 'react-router';

import { Logo } from '@/components/common/Logo';
import { useDocumentTitle } from '@/hooks/use-route-meta';

/**
 * Split layout: editorial panel (desktop only) beside a focused form column.
 * The panel is CSS art standing in for event photography until real imagery exists.
 */
export function AuthLayout() {
  // Sign-in, verification and reset pages carry tokens or nothing worth indexing.
  useDocumentTitle({ noindex: true });

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <a
        href="#main"
        className="sr-only z-50 rounded-control bg-accent px-3 py-2 text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <aside className="relative hidden overflow-hidden border-r border-border lg:block">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(120%_80%_at_20%_110%,rgb(240_82_50/0.55),transparent_55%),radial-gradient(90%_60%_at_90%_-10%,rgb(245_242_237/0.08),transparent_60%),linear-gradient(160deg,#141414,#090909_60%)]"
        />
        <div
          aria-hidden
          className="absolute inset-0 opacity-[0.07] [background-image:repeating-linear-gradient(90deg,#f5f2ed_0_1px,transparent_1px_96px)]"
        />
        <div className="relative flex h-full flex-col justify-between p-12">
          <Logo />
          <div className="max-w-md">
            <p className="eyebrow mb-5">Live · Ticketed · Remembered</p>
            <p className="font-heading text-h1 font-semibold">
              Every great night starts with a <span className="text-accent">single ticket.</span>
            </p>
          </div>
        </div>
      </aside>

      <main id="main" className="flex flex-col px-6 py-8 sm:px-10">
        <div className="lg:hidden">
          <Logo />
        </div>
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10"
        >
          <Outlet />
        </motion.div>
      </main>
    </div>
  );
}
