import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, max, ne } from 'drizzle-orm';

import type { AccessLevel, ContentStatus, ContentType, LocaleCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  content_items,
  content_revisions,
  content_translations,
} from '../db/schema/content.schema';

export type ContentItemRow = typeof content_items.$inferSelect;
export type ContentTranslationRow = typeof content_translations.$inferSelect;

export type InsertContentItemInput = {
  authorId: string;
  categoryId: string;
  type: ContentType;
  originalLocale: LocaleCode;
  accessLevel: AccessLevel;
  videoProvider?: 'youtube' | 'vimeo' | 'self_hosted' | null;
  videoUrl?: string | null;
  videoId?: string | null;
};

export type UpdateContentItemPatch = {
  categoryId?: string;
  coverMediaId?: string | null;
  videoProvider?: 'youtube' | 'vimeo' | 'self_hosted' | null;
  videoUrl?: string | null;
  videoId?: string | null;
  accessLevel?: AccessLevel;
  readingTimeMinutes?: number | null;
  status?: ContentStatus;
  publishedAt?: Date | null;
  deletedAt?: Date | null;
};

export type UpsertTranslationInput = {
  contentId: string;
  locale: LocaleCode;
  title: string;
  slug: string;
  summary: string | null;
  bodyJson: unknown;
  bodyHtml: string;
  bodyText: string;
};

export type InsertRevisionInput = {
  contentId: string;
  revisionNo: number;
  snapshot: unknown;
  status: ContentStatus;
  createdBy: string;
};

@Injectable()
export class ContentRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insertItem(input: InsertContentItemInput): Promise<ContentItemRow> {
    const [row] = await this.dbClient.db
      .insert(content_items)
      .values({
        authorId: input.authorId,
        categoryId: input.categoryId,
        type: input.type,
        originalLocale: input.originalLocale,
        accessLevel: input.accessLevel,
        status: 'draft',
        videoProvider: input.videoProvider ?? null,
        videoUrl: input.videoUrl ?? null,
        videoId: input.videoId ?? null,
      })
      .returning();
    if (!row) {
      throw new Error('content_items insert returned no row');
    }
    return row;
  }

  async findItemById(contentId: string): Promise<ContentItemRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(content_items)
      .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
      .limit(1);
    return row;
  }

  async listItemsByAuthor(authorId: string): Promise<ContentItemRow[]> {
    return this.dbClient.db
      .select()
      .from(content_items)
      .where(and(eq(content_items.authorId, authorId), isNull(content_items.deletedAt)))
      .orderBy(desc(content_items.updatedAt));
  }

  async updateItem(contentId: string, patch: UpdateContentItemPatch): Promise<ContentItemRow> {
    const [row] = await this.dbClient.db
      .update(content_items)
      .set(patch)
      .where(and(eq(content_items.id, contentId), isNull(content_items.deletedAt)))
      .returning();
    if (!row) {
      throw new Error('content_items update returned no row');
    }
    return row;
  }

  async listTranslations(contentId: string): Promise<ContentTranslationRow[]> {
    return this.dbClient.db
      .select()
      .from(content_translations)
      .where(eq(content_translations.contentId, contentId));
  }

  async findTranslation(
    contentId: string,
    locale: LocaleCode,
  ): Promise<ContentTranslationRow | undefined> {
    const [row] = await this.dbClient.db
      .select()
      .from(content_translations)
      .where(
        and(eq(content_translations.contentId, contentId), eq(content_translations.locale, locale)),
      )
      .limit(1);
    return row;
  }

  async upsertTranslation(input: UpsertTranslationInput): Promise<ContentTranslationRow> {
    const [row] = await this.dbClient.db
      .insert(content_translations)
      .values({
        contentId: input.contentId,
        locale: input.locale,
        title: input.title,
        slug: input.slug,
        summary: input.summary,
        bodyJson: input.bodyJson,
        bodyHtml: input.bodyHtml,
        bodyText: input.bodyText,
      })
      .onConflictDoUpdate({
        target: [content_translations.contentId, content_translations.locale],
        set: {
          title: input.title,
          slug: input.slug,
          summary: input.summary,
          bodyJson: input.bodyJson,
          bodyHtml: input.bodyHtml,
          bodyText: input.bodyText,
        },
      })
      .returning();
    if (!row) {
      throw new Error('content_translations upsert returned no row');
    }
    return row;
  }

  async deleteTranslation(contentId: string, locale: LocaleCode): Promise<boolean> {
    const deleted = await this.dbClient.db
      .delete(content_translations)
      .where(
        and(eq(content_translations.contentId, contentId), eq(content_translations.locale, locale)),
      )
      .returning({ id: content_translations.id });
    return deleted.length > 0;
  }

  async slugTakenByOtherContent(
    locale: LocaleCode,
    slug: string,
    contentId: string,
  ): Promise<boolean> {
    const [row] = await this.dbClient.db
      .select({ id: content_translations.id })
      .from(content_translations)
      .where(
        and(
          eq(content_translations.locale, locale),
          eq(content_translations.slug, slug),
          ne(content_translations.contentId, contentId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async nextRevisionNo(contentId: string): Promise<number> {
    const [row] = await this.dbClient.db
      .select({ maxNo: max(content_revisions.revisionNo) })
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    const current = row?.maxNo ?? 0;
    return current + 1;
  }

  async insertRevision(input: InsertRevisionInput): Promise<void> {
    await this.dbClient.db.insert(content_revisions).values({
      contentId: input.contentId,
      revisionNo: input.revisionNo,
      snapshot: input.snapshot,
      status: input.status,
      createdBy: input.createdBy,
    });
  }

  isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code: string }).code === '23505'
    );
  }
}
