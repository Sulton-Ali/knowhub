import type { ParamMap } from '@angular/router';
import {
  LIBRARY_ITEM_TYPES,
  type LibraryItemType,
  type LibraryListQuery,
} from '@knowhub/contracts';

import { optionalUuidQueryParam } from '../search/search-query';

export { LIBRARY_ITEM_TYPES };

export function libraryListQueryFromParamMap(params: ParamMap): Omit<LibraryListQuery, 'cursor'> {
  const itemTypeRaw = params.get('itemType');
  const itemType =
    itemTypeRaw && (LIBRARY_ITEM_TYPES as readonly string[]).includes(itemTypeRaw)
      ? (itemTypeRaw as LibraryItemType)
      : undefined;
  const categoryId = optionalUuidQueryParam(params.get('categoryId'));
  const q = params.get('q')?.trim() || undefined;
  return { itemType, categoryId, q };
}
