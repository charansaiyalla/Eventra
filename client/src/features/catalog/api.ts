import type {
  AvatarUploadSignature,
  Category,
  CategoryIcon,
  PublicCategory,
} from '@eventra/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api/api-client';

export const categoryKeys = {
  public: ['categories', 'public'] as const,
  admin: ['categories', 'admin'] as const,
};

export interface CategoryInput {
  name: string;
  slug?: string;
  description?: string | null;
  icon?: CategoryIcon | null;
  parentId?: string | null;
  isFeatured?: boolean;
  displayOrder?: number;
}

export const categoriesApi = {
  listPublic: (signal?: AbortSignal) => api.get<PublicCategory[]>('/categories', { signal }),
  listAll: (signal?: AbortSignal) => api.get<Category[]>('/admin/categories', { signal }),
  create: (input: CategoryInput) => api.post<Category>('/admin/categories', input),
  update: (id: string, input: Partial<CategoryInput>) =>
    api.patch<Category>(`/admin/categories/${id}`, input),
  setActive: (id: string, isActive: boolean) =>
    api.post<Category>(`/admin/categories/${id}/status`, { isActive }),
  reorder: (ids: string[]) => api.put<Category[]>('/admin/categories/order', { ids }),
  remove: (id: string) => api.delete<null>(`/admin/categories/${id}`),
  imageSignature: () =>
    api.post<AvatarUploadSignature>('/admin/categories/images/upload-signature'),
  setImage: (id: string, image: { publicId: string; version?: number } | null) =>
    api.put<Category>(`/admin/categories/${id}/image`, { image }),
};

/** Active categories as a tree (public). */
export function usePublicCategories() {
  return useQuery({
    queryKey: categoryKeys.public,
    queryFn: ({ signal }) => categoriesApi.listPublic(signal),
    staleTime: 5 * 60_000,
  });
}

export function useAdminCategories() {
  return useQuery({
    queryKey: categoryKeys.admin,
    queryFn: ({ signal }) => categoriesApi.listAll(signal),
  });
}

export function useRefreshCategories() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['categories'] });
}

/** Flattens the public tree into select options ("Music", "Music › Concerts"). */
export function categoryOptions(tree: PublicCategory[]): { id: string; label: string }[] {
  return tree.flatMap((root) => [
    { id: root.id, label: root.name },
    ...root.children.map((child) => ({ id: child.id, label: `${root.name} › ${child.name}` })),
  ]);
}
