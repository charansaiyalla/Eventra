import { Bell, Copy, LogOut, Settings } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, InlineAlert } from '@/components/feedback/states';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pagination } from '@/components/ui/pagination';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip } from '@/components/ui/tooltip';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-4">
      <h2 className="eyebrow">{title}</h2>
      <div className="flex flex-wrap items-start gap-4">{children}</div>
    </section>
  );
}

const swatches = [
  ['Obsidian', 'bg-obsidian', '#090909'],
  ['Charcoal', 'bg-charcoal', '#171717'],
  ['Elevated', 'bg-elevated', '#252525'],
  ['Accent', 'bg-accent', '#F05232'],
  ['Foreground', 'bg-foreground', '#F5F2ED'],
  ['Muted', 'bg-muted', '#929292'],
] as const;

/** Development-only catalogue of tokens and components (not routed in production). */
export function DesignSystemPage() {
  const [page, setPage] = useState(3);

  return (
    <PageContainer className="grid gap-12">
      <PageHeader
        eyebrow="Internal"
        title="Design system"
        description="Tokens and reusable components of the Eventra interface."
      />

      <Section title="Colour">
        {swatches.map(([name, className, hex]) => (
          <div key={name} className="grid gap-2">
            <div className={`h-16 w-28 rounded-card border border-border ${className}`} />
            <p className="text-sm">{name}</p>
            <p className="font-mono text-xs text-muted">{hex}</p>
          </div>
        ))}
      </Section>

      <Section title="Typography">
        <div className="grid gap-3">
          <p className="text-display font-heading font-semibold">Display</p>
          <p className="text-h1 font-heading font-semibold">Heading 1</p>
          <p className="text-h2 font-heading font-semibold">Heading 2</p>
          <p className="text-h3 font-heading font-semibold">Heading 3</p>
          <p className="eyebrow">Eyebrow label</p>
          <p className="max-w-prose text-muted">
            Body copy is set in Inter for clarity at small sizes; headings use Space Grotesk.
          </p>
        </div>
      </Section>

      <Section title="Buttons">
        <Button variant="primary">Primary</Button>
        <Button>Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Destructive</Button>
        <Button variant="link">Link</Button>
        <Button variant="primary" loading>
          Saving
        </Button>
        <Button disabled>Disabled</Button>
        <Tooltip content="Notifications">
          <Button size="icon" variant="outline" aria-label="Notifications">
            <Bell aria-hidden />
          </Button>
        </Tooltip>
      </Section>

      <Section title="Form controls">
        <div className="grid w-full max-w-md gap-5">
          <FormField label="Email" description="We'll never share it." required>
            <Input type="email" placeholder="you@example.com" />
          </FormField>
          <FormField label="Event name" error="Name must be at least 3 characters">
            <Input defaultValue="A" />
          </FormField>
          <FormField label="Description">
            <Textarea placeholder="Tell people what to expect" />
          </FormField>
          <FormField label="Category">
            <Select>
              <SelectTrigger>
                <SelectValue placeholder="Choose a category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="music">Music</SelectItem>
                <SelectItem value="tech">Technology</SelectItem>
                <SelectItem value="sport">Sport</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <div className="flex items-center gap-3">
            <Checkbox id="ds-terms" />
            <Label htmlFor="ds-terms">I agree to the terms</Label>
          </div>
          <RadioGroup defaultValue="online" aria-label="Event format">
            <div className="flex items-center gap-3">
              <RadioGroupItem value="online" id="ds-online" />
              <Label htmlFor="ds-online">Online</Label>
            </div>
            <div className="flex items-center gap-3">
              <RadioGroupItem value="venue" id="ds-venue" />
              <Label htmlFor="ds-venue">At a venue</Label>
            </div>
          </RadioGroup>
          <div className="flex items-center gap-3">
            <Switch id="ds-switch" defaultChecked />
            <Label htmlFor="ds-switch">Email notifications</Label>
          </div>
        </div>
      </Section>

      <Section title="Overlays">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="outline">Open dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Invite a teammate</DialogTitle>
              <DialogDescription>They'll get an email with a link to join.</DialogDescription>
            </DialogHeader>
            <FormField label="Email">
              <Input type="email" />
            </FormField>
            <DialogFooter>
              <Button variant="primary">Send invite</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive">Delete</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
            <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button variant="ghost">Cancel</Button>
              </AlertDialogCancel>
              <AlertDialogAction asChild>
                <Button variant="destructive">Delete</Button>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuLabel>Account</DropdownMenuLabel>
            <DropdownMenuItem>
              <Settings /> Settings
            </DropdownMenuItem>
            <DropdownMenuItem>
              <Copy /> Copy link
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive>
              <LogOut /> Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline">Popover</Button>
          </PopoverTrigger>
          <PopoverContent>Popovers hold small, non-modal content.</PopoverContent>
        </Popover>
        <Button onClick={() => toast.success('Changes saved')}>Toast</Button>
      </Section>

      <Section title="Data display">
        <div className="flex items-center gap-3">
          <Avatar name="Asha Verma" />
          <Avatar name="Rahul" size="lg" />
          <Badge>Neutral</Badge>
          <Badge variant="accent">Live</Badge>
          <Badge variant="success">Verified</Badge>
          <Badge variant="warning">Pending</Badge>
          <Badge variant="danger">Suspended</Badge>
        </div>
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle>Card</CardTitle>
            <CardDescription>Surfaces group related content.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Spinner label="Loading" />
          </CardContent>
        </Card>
        <div className="w-full">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>Asha Verma</TableCell>
                <TableCell>Owner</TableCell>
                <TableCell>
                  <Badge variant="success">Active</Badge>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>Rahul Nair</TableCell>
                <TableCell>Check-in Staff</TableCell>
                <TableCell>
                  <Badge variant="warning">Invited</Badge>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
        <Pagination page={page} totalPages={12} onPageChange={setPage} />
      </Section>

      <Section title="Navigation & feedback">
        <Tabs defaultValue="details" className="w-full max-w-lg">
          <TabsList>
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="tickets">Tickets</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
          </TabsList>
          <TabsContent value="details">Details panel</TabsContent>
          <TabsContent value="tickets">Tickets panel</TabsContent>
          <TabsContent value="team">Team panel</TabsContent>
        </Tabs>
        <Separator />
        <InlineAlert variant="warning" title="Verification pending" className="w-full max-w-lg">
          Your organization is under review.
        </InlineAlert>
        <EmptyState
          className="w-full"
          title="No events yet"
          description="Create your first event to start selling tickets."
          action={<Button variant="primary">Create event</Button>}
        />
      </Section>
    </PageContainer>
  );
}
