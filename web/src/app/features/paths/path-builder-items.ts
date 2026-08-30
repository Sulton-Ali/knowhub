import type { PathItem, PutPathItemsRequest } from '@knowhub/contracts';

/**
 * Working shape for the item list in `PathBuilderEditComponent`, seeded from
 * `GET /paths/mine`'s `items` field (`PathMineItem`, docs/05-API.md § Learning paths,
 * P7-T21b) and kept in local component state until `PUT /paths/{id}/items` — a
 * discriminated union, not `PathItem`'s nullable `contentId`/`testId` pair, since every
 * item this editor ever constructs (from a picker pick or from a hydrated `PathItem`)
 * already knows which one applies.
 */
export type PathBuilderDraftItem =
  | {
      clientId: string;
      itemType: 'content';
      contentId: string;
      isRequired: boolean;
      title: string;
    }
  | {
      clientId: string;
      itemType: 'test';
      testId: string;
      isRequired: boolean;
      title: string;
    };

/** Converts a server-hydrated `PathItem` (from `GET /paths/mine` or a
 * `PUT /paths/{id}/items` response row) into this editor's working shape.
 * `contentId`/`testId` fall back to `''` only if the server ever violated its own
 * `exactly_one_target` CHECK — never actually reachable. */
export function toDraftItem(item: PathItem): PathBuilderDraftItem {
  if (item.itemType === 'content') {
    return {
      clientId: item.id,
      itemType: 'content',
      contentId: item.contentId ?? '',
      isRequired: item.isRequired,
      title: item.title,
    };
  }
  return {
    clientId: item.id,
    itemType: 'test',
    testId: item.testId ?? '',
    isRequired: item.isRequired,
    title: item.title,
  };
}

/** `PUT /paths/{id}/items` is full-array replacement (`putPathItemsRequestSchema`'s own
 * doc comment) — `sortOrder` is never sent, it follows array order server-side. */
export function toPutItemsRequest(items: PathBuilderDraftItem[]): PutPathItemsRequest {
  return {
    items: items.map((item) =>
      item.itemType === 'content'
        ? { itemType: 'content' as const, contentId: item.contentId, isRequired: item.isRequired }
        : { itemType: 'test' as const, testId: item.testId, isRequired: item.isRequired },
    ),
  };
}

/** Moves the item at `index` one slot toward `direction` — pure, backs the up/down
 * reorder buttons (no drag-drop dependency, AGENTS.md hard rule 9). A no-op, returning
 * the same array reference, when the move would go out of bounds. */
export function moveDraftItem(
  items: PathBuilderDraftItem[],
  index: number,
  direction: -1 | 1,
): PathBuilderDraftItem[] {
  const target = index + direction;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return items;
  }
  const moved = items[index];
  if (moved === undefined) {
    return items;
  }
  const next = items.filter((_, i) => i !== index);
  next.splice(target, 0, moved);
  return next;
}
