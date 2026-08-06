import type { Db } from '../db/client';

/** Drizzle transaction handle — same schema as {@link Db}. */
export type DbTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];
