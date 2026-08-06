import type { ParamMap } from '@angular/router';
import { LIBRARY_ITEM_TYPES, type LibraryItemType, type LibraryListQuery } from '@knowhub/contracts';

export { LIBRARY_ITEM_TYPES };

export function libraryListQueryFromParamMap(params: ParamMap): LibraryListQuery {
  const itemTypeRaw = params.get('itemType');
  const itemType =
    itemTypeRaw && (LIBRARY_ITEM_TYPES as readonly string[]).includes(itemTypeRaw)
      ? (itemTypeRaw as LibraryItemType)
      : undefined;
  const categoryId = params.get('categoryId') ?? undefined;
  const q = params.get('q')?.trim() || undefined;
  const cursor = params.get('cursor') ?? undefined;
  return { itemType, categoryId, q, cursor };
}
