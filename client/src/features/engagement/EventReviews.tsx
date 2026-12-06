import { REVIEW_LIMITS, type Review } from '@eventra/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Flag, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { toast } from 'sonner';

import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Textarea } from '@/components/ui/textarea';
import { getErrorMessage } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';

import { engagementApi, engagementKeys, useMyReview, useReviews } from './api';

function Stars({ value, label }: { value: number; label?: string }) {
  return (
    <span className="inline-flex" role="img" aria-label={label ?? `${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden
          className={cn(
            'size-4',
            n <= Math.round(value) ? 'fill-accent text-accent' : 'text-muted',
          )}
        />
      ))}
    </span>
  );
}

function ReviewForm({ slug }: { slug: string }) {
  const queryClient = useQueryClient();
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const submit = useMutation({
    mutationFn: () =>
      engagementApi.createReview(slug, { rating, title: title.trim() || null, body: body.trim() }),
    onSuccess: (state) => {
      queryClient.setQueryData(engagementKeys.myReview(slug), state);
      void queryClient.invalidateQueries({ queryKey: engagementKeys.reviewsAll(slug) });
      toast.success(
        state.review?.status === 'published'
          ? 'Review published'
          : 'Thanks! Your review is awaiting moderation.',
      );
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const valid = rating > 0 && body.trim().length >= REVIEW_LIMITS.bodyMin;

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) submit.mutate();
      }}
    >
      <fieldset className="grid gap-1.5">
        <legend className="text-sm font-medium">Your rating</legend>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${n} star${n === 1 ? '' : 's'}`}
              aria-pressed={rating === n}
              onClick={() => setRating(n)}
              className="rounded-control p-1 hover:bg-surface-raised"
            >
              <Star
                className={cn('size-6', n <= rating ? 'fill-accent text-accent' : 'text-muted')}
                aria-hidden
              />
            </button>
          ))}
        </div>
      </fieldset>
      <FormField label="Title">
        <Input
          value={title}
          maxLength={REVIEW_LIMITS.titleMax}
          onChange={(e) => setTitle(e.target.value)}
        />
      </FormField>
      <FormField
        label="Review"
        required
        description={`At least ${REVIEW_LIMITS.bodyMin} characters.`}
      >
        <Textarea
          value={body}
          rows={4}
          maxLength={REVIEW_LIMITS.bodyMax}
          onChange={(e) => setBody(e.target.value)}
        />
      </FormField>
      <div>
        <Button type="submit" disabled={!valid} loading={submit.isPending}>
          Submit review
        </Button>
      </div>
    </form>
  );
}

function ReviewItem({ review, canReport }: { review: Review; canReport: boolean }) {
  const report = useMutation({
    mutationFn: () => engagementApi.reportReview(review.id, 'other'),
    onSuccess: () => toast.success('Thanks, a moderator will look at it'),
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  return (
    <li className="grid gap-1.5 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-3">
        <Stars value={review.rating} />
        <span className="text-xs text-muted">
          {review.authorName} · {new Date(review.createdAt).toLocaleDateString()}
        </span>
      </div>
      {review.title && <p className="font-medium">{review.title}</p>}
      <p className="text-sm whitespace-pre-line">{review.body}</p>
      {canReport && (
        <button
          type="button"
          className="inline-flex w-fit items-center gap-1 text-xs text-muted hover:text-foreground"
          onClick={() => report.mutate()}
          disabled={report.isPending || report.isSuccess}
        >
          <Flag className="size-3" aria-hidden /> {report.isSuccess ? 'Reported' : 'Report'}
        </button>
      )}
    </li>
  );
}

/** Verified attendee reviews + the page-view beacon for the public event page. */
export function EventReviews({ slug, trackViews }: { slug: string; trackViews: boolean }) {
  const [page, setPage] = useState(1);
  const { data } = useReviews(slug, page);
  const mine = useMyReview(slug);
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  const userId = useAuthStore((s) => s.user?.id);
  const location = useLocation();
  const tracked = useRef<string | null>(null);

  useEffect(() => {
    if (!trackViews || tracked.current === slug) return;
    tracked.current = slug;
    // Fire-and-forget; the server ignores DNT/GPC browsers and repeat views.
    engagementApi.trackView(slug).catch(() => undefined);
  }, [slug, trackViews]);

  const summary = data?.summary;
  const myReviewId = mine.data?.review?.id;

  return (
    <section aria-labelledby="reviews-heading" className="grid gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="reviews-heading" className="text-h3">
          Reviews
        </h2>
        {summary && summary.count > 0 && summary.average !== null && (
          <span className="flex items-center gap-2 text-sm">
            <Stars value={summary.average} label={`Average ${summary.average} out of 5`} />
            {summary.average} · {summary.count} review{summary.count === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {signedIn && mine.data?.eligible && (
        <Card>
          <CardContent>
            <h3 className="mb-3 font-medium">You were there. How was it?</h3>
            <ReviewForm slug={slug} />
          </CardContent>
        </Card>
      )}
      {mine.data?.review && mine.data.review.status !== 'published' && (
        <InlineAlert variant="info" title="Your review">
          {mine.data.review.status === 'pending'
            ? 'Your review is awaiting moderation.'
            : `Your review is ${mine.data.review.status}.`}
        </InlineAlert>
      )}
      {!signedIn && (
        <p className="text-sm text-muted">
          Attended?{' '}
          <Link
            to={`/login?next=${encodeURIComponent(location.pathname)}`}
            className="text-accent underline"
          >
            Sign in
          </Link>{' '}
          to review. Only checked-in attendees can write reviews.
        </p>
      )}

      {data && data.items.length === 0 ? (
        <p className="text-sm text-muted">No reviews yet.</p>
      ) : (
        <ul className="grid gap-4">
          {data?.items.map((r) => (
            <ReviewItem
              key={r.id}
              review={r}
              canReport={signedIn && r.id !== myReviewId && Boolean(userId)}
            />
          ))}
        </ul>
      )}
      {data && data.pagination.totalPages > 1 && (
        <Pagination page={page} totalPages={data.pagination.totalPages} onPageChange={setPage} />
      )}
    </section>
  );
}
