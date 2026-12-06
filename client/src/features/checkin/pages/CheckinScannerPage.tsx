import type { CheckinResult } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, CircleX, TriangleAlert, Users, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { StatTile } from '@/components/data/stat-tile';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { useOrganizerEvent } from '@/features/events/api';
import { can } from '@/features/organizations/api';
import { useScopedOrganization } from '@/features/organizations/use-scoped-organization';
import { ApiError, getErrorMessage } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';

import { checkinApi, checkinKeys, useCheckinLogs, useCheckinStats } from '../api';
import { CameraScanner } from '../CameraScanner';
import { METHOD_LABEL, RESULT_LABEL } from '../labels';

type Outcome =
  | { kind: 'result'; result: CheckinResult }
  | { kind: 'network'; code: string; method: 'camera' | 'manual_entry'; message: string };

function ResultPanel({ outcome, onRetry }: { outcome: Outcome | null; onRetry: () => void }) {
  if (!outcome) {
    return (
      <div className="grid min-h-40 place-items-center rounded-card border border-dashed border-border p-6 text-center text-sm text-muted">
        Scan a ticket QR code or type a ticket ID.
      </div>
    );
  }
  if (outcome.kind === 'network') {
    return (
      <div
        role="alert"
        className="grid gap-3 rounded-card border border-warning/40 bg-warning/10 p-6 text-center"
      >
        <WifiOff className="mx-auto size-10 text-warning" aria-hidden />
        <p className="font-heading text-xl font-semibold">Not verified</p>
        <p className="text-sm">{outcome.message} Don&apos;t admit until verification succeeds.</p>
        <div>
          <Button onClick={onRetry}>Retry verification</Button>
        </div>
      </div>
    );
  }
  const { result } = outcome;
  const label = RESULT_LABEL[result.result];
  const Icon =
    label.tone === 'success' ? CircleCheck : label.tone === 'warning' ? TriangleAlert : CircleX;
  return (
    <div
      role="status"
      aria-live="assertive"
      className={cn(
        'grid gap-2 rounded-card border p-6 text-center',
        label.tone === 'success' && 'border-success/40 bg-success/10',
        label.tone === 'warning' && 'border-warning/40 bg-warning/10',
        label.tone === 'danger' && 'border-danger/40 bg-danger/10',
      )}
    >
      <Icon
        className={cn(
          'mx-auto size-12',
          label.tone === 'success' && 'text-success',
          label.tone === 'warning' && 'text-warning',
          label.tone === 'danger' && 'text-danger',
        )}
        aria-hidden
      />
      <p className="font-heading text-2xl font-semibold">{label.title}</p>
      <p className="text-sm">{result.message}</p>
      {result.attendee && (
        <div className="mt-2 grid gap-0.5 text-sm">
          <p className="text-base font-medium">{result.attendee.holderName}</p>
          <p className="text-muted">
            {result.attendee.ticketName} ·{' '}
            <span className="font-mono">{result.attendee.ticketId}</span>
          </p>
          {result.result === 'already_used' && result.attendee.checkedInAt && (
            <p className="text-muted">
              Checked in {new Date(result.attendee.checkedInAt).toLocaleTimeString()}
              {result.attendee.checkedInByName && ` by ${result.attendee.checkedInByName}`}
            </p>
          )}
        </div>
      )}
      {result.result === 'wrong_event' && result.ticketEventTitle && (
        <p className="text-sm text-muted">Ticket is for: {result.ticketEventTitle}</p>
      )}
    </div>
  );
}

/** The door: camera scanning, typed-ID fallback, instant result, live counts. */
export function CheckinScannerPage() {
  const org = useScopedOrganization();
  const { eventId = '' } = useParams();
  const event = useOrganizerEvent(org.id, eventId);
  const stats = useCheckinStats(org.id, eventId);
  const logs = useCheckinLogs(org.id, eventId);
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [typed, setTyped] = useState('');

  const verify = useMutation({
    mutationFn: (input: { code: string; method: 'camera' | 'manual_entry' }) =>
      checkinApi.scan(org.id, eventId, input.code, input.method),
    onSuccess: (result) => {
      setOutcome({ kind: 'result', result });
      if ('vibrate' in navigator) navigator.vibrate(result.accepted ? 80 : [60, 60, 60]);
      void queryClient.invalidateQueries({ queryKey: checkinKeys.all(org.id, eventId) });
    },
    onError: (error, input) => {
      if (error instanceof ApiError && error.status === 403) {
        setOutcome({
          kind: 'result',
          result: {
            result: 'access_denied',
            accepted: false,
            message: getErrorMessage(error),
            attendee: null,
            scannedAt: new Date().toISOString(),
          },
        });
        return;
      }
      setOutcome({
        kind: 'network',
        code: input.code,
        method: input.method,
        message:
          error instanceof ApiError && error.status === 429
            ? 'Too many scans in a short time. Wait a moment.'
            : `Couldn't reach the server (${getErrorMessage(error)}). Check-in needs an internet connection.`,
      });
    },
  });

  if (event.isPending) return <PageLoader label="Loading event" />;
  if (event.error) {
    return (
      <PageContainer>
        <ErrorState error={event.error} title="Event not found" />
      </PageContainer>
    );
  }

  if (!can(org, 'checkin.scan')) {
    return (
      <PageContainer>
        <InlineAlert variant="danger" title="Access denied">
          Your role can&apos;t check people in. Ask an organization admin for check-in access.
        </InlineAlert>
      </PageContainer>
    );
  }

  const s = stats.data;
  const submitTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const code = typed.trim();
    if (!code) return;
    verify.mutate({ code, method: 'manual_entry' });
    setTyped('');
  };

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Check-in"
        title={event.data.title}
        description="Each ticket admits once. Verification happens on the server, so keep this device online."
        actions={
          can(org, 'checkin.read') ? (
            <Button asChild variant="outline">
              <Link to="../attendees" relative="path">
                <Users aria-hidden /> Attendees
              </Link>
            </Button>
          ) : undefined
        }
      />
      {event.data.status !== 'published' && (
        <InlineAlert variant="warning" title="This event isn't live" className="mb-6">
          Scans are rejected for {event.data.status} events.
        </InlineAlert>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile
          label="Checked in"
          value={s ? `${s.checkedIn} / ${s.admissible}` : '—'}
          hint={
            s && s.admissible > 0 ? `${Math.round((s.checkedIn / s.admissible) * 100)}%` : undefined
          }
        />
        <StatTile label="Still to arrive" value={s?.remaining ?? '—'} />
        <StatTile label="Last hour" value={s?.lastHourCheckIns ?? '—'} />
        <StatTile label="Rejected scans" value={s?.rejectedScans ?? '—'} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid content-start gap-4">
          <CameraScanner
            paused={verify.isPending}
            onCode={(code) => verify.mutate({ code, method: 'camera' })}
          />
          <form onSubmit={submitTyped} className="flex items-end gap-2">
            <FormField label="Ticket ID" className="flex-1">
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="TKT-XXXXXXXXXX"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </FormField>
            <Button type="submit" variant="secondary" loading={verify.isPending}>
              Verify
            </Button>
          </form>
        </div>
        <div className="grid content-start gap-4">
          <ResultPanel
            outcome={outcome}
            onRetry={() => {
              if (outcome?.kind === 'network')
                verify.mutate({ code: outcome.code, method: outcome.method });
            }}
          />
          <Card>
            <CardContent className="grid gap-2">
              <h2 className="font-heading text-base font-semibold">Recent scans</h2>
              {logs.data && logs.data.length > 0 ? (
                <ul className="grid gap-1.5 text-sm">
                  {logs.data.map((log) => (
                    <li key={log.id} className="flex justify-between gap-3">
                      <span>
                        <span className="font-medium">{RESULT_LABEL[log.result].title}</span>
                        {log.method === 'reversal' && ' (reversal)'}
                        {log.holderName && <span className="text-muted"> · {log.holderName}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-muted">
                        {METHOD_LABEL[log.method]} · {new Date(log.createdAt).toLocaleTimeString()}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">No scans yet.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
