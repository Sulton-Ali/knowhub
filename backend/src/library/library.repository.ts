import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';

import type { ContentStatus, LibraryItemType, LocaleCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { library_item_translations, library_items } from '../db/schema/library.schema';

export type LibraryItemRow = typeof library_items.$inferSelect;
export type LibraryTranslationRow = typeof library_item_translations.$inferSelect;

export type InsertLibraryItemInput = {
  submittedBy: string;
  categoryId: string;
  itemType: LibraryItemType;
  url: string;
  urlHash: string;
  sourceName?: string | null;
  authorName?: string | null;
  publishedYear?: number | null;
  contentLocale?: LocaleCode | null;
  status: ContentStatus;
};

export type LibraryTranslationInput = {
  locale: LocaleCode;
  title: string;
  description: string;
};

export type UpdateLibraryItemPatch = {
  categoryId?: string;
  itemType?: LibraryItemType;
  url?: string;
  urlHash?: string;
  sourceName?: string | null;
  authorName?: string | null;
  publishedYear?: number | null;
  contentLocale?: LocaleCode | null;
  status?: ContentStatus;
  deletedAt?: Date | null;
};

export type ListPublishedLibraryCursor = {
  createdAt: Date;
  id: string;
};

export type ListPublishedLibraryParams = {
  limit: number;
  after?: ListPublishedLibraryCursor;
  itemType?: LibraryItemType;
  categoryId?: string;
  contentLocale?: LocaleCode;
  q?: string;
};

@Injectable()
export class LibraryRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  isUrlHashUniqueViolation(error: unknown): boolean {
    const candidates: unknown[] = [error];
    if (typeof error === 'object' && error !== null && 'cause' in error) {
      candidates.push((error as { cause: unknown }).cause);
    }
    for (const candidate of candidates) {
      if (
        typeof candidate === 'object' &&
        candidate !== null &&
        'code' in candidate &&
        (candidate as { code: string }).code === '23505'
      ) {
        const constraint = (candidate as { constraint?: string }).constraint;
        if (constraint === undefined || constraint === 'library_url_unique') {
          return true;
        }
      }
    }
    return false;
  }

  async insertItemWithTranslations(
    item: InsertLibraryItemInput,
    translations: LibraryTranslationInput[],
  ): Promise<LibraryItemRow> {
    return this.dbClient.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(library_items)
        .values({
          submittedBy: item.submittedBy,
          categoryId: item.categoryId,
          itemType: item.itemType,
          url: item.url,
          urlHash: item.urlHash,
          sourceName: item.sourceName ?? null,
          authorName: item.authorName ?? null,
          publishedYear: item.publishedYear ?? null,
          contentLocale: item.contentLocale ?? null,
          status: item.status,
        })
        .returning();
      if (!row) {
        throw new Error('library_items insert returned no row');
      }

      if (translations.length > 0) {
        await tx.insert(library_item_translations).values(
          translations.map((tr) => ({
            libraryItemId: row.id,
            locale: tr.locale,
            title: tr.title,
            description: tr.description,
          })),
        );
      }

      return row;
    });
  }

  async findItemById(libraryItemId: string): Promise<LibraryItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(library_items)
      .where(and(eq(library_items.id, libraryItemId), isNull(library_items.deletedAt)))
      .limit(1);
    return row;
  }

  async findPublishedItemById(libraryItemId: string): Promise<LibraryItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(library_items)
      .where(
        and(
          eq(library_items.id, libraryItemId),
          eq(library_items.status, 'published'),
          isNull(library_items.deletedAt),
        ),
      )
      .limit(1);
    return row;
  }

  async listTranslations(libraryItemId: string): Promise<LibraryTranslationRow[]> {
    return this.dbClient.db
      .select()
      .from(library_item_translations)
      .where(eq(library_item_translations.libraryItemId, libraryItemId));
  }

  async listTranslationsForItemIds(libraryItemIds: string[]): Promise<LibraryTranslationRow[]> {
    if (libraryItemIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select()
      .from(library_item_translations)
      .where(inArray(library_item_translations.libraryItemId, libraryItemIds));
  }

  async listPublishedPublic(params: ListPublishedLibraryParams): Promise<LibraryItemRow[]> {
    const whereParts = [
      eq(library_items.status, 'published'),
      isNull(library_items.deletedAt),
    ];

    if (params.itemType !== undefined) {
      whereParts.push(eq(library_items.itemType, params.itemType));
    }
    if (params.categoryId !== undefined) {
      whereParts.push(eq(library_items.categoryId, params.categoryId));
    }
    if (params.contentLocale !== undefined) {
      whereParts.push(eq(library_items.contentLocale, params.contentLocale));
    }
    if (params.q !== undefined && params.q.trim().length > 0) {
      const needle = params.q.trim().toLowerCase().replaceAll('%', '\\%').replaceAll('_', '\\_');
      whereParts.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(library_item_translations)
            .where(
              and(
                eq(library_item_translations.libraryItemId, library_items.id),
                or(
                  ilike(library_item_translations.titleNorm, `%${needle}%`),
                  ilike(sql`lower(${library_item_translations.description})`, `%${needle}%`),
                ),
              ),
            ),
        ),
      );
    }

    if (params.after !== undefined) {
      const cursorFilter = or(
        lt(library_items.createdAt, params.after.createdAt),
        and(
          eq(library_items.createdAt, params.after.createdAt),
          lt(library_items.id, params.after.id),
        ),
      );
      if (cursorFilter !== undefined) {
        whereParts.push(cursorFilter);
      }
    }

    return this.dbClient.db
      .select()
      .from(library_items)
      .where(and(...whereParts))
      .orderBy(desc(library_items.createdAt), desc(library_items.id))
      .limit(params.limit);
  }

  async updateItem(libraryItemId: string, patch: UpdateLibraryItemPatch): Promise<LibraryItemRow> {
    const [row] = await this.dbClient.db
      .update(library_items)
      .set(patch)
      .where(and(eq(library_items.id, libraryItemId), isNull(library_items.deletedAt)))
      .returning();
    if (!row) {
      throw new Error('library_items update returned no row');
    }
    return row;
  }

  async upsertTranslation(input: LibraryTranslationInput & { libraryItemId: string }): Promise<void> {
    await this.dbClient.db
      .insert(library_item_translations)
      .values({
        libraryItemId: input.libraryItemId,
        locale: input.locale,
        title: input.title,
        description: input.description,
      })
      .onConflictDoUpdate({
        target: [library_item_translations.libraryItemId, library_item_translations.locale],
        set: {
          title: input.title,
          description: input.description,
        },
      });
  }

  async softDelete(libraryItemId: string): Promise<void> {
    await this.dbClient.db
      .update(library_items)
      .set({ deletedAt: new Date() })
      .where(and(eq(library_items.id, libraryItemId), isNull(library_items.deletedAt)));
  }
}
