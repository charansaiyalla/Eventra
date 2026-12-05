import mongoose, {
  type MongooseQueryMiddleware,
  type Query,
  type Schema,
  type SchemaOptions,
} from 'mongoose';

/**
 * Global Mongoose behaviour. Applied once, when this module is first imported;
 * schemas must use `baseSchemaOptions` from this module, which guarantees
 * these settings are in place before any model compiles.
 */
let configured = false;

export function configureMongoose(): void {
  if (configured) return;
  configured = true;

  // Unknown fields in documents are dropped; unknown fields in query filters
  // throw. A typo like `find({ emial })` must fail, not silently become `find({})`.
  mongoose.set('strict', true);
  mongoose.set('strictQuery', 'throw');

  // Indexes and collections are created only by the index management command,
  // never implicitly when a model compiles (see database/indexes).
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  mongoose.set('autoSearchIndex', false);

  // Fail fast while disconnected instead of queueing operations in memory.
  mongoose.set('bufferCommands', false);

  // Apply schema validators to update operations too, not only to save().
  mongoose.set('runValidators', true);

  // Server-side time limit for queries; protects the pool from runaway scans.
  mongoose.set('maxTimeMS', 15_000);

  // Inside runInTransaction(), operations pick up the session automatically.
  mongoose.set('transactionAsyncLocalStorage', true);

  mongoose.plugin(rejectUndefinedFilterValues);
}

const FILTERED_QUERY_OPERATIONS: MongooseQueryMiddleware[] = [
  'countDocuments',
  'deleteMany',
  'deleteOne',
  'distinct',
  'find',
  'findOne',
  'findOneAndDelete',
  'findOneAndReplace',
  'findOneAndUpdate',
  'replaceOne',
  'updateMany',
  'updateOne',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Returns the path of the first `undefined` value in a filter, or null. */
export function findUndefinedFilterPath(filter: unknown, path = ''): string | null {
  if (Array.isArray(filter)) {
    for (const [index, item] of filter.entries()) {
      const found = findUndefinedFilterPath(item, `${path}[${index}]`);
      if (found !== null) return found;
    }
    return null;
  }
  if (!isPlainObject(filter)) return null;

  for (const [key, value] of Object.entries(filter)) {
    const current = path ? `${path}.${key}` : key;
    if (value === undefined) return current;
    const found = findUndefinedFilterPath(value, current);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Mongoose drops `undefined` filter values, so `findOne({ email: undefined })`
 * becomes `findOne({})` and returns an arbitrary document. That is a classic
 * authorization bug, so such queries are rejected instead.
 */
function rejectUndefinedFilterValues(schema: Schema): void {
  schema.pre(FILTERED_QUERY_OPERATIONS, function (this: Query<unknown, unknown>) {
    const path = findUndefinedFilterPath(this.getFilter());
    if (path !== null) {
      throw new Error(
        `Refusing to query "${this.model.modelName}": filter value at "${path}" is undefined`,
      );
    }
  });
}

/**
 * Defaults shared by every Eventra schema (timestamps, strict mode, `id`-based
 * JSON without `_id`/`__v`):
 *
 *   const eventSchema = new Schema({ title: String }, baseSchemaOptions);
 *
 * Indexes declared with `schema.index()` are applied by `pnpm db:indexes`,
 * not at startup.
 */
export const baseSchemaOptions = {
  strict: true,
  timestamps: true,
  // API responses expose `id` (string) instead of `_id`, and never `__v`.
  toJSON: {
    virtuals: true,
    versionKey: false,
    transform: (_doc: unknown, ret: Record<string, unknown>) => {
      delete ret._id;
      return ret;
    },
  },
  toObject: { virtuals: true },
} satisfies SchemaOptions;

configureMongoose();
