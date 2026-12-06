import type { SupportAnswer } from '@eventra/shared';
import { useMutation } from '@tanstack/react-query';
import { LifeBuoy, Send, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

import { PageContainer, PageHeader } from '@/components/common/page';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { useAuthStore } from '@/stores/auth-store';

import { aiApi } from '../api';

interface Turn {
  question: string;
  answer: SupportAnswer;
}

const SUGGESTIONS = [
  'Where are my tickets?',
  'How do refunds work?',
  'What happens at check-in?',
  'My payment failed',
];

/**
 * Support assistant. Answers come from approved help articles; account facts
 * (shown separately) are read by Eventra for the signed-in user only. It can't
 * change bookings or approve refunds.
 */
export function HelpPage() {
  const signedIn = useAuthStore((s) => s.status === 'authenticated');
  const [message, setMessage] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const ask = useMutation({
    mutationFn: (q: string) => aiApi.support(q),
    onSuccess: (answer, question) => {
      setTurns((t) => [...t, { question, answer }]);
      setMessage('');
    },
  });
  const submit = (q: string) => {
    if (q.trim().length >= 2) ask.mutate(q.trim());
  };

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader
        eyebrow="Help"
        title="Ask Eventra"
        description="Questions about finding events, bookings, tickets, check-in, refunds or your account."
      />
      {!signedIn && (
        <InlineAlert variant="info" title="Signed out" className="mb-4">
          You&apos;ll get answers from our help articles.{' '}
          <Link to="/login?next=/help" className="underline">
            Sign in
          </Link>{' '}
          to ask about your own bookings.
        </InlineAlert>
      )}
      <div className="grid gap-4" aria-live="polite">
        {turns.map((t, i) => (
          <div key={i} className="grid gap-2">
            <p className="justify-self-end rounded-card bg-surface-raised px-3 py-2 text-sm">
              {t.question}
            </p>
            <Card>
              <CardContent className="grid gap-3 text-sm">
                {t.answer.accountFacts.length > 0 && (
                  <div className="rounded-control border border-success/30 bg-success/5 p-3">
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-success">
                      <ShieldCheck className="size-3.5" aria-hidden /> Verified from your account
                    </p>
                    <ul className="grid gap-1">
                      {t.answer.accountFacts.map((f) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div>
                  <Badge variant="outline" className="mb-1">
                    {t.answer.source === 'ai' ? 'AI guidance' : 'Help article'}
                  </Badge>
                  <p className="whitespace-pre-line">{t.answer.answer}</p>
                </div>
                {t.answer.links.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {t.answer.links.map((l) => (
                      <Button key={l.path} asChild size="sm" variant="outline">
                        <Link to={l.path}>{l.label}</Link>
                      </Button>
                    ))}
                  </div>
                )}
                {t.answer.escalation && (
                  <p className="flex items-start gap-1.5 text-xs text-muted">
                    <LifeBuoy className="mt-0.5 size-3.5 shrink-0" aria-hidden />{' '}
                    {t.answer.escalation}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        ))}
        {ask.error && <ErrorState error={ask.error} />}
      </div>
      {turns.length === 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <Button key={s} size="sm" variant="ghost" onClick={() => submit(s)}>
              {s}
            </Button>
          ))}
        </div>
      )}
      <form
        className="mt-6 grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(message);
        }}
      >
        <FormField label="Your question">
          <Textarea
            rows={3}
            maxLength={1000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </FormField>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted">
            The assistant can explain, not act: it can&apos;t change bookings or approve refunds.
          </span>
          <Button type="submit" loading={ask.isPending} disabled={message.trim().length < 2}>
            <Send aria-hidden /> Ask
          </Button>
        </div>
      </form>
    </PageContainer>
  );
}
