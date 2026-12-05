import { Plus, Trash2 } from 'lucide-react';
import {
  Controller,
  useFieldArray,
  useWatch,
  type Control,
  type UseFormRegister,
} from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

import type { EventFormValues } from '../event-form';

const MAX_TIERS = 5;

/**
 * Organizer-defined cancellation policy, enforced by the API. Each tier: "if
 * the customer cancels at least N hours before the start, refund P%".
 */
export function RefundRulesFields({
  control,
  register,
}: {
  control: Control<EventFormValues>;
  register: UseFormRegister<EventFormValues>;
}) {
  const allow = useWatch({ control, name: 'allowCancellation' });
  const { fields, append, remove } = useFieldArray({ control, name: 'refundTiers' });

  return (
    <fieldset className="grid gap-4 rounded-card border border-border p-4">
      <legend className="px-1 text-sm font-medium">Cancellation policy</legend>
      <label className="flex items-center justify-between gap-4 text-sm">
        <span>
          <span className="font-medium">Let customers cancel</span>
          <span className="block text-muted">
            Off: only you can issue refunds (event cancellations always refund in full).
          </span>
        </span>
        <Controller
          control={control}
          name="allowCancellation"
          render={({ field }) => (
            <Switch
              aria-label="Let customers cancel"
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        />
      </label>
      {allow && (
        <>
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>
              <span className="font-medium">Review requests before refunding</span>
              <span className="block text-muted">
                Off: eligible requests are refunded automatically.
              </span>
            </span>
            <Controller
              control={control}
              name="requiresApproval"
              render={({ field }) => (
                <Switch
                  aria-label="Review requests before refunding"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </label>
          <div className="grid gap-2">
            <p className="text-sm text-muted">Refund tiers (the largest matching tier applies):</p>
            {fields.map((field, index) => (
              <div key={field.id} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                <label className="grid gap-1 text-xs text-muted">
                  Hours before start
                  <Input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    {...register(`refundTiers.${index}.hours`)}
                  />
                </label>
                <label className="grid gap-1 text-xs text-muted">
                  Refund %
                  <Input inputMode="decimal" {...register(`refundTiers.${index}.percent`)} />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove tier ${index + 1}`}
                  onClick={() => remove(index)}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            {fields.length === 0 && (
              <p className="text-sm text-warning">
                Add at least one tier, or customers can't cancel.
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="justify-self-start"
              disabled={fields.length >= MAX_TIERS}
              onClick={() =>
                append({
                  hours: fields.length === 0 ? '168' : '24',
                  percent: fields.length === 0 ? '100' : '50',
                })
              }
            >
              <Plus aria-hidden /> Add tier
            </Button>
          </div>
        </>
      )}
    </fieldset>
  );
}
