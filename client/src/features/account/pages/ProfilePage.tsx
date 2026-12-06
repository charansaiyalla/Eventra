import { BadgeCheck, CircleAlert, Mail, MapPin, Pencil, Phone } from 'lucide-react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState } from '@/components/feedback/states';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { useProfile } from '../api';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });

function Detail({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Mail;
  label: string;
  value: string | null;
}) {
  return (
    // dt/dd sit directly in the div (valid <dl> grouping); the icon lives inside <dt>.
    <div className="relative grid gap-0.5 pl-7">
      <dt className="text-xs text-muted">
        <Icon className="absolute left-0 top-0.5 size-4 text-muted" aria-hidden />
        {label}
      </dt>
      <dd className="text-sm">{value ?? <span className="text-muted">Not added</span>}</dd>
    </div>
  );
}

export function ProfilePage() {
  const { data: user, isPending, error, refetch } = useProfile();

  return (
    <PageContainer>
      <PageHeader
        eyebrow="My account"
        title="Profile"
        actions={
          <Button asChild variant="outline">
            <Link to="/account/profile/edit">
              <Pencil aria-hidden /> Edit profile
            </Link>
          </Button>
        }
      />

      {isPending && (
        <Card>
          <CardContent className="flex items-center gap-5">
            <Skeleton className="size-20 rounded-full" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-64" />
            </div>
          </CardContent>
        </Card>
      )}

      {error && <ErrorState error={error} onRetry={() => void refetch()} />}

      {user && (
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
          <Card>
            <CardContent className="grid gap-8">
              <div className="flex flex-wrap items-center gap-5">
                <Avatar name={user.name} src={user.avatarUrl} size="xl" />
                <div className="grid gap-1.5">
                  <h2 className="text-h3">{user.name}</h2>
                  {user.bio && <p className="max-w-prose text-sm text-muted">{user.bio}</p>}
                </div>
              </div>
              <dl className="grid gap-5 sm:grid-cols-2">
                <Detail icon={Mail} label="Email" value={user.email} />
                <Detail icon={Phone} label="Phone" value={user.phone} />
                <Detail
                  icon={MapPin}
                  label="Location"
                  value={[user.city, user.countryCode].filter(Boolean).join(', ') || null}
                />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="grid gap-4 text-sm">
              <h2 className="eyebrow">Account</h2>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Email</span>
                {user.emailVerified ? (
                  <Badge variant="success">
                    <BadgeCheck aria-hidden /> Verified
                  </Badge>
                ) : (
                  <Badge variant="warning">
                    <CircleAlert aria-hidden /> Not verified
                  </Badge>
                )}
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Sign-in</span>
                <span>
                  {[user.hasPassword && 'Password', user.googleLinked && 'Google']
                    .filter(Boolean)
                    .join(' + ')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted">Member since</span>
                <time dateTime={user.createdAt}>{dateFormat.format(new Date(user.createdAt))}</time>
              </div>
              <Button asChild variant="ghost" size="sm" className="justify-start px-0">
                <Link to="/account/settings">Account settings →</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
