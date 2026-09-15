import type { CategoryTreeNode } from '@knowhub/contracts';

/**
 * Flattens the nested tree `GET /categories` returns into one list, active categories
 * only (docs/05-API.md § Content — public reads). Mirrors `web/`'s own
 * `flattenActiveCategories` (`web/src/app/features/search/search-query.ts`) —
 * reimplemented here rather than imported, since `mobile/` cannot depend on `web/`.
 */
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
