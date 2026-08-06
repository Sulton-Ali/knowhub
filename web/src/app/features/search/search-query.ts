import type { ParamMap } from '@angular/router';
import type { CategoryTreeNode, SearchKind, SearchQuery } from '@knowhub/contracts';
import { z } from 'zod';

/** Drops malformed UUIDs so API Zod parse does not throw outside recoverLoadError. */
export function optionalUuidQueryParam(raw: string | null): string | undefined {
  if (!raw) {
    return undefined;
  }
  const parsed = z.uuid().safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export function flattenActiveCategories(nodes: CategoryTreeNode[]): CategoryTreeNode[] {
  const out: CategoryTreeNode[] = [];
  const walk = (list: CategoryTreeNode[]) => {
    for (const node of list) {
      if (node.isActive) {
        out.push(node);
      }
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

export function searchQueryFromParamMap(params: ParamMap): Partial<SearchQuery> & { q: string } {
  const q = params.get('q')?.trim() ?? '';
  const typeRaw = params.get('type');
  const type =
    typeRaw === 'content' || typeRaw === 'library' ? (typeRaw satisfies SearchKind) : undefined;
  const categoryId = optionalUuidQueryParam(params.get('categoryId'));
  const tag = params.get('tag') ?? undefined;
  return { q, type, categoryId, tag };
}

export function isSearchQueryReady(query: { q: string }): query is SearchQuery {
  return query.q.length >= 1;
}
