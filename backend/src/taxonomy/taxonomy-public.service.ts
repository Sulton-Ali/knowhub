import { Injectable } from '@nestjs/common';

import type {
  CategoriesResponse,
  CategoryTreeNode,
  LocaleCode,
  TagsResponse,
} from '@knowhub/contracts';

import { TaxonomyRepository, type CategoryRow } from './taxonomy.repository';
import { TaxonomyService } from './taxonomy.service';

function groupTranslationsByCategory(
  rows: Awaited<ReturnType<TaxonomyRepository['listTranslationsForCategories']>>,
): Map<string, typeof rows> {
  const map = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = map.get(row.categoryId) ?? [];
    list.push(row);
    map.set(row.categoryId, list);
  }
  return map;
}

function buildTree(
  rows: CategoryRow[],
  parentId: string | null,
  requestedLocale: LocaleCode,
  translationsByCategory: Map<
    string,
    Awaited<ReturnType<TaxonomyRepository['listTranslationsForCategories']>>
  >,
  taxonomy: TaxonomyService,
): CategoryTreeNode[] {
  const siblings = rows
    .filter((row) => row.parentId === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug));

  return siblings.map((row) =>
    taxonomy.toTreeNode(
      row,
      requestedLocale,
      translationsByCategory,
      buildTree(rows, row.id, requestedLocale, translationsByCategory, taxonomy),
    ),
  );
}

@Injectable()
export class TaxonomyPublicService {
  constructor(
    private readonly repository: TaxonomyRepository,
    private readonly taxonomy: TaxonomyService,
  ) {}

  async listCategoryTree(requestedLocale: LocaleCode): Promise<CategoriesResponse> {
    const rows = await this.repository.listActiveCategories();
    const ids = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForCategories(ids);
    const translationsByCategory = groupTranslationsByCategory(translationRows);

    const data = buildTree(rows, null, requestedLocale, translationsByCategory, this.taxonomy);
    return {
      data,
      meta: { hasMore: false },
    };
  }

  async listTags(requestedLocale: LocaleCode): Promise<TagsResponse> {
    const rows = await this.repository.listTagsByUsageDesc();
    const ids = rows.map((row) => row.id);
    const translationRows = await this.repository.listTranslationsForTags(ids);
    const byTag = new Map<string, typeof translationRows>();
    for (const row of translationRows) {
      const list = byTag.get(row.tagId) ?? [];
      list.push(row);
      byTag.set(row.tagId, list);
    }

    const data = rows.map((row) =>
      this.taxonomy.toTagPublicItem(row, requestedLocale, byTag.get(row.id) ?? []),
    );
    return {
      data,
      meta: { hasMore: false },
    };
  }
}
