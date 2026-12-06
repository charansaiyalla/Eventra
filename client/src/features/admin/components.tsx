import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

/** Confirm a sensitive admin action, collecting the reason the audit log stores. */
export function ReasonDialog({
  title,
  description,
  confirmLabel,
  destructive,
  optional,
  loading,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  optional?: boolean;
  loading?: boolean;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const valid = optional || reason.trim().length >= 3;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <FormField
          label={optional ? 'Note (optional)' : 'Reason'}
          required={!optional}
          description="Recorded in the audit log."
        >
          <Textarea
            value={reason}
            rows={3}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            disabled={!valid}
            loading={loading}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SearchBar({
  value,
  placeholder,
  onSearch,
  children,
}: {
  value: string;
  placeholder: string;
  onSearch: (value: string) => void;
  children?: React.ReactNode;
}) {
  const [draft, setDraft] = useState(value);
  return (
    <form
      className="mb-4 flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(draft.trim());
      }}
    >
      <FormField label="Search" className="min-w-56 flex-1">
        <Input value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} />
      </FormField>
      <Button type="submit" variant="secondary">
        Search
      </Button>
      {children}
    </form>
  );
}
