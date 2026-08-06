import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  contentStatusSchema,
  type CreateLibraryItemRequest,
  type LibraryDetailResponse,
  type LibraryListItem,
  type LibraryListQuery,
  type LocaleCode,
  type PatchLibraryItemRequest,
} from '@knowhub/contracts';

import { AuthzService } from '../auth/guards/authz.service';
import {
  buildCursorPage,
  clampCursorLimit,
  decodeCursor,
  type CursorPageResult,
} from '../http/cursor-pagination';
import { assertLibraryOwner, throwLibraryDomainError } from './library-domain.error';
import { resolveLibraryTranslation } from './library-locale';
import type { LibraryPublicListQuery } from './library.dto';
import { hashLibraryUrl, normalizeLibraryUrl } from './library-url';
import {
  LibraryRepository,
  type LibraryItemRow,
  type LibraryTranslationRow,
} from './library.repository';

function toIso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function translationInputsFromRecord(
  translations: CreateLibraryItemRequest['translations'],
): { locale: LocaleCode; title: string; description: string }[] {
  const entries: { locale: LocaleCode; title: string; description: string }[] = [];
  for (const [locale, value] of Object.entries(translations)) {
    if (value === undefined) {
      continue;
    }
    entries.push({
      locale: locale as LocaleCode,
      title: value.title,
      description: value.description,
    });
  }
  return entries;
}

function mapListItem(
  row: LibraryItemRow,
  resolved: NonNullable<ReturnType<typeof resolveLibraryTranslation>>,
): LibraryListItem {
  return {
    id: row.id,
    itemType: row.itemType,
    categoryId: row.categoryId,
    url: row.url,
    sourceName: row.sourceName,
    authorName: row.authorName,
    publishedYear: row.publishedYear,
    contentLocale: row.contentLocale,
    locale: resolved.locale,
    translationFallback: resolved.translationFallback,
    title: resolved.translation.title,
    description: resolved.translation.description,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapDetail(
  row: LibraryItemRow,
  resolved: NonNullable<ReturnType<typeof resolveLibraryTranslation>>,
): LibraryDetailResponse {
  return {
    ...mapListItem(row, resolved),
    submittedBy: row.submittedBy,
    lastCheckedAt: toIso(row.lastCheckedAt),
    isReachable: row.isReachable,
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class LibraryService {
  constructor(
    private readonly repository: LibraryRepository,
    private readonly authz: AuthzService,
  ) {}

  private decodeListCursor(cursor: string): { createdAt: Date; id: string } {
    const payload = decodeCursor(cursor);
    const createdAtRaw = payload['createdAt'];
    const idRaw = payload['id'];
    if (typeof createdAtRaw !== 'string' || typeof idRaw !== 'string') {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
      });
    }
    return { createdAt, id: idRaw };
  }

  private mapRowsToListItems(
    rows: LibraryItemRow[],
    translationsByItemId: Map<string, LibraryTranslationRow[]>,
    requestedLocale: LocaleCode,
  ): LibraryListItem[] {
    const items: LibraryListItem[] = [];
    for (const row of rows) {
      const translations = translationsByItemId.get(row.id) ?? [];
      const resolved = resolveLibraryTranslation(translations, requestedLocale, row.contentLocale);
      if (resolved === undefined) {
        continue;
      }
      items.push(mapListItem(row, resolved));
    }
    return items;
  }

  async listPublished(
    query: LibraryPublicListQuery,
    filters: LibraryListQuery,
    requestedLocale: LocaleCode,
  ): Promise<CursorPageResult<LibraryListItem>> {
    const limit = clampCursorLimit(query.limit);

    let after: { createdAt: Date; id: string } | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      after = this.decodeListCursor(query.cursor);
    }

    const rows = await this.repository.listPublishedPublic({
      limit: limit + 1,
      after,
      itemType: filters.itemType,
      categoryId: filters.categoryId,
      contentLocale: filters.contentLocale,
      q: filters.q,
    });

    const itemIds = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForItemIds(itemIds);
    const translationsByItemId = new Map<string, LibraryTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByItemId.get(tr.libraryItemId) ?? [];
      list.push(tr);
      translationsByItemId.set(tr.libraryItemId, list);
    }

    const mapped = this.mapRowsToListItems(rows, translationsByItemId, requestedLocale);

    return buildCursorPage({
      items: mapped,
      limit,
      toCursorPayload: (item) => {
        const row = rows.find((r) => r.id === item.id);
        if (row === undefined) {
          throw new Error('list cursor row missing');
        }
        return { createdAt: row.createdAt.toISOString(), id: item.id };
      },
    });
  }

  async getPublishedById(
    libraryItemId: string,
    requestedLocale: LocaleCode,
  ): Promise<LibraryDetailResponse> {
    const row = await this.repository.findPublishedItemById(libraryItemId);
    if (row === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    const translations = await this.repository.listTranslations(libraryItemId);
    const resolved = resolveLibraryTranslation(translations, requestedLocale, row.contentLocale);
    if (resolved === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    return mapDetail(row, resolved);
  }

  async createSubmission(
    submittedBy: string,
    body: CreateLibraryItemRequest,
  ): Promise<LibraryDetailResponse> {
    const translationRows = translationInputsFromRecord(body.translations);
    if (translationRows.length === 0) {
      throwLibraryDomainError(ErrorCode.MISSING_TRANSLATION);
    }

    const normalisedUrl = normalizeLibraryUrl(body.url);
    const urlHash = hashLibraryUrl(body.url);

    let row: LibraryItemRow;
    try {
      row = await this.repository.insertItemWithTranslations(
        {
          submittedBy,
          categoryId: body.categoryId,
          itemType: body.itemType,
          url: normalisedUrl,
          urlHash,
          sourceName: body.sourceName ?? null,
          authorName: body.authorName ?? null,
          publishedYear: body.publishedYear ?? null,
          contentLocale: body.contentLocale ?? null,
          status: 'in_review',
        },
        translationRows,
      );
    } catch (error) {
      if (this.repository.isUrlHashUniqueViolation(error)) {
        throwLibraryDomainError(ErrorCode.DUPLICATE_LIBRARY_URL);
      }
      throw error;
    }

    const storedTranslations = await this.repository.listTranslations(row.id);
    const resolved = resolveLibraryTranslation(
      storedTranslations,
      translationRows[0]!.locale,
      row.contentLocale,
    );
    if (resolved === undefined) {
      throwLibraryDomainError(ErrorCode.MISSING_TRANSLATION);
    }
    return mapDetail(row, resolved);
  }

  private async assertCanMutate(userId: string, row: LibraryItemRow): Promise<boolean> {
    const isModerator = await this.authz.satisfiesRoleRequirement(userId, 'moderator');
    if (isModerator) {
      return true;
    }
    const isTeacher = await this.authz.satisfiesRoleRequirement(userId, 'teacher');
    if (!isTeacher) {
      throwLibraryDomainError(ErrorCode.ACCESS_DENIED);
    }
    assertLibraryOwner(row.submittedBy, userId);
    return false;
  }

  async patchItem(
    userId: string,
    libraryItemId: string,
    body: PatchLibraryItemRequest,
    rawBody: Record<string, unknown>,
    requestedLocale: LocaleCode,
  ): Promise<LibraryDetailResponse> {
    const row = await this.repository.findItemById(libraryItemId);
    if (row === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    const isModerator = await this.assertCanMutate(userId, row);

    if (!isModerator && rawBody['status'] !== undefined) {
      throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'status', code: 'UNRECOGNIZED_FIELD' }],
      });
    }

    const patch: Parameters<LibraryRepository['updateItem']>[1] = {};

    if (body.itemType !== undefined) {
      patch.itemType = body.itemType;
    }
    if (body.categoryId !== undefined) {
      patch.categoryId = body.categoryId;
    }
    if (body.sourceName !== undefined) {
      patch.sourceName = body.sourceName;
    }
    if (body.authorName !== undefined) {
      patch.authorName = body.authorName;
    }
    if (body.publishedYear !== undefined) {
      patch.publishedYear = body.publishedYear;
    }
    if (body.contentLocale !== undefined) {
      patch.contentLocale = body.contentLocale;
    }
    if (body.url !== undefined) {
      patch.url = normalizeLibraryUrl(body.url);
      patch.urlHash = hashLibraryUrl(body.url);
    }

    if (isModerator && rawBody['status'] !== undefined) {
      const statusParsed = contentStatusSchema.safeParse(rawBody['status']);
      if (!statusParsed.success) {
        throwLibraryDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'status', code: 'INVALID_ENUM_VALUE' }],
        });
      }
      patch.status = statusParsed.data;
    }

    let updated = row;
    if (Object.keys(patch).length > 0) {
      try {
        updated = await this.repository.updateItem(libraryItemId, patch);
      } catch (error) {
        if (this.repository.isUrlHashUniqueViolation(error)) {
          throwLibraryDomainError(ErrorCode.DUPLICATE_LIBRARY_URL);
        }
        throw error;
      }
    }

    if (body.translations !== undefined) {
      for (const [locale, value] of Object.entries(body.translations)) {
        if (value === undefined) {
          continue;
        }
        await this.repository.upsertTranslation({
          libraryItemId,
          locale: locale as LocaleCode,
          title: value.title,
          description: value.description,
        });
      }
    }

    const translations = await this.repository.listTranslations(libraryItemId);
    const resolved = resolveLibraryTranslation(
      translations,
      requestedLocale,
      updated.contentLocale,
    );
    if (resolved === undefined) {
      throwLibraryDomainError(ErrorCode.MISSING_TRANSLATION);
    }
    return mapDetail(updated, resolved);
  }

  async softDeleteItem(userId: string, libraryItemId: string): Promise<void> {
    const row = await this.repository.findItemById(libraryItemId);
    if (row === undefined) {
      throwLibraryDomainError(ErrorCode.NOT_FOUND);
    }
    await this.assertCanMutate(userId, row);
    await this.repository.softDelete(libraryItemId);
  }
}
