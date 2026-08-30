import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  LOCALE_CODES,
  type AdminCategoryRow,
  type AdminCategoryTranslations,
  type AdminTagRow,
  type AdminTagTranslations,
  type CategoryTreeNode,
  type CreateCategoryRequest,
  type CreateTagRequest,
  type LocaleCode,
  type PatchCategoryRequest,
  type PatchTagRequest,
} from '@knowhub/contracts';

import { throwTaxonomyDomainError } from './taxonomy-domain.error';
import { resolveCategoryTranslation, resolveTagTranslation } from './taxonomy-locale';
import {
  assertActivationTranslations,
  assertCategoryDepthAllowed,
  assertSubtreeFitsMaxDepth,
  mergeTranslationMaps,
} from './taxonomy-rules';
import {
  TaxonomyRepository,
  type CategoryRow,
  type CategoryTranslationRow,
  type TagRow,
  type TagTranslationRow,
} from './taxonomy.repository';

function translationMapFromRows(
  rows: Awaited<ReturnType<TaxonomyRepository['listTranslations']>>,
): Map<LocaleCode, { name: string; description: string | null }> {
  const map = new Map<LocaleCode, { name: string; description: string | null }>();
  for (const row of rows) {
    map.set(row.locale, { name: row.name, description: row.description });
  }
  return map;
}

function buildSubtreeRelativeDepth(rootId: string, rows: CategoryRow[]): number {
  const byParent = new Map<string | null, CategoryRow[]>();
  for (const row of rows) {
    const key = row.parentId;
    const list = byParent.get(key) ?? [];
    list.push(row);
    byParent.set(key, list);
  }

  function maxDepthFrom(id: string, current: number): number {
    const children = byParent.get(id) ?? [];
    if (children.length === 0) {
      return current;
    }
    let deepest = current;
    for (const child of children) {
      deepest = Math.max(deepest, maxDepthFrom(child.id, current + 1));
    }
    return deepest;
  }

  return maxDepthFrom(rootId, 0);
}

function collectDescendantIds(rootId: string, rows: CategoryRow[]): Set<string> {
  const byParent = new Map<string | null, CategoryRow[]>();
  for (const row of rows) {
    const list = byParent.get(row.parentId) ?? [];
    list.push(row);
    byParent.set(row.parentId, list);
  }
  const ids = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const children = byParent.get(id) ?? [];
    for (const child of children) {
      ids.add(child.id);
      stack.push(child.id);
    }
  }
  return ids;
}

@Injectable()
export class TaxonomyService {
  constructor(private readonly repository: TaxonomyRepository) {}

  async resolveDepthForParent(parentId: string | null): Promise<number> {
    if (parentId === null) {
      return 0;
    }
    const parent = await this.repository.findCategoryById(parentId);
    if (parent === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }
    const depth = parent.depth + 1;
    assertCategoryDepthAllowed(depth);
    return depth;
  }

  async create(input: CreateCategoryRequest): Promise<CategoryRow> {
    const parentId = input.parentId ?? null;
    const depth = await this.resolveDepthForParent(parentId);
    const isActive = input.isActive ?? true;
    const sortOrder = input.sortOrder ?? 0;
    const icon = input.icon ?? null;

    const translations = mergeTranslationMaps(new Map(), input.translations);
    if (isActive) {
      assertActivationTranslations(translations);
    }

    try {
      const row = await this.repository.insertCategory({
        parentId,
        slug: input.slug,
        depth,
        sortOrder,
        icon,
        isActive,
      });
      for (const locale of LOCALE_CODES) {
        const tr = translations.get(locale);
        if (tr !== undefined) {
          await this.repository.upsertTranslation({
            categoryId: row.id,
            locale,
            name: tr.name,
            description: tr.description,
          });
        }
      }
      return row;
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.SLUG_TAKEN);
      }
      if (this.repository.isForeignKeyViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
      }
      throw error;
    }
  }

  async patch(categoryId: string, input: PatchCategoryRequest): Promise<CategoryRow> {
    const existing = await this.repository.findCategoryById(categoryId);
    if (existing === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }

    const allRows = await this.repository.listAllCategories();
    const descendants = collectDescendantIds(categoryId, allRows);

    let depth = existing.depth;
    let parentId = existing.parentId;

    if (input.parentId !== undefined) {
      const nextParentId = input.parentId;
      if (nextParentId === categoryId) {
        throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'parentId', code: 'INVALID_PARENT' }],
        });
      }
      if (nextParentId !== null && descendants.has(nextParentId)) {
        throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'parentId', code: 'INVALID_PARENT' }],
        });
      }
      parentId = nextParentId;
      depth = await this.resolveDepthForParent(parentId);
      const relativeDepth = buildSubtreeRelativeDepth(categoryId, allRows);
      assertSubtreeFitsMaxDepth(depth, relativeDepth);
    }

    const existingTranslations = translationMapFromRows(
      await this.repository.listTranslations(categoryId),
    );
    const mergedTranslations = mergeTranslationMaps(existingTranslations, input.translations);
    const nextIsActive = input.isActive ?? existing.isActive;
    if (nextIsActive) {
      assertActivationTranslations(mergedTranslations);
    }

    const patch: Parameters<TaxonomyRepository['updateCategory']>[1] = {};
    if (input.parentId !== undefined) {
      patch.parentId = parentId;
      patch.depth = depth;
    }
    if (input.slug !== undefined) {
      patch.slug = input.slug;
    }
    if (input.sortOrder !== undefined) {
      patch.sortOrder = input.sortOrder;
    }
    if (input.icon !== undefined) {
      patch.icon = input.icon;
    }
    if (input.isActive !== undefined) {
      patch.isActive = input.isActive;
    }

    try {
      const row =
        Object.keys(patch).length > 0
          ? await this.repository.updateCategory(categoryId, patch)
          : existing;

      if (input.translations !== undefined) {
        for (const locale of LOCALE_CODES) {
          const tr = mergedTranslations.get(locale);
          if (tr !== undefined) {
            await this.repository.upsertTranslation({
              categoryId,
              locale,
              name: tr.name,
              description: tr.description,
            });
          }
        }
      }

      if (input.parentId !== undefined && descendants.size > 0) {
        await this.redepthDescendants(categoryId, depth, allRows);
      }

      return row;
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.SLUG_TAKEN);
      }
      if (this.repository.isForeignKeyViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
      }
      throw error;
    }
  }

  private async redepthDescendants(
    rootId: string,
    rootDepth: number,
    allRows: CategoryRow[],
  ): Promise<void> {
    const byParent = new Map<string | null, CategoryRow[]>();
    for (const row of allRows) {
      const list = byParent.get(row.parentId) ?? [];
      list.push(row);
      byParent.set(row.parentId, list);
    }

    const queue: { id: string; depth: number }[] = [];
    for (const child of byParent.get(rootId) ?? []) {
      queue.push({ id: child.id, depth: rootDepth + 1 });
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      assertCategoryDepthAllowed(current.depth);
      await this.repository.updateCategory(current.id, { depth: current.depth });
      for (const child of byParent.get(current.id) ?? []) {
        queue.push({ id: child.id, depth: current.depth + 1 });
      }
    }
  }

  async delete(categoryId: string): Promise<void> {
    const existing = await this.repository.findCategoryById(categoryId);
    if (existing === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }

    const childCount = await this.repository.countChildren(categoryId);
    if (childCount > 0) {
      throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'id', code: 'CATEGORY_HAS_CHILDREN' }],
      });
    }

    await this.repository.deleteCategory(categoryId);
  }

  toTreeNode(
    row: CategoryRow,
    requestedLocale: LocaleCode,
    translationsByCategory: Map<string, CategoryTranslationRow[]>,
    children: CategoryTreeNode[],
  ): CategoryTreeNode {
    const translations = translationsByCategory.get(row.id) ?? [];
    const resolved = resolveCategoryTranslation(translations, requestedLocale);
    const name = resolved?.translation.name ?? row.slug;
    const description = resolved?.translation.description ?? null;

    return {
      id: row.id,
      slug: row.slug,
      depth: row.depth,
      sortOrder: row.sortOrder,
      icon: row.icon,
      isActive: row.isActive,
      name,
      description,
      children,
    };
  }

  /**
   * `GET /admin/categories` (Phase 7 T12 — owner ruling 2026-08-30). Flat, includes
   * inactive categories, ordered `sortOrder` then `slug` — the same order
   * `listAllCategories` already returns for the write paths' depth/descendant walks. Each
   * row carries every locale it has a `category_translations` row for, not just one
   * resolved locale (`packages/contracts/src/taxonomy.ts`'s `adminCategoryRowSchema`
   * header comment).
   */
  async listAdminCategories(): Promise<AdminCategoryRow[]> {
    const rows = await this.repository.listAllCategories();
    const ids = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForCategories(ids);

    const translationsByCategory = new Map<string, CategoryTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByCategory.get(tr.categoryId) ?? [];
      list.push(tr);
      translationsByCategory.set(tr.categoryId, list);
    }

    return rows.map((row) => {
      const translations: AdminCategoryTranslations = {};
      for (const tr of translationsByCategory.get(row.id) ?? []) {
        translations[tr.locale] = { name: tr.name, description: tr.description };
      }
      return {
        id: row.id,
        parentId: row.parentId,
        slug: row.slug,
        depth: row.depth,
        sortOrder: row.sortOrder,
        icon: row.icon,
        isActive: row.isActive,
        translations,
      };
    });
  }

  async createTag(input: CreateTagRequest): Promise<TagRow> {
    try {
      const row = await this.repository.insertTag({ slug: input.slug });
      for (const locale of LOCALE_CODES) {
        const tr = input.translations[locale];
        if (tr !== undefined) {
          await this.repository.upsertTagTranslation({
            tagId: row.id,
            locale,
            name: tr.name,
          });
        }
      }
      return row;
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }
  }

  async patchTag(tagId: string, input: PatchTagRequest): Promise<TagRow> {
    const existing = await this.repository.findTagById(tagId);
    if (existing === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }

    try {
      const row =
        input.slug !== undefined
          ? await this.repository.updateTag(tagId, { slug: input.slug })
          : existing;

      if (input.translations !== undefined) {
        for (const locale of LOCALE_CODES) {
          const tr = input.translations[locale];
          if (tr !== undefined) {
            await this.repository.upsertTagTranslation({
              tagId,
              locale,
              name: tr.name,
            });
          }
        }
      }

      return row;
    } catch (error) {
      if (this.repository.isUniqueViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.SLUG_TAKEN);
      }
      throw error;
    }
  }

  async deleteTag(tagId: string): Promise<void> {
    const existing = await this.repository.findTagById(tagId);
    if (existing === undefined) {
      throwTaxonomyDomainError(ErrorCode.NOT_FOUND);
    }

    const linkCount = await this.repository.countContentTagLinks(tagId);
    if (linkCount > 0) {
      throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'id', code: 'TAG_IN_USE' }],
      });
    }

    await this.repository.deleteTag(tagId);
  }

  toTagPublicItem(
    row: TagRow,
    requestedLocale: LocaleCode,
    translations: Awaited<ReturnType<TaxonomyRepository['listTagTranslations']>>,
  ): { id: string; slug: string; usageCount: number; name: string } {
    const resolved = resolveTagTranslation(translations, requestedLocale);
    return {
      id: row.id,
      slug: row.slug,
      usageCount: row.usageCount,
      name: resolved?.translation.name ?? row.slug,
    };
  }

  /**
   * `GET /admin/tags` (Phase 7 T12b — owner ruling 2026-08-30, same unit as
   * `listAdminCategories`). Ordered by `usage_count` desc then `slug` — the same order
   * `listTagsByUsageDesc` already returns for the public `GET /tags`. Each row carries
   * every locale it has a `tag_translations` row for, built directly from the raw rows —
   * deliberately NOT via `resolveTagTranslation`, which fallback-borrows another locale's
   * text for a missing one. That borrowing is correct for the public single-locale
   * `name`, and wrong here: an admin edit form must see a missing locale as missing, never
   * pre-filled with a borrowed string that a subsequent `PATCH` would then persist as if it
   * were a genuine translation for that locale.
   */
  async listAdminTags(): Promise<AdminTagRow[]> {
    const rows = await this.repository.listTagsByUsageDesc();
    const ids = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForTags(ids);

    const translationsByTag = new Map<string, TagTranslationRow[]>();
    for (const tr of translationRows) {
      const list = translationsByTag.get(tr.tagId) ?? [];
      list.push(tr);
      translationsByTag.set(tr.tagId, list);
    }

    return rows.map((row) => {
      const translations: AdminTagTranslations = {};
      for (const tr of translationsByTag.get(row.id) ?? []) {
        translations[tr.locale] = { name: tr.name };
      }
      return {
        id: row.id,
        slug: row.slug,
        usageCount: row.usageCount,
        translations,
      };
    });
  }
}
