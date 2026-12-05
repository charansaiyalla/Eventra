import { Heart } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

import { useToggleWishlist, useWishlistStatus } from './api';

/**
 * Heart toggle. Signed-out visitors are sent to sign in and brought back.
 * `variant="overlay"` sits on top of card images.
 */
export function WishlistButton({
  eventId,
  eventTitle,
  saved: savedProp,
  variant = 'default',
  className,
}: {
  eventId: string;
  eventTitle: string;
  /** Known saved state (from a list's batch status query); fetched when omitted. */
  saved?: boolean;
  variant?: 'default' | 'overlay';
  className?: string;
}) {
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const navigate = useNavigate();
  const location = useLocation();
  const status = useWishlistStatus(savedProp === undefined ? [eventId] : []);
  const toggle = useToggleWishlist();
  const saved = savedProp ?? status.data?.has(eventId) ?? false;

  const onClick = () => {
    if (!signedIn) {
      const next = encodeURIComponent(location.pathname + location.search);
      void navigate(`/login?next=${next}`);
      return;
    }
    toggle.mutate(
      { eventId, saved: !saved },
      {
        onSuccess: () =>
          toast.success(saved ? 'Removed from your wishlist' : 'Saved to your wishlist'),
        onError: (error) => toast.error(getErrorMessage(error)),
      },
    );
  };

  const label = saved ? `Remove ${eventTitle} from wishlist` : `Save ${eventTitle} to wishlist`;
  if (variant === 'overlay') {
    return (
      <button
        type="button"
        aria-label={label}
        aria-pressed={saved}
        disabled={toggle.isPending}
        onClick={onClick}
        className={cn(
          'grid size-9 place-items-center rounded-full bg-black/60 backdrop-blur-sm transition-colors hover:bg-black/80',
          className,
        )}
      >
        <Heart
          className={cn('size-4', saved ? 'fill-accent text-accent' : 'text-foreground')}
          aria-hidden
        />
      </button>
    );
  }
  return (
    <Button
      variant="outline"
      aria-label={label}
      aria-pressed={saved}
      disabled={toggle.isPending}
      onClick={onClick}
      className={className}
    >
      <Heart className={cn(saved && 'fill-accent text-accent')} aria-hidden />{' '}
      {saved ? 'Saved' : 'Save'}
    </Button>
  );
}
