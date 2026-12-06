import type {
  AvatarUploadSignature,
  Category as CategoryDto,
  CategoryIcon,
  PublicCategory,
} from '@eventra/shared';
import type { Types } from 'mongoose';

import {
  buildImageUrl,
  mediaFolder,
  type MediaService,
} from '../../infrastructure/media/cloudinary.js';
import { AppError } from '../../utils/app-error.js';
import { escapeRegex, isDuplicateKey, toObjectId } from '../../utils/mongo.js';
import type { RequestContext } from '../../utils/request-context.js';
import type { AuditService } from '../audit/audit.service.js';
import { nextAvailableSlug, slugify } from '../organizations/slug.js';

import { CategoryModel, type CategoryDocument } from './category.model.js';

export interface CategoryInput {
  name: string;
  slug?: string | undefined;
  description?: string | null | undefined;
  icon?: CategoryIcon | null | undefined;
  parentId?: string | null | undefined;
  isFeatured?: boolean | undefined;
  displayOrder?: number | undefined;
}

/** Counts references (events, ...) to a category. Registered by modules that reference categories. */
export type CategoryReferenceCounter = (categoryId: Types.ObjectId) => Promise<number>;

/** A bound on how many categories the platform supports (keeps listings unpaginated and cheap). */
const MAX_CATEGORIES = 500;
const CATEGORY_IMAGE_FOLDER = mediaFolder('categories', 'platform');

const notFound = () => AppError.notFound('Category not found', 'CATEGORY_NOT_FOUND');

type Lean = Pick<
  CategoryDocument,
  | '_id'
  | 'name'
  | 'slug'
  | 'description'
  | 'icon'
  | 'image'
  | 'parentId'
  | 'isActive'
  | 'isFeatured'
  | 'displayOrder'
  | 'createdAt'
  | 'updatedAt'
>;

export class CategoriesService {
  private readonly referenceCounters: CategoryReferenceCounter[] = [];

  constructor(
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  registerReferenceCounter(counter: CategoryReferenceCounter): void {
    this.referenceCounters.push(counter);
  }

  private imageUrl(image: Lean['image']): string | null {
    return buildImageUrl(this.media.cloudName, image, 'c_fill,w_800,h_600,f_auto,q_auto');
  }

  serialize(doc: Lean): CategoryDto {
    return {
      id: doc._id.toString(),
      name: doc.name,
      slug: doc.slug,
      description: doc.description ?? null,
      icon: (doc.icon as CategoryIcon | null) ?? null,
      imageUrl: this.imageUrl(doc.image),
      parentId: doc.parentId ? doc.parentId.toString() : null,
      isActive: doc.isActive,
      isFeatured: doc.isFeatured,
      displayOrder: doc.displayOrder,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    };
  }

  // --- Public -----------------------------------------------------------------------

  /** Active categories as a tree. Children of inactive parents are hidden too. */
  async listPublic(): Promise<PublicCategory[]> {
    const docs = await CategoryModel.find({ isActive: true })
      .sort({ displayOrder: 1, name: 1 })
      .limit(MAX_CATEGORIES)
      .lean();
    const toPublic = (doc: (typeof docs)[number]): PublicCategory => ({
      id: doc._id.toString(),
      name: doc.name,
      slug: doc.slug,
      description: doc.description ?? null,
      icon: (doc.icon as CategoryIcon | null) ?? null,
      imageUrl: this.imageUrl(doc.image),
      parentId: doc.parentId ? doc.parentId.toString() : null,
      isFeatured: doc.isFeatured,
      children: [],
    });
    const roots = docs.filter((doc) => !doc.parentId).map(toPublic);
    const byId = new Map(roots.map((root) => [root.id, root]));
    for (const doc of docs) {
      if (doc.parentId) byId.get(doc.parentId.toString())?.children.push(toPublic(doc));
    }
    return roots;
  }

  /**
   * Resolves a public category filter (slug) to the ids it covers: the
   * category plus its active children. Unknown / inactive slugs match nothing.
   */
  async resolveFilter(slug: string): Promise<Types.ObjectId[]> {
    const category = await CategoryModel.findOne({ slug: slug.toLowerCase(), isActive: true })
      .select('_id')
      .lean();
    if (!category) return [];
    const children = await CategoryModel.find({ parentId: category._id, isActive: true })
      .select('_id')
      .limit(MAX_CATEGORIES)
      .lean();
    return [category._id, ...children.map((child) => child._id)];
  }

  /** For event forms: the category must exist and be active. */
  async assertSelectable(categoryId: string): Promise<Lean> {
    const doc = await CategoryModel.findById(toObjectId(categoryId, notFound)).lean();
    if (!doc) throw notFound();
    if (!doc.isActive) {
      throw new AppError({
        statusCode: 400,
        code: 'CATEGORY_INACTIVE',
        message: 'This category is no longer available',
      });
    }
    return doc;
  }

  async getMany(ids: readonly Types.ObjectId[]): Promise<Map<string, Lean>> {
    if (ids.length === 0) return new Map();
    const docs = await CategoryModel.find({ _id: { $in: ids } }).lean();
    return new Map(docs.map((doc) => [doc._id.toString(), doc]));
  }

  // --- Administration ---------------------------------------------------------------

  async listAll(): Promise<CategoryDto[]> {
    const docs = await CategoryModel.find()
      .sort({ displayOrder: 1, name: 1 })
      .limit(MAX_CATEGORIES)
      .lean();
    return docs.map((doc) => this.serialize(doc));
  }

  async get(id: string): Promise<CategoryDto> {
    const doc = await CategoryModel.findById(toObjectId(id, notFound)).lean();
    if (!doc) throw notFound();
    return this.serialize(doc);
  }

  /** Parents must be existing top-level categories (one level of nesting). */
  private async validateParent(parentId: string, selfId?: string): Promise<Types.ObjectId> {
    if (selfId && parentId === selfId) {
      throw AppError.badRequest('A category cannot be its own parent', 'INVALID_PARENT');
    }
    const parent = await CategoryModel.findById(toObjectId(parentId, notFound)).lean();
    if (!parent) throw AppError.badRequest('Parent category not found', 'INVALID_PARENT');
    if (parent.parentId) {
      throw AppError.badRequest('Categories can only be nested one level deep', 'INVALID_PARENT');
    }
    return parent._id;
  }

  private async uniqueSlug(base: string, excludeId?: Types.ObjectId): Promise<string> {
    const taken = await CategoryModel.find({
      slug: { $regex: `^${escapeRegex(base)}(-\\d+)?$` },
      ...(excludeId && { _id: { $ne: excludeId } }),
    })
      .select('slug')
      .lean();
    return nextAvailableSlug(
      base,
      taken.map((doc) => doc.slug),
    );
  }

  private translateDuplicate(err: unknown): never {
    if (isDuplicateKey(err, 'slug_unique')) {
      throw AppError.conflict('Another category already uses this slug', 'CATEGORY_SLUG_TAKEN');
    }
    if (isDuplicateKey(err, 'parent_name_unique')) {
      throw AppError.conflict(
        'A category with this name already exists here',
        'CATEGORY_NAME_TAKEN',
      );
    }
    throw err;
  }

  async create(
    actorId: string,
    input: CategoryInput,
    context: RequestContext,
  ): Promise<CategoryDto> {
    if ((await CategoryModel.estimatedDocumentCount()) >= MAX_CATEGORIES) {
      throw AppError.conflict('The category limit has been reached', 'CATEGORY_LIMIT_REACHED');
    }
    const parentId = input.parentId ? await this.validateParent(input.parentId) : null;
    // An explicit slug must be free; a generated one picks the next free variant.
    const slug = input.slug ?? (await this.uniqueSlug(slugify(input.name, 'category')));
    try {
      const doc = await CategoryModel.create({
        name: input.name,
        slug,
        description: input.description ?? null,
        icon: input.icon ?? null,
        parentId,
        isFeatured: input.isFeatured ?? false,
        displayOrder: input.displayOrder ?? 0,
        createdBy: actorId,
        updatedBy: actorId,
      });
      await this.audit.record({
        action: 'category.created',
        actorUserId: actorId,
        target: { type: 'category', id: doc._id.toString() },
        metadata: { slug },
        context,
      });
      return this.serialize(doc);
    } catch (err) {
      this.translateDuplicate(err);
    }
  }

  async update(
    actorId: string,
    id: string,
    input: Partial<CategoryInput>,
    context: RequestContext,
  ): Promise<CategoryDto> {
    const doc = await CategoryModel.findById(toObjectId(id, notFound));
    if (!doc) throw notFound();

    if (input.parentId !== undefined) {
      if (input.parentId === null) {
        doc.parentId = null;
      } else {
        const hasChildren = await CategoryModel.exists({ parentId: doc._id });
        if (hasChildren) {
          throw AppError.badRequest(
            'A category with subcategories cannot become a subcategory',
            'INVALID_PARENT',
          );
        }
        doc.parentId = await this.validateParent(input.parentId, id);
        const parent = await CategoryModel.findById(doc.parentId).select('isActive').lean();
        if (doc.isActive && !parent?.isActive) {
          throw AppError.badRequest('Active categories need an active parent', 'INVALID_PARENT');
        }
      }
    }
    if (input.name !== undefined) doc.name = input.name;
    if (input.slug !== undefined) doc.slug = input.slug;
    if (input.description !== undefined) doc.description = input.description;
    if (input.icon !== undefined) doc.icon = input.icon;
    if (input.isFeatured !== undefined) doc.isFeatured = input.isFeatured;
    if (input.displayOrder !== undefined) doc.displayOrder = input.displayOrder;
    doc.set('updatedBy', actorId);

    try {
      await doc.save();
    } catch (err) {
      this.translateDuplicate(err);
    }
    await this.audit.record({
      action: 'category.updated',
      actorUserId: actorId,
      target: { type: 'category', id },
      metadata: { fields: Object.keys(input) },
      context,
    });
    return this.serialize(doc);
  }

  /**
   * Deactivation hides a category from public lists and new events; events
   * that already use it keep it. A parent with active subcategories must have
   * them deactivated first, and a subcategory can't be active under an
   * inactive parent.
   */
  async setActive(
    actorId: string,
    id: string,
    isActive: boolean,
    context: RequestContext,
  ): Promise<CategoryDto> {
    const doc = await CategoryModel.findById(toObjectId(id, notFound));
    if (!doc) throw notFound();
    if (doc.isActive === isActive) return this.serialize(doc);

    if (!isActive && (await CategoryModel.exists({ parentId: doc._id, isActive: true }))) {
      throw AppError.conflict('Deactivate its subcategories first', 'CATEGORY_HAS_ACTIVE_CHILDREN');
    }
    if (isActive && doc.parentId) {
      const parent = await CategoryModel.findById(doc.parentId).select('isActive').lean();
      if (!parent?.isActive) {
        throw AppError.conflict('Activate the parent category first', 'PARENT_INACTIVE');
      }
    }
    doc.isActive = isActive;
    doc.set('updatedBy', actorId);
    await doc.save();
    await this.audit.record({
      action: isActive ? 'category.activated' : 'category.deactivated',
      actorUserId: actorId,
      target: { type: 'category', id },
      context,
    });
    return this.serialize(doc);
  }

  /** Sets display order from an ordered list of ids (ids not listed keep their order). */
  async reorder(
    actorId: string,
    ids: readonly string[],
    context: RequestContext,
  ): Promise<CategoryDto[]> {
    const objectIds = ids.map((id) => toObjectId(id, notFound));
    const found = await CategoryModel.countDocuments({ _id: { $in: objectIds } });
    if (found !== new Set(ids).size) throw notFound();
    await CategoryModel.bulkWrite(
      objectIds.map((_id, index) => ({
        updateOne: {
          filter: { _id },
          update: { $set: { displayOrder: index, updatedBy: actorId } },
        },
      })),
    );
    await this.audit.record({
      action: 'category.reordered',
      actorUserId: actorId,
      metadata: { count: ids.length },
      context,
    });
    return this.listAll();
  }

  /** Hard delete only for unreferenced leaf categories; otherwise deactivate. */
  async remove(actorId: string, id: string, context: RequestContext): Promise<void> {
    const objectId = toObjectId(id, notFound);
    const doc = await CategoryModel.findById(objectId).lean();
    if (!doc) throw notFound();
    if (await CategoryModel.exists({ parentId: objectId })) {
      throw AppError.conflict('Remove or move its subcategories first', 'CATEGORY_HAS_CHILDREN');
    }
    let references = 0;
    for (const count of this.referenceCounters) references += await count(objectId);
    if (references > 0) {
      throw new AppError({
        statusCode: 409,
        code: 'CATEGORY_IN_USE',
        message: 'Events use this category. Deactivate it instead.',
        details: { references },
      });
    }
    await CategoryModel.deleteOne({ _id: objectId });
    await this.audit.record({
      action: 'category.deleted',
      actorUserId: actorId,
      target: { type: 'category', id },
      metadata: { slug: doc.slug },
      context,
    });
  }

  imageUploadSignature(): AvatarUploadSignature {
    return this.media.createUploadSignature(CATEGORY_IMAGE_FOLDER);
  }

  async setImage(
    actorId: string,
    id: string,
    image: { publicId: string; version?: number | undefined } | null,
    context: RequestContext,
  ): Promise<CategoryDto> {
    if (image) this.media.assertOwnedImage(CATEGORY_IMAGE_FOLDER, image.publicId);
    const doc = await CategoryModel.findByIdAndUpdate(
      toObjectId(id, notFound),
      {
        $set: {
          image: image
            ? { provider: 'cloudinary', publicId: image.publicId, version: image.version ?? null }
            : null,
          updatedBy: actorId,
        },
      },
      { returnDocument: 'after' },
    ).lean();
    if (!doc) throw notFound();
    await this.audit.record({
      action: image ? 'category.image_set' : 'category.image_removed',
      actorUserId: actorId,
      target: { type: 'category', id },
      context,
    });
    return this.serialize(doc);
  }
}
