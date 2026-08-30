import type { PathAuthoringItem, PathItem, PutPathItemsRequest } from '@knowhub/contracts';

/**
 * `packages/contracts/src/learning-paths.ts` documents no `GET` read for a path outside
 * `published` status (`GET /paths` / `GET /paths/{slug}` are both public, published-only
 * — `PathsService#listPublished`/`#getBySlug` filter on it unconditionally, even with an
 * `authorId` query match) and no single-item read by id at all, published or not. Unlike
 * `content`/`tests`/`library` (`GET /content/mine/{id}`, `GET /tests`, `GET /library/mine`
 * — all owner-scoped, any status), a draft/in_review/rejected path is reachable only
 * through the response of the write that created or last touched it. This cache is this
 * task's answer to that gap, the same technique `assessment-test-editor-pool-guard.ts`
 * already established for an identical problem one level smaller (that one still had
 * `GET /tests` to reload the test's own fields — only its question pool needed the
 * session cache; a path has no fallback read for ANY of its fields, so the whole
 * authoring item is cached here, not just the items array).
 *
 * Flagged for the owner: this is a client-side workaround, not a fix — a path a teacher
 * created in one browser tab is unreachable from any other tab, device, or session. A
 * `GET /paths/mine` (`04-DATA-MODEL.md` § 9) mirroring `GET /library/mine` would close
 * this properly; out of this task's `web/` + `packages/i18n` fence.
 */
export const PATH_BUILDER_CACHE_PREFIX = 'knowhub:path-builder:';

/**
 * One item in the local working array. A discriminated union, not `PathItem`'s nullable
 * `contentId`/`testId` pair — every item this editor ever constructs (from a picker pick
 * or from a hydrated `PathItem`) already knows which one applies, so the type says so
 * rather than needing a runtime null check at every use.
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

export interface PathBuilderCacheEntry {
  path: PathAuthoringItem;
  items: PathBuilderDraftItem[];
}

/** Converts a server-hydrated `PathItem` (a `PUT /paths/{id}/items` response row) into
 * this editor's working shape. `contentId`/`testId` fall back to `''` only if the server
 * ever violated its own `exactly_one_target` CHECK — never actually reachable. */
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

export function readPathBuilderCache(
  storage: Pick<Storage, 'getItem'>,
  pathId: string,
): PathBuilderCacheEntry | null {
  const raw = storage.getItem(`${PATH_BUILDER_CACHE_PREFIX}${pathId}`);
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      !('path' in parsed) ||
      !('items' in parsed) ||
      !Array.isArray((parsed as { items: unknown }).items)
    ) {
      return null;
    }
    return parsed as PathBuilderCacheEntry;
  } catch {
    return null;
  }
}

export function writePathBuilderCache(
  storage: Pick<Storage, 'setItem'>,
  pathId: string,
  entry: PathBuilderCacheEntry,
): void {
  storage.setItem(`${PATH_BUILDER_CACHE_PREFIX}${pathId}`, JSON.stringify(entry));
}
