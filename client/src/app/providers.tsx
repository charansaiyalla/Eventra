import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';

import { ErrorBoundary } from '@/components/feedback/ErrorBoundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';

import { queryClient as defaultQueryClient } from './query-client';

interface ProvidersProps {
  children: ReactNode;
  /** Tests pass an isolated client. */
  queryClient?: QueryClient;
}

/** App-wide providers, shared by the app and component tests. */
export function Providers({ children, queryClient = defaultQueryClient }: ProvidersProps) {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {/* Animations follow the user's OS "reduce motion" setting. */}
        <MotionConfig reducedMotion="user">
          <TooltipProvider delayDuration={300}>
            {children}
            <Toaster />
          </TooltipProvider>
        </MotionConfig>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
