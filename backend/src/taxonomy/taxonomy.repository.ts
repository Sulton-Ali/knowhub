import { Inject, Injectable } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';

import type { LocaleCode } from '@knowhub/contracts';
import { ErrorCode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { categories, category_translations } from '../db/schema/taxonomy.schema';
import { throwTaxonomyDomainError } from './taxonomy-domain.error';

export type CategoryRow = typeof categories.$inferSelect;
export type CategoryTranslationRow = typeof category_translations.$inferSelect;

export type UpsertCategoryTranslationInput = {
  categoryId: string;
  locale: LocaleCode;
  name: string;
  description: string | null;
};

export type InsertCategoryInput = {
  parentId: string | null;
  slug: string;
  depth: number;
  sortOrder: number;
  icon: string | null;
  isActive: boolean;
};

export type UpdateCategoryPatch = {
  parentId?: string | null;
  slug?: string;
  depth?: number;
  sortOrder?: number;
  icon?: string | null;
  isActive?: boolean;
};

@Injectable()
export class TaxonomyRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DbClient) {}

  async findCategoryById(id: string): Promise<CategoryRow | undefined> {
    const [row] = await this.db.db.select().from(categories).where(eq(categories.id, id)).limit(1);
    return row;
  }

  async listAllCategories(): Promise<CategoryRow[]> {
    return this.db.db.select().from(categories).orderBy(categories.sortOrder, categories.slug);
  }

  async listActiveCategories(): Promise<CategoryRow[]> {
    return this.db.db
      .select()
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(categories.sortOrder, categories.slug);
  }

  async listTranslationsForCategories(categoryIds: string[]): Promise<CategoryTranslationRow[]> {
    if (categoryIds.length === 0) {
      return [];
    }
    return this.db.db
      .select()
      .from(category_translations)
      .where(inArray(category_translations.categoryId, categoryIds));
  }

  async listTranslations(categoryId: string): Promise<CategoryTranslationRow[]> {
    return this.db.db
      .select()
      .from(category_translations)
      .where(eq(category_translations.categoryId, categoryId));
  }

  async countChildren(categoryId: string): Promise<number> {
    const [row] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(categories)
      .where(eq(categories.parentId, categoryId));
    return row?.count ?? 0;
  }

  async insertCategory(input: InsertCategoryInput): Promise<CategoryRow> {
    const [row] = await this.db.db
      .insert(categories)
      .values({
        parentId: input.parentId,
        slug: input.slug,
        depth: input.depth,
        sortOrder: input.sortOrder,
        icon: input.icon,
        isActive: input.isActive,
      })
      .returning();
    if (!row) {
      throw new Error('categories insert returned no row');
    }
    return row;
  }

  async updateCategory(id: string, patch: UpdateCategoryPatch): Promise<CategoryRow> {
    const [row] = await this.db.db
      .update(categories)
      .set(patch)
      .where(eq(categories.id, id))
      .returning();
    if (!row) {
      throw new Error('categories update returned no row');
    }
    return row;
  }

  async upsertTranslation(input: UpsertCategoryTranslationInput): Promise<void> {
    await this.db.db
      .insert(category_translations)
      .values({
        categoryId: input.categoryId,
        locale: input.locale,
        name: input.name,
        description: input.description,
      })
      .onConflictDoUpdate({
        target: [category_translations.categoryId, category_translations.locale],
        set: {
          name: input.name,
          description: input.description,
        },
      });
  }

  async deleteCategory(id: string): Promise<void> {
    try {
      await this.db.db.delete(categories).where(eq(categories.id, id));
    } catch (error) {
      if (this.isForeignKeyViolation(error)) {
        throwTaxonomyDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'id', code: 'CATEGORY_IN_USE' }],
        });
      }
      throw error;
    }
  }

  private pgErrorCode(error: unknown): string | undefined {
    let current: unknown = error;
    for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth += 1) {
      if (typeof current === 'object' && current !== null) {
        const code = (current as { code?: unknown }).code;
        if (typeof code === 'string' && /^\d{5}$/.test(code)) {
          return code;
        }
        const message = (current as { message?: unknown }).message;
        if (typeof message === 'string') {
          if (
            message.includes('23503') ||
            message.includes('23001') ||
            message.includes('violates foreign key constraint') ||
            message.includes('violates RESTRICT')
          ) {
            return '23503';
          }
          if (message.includes('23505') || message.includes('duplicate key value')) {
            return '23505';
          }
        }
        current = (current as { cause?: unknown }).cause;
      } else {
        break;
      }
    }
    return undefined;
  }

  isUniqueViolation(error: unknown): boolean {
    return this.pgErrorCode(error) === '23505';
  }

  isForeignKeyViolation(error: unknown): boolean {
    const code = this.pgErrorCode(error);
    return code === '23503' || code === '23001';
  }
}
