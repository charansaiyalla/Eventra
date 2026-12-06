import { useMutation, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { PageContainer } from '@/components/common/page';
import { ErrorState, InlineAlert, PageLoader } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

import { engagementApi } from '../api';

/** One-click unsubscribe from an organizer's marketing emails (no sign-in needed). */
export function UnsubscribePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const info = useQuery({
    queryKey: ['unsubscribe', token],
    queryFn: ({ signal }) => engagementApi.unsubscribeInfo(token, signal),
    enabled: token.length > 0,
    retry: false,
  });
  const confirm = useMutation({ mutationFn: () => engagementApi.unsubscribe(token) });

  if (!token) {
    return (
      <PageContainer className="max-w-lg">
        <InlineAlert variant="warning" title="Missing link">
          Open the unsubscribe link from the email again.
        </InlineAlert>
      </PageContainer>
    );
  }
  if (info.isPending) return <PageLoader label="Loading" />;
  if (info.error) {
    return (
      <PageContainer className="max-w-lg">
        <ErrorState error={info.error} title="This unsubscribe link isn't valid" />
      </PageContainer>
    );
  }

  return (
    <PageContainer className="max-w-lg">
      <Card>
        <CardContent className="grid gap-4 py-8 text-center">
          {confirm.isSuccess ? (
            <>
              <h1 className="text-h3">You&apos;re unsubscribed</h1>
              <p className="text-sm text-muted">
                {info.data.organizationName} won&apos;t send you marketing emails any more. Booking
                and ticket emails are not affected.
              </p>
            </>
          ) : (
            <>
              <h1 className="text-h3">Unsubscribe from {info.data.organizationName}?</h1>
              <p className="text-sm text-muted">
                You&apos;ll stop receiving their marketing emails. Booking and ticket emails are not
                affected.
              </p>
              {confirm.error && <ErrorState error={confirm.error} />}
              <div>
                <Button loading={confirm.isPending} onClick={() => confirm.mutate()}>
                  Unsubscribe
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
