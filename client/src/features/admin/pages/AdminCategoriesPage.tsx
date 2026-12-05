import { CATEGORY_ICONS, type Category, type CategoryIcon as IconName } from '@eventra/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ImagePlus, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';

import { PageContainer, PageHeader } from '@/components/common/page';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Badge } from '@/components/ui/badge';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useAccountCapabilities } from '@/features/account/api';
import { categoriesApi, useAdminCategories, useRefreshCategories } from '@/features/catalog/api';
import { CategoryIcon } from '@/features/catalog/CategoryIcon';
import { applyServerFieldErrors } from '@/lib/forms';
import { getErrorMessage } from '@/lib/api/api-error';
import { ACCEPTED_IMAGE_TYPES, uploadSignedImage } from '@/lib/media-upload';

const NONE = '__none__';

const schema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters').max(60),
  slug: z
    .string()
    .trim()
    .max(80)
    .regex(/^$|^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Lowercase letters, numbers and hyphens'),
  description: z.string().trim().max(500),
  icon: z.string(),
  parentId: z.string(),
  isFeatured: z.boolean(),
});
type Values = z.infer<typeof schema>;

function CategoryDialog({
  category,
  all,
  onClose,
}: {
  category: Category | null;
  all: Category[];
  onClose: () => void;
}) {
  const refresh = useRefreshCategories();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: category?.name ?? '',
      slug: category?.slug ?? '',
      description: category?.description ?? '',
      icon: category?.icon ?? NONE,
      parentId: category?.parentId ?? NONE,
      isFeatured: category?.isFeatured ?? false,
    },
  });
  // Only top-level categories can be parents, and never the category itself.
  const parents = all.filter((c) => !c.parentId && c.id !== category?.id);

  const save = useMutation({
    mutationFn: (values: Values) => {
      const input = {
        name: values.name,
        ...(values.slug && { slug: values.slug }),
        description: values.description || null,
        icon: values.icon === NONE ? null : (values.icon as IconName),
        parentId: values.parentId === NONE ? null : values.parentId,
        isFeatured: values.isFeatured,
      };
      return category ? categoriesApi.update(category.id, input) : categoriesApi.create(input);
    },
    onSuccess: (saved) => {
      toast.success(category ? `Saved ${saved.name}` : `Created ${saved.name}`);
      void refresh();
      onClose();
    },
    onError: (error) =>
      applyServerFieldErrors(error, form.setError, ['name', 'slug', 'description']),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{category ? `Edit ${category.name}` : 'New category'}</DialogTitle>
          <DialogDescription>Categories organize the public marketplace.</DialogDescription>
        </DialogHeader>
        {save.error && <InlineAlert variant="danger">{getErrorMessage(save.error)}</InlineAlert>}
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => void form.handleSubmit((values) => save.mutate(values))(event)}
        >
          <FormField label="Name" required error={form.formState.errors.name?.message}>
            <Input {...form.register('name')} />
          </FormField>
          <FormField
            label="Slug"
            description="Leave empty to generate from the name"
            error={form.formState.errors.slug?.message}
          >
            <Input {...form.register('slug')} />
          </FormField>
          <FormField label="Description" error={form.formState.errors.description?.message}>
            <Textarea rows={2} {...form.register('description')} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Icon">
              <Controller
                control={form.control}
                name="icon"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger aria-label="Icon">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No icon</SelectItem>
                      {CATEGORY_ICONS.map((icon) => (
                        <SelectItem key={icon} value={icon}>
                          <span className="flex items-center gap-2">
                            <CategoryIcon icon={icon} className="size-4" /> {icon}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
            <FormField label="Parent">
              <Controller
                control={form.control}
                name="parentId"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger aria-label="Parent">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>None (top level)</SelectItem>
                      {parents.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </FormField>
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Feature on the homepage</span>
            <Controller
              control={form.control}
              name="isFeatured"
              render={({ field }) => (
                <Switch
                  aria-label="Featured"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              )}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={save.isPending}>
              {category ? 'Save' : 'Create category'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ImageButton({ category }: { category: Category }) {
  const input = useRef<HTMLInputElement>(null);
  const refresh = useRefreshCategories();
  const upload = useMutation({
    mutationFn: async (file: File) =>
      categoriesApi.setImage(
        category.id,
        await uploadSignedImage(await categoriesApi.imageSignature(), file),
      ),
    onSuccess: () => {
      toast.success('Image updated');
      void refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Upload image for ${category.name}`}
        loading={upload.isPending}
        onClick={() => input.current?.click()}
      >
        <ImagePlus aria-hidden />
      </Button>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) upload.mutate(file);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** Orders roots, each followed by its subcategories. */
function treeOrder(all: Category[]): Category[] {
  const roots = all.filter((c) => !c.parentId);
  return roots.flatMap((root) => [root, ...all.filter((c) => c.parentId === root.id)]);
}

export function AdminCategoriesPage() {
  const { data, isPending, error, refetch } = useAdminCategories();
  const { data: capabilities } = useAccountCapabilities();
  const refresh = useRefreshCategories();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);

  const onError = (e: unknown) => toast.error(getErrorMessage(e));
  const toggle = useMutation({
    mutationFn: (c: Category) => categoriesApi.setActive(c.id, !c.isActive),
    onSuccess: (c) => {
      toast.success(c.isActive ? `${c.name} activated` : `${c.name} deactivated`);
      void refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (c: Category) => categoriesApi.remove(c.id),
    onSuccess: () => {
      toast.success('Category deleted');
      void refresh();
    },
    onError,
  });
  const reorder = useMutation({
    mutationFn: categoriesApi.reorder,
    onSuccess: () => void refresh(),
    onError,
  });

  const move = (list: Category[], category: Category, delta: -1 | 1) => {
    const siblings = list.filter((c) => c.parentId === category.parentId);
    const index = siblings.findIndex((c) => c.id === category.id);
    const target = index + delta;
    if (target < 0 || target >= siblings.length) return;
    const ids = siblings.map((c) => c.id);
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    reorder.mutate(ids);
  };

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Super Admin"
        title="Event categories"
        description="Inactive categories are hidden from the marketplace and new events; existing events keep them."
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            <Plus aria-hidden /> New category
          </Button>
        }
      />
      {isPending ? (
        <Skeleton className="h-64" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          title="No categories yet"
          description="Create the first category to organize events."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <TableHead className="hidden md:table-cell">Slug</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-56">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {treeOrder(data).map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <span
                    className={
                      c.parentId
                        ? 'flex items-center gap-2 pl-6'
                        : 'flex items-center gap-2 font-medium'
                    }
                  >
                    <CategoryIcon icon={c.icon} className="size-4 text-muted" />
                    {c.name}
                    {c.isFeatured && (
                      <Star className="size-3.5 fill-accent text-accent" aria-label="Featured" />
                    )}
                  </span>
                </TableCell>
                <TableCell className="hidden text-muted md:table-cell">{c.slug}</TableCell>
                <TableCell>
                  <Badge variant={c.isActive ? 'success' : 'outline'}>
                    {c.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${c.name} up`}
                      onClick={() => move(data, c, -1)}
                    >
                      <ArrowUp aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${c.name} down`}
                      onClick={() => move(data, c, 1)}
                    >
                      <ArrowDown aria-hidden />
                    </Button>
                    {capabilities?.avatarUploadsEnabled && <ImageButton category={c} />}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Edit ${c.name}`}
                      onClick={() => setEditing(c)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Switch
                      aria-label={`${c.name} active`}
                      checked={c.isActive}
                      disabled={toggle.isPending}
                      onCheckedChange={() => toggle.mutate(c)}
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Delete ${c.name}`}
                      onClick={() => remove.mutate(c)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing && (
        <CategoryDialog
          category={editing === 'new' ? null : editing}
          all={data ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </PageContainer>
  );
}
