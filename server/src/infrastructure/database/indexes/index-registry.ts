import type { IndexedModel } from './index-manager.js';

/**
 * Every model whose indexes `pnpm db:indexes` manages. Empty until business
 * modules add their collections, e.g.:
 *
 *   import { EventModel } from '../../../modules/events/event.model.js';
 *   export const indexedModels = [EventModel];
 */
export const indexedModels: readonly IndexedModel[] = [];
