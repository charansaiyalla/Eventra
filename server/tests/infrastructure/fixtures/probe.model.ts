import { Schema, type Connection, type InferSchemaType } from 'mongoose';

import { baseSchemaOptions } from '../../../src/infrastructure/database/mongoose.config.js';

/**
 * Infrastructure-only test model. Not a business collection: it exists to
 * prove schema conventions, transactions and index management against a real
 * replica set, in an isolated test database.
 */
const probeSchema = new Schema(
  {
    key: { type: String, required: true, trim: true },
    counter: { type: Number, required: true, min: 0, default: 0 },
  },
  baseSchemaOptions,
);

probeSchema.index({ key: 1 }, { unique: true, name: 'key_unique' });

export type Probe = InferSchemaType<typeof probeSchema>;

export function createProbeModel(connection: Connection) {
  return connection.model('InfrastructureProbe', probeSchema, '_infrastructure_probes');
}
