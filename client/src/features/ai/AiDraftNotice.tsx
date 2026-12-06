import { Sparkles } from 'lucide-react';

import { InlineAlert } from '@/components/feedback/states';

/** Always shown with AI drafts: nothing is saved or sent until the organizer acts. */
export function AiDraftNotice({ warnings }: { warnings: string[] }) {
  return (
    <div className="grid gap-2">
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <Sparkles className="size-3.5 text-accent" aria-hidden />
        AI-generated draft. Review and edit before using it; nothing is saved or sent automatically.
      </p>
      {warnings.length > 0 && (
        <InlineAlert variant="warning" title="Check these details">
          <ul className="list-disc pl-4">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </InlineAlert>
      )}
    </div>
  );
}
