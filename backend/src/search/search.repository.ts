import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, exists, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import type { LocaleCode, SearchKind } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { content_items, content_tags, content_translations } from '../db/schema/content.schema';
import { library_item_translations, library_items } from '../db/schema/library.schema';
import { tags } from '../db/schema/taxonomy.schema';

export type ContentSearchRow = {
  contentId: string;
  locale: LocaleCode;
  type: (typeof content_items.$inferSelect)['type'];
  title: string;
  summary: string | null;
  slug: string;
};

export type LibrarySearchRow = {
  libraryItemId: string;
  locale: LocaleCode;
  itemType: (typeof library_items.$inferSelect)['itemType'];
  title: string;
  url: string;
};

export type FallbackSearchParams = {
  q: string;
  locale: LocaleCode;
  categoryId?: string;
  tagId?: string;
  limit: number;
  offset: number;
  authenticated: boolean;
};

export type FallbackHit = {
  kind: SearchKind;
  entityId: string;
  locale: LocaleCode;
  rankingScore: number;
};

@Injectable()
export class SearchRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findTagIdBySlug(slug: string): Promise<string | undefined> {
    const [row] = await this.dbClient.db
      .select({ id: tags.id })
      .from(tags)
      .where(eq(tags.slug, slug))
      .limit(1);
    return row?.id;
  }

  private contentAccessWhere(authenticated: boolean): SQL {
    return authenticated
      ? inArray(content_items.accessLevel, ['public', 'registered'])
      : eq(content_items.accessLevel, 'public');
  }

  async loadPublishedContentByLocaleKeys(
    keys: readonly { contentId: string; locale: LocaleCode }[],
    authenticated: boolean,
  ): Promise<Map<string, ContentSearchRow>> {
    if (keys.length === 0) {
      return new Map();
    }

    const contentIds = [...new Set(keys.map((key) => key.contentId))];
    const rows = await this.dbClient.db
      .select({
        contentId: content_items.id,
        locale: content_translations.locale,
        type: content_items.type,
        title: content_translations.title,
        summary: content_translations.summary,
        slug: content_translations.slug,
      })
      .from(content_items)
      .innerJoin(content_translations, eq(content_translations.contentId, content_items.id))
      .where(
        and(
          inArray(content_items.id, contentIds),
          eq(content_items.status, 'published'),
          isNull(content_items.deletedAt),
          this.contentAccessWhere(authenticated),
        ),
      );

    const keySet = new Set(keys.map((key) => `${key.contentId}:${key.locale}`));
    const map = new Map<string, ContentSearchRow>();
    for (const row of rows) {
      const mapKey = `${row.contentId}:${row.locale}`;
      if (!keySet.has(mapKey)) {
        continue;
      }
      map.set(mapKey, {
        contentId: row.contentId,
        locale: row.locale as LocaleCode,
        type: row.type,
        title: row.title,
        summary: row.summary,
        slug: row.slug,
      });
    }
    return map;
  }

  async loadPublishedLibraryByLocaleKeys(
    keys: readonly { libraryItemId: string; locale: LocaleCode }[],
  ): Promise<Map<string, LibrarySearchRow>> {
    if (keys.length === 0) {
      return new Map();
    }

    const itemIds = [...new Set(keys.map((key) => key.libraryItemId))];
    const rows = await this.dbClient.db
      .select({
        libraryItemId: library_items.id,
        locale: library_item_translations.locale,
        itemType: library_items.itemType,
        title: library_item_translations.title,
        url: library_items.url,
      })
      .from(library_items)
      .innerJoin(
        library_item_translations,
        eq(library_item_translations.libraryItemId, library_items.id),
      )
      .where(
        and(
          inArray(library_items.id, itemIds),
          eq(library_items.status, 'published'),
          isNull(library_items.deletedAt),
        ),
      );

    const keySet = new Set(keys.map((key) => `${key.libraryItemId}:${key.locale}`));
    const map = new Map<string, LibrarySearchRow>();
    for (const row of rows) {
      const mapKey = `${row.libraryItemId}:${row.locale}`;
      if (!keySet.has(mapKey)) {
        continue;
      }
      map.set(mapKey, {
        libraryItemId: row.libraryItemId,
        locale: row.locale as LocaleCode,
        itemType: row.itemType,
        title: row.title,
        url: row.url,
      });
    }
    return map;
  }

  private normalizeQueryTerm(q: string): string {
    return q.trim().toLowerCase();
  }

  async searchContentFallback(params: FallbackSearchParams): Promise<FallbackHit[]> {
    const term = this.normalizeQueryTerm(params.q);
    if (term.length === 0) {
      return [];
    }

    const filters: SQL[] = [
      eq(content_items.status, 'published'),
      isNull(content_items.deletedAt),
      this.contentAccessWhere(params.authenticated),
      eq(content_translations.locale, params.locale),
      sql`${content_translations.titleNorm} % ${term}`,
    ];

    if (params.categoryId !== undefined) {
      filters.push(eq(content_items.categoryId, params.categoryId));
    }
    if (params.tagId !== undefined) {
      filters.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(content_tags)
            .where(
              and(
                eq(content_tags.contentId, content_items.id),
                eq(content_tags.tagId, params.tagId),
              ),
            ),
        ),
      );
    }

    const similarityExpr = sql<number>`similarity(${content_translations.titleNorm}, ${term})`;

    const rows = await this.dbClient.db
      .select({
        contentId: content_items.id,
        locale: content_translations.locale,
        score: similarityExpr,
      })
      .from(content_translations)
      .innerJoin(content_items, eq(content_translations.contentId, content_items.id))
      .where(and(...filters))
      .orderBy(desc(similarityExpr), desc(content_items.id))
      .limit(params.limit)
      .offset(params.offset);

    return rows.map((row) => ({
      kind: 'content' as const,
      entityId: row.contentId,
      locale: row.locale as LocaleCode,
      rankingScore: Number(row.score),
    }));
  }

  async searchLibraryFallback(params: FallbackSearchParams): Promise<FallbackHit[]> {
    const term = this.normalizeQueryTerm(params.q);
    if (term.length === 0) {
      return [];
    }

    const filters: SQL[] = [
      eq(library_items.status, 'published'),
      isNull(library_items.deletedAt),
      eq(library_item_translations.locale, params.locale),
      sql`${library_item_translations.titleNorm} % ${term}`,
    ];

    if (params.categoryId !== undefined) {
      filters.push(eq(library_items.categoryId, params.categoryId));
    }

    const similarityExpr = sql<number>`similarity(${library_item_translations.titleNorm}, ${term})`;

    const rows = await this.dbClient.db
      .select({
        libraryItemId: library_items.id,
        locale: library_item_translations.locale,
        score: similarityExpr,
      })
      .from(library_item_translations)
      .innerJoin(library_items, eq(library_item_translations.libraryItemId, library_items.id))
      .where(and(...filters))
      .orderBy(desc(similarityExpr), desc(library_items.id))
      .limit(params.limit)
      .offset(params.offset);

    return rows.map((row) => ({
      kind: 'library' as const,
      entityId: row.libraryItemId,
      locale: row.locale as LocaleCode,
      rankingScore: Number(row.score),
    }));
  }

  async countContentFallback(
    params: Omit<FallbackSearchParams, 'limit' | 'offset'>,
  ): Promise<number> {
    const term = this.normalizeQueryTerm(params.q);
    if (term.length === 0) {
      return 0;
    }

    const filters: SQL[] = [
      eq(content_items.status, 'published'),
      isNull(content_items.deletedAt),
      this.contentAccessWhere(params.authenticated),
      eq(content_translations.locale, params.locale),
      sql`${content_translations.titleNorm} % ${term}`,
    ];

    if (params.categoryId !== undefined) {
      filters.push(eq(content_items.categoryId, params.categoryId));
    }
    if (params.tagId !== undefined) {
      filters.push(
        exists(
          this.dbClient.db
            .select({ one: sql`1` })
            .from(content_tags)
            .where(
              and(
                eq(content_tags.contentId, content_items.id),
                eq(content_tags.tagId, params.tagId),
              ),
            ),
        ),
      );
    }

    const [row] = await this.dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(content_translations)
      .innerJoin(content_items, eq(content_translations.contentId, content_items.id))
      .where(and(...filters));

    return row?.count ?? 0;
  }

  async countLibraryFallback(
    params: Omit<FallbackSearchParams, 'limit' | 'offset'>,
  ): Promise<number> {
    const term = this.normalizeQueryTerm(params.q);
    if (term.length === 0) {
      return 0;
    }

    const filters: SQL[] = [
      eq(library_items.status, 'published'),
      isNull(library_items.deletedAt),
      eq(library_item_translations.locale, params.locale),
      sql`${library_item_translations.titleNorm} % ${term}`,
    ];

    if (params.categoryId !== undefined) {
      filters.push(eq(library_items.categoryId, params.categoryId));
    }

    const [row] = await this.dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(library_item_translations)
      .innerJoin(library_items, eq(library_item_translations.libraryItemId, library_items.id))
      .where(and(...filters));

    return row?.count ?? 0;
  }
}

export function mergeFallbackHits(
  contentHits: FallbackHit[],
  libraryHits: FallbackHit[],
  limit: number,
  offset: number,
): FallbackHit[] {
  const merged = [...contentHits, ...libraryHits].sort((a, b) => {
    if (b.rankingScore !== a.rankingScore) {
      return b.rankingScore - a.rankingScore;
    }
    return b.entityId.localeCompare(a.entityId);
  });
  return merged.slice(offset, offset + limit);
}

export function contentLocaleKey(contentId: string, locale: LocaleCode): string {
  return `${contentId}:${locale}`;
}

export function libraryLocaleKey(libraryItemId: string, locale: LocaleCode): string {
  return `${libraryItemId}:${locale}`;
}
