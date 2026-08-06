import { Inject, Injectable } from '@nestjs/common';
import type { LocaleCode } from '@knowhub/contracts';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';

import { content_items, content_tags, content_translations } from '../db/schema/content.schema';
import { library_items, library_item_translations } from '../db/schema/library.schema';
import { tag_translations } from '../db/schema/taxonomy.schema';
import { DRIZZLE } from '../db/db.constants';
import type { DbClient } from '../db/client';
import type { DbTransaction } from './search-outbox.types';
import { meiliIndexUid, type Phase3SearchIndexLogicalName } from './index-settings';
import { searchDocumentId } from './search-document-id';
import type { MeiliBatchPlan, SearchOutboxRow } from './search-drain.types';

type DbLike = DbClient['db'] | DbTransaction;

@Injectable()
export class SearchDrainDocumentBuilder {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * Full reindex: published rows only, same document shape as outbox drain upserts.
   * Invokes `consume` once per batch of parent entities (not per Meili batch size).
   */
  async forEachPublishedDocumentBatch(
    logicalName: Phase3SearchIndexLogicalName,
    entityBatchSize: number,
    consume: (documents: Array<Record<string, unknown>>) => Promise<void>,
  ): Promise<void> {
    if (logicalName === 'content') {
      await this.forEachPublishedContentEntityBatch(entityBatchSize, consume);
      return;
    }
    await this.forEachPublishedLibraryEntityBatch(entityBatchSize, consume);
  }

  private async forEachPublishedContentEntityBatch(
    entityBatchSize: number,
    consume: (documents: Array<Record<string, unknown>>) => Promise<void>,
  ): Promise<void> {
    const db = this.dbClient.db;
    let lastId: string | undefined;

    for (;;) {
      const conditions = [eq(content_items.status, 'published'), isNull(content_items.deletedAt)];
      if (lastId !== undefined) {
        conditions.push(gt(content_items.id, lastId));
      }

      const rows = await db
        .select({ id: content_items.id })
        .from(content_items)
        .where(and(...conditions))
        .orderBy(content_items.id)
        .limit(entityBatchSize);

      if (rows.length === 0) {
        return;
      }

      const documents: Array<Record<string, unknown>> = [];
      for (const row of rows) {
        const plan: MeiliBatchPlan = { indexUid: '', upserts: [], deleteIds: [] };
        await this.planContentUpsert(plan, row.id, null);
        documents.push(...plan.upserts);
      }
      await consume(documents);

      lastId = rows[rows.length - 1]!.id;
      if (rows.length < entityBatchSize) {
        return;
      }
    }
  }

  private async forEachPublishedLibraryEntityBatch(
    entityBatchSize: number,
    consume: (documents: Array<Record<string, unknown>>) => Promise<void>,
  ): Promise<void> {
    const db = this.dbClient.db;
    let lastId: string | undefined;

    for (;;) {
      const conditions = [eq(library_items.status, 'published'), isNull(library_items.deletedAt)];
      if (lastId !== undefined) {
        conditions.push(gt(library_items.id, lastId));
      }

      const rows = await db
        .select({ id: library_items.id })
        .from(library_items)
        .where(and(...conditions))
        .orderBy(library_items.id)
        .limit(entityBatchSize);

      if (rows.length === 0) {
        return;
      }

      const documents: Array<Record<string, unknown>> = [];
      for (const row of rows) {
        const plan: MeiliBatchPlan = { indexUid: '', upserts: [], deleteIds: [] };
        await this.planLibraryUpsert(plan, row.id, null);
        documents.push(...plan.upserts);
      }
      await consume(documents);

      lastId = rows[rows.length - 1]!.id;
      if (rows.length < entityBatchSize) {
        return;
      }
    }
  }

  async planForRows(
    rows: SearchOutboxRow[],
    indexPrefix: string,
  ): Promise<Map<string, MeiliBatchPlan>> {
    const plans = new Map<string, MeiliBatchPlan>();

    for (const row of rows) {
      const entity = row.entity as 'content' | 'library' | string;
      if (entity !== 'content' && entity !== 'library') {
        continue;
      }

      const logicalName = entity as Phase3SearchIndexLogicalName;
      const indexUid = meiliIndexUid(indexPrefix, logicalName);
      let plan = plans.get(indexUid);
      if (!plan) {
        plan = { indexUid, upserts: [], deleteIds: [] };
        plans.set(indexUid, plan);
      }

      if (row.op === 'delete') {
        const ids = await this.documentIdsForEntity(entity, row.entityId, row.locale);
        for (const id of ids) {
          if (!plan.deleteIds.includes(id)) {
            plan.deleteIds.push(id);
          }
        }
        continue;
      }

      const upsertPlan = await this.planUpsert(entity, row.entityId, row.locale, indexPrefix);
      for (const id of upsertPlan.deleteIds) {
        if (!plan.deleteIds.includes(id)) {
          plan.deleteIds.push(id);
        }
      }
      for (const doc of upsertPlan.upserts) {
        const docId = doc['id'];
        if (typeof docId !== 'string') {
          continue;
        }
        plan.deleteIds = plan.deleteIds.filter((existing) => existing !== docId);
        const existingIdx = plan.upserts.findIndex((entry) => entry['id'] === docId);
        if (existingIdx >= 0) {
          plan.upserts[existingIdx] = doc;
        } else {
          plan.upserts.push(doc);
        }
      }
    }

    for (const plan of plans.values()) {
      plan.deleteIds = plan.deleteIds.filter((id) => !plan.upserts.some((doc) => doc['id'] === id));
    }

    return plans;
  }

  private async planUpsert(
    entity: Phase3SearchIndexLogicalName,
    entityId: string,
    locale: LocaleCode | null,
    indexPrefix: string,
  ): Promise<MeiliBatchPlan> {
    const indexUid = meiliIndexUid(indexPrefix, entity);
    const plan: MeiliBatchPlan = { indexUid, upserts: [], deleteIds: [] };

    if (entity === 'content') {
      await this.planContentUpsert(plan, entityId, locale);
    } else {
      await this.planLibraryUpsert(plan, entityId, locale);
    }

    return plan;
  }

  private async planContentUpsert(
    plan: MeiliBatchPlan,
    contentId: string,
    localeFilter: LocaleCode | null,
  ): Promise<void> {
    const db = this.dbClient.db;
    const [item] = await db
      .select({
        id: content_items.id,
        type: content_items.type,
        authorId: content_items.authorId,
        categoryId: content_items.categoryId,
        status: content_items.status,
        viewCount: content_items.viewCount,
        publishedAt: content_items.publishedAt,
        deletedAt: content_items.deletedAt,
      })
      .from(content_items)
      .where(eq(content_items.id, contentId))
      .limit(1);

    const locales = await this.resolveContentLocales(db, contentId, localeFilter);
    if (item === undefined || item.deletedAt !== null || item.status !== 'published') {
      for (const locale of locales) {
        plan.deleteIds.push(searchDocumentId(contentId, locale));
      }
      return;
    }

    const translationConditions = [eq(content_translations.contentId, contentId)];
    if (localeFilter !== null) {
      translationConditions.push(eq(content_translations.locale, localeFilter));
    }
    const translations = await db
      .select()
      .from(content_translations)
      .where(and(...translationConditions));

    for (const translation of translations) {
      if (localeFilter !== null && translation.locale !== localeFilter) {
        continue;
      }
      const tagNames = await this.tagNamesForContent(db, contentId, translation.locale);
      const tagIds = await this.tagIdsForContent(db, contentId);
      plan.upserts.push({
        id: searchDocumentId(contentId, translation.locale),
        locale: translation.locale,
        type: item.type,
        categoryId: item.categoryId,
        tagIds,
        authorId: item.authorId,
        publishedAt: item.publishedAt ? item.publishedAt.getTime() : 0,
        viewCount: item.viewCount,
        title: translation.title,
        summary: translation.summary ?? '',
        body: translation.bodyText ?? '',
        tags: tagNames,
      });
    }
  }

  private async planLibraryUpsert(
    plan: MeiliBatchPlan,
    libraryItemId: string,
    localeFilter: LocaleCode | null,
  ): Promise<void> {
    const db = this.dbClient.db;
    const [item] = await db
      .select({
        id: library_items.id,
        categoryId: library_items.categoryId,
        itemType: library_items.itemType,
        contentLocale: library_items.contentLocale,
        publishedYear: library_items.publishedYear,
        status: library_items.status,
        deletedAt: library_items.deletedAt,
      })
      .from(library_items)
      .where(eq(library_items.id, libraryItemId))
      .limit(1);

    const locales = await this.resolveLibraryLocales(db, libraryItemId, localeFilter);
    if (item === undefined || item.deletedAt !== null || item.status !== 'published') {
      for (const locale of locales) {
        plan.deleteIds.push(searchDocumentId(libraryItemId, locale));
      }
      return;
    }

    const libraryTranslationConditions = [
      eq(library_item_translations.libraryItemId, libraryItemId),
    ];
    if (localeFilter !== null) {
      libraryTranslationConditions.push(eq(library_item_translations.locale, localeFilter));
    }
    const translations = await db
      .select()
      .from(library_item_translations)
      .where(and(...libraryTranslationConditions));

    for (const translation of translations) {
      if (localeFilter !== null && translation.locale !== localeFilter) {
        continue;
      }
      plan.upserts.push({
        id: searchDocumentId(libraryItemId, translation.locale),
        locale: translation.locale,
        itemType: item.itemType,
        categoryId: item.categoryId,
        contentLocale: item.contentLocale,
        publishedYear: item.publishedYear,
        title: translation.title,
        summary: translation.description,
        body: translation.description,
        tags: [],
      });
    }
  }

  private async documentIdsForEntity(
    entity: Phase3SearchIndexLogicalName,
    entityId: string,
    locale: LocaleCode | null,
  ): Promise<string[]> {
    const db = this.dbClient.db;
    if (entity === 'content') {
      const locales = await this.resolveContentLocales(db, entityId, locale);
      return locales.map((loc) => searchDocumentId(entityId, loc));
    }
    const locales = await this.resolveLibraryLocales(db, entityId, locale);
    return locales.map((loc) => searchDocumentId(entityId, loc));
  }

  private async resolveContentLocales(
    db: DbLike,
    contentId: string,
    locale: LocaleCode | null,
  ): Promise<LocaleCode[]> {
    if (locale !== null) {
      return [locale];
    }
    const rows = await db
      .select({ locale: content_translations.locale })
      .from(content_translations)
      .where(eq(content_translations.contentId, contentId));
    if (rows.length > 0) {
      return rows.map((row) => row.locale);
    }
    return ['uz', 'ru', 'en'];
  }

  private async resolveLibraryLocales(
    db: DbLike,
    libraryItemId: string,
    locale: LocaleCode | null,
  ): Promise<LocaleCode[]> {
    if (locale !== null) {
      return [locale];
    }
    const rows = await db
      .select({ locale: library_item_translations.locale })
      .from(library_item_translations)
      .where(eq(library_item_translations.libraryItemId, libraryItemId));
    if (rows.length > 0) {
      return rows.map((row) => row.locale);
    }
    return ['uz', 'ru', 'en'];
  }

  private async tagIdsForContent(db: DbLike, contentId: string): Promise<string[]> {
    const rows = await db
      .select({ tagId: content_tags.tagId })
      .from(content_tags)
      .where(eq(content_tags.contentId, contentId));
    return rows.map((row) => row.tagId);
  }

  private async tagNamesForContent(
    db: DbLike,
    contentId: string,
    locale: LocaleCode,
  ): Promise<string[]> {
    const tagIds = await this.tagIdsForContent(db, contentId);
    if (tagIds.length === 0) {
      return [];
    }
    const rows = await db
      .select({ name: tag_translations.name })
      .from(tag_translations)
      .where(and(inArray(tag_translations.tagId, tagIds), eq(tag_translations.locale, locale)));
    return rows.map((row) => row.name);
  }
}
