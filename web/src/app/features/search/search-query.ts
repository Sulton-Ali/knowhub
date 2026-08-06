import type { ParamMap } from '@angular/router';
import type { CategoryTreeNode, SearchKind, SearchQuery } from '@knowhub/contracts';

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
  const categoryId = params.get('categoryId') ?? undefined;
  const tag = params.get('tag') ?? undefined;
  const cursor = params.get('cursor') ?? undefined;
  return { q, type, categoryId, tag, cursor };
}

export function isSearchQueryReady(query: { q: string }): query is SearchQuery {
  return query.q.length >= 1;
}
