import { CalendarRange, LogOut, ShieldCheck, User } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';

import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuthStore } from '@/stores/auth-store';

import { logout } from '../session';

/** Header account control: sign-in links when anonymous, account menu when signed in. */
export function UserMenu() {
  const { status, user } = useAuthStore();
  const navigate = useNavigate();

  if (status !== 'authenticated' || !user) {
    if (status === 'unknown') return null;
    return (
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/login">Sign in</Link>
        </Button>
        <Button variant="primary" size="sm" asChild className="hidden sm:inline-flex">
          <Link to="/register">Get started</Link>
        </Button>
      </div>
    );
  }

  const onLogout = async () => {
    await logout().catch(() => undefined);
    toast.success('You are signed out');
    void navigate('/', { replace: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="rounded-full transition-opacity hover:opacity-85">
          {/* Initials are decorative; the screen-reader text names the button. */}
          <span aria-hidden="true">
            <Avatar name={user.name} size="sm" />
          </span>
          <span className="sr-only">Account menu for {user.name}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="grid gap-0.5">
          <span className="truncate text-sm text-foreground">{user.name}</span>
          <span className="truncate font-normal">{user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/account">
            <User /> My account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/organizer">
            <CalendarRange /> Organizer
          </Link>
        </DropdownMenuItem>
        {user.platformRole === 'super_admin' && (
          <DropdownMenuItem asChild>
            <Link to="/admin">
              <ShieldCheck /> Super Admin
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={() => void onLogout()}>
          <LogOut /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
