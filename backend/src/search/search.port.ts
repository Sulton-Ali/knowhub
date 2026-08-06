import type { LocaleCode, SearchKind } from '@knowhub/contracts';

export type SearchPortQuery = {
  q: string;
  locale: LocaleCode;
  type?: SearchKind;
  categoryId?: string;
  tagId?: string;
  limit: number;
  offset: number;
  highlight: boolean;
  /** Drives Postgres fallback access rules (public vs registered content). */
  authenticated: boolean;
};

export type SearchPortHit = {
  kind: SearchKind;
  documentId: string;
  entityId: string;
  locale: LocaleCode;
  rankingScore: number;
  highlightTitle?: string;
};

export type SearchPortResult = {
  hits: SearchPortHit[];
  totalHits: number;
  degraded: boolean;
};

export const SEARCH_PORT = Symbol('SEARCH_PORT');

export interface SearchPort {
  search(query: SearchPortQuery): Promise<SearchPortResult>;
}
