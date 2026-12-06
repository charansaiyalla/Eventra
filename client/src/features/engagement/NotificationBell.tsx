import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

import { engagementApi, engagementKeys, useNotifications, useUnreadCount } from './api';

/** Header bell: unread badge, latest notifications, mark all read. */
export function NotificationBell() {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  if (!signedIn) return null;
  return <BellMenu />;
}

function BellMenu() {
  const unread = useUnreadCount();
  // The list is only fetched while the menu is open; the badge polls the count.
  const [open, setOpen] = useState(false);
  const latest = useNotifications(false, 1, open);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const count = unread.data?.count ?? 0;
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: engagementKeys.notificationsAll });
  const markAll = useMutation({ mutationFn: engagementApi.markAllRead, onSuccess: refresh });
  const markOne = useMutation({
    mutationFn: (id: string) => engagementApi.markRead(id),
    onSettled: refresh,
  });

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={count > 0 ? `Notifications, ${count} unread` : 'Notifications'}
          className="relative"
        >
          <Bell aria-hidden />
          {count > 0 && (
            <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] leading-4 font-semibold text-black">
              {count > 9 ? '9+' : count}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="flex items-center justify-between">
          Notifications
          {count > 0 && (
            <button
              type="button"
              className="text-xs font-normal text-accent hover:underline"
              onClick={(e) => {
                e.preventDefault();
                markAll.mutate();
              }}
            >
              Mark all read
            </button>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {(latest.data?.items ?? []).slice(0, 5).map((n) => (
          <DropdownMenuItem
            key={n.id}
            className="grid gap-0.5"
            onSelect={() => {
              if (!n.read) markOne.mutate(n.id);
              if (n.link) void navigate(n.link);
            }}
          >
            <span className={cn('text-sm', !n.read && 'font-semibold')}>{n.title}</span>
            <span className="line-clamp-2 text-xs text-muted">{n.body}</span>
          </DropdownMenuItem>
        ))}
        {latest.data?.items.length === 0 && (
          <p className="px-3 py-4 text-center text-sm text-muted">You&apos;re all caught up.</p>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/account/notifications">All notifications</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
