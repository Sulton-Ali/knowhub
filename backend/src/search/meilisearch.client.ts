import { Meilisearch } from 'meilisearch';

export const MEILISEARCH_CLIENT = Symbol('MEILISEARCH_CLIENT');

export type MeilisearchClient = Meilisearch;

export function createMeilisearchClient(host: string, apiKey: string): Meilisearch {
  return new Meilisearch({ host, apiKey });
}
