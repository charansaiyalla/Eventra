import type { ApiErrorResponse, Category, PublicCategory } from '@eventra/shared';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuditLogModel } from '../../src/modules/audit/audit-log.model.js';
import { CategoryModel } from '../../src/modules/catalog/category.model.js';

import {
  bearer,
  createAuthHarness,
  signUpAndLogin,
  type AuthHarness,
  type SignedIn,
} from './helpers/auth-harness.js';
import { useTestDatabase } from './helpers/db.js';

useTestDatabase('categories');

let h: AuthHarness;
let admin: SignedIn;
let user: SignedIn;
beforeEach(async () => {
  h = createAuthHarness();
  admin = await signUpAndLogin(h, 'admin@example.com', {
    name: 'Ada Admin',
    platformRole: 'super_admin',
  });
  user = await signUpAndLogin(h, 'user@example.com', { name: 'Uma User' });
});

const code = (res: request.Response) => (res.body as ApiErrorResponse).error.code;
const data = <T>(res: request.Response) => (res.body as { data: T }).data;

async function create(body: Record<string, unknown>, expected = 201): Promise<Category> {
  const res = await request(h.app)
    .post('/api/v1/admin/categories')
    .set(bearer(admin))
    .send(body)
    .expect(expected);
  return data<Category>(res);
}

describe('category administration', () => {
  it('creates categories with generated, unique slugs and audits it', async () => {
    const music = await create({ name: 'Live Music', icon: 'music', isFeatured: true });
    expect(music).toMatchObject({
      name: 'Live Music',
      slug: 'live-music',
      isActive: true,
      isFeatured: true,
      parentId: null,
    });

    const sub = await create({ name: 'Concerts', parentId: music.id });
    expect(sub.parentId).toBe(music.id);
    // Same name elsewhere in the tree is fine, the slug gets a suffix.
    const other = await create({ name: 'Live-Music' });
    expect(other.slug).toBe('live-music-2');

    expect(await AuditLogModel.countDocuments({ action: 'category.created' })).toBe(3);
  });

  it('rejects duplicate names (case-insensitive) and taken explicit slugs', async () => {
    await create({ name: 'Comedy' });
    const dupName = await request(h.app)
      .post('/api/v1/admin/categories')
      .set(bearer(admin))
      .send({ name: 'comedy' });
    expect(dupName.status).toBe(409);
    expect(code(dupName)).toBe('CATEGORY_NAME_TAKEN');

    const dupSlug = await request(h.app)
      .post('/api/v1/admin/categories')
      .set(bearer(admin))
      .send({ name: 'Stand-up', slug: 'comedy' });
    expect(dupSlug.status).toBe(409);
    expect(code(dupSlug)).toBe('CATEGORY_SLUG_TAKEN');
  });

  it('validates input strictly', async () => {
    const res = await request(h.app)
      .post('/api/v1/admin/categories')
      .set(bearer(admin))
      .send({ name: 'X', icon: 'not-an-icon', slug: 'Bad Slug', extra: true });
    expect(res.status).toBe(400);
    expect(code(res)).toBe('VALIDATION_ERROR');
  });

  it('allows only one level of nesting', async () => {
    const parent = await create({ name: 'Sports' });
    const child = await create({ name: 'Cricket', parentId: parent.id });
    const res = await request(h.app)
      .post('/api/v1/admin/categories')
      .set(bearer(admin))
      .send({ name: 'T20', parentId: child.id });
    expect(res.status).toBe(400);
    expect(code(res)).toBe('INVALID_PARENT');

    const self = await request(h.app)
      .patch(`/api/v1/admin/categories/${parent.id}`)
      .set(bearer(admin))
      .send({ parentId: parent.id });
    expect(code(self)).toBe('INVALID_PARENT');
  });

  it('restricts management to platform administrators', async () => {
    const res = await request(h.app)
      .post('/api/v1/admin/categories')
      .set(bearer(user))
      .send({ name: 'Theatre' });
    expect(res.status).toBe(403);
    await request(h.app).get('/api/v1/admin/categories').expect(401);
  });

  it('deactivates instead of deleting referenced categories and protects the hierarchy', async () => {
    const parent = await create({ name: 'Food' });
    const child = await create({ name: 'Food Festivals', parentId: parent.id });

    const blocked = await request(h.app)
      .post(`/api/v1/admin/categories/${parent.id}/status`)
      .set(bearer(admin))
      .send({ isActive: false });
    expect(code(blocked)).toBe('CATEGORY_HAS_ACTIVE_CHILDREN');

    await request(h.app)
      .post(`/api/v1/admin/categories/${child.id}/status`)
      .set(bearer(admin))
      .send({ isActive: false })
      .expect(200);
    await request(h.app)
      .post(`/api/v1/admin/categories/${parent.id}/status`)
      .set(bearer(admin))
      .send({ isActive: false })
      .expect(200);
    const reactivateChild = await request(h.app)
      .post(`/api/v1/admin/categories/${child.id}/status`)
      .set(bearer(admin))
      .send({ isActive: true });
    expect(code(reactivateChild)).toBe('PARENT_INACTIVE');

    // Something references the parent: deletion is refused.
    h.services.categories.registerReferenceCounter((id) =>
      Promise.resolve(id.toString() === child.id ? 2 : 0),
    );
    const hasChildren = await request(h.app)
      .delete(`/api/v1/admin/categories/${parent.id}`)
      .set(bearer(admin));
    expect(code(hasChildren)).toBe('CATEGORY_HAS_CHILDREN');
    const inUse = await request(h.app)
      .delete(`/api/v1/admin/categories/${child.id}`)
      .set(bearer(admin));
    expect(inUse.status).toBe(409);
    expect(code(inUse)).toBe('CATEGORY_IN_USE');
    expect(await CategoryModel.countDocuments()).toBe(2);
  });

  it('deletes unreferenced leaf categories', async () => {
    const tmp = await create({ name: 'Temporary' });
    await request(h.app)
      .delete(`/api/v1/admin/categories/${tmp.id}`)
      .set(bearer(admin))
      .expect(200);
    expect(await CategoryModel.countDocuments()).toBe(0);
    await request(h.app)
      .delete(`/api/v1/admin/categories/${tmp.id}`)
      .set(bearer(admin))
      .expect(404);
  });

  it('reorders categories', async () => {
    const a = await create({ name: 'Alpha' });
    const b = await create({ name: 'Beta' });
    const res = await request(h.app)
      .put('/api/v1/admin/categories/order')
      .set(bearer(admin))
      .send({ ids: [b.id, a.id] })
      .expect(200);
    expect(data<Category[]>(res).map((c) => c.name)).toEqual(['Beta', 'Alpha']);
  });

  it('refuses image references outside the category folder and reports disabled uploads', async () => {
    const cat = await create({ name: 'Art' });
    const res = await request(h.app)
      .put(`/api/v1/admin/categories/${cat.id}/image`)
      .set(bearer(admin))
      .send({ image: { publicId: 'eventra/avatars/x/aaaaaaaaaaaaaaaaaaaaaaaa' } });
    // Tests run without Cloudinary credentials.
    expect(res.status).toBe(503);
    expect(code(res)).toBe('MEDIA_UPLOADS_DISABLED');
  });
});

describe('public categories', () => {
  it('returns only active categories as a tree, without admin fields', async () => {
    const music = await create({ name: 'Music', displayOrder: 2 });
    await create({ name: 'Concerts', parentId: music.id });
    const hidden = await create({ name: 'Hidden', parentId: music.id });
    await create({ name: 'Comedy', displayOrder: 1 });
    await request(h.app)
      .post(`/api/v1/admin/categories/${hidden.id}/status`)
      .set(bearer(admin))
      .send({ isActive: false });

    const res = await request(h.app).get('/api/v1/categories').expect(200);
    const tree = data<PublicCategory[]>(res);
    expect(tree.map((c) => c.name)).toEqual(['Comedy', 'Music']);
    expect(tree[1]!.children.map((c) => c.name)).toEqual(['Concerts']);
    expect(tree[0]).not.toHaveProperty('isActive');
    expect(tree[0]).not.toHaveProperty('createdAt');

    await request(h.app).get('/api/v1/categories/concerts').expect(200);
    await request(h.app).get('/api/v1/categories/hidden').expect(404);
  });

  it('resolves a category filter to itself plus active children', async () => {
    const music = await create({ name: 'Music' });
    const concerts = await create({ name: 'Concerts', parentId: music.id });
    const ids = await h.services.categories.resolveFilter('music');
    expect(ids.map(String).sort()).toEqual([music.id, concerts.id].sort());
    expect(await h.services.categories.resolveFilter('unknown')).toEqual([]);
  });
});
