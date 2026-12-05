import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { Button } from './button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './dialog';
import { FormField } from './form-field';
import { Input } from './input';
import { Pagination } from './pagination';
import { getPageItems } from './pagination-items';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';

describe('Button', () => {
  it('is a non-submitting button by default', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });

  it('disables itself and reports busy while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders its child with button styles when asChild is set', () => {
    render(
      <Button asChild variant="primary">
        <a href="/x">Go</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Go' });
    expect(link).toHaveClass('bg-accent');
  });
});

describe('FormField', () => {
  it('connects label, description and control', () => {
    render(
      <FormField label="Email" description="Used for receipts" required>
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText(/Email/);

    expect(input).toHaveAccessibleDescription('Used for receipts');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks the control invalid and announces the error', () => {
    render(
      <FormField label="Email" description="Used for receipts" error="Enter a valid email">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText('Email');

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email');
  });
});

describe('Dialog', () => {
  it('opens, traps focus inside, closes on Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Invite</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Invite a teammate</DialogTitle>
          <DialogDescription>They will get an email.</DialogDescription>
          <Input aria-label="Email" />
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole('button', { name: 'Invite' });

    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Invite a teammate' });
    expect(dialog).toHaveAccessibleDescription('They will get an email.');
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe('Tabs', () => {
  it('switches panels with arrow keys', async () => {
    const user = userEvent.setup();
    render(
      <Tabs defaultValue="a">
        <TabsList aria-label="Sections">
          <TabsTrigger value="a">Details</TabsTrigger>
          <TabsTrigger value="b">Tickets</TabsTrigger>
        </TabsList>
        <TabsContent value="a">Details panel</TabsContent>
        <TabsContent value="b">Tickets panel</TabsContent>
      </Tabs>,
    );

    await user.click(screen.getByRole('tab', { name: 'Details' }));
    await user.keyboard('{ArrowRight}');

    expect(screen.getByRole('tab', { name: 'Tickets' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Tickets panel');
  });
});

describe('Pagination', () => {
  it('collapses long ranges around the current page', () => {
    expect(getPageItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(getPageItems(6, 12)).toEqual([1, 'ellipsis-start', 5, 6, 7, 'ellipsis-end', 12]);
    expect(getPageItems(1, 12)).toEqual([1, 2, 'ellipsis-end', 12]);
  });

  it('marks the current page and moves between pages', async () => {
    function Harness() {
      const [page, setPage] = useState(1);
      return <Pagination page={page} totalPages={3} onPageChange={setPage} />;
    }
    const user = userEvent.setup();
    render(<Harness />);
    const nav = screen.getByRole('navigation', { name: 'Pagination' });

    expect(within(nav).getByRole('button', { name: 'Previous page' })).toBeDisabled();
    expect(within(nav).getByRole('button', { name: 'Page 1' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await user.click(within(nav).getByRole('button', { name: 'Next page' }));
    expect(within(nav).getByRole('button', { name: 'Page 2' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('renders nothing for a single page', () => {
    const { container } = render(<Pagination page={1} totalPages={1} onPageChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
