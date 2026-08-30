import { randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { seedDatabase } from './seed';
import {
  auth_user,
  categories,
  content_items,
  content_revisions,
  content_tags,
  content_translations,
  tags,
} from './schema';

const runLiveDb = process.env['KNOWHUB_LIVE_DB'] === '1';

const contentTables = [
  'content_items',
  'content_translations',
  'content_tags',
  'content_media',
  'content_revisions',
] as const;

describe.skipIf(!runLiveDb)('content tables (live Compose)', () => {
  let client: DbClient;
  const authorIds: string[] = [];
  const contentIds: string[] = [];

  beforeAll(() => {
    loadInfraEnvFiles();
    const url = process.env['DATABASE_URL'];
    if (!url) {
      throw new Error('DATABASE_URL is required when KNOWHUB_LIVE_DB=1');
    }
    client = createDbClient(url);
  });

  afterEach(async () => {
    while (contentIds.length > 0) {
      const contentId = contentIds.pop();
      if (contentId) {
        await client.db.delete(content_items).where(eq(content_items.id, contentId));
      }
    }
    while (authorIds.length > 0) {
      const authorId = authorIds.pop();
      if (authorId) {
        await client.db.delete(auth_user).where(eq(auth_user.id, authorId));
      }
    }
  });

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
  });

  async function createAuthor(): Promise<string> {
    const authorId = randomUUID();
    await client.db.insert(auth_user).values({
      id: authorId,
      name: 'Content Test Author',
      email: `content-test-${authorId}@example.com`,
    });
    authorIds.push(authorId);
    return authorId;
  }

  async function defaultCategoryId(): Promise<string> {
    await seedDatabase(client);
    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('expected seeded category');
    }
    return category.id;
  }

  async function insertDraftPost(authorId: string, categoryId: string): Promise<string> {
    const [item] = await client.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId,
        originalLocale: 'uz',
      })
      .returning({ id: content_items.id });
    if (!item) {
      throw new Error('failed to insert content_items fixture');
    }
    contentIds.push(item.id);
    return item.id;
  }

  it('has content tables after migrations', async () => {
    const result = await client.db.execute<{ tablename: string }>(sql`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename IN (${sql.join(
          contentTables.map((name) => sql`${name}`),
          sql`, `,
        )})
      ORDER BY tablename
    `);

    expect(result.rows.map((row) => row.tablename).sort()).toEqual([...contentTables].sort());
  });

  it('stores author_id as text referencing auth_user', async () => {
    const column = await client.db.execute<{ data_type: string }>(sql`
      SELECT data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'content_items'
        AND column_name = 'author_id'
    `);
    expect(column.rows[0]?.data_type).toBe('text');
  });

  it('has content_tr_trgm GIN index on title_norm', async () => {
    const index = await client.db.execute<{ indexdef: string }>(sql`
      SELECT indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname = 'content_tr_trgm'
    `);
    expect(index.rows).toHaveLength(1);
    expect(index.rows[0]?.indexdef).toContain('gin');
    expect(index.rows[0]?.indexdef).toContain('title_norm');
  });

  it('generates title_norm from title via kh_unaccent', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();
    const contentId = await insertDraftPost(authorId, categoryId);

    await client.db.insert(content_translations).values({
      contentId,
      locale: 'uz',
      title: 'Oʻzbek',
      slug: `uzbek-${randomUUID()}`,
    });

    const row = await client.db.execute<{ title_norm: string }>(sql`
      SELECT title_norm FROM content_translations WHERE content_id = ${contentId}
    `);
    expect(row.rows[0]?.title_norm).toBeTruthy();
    expect(row.rows[0]?.title_norm).not.toContain('ʻ');
  });

  it('rejects published content without published_at', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();

    let constraint: unknown;
    try {
      await client.db.insert(content_items).values({
        type: 'post',
        authorId,
        categoryId,
        originalLocale: 'uz',
        status: 'published',
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }
    expect(constraint).toBe('published_has_date');
  });

  it('rejects video rows without required provider fields', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();

    let constraint: unknown;
    try {
      await client.db.insert(content_items).values({
        type: 'video',
        authorId,
        categoryId,
        originalLocale: 'uz',
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }
    expect(constraint).toBe('video_fields_present');
  });

  it('rejects paid access without price and currency', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();

    let constraint: unknown;
    try {
      await client.db.insert(content_items).values({
        type: 'post',
        authorId,
        categoryId,
        originalLocale: 'uz',
        accessLevel: 'paid',
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }
    expect(constraint).toBe('paid_has_price');
  });

  it('rejects duplicate (locale, slug) on content_translations', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();
    const slug = `dup-slug-${randomUUID()}`;
    const contentA = await insertDraftPost(authorId, categoryId);
    const contentB = await insertDraftPost(authorId, categoryId);

    await client.db.insert(content_translations).values({
      contentId: contentA,
      locale: 'uz',
      title: 'First',
      slug,
    });

    let constraint: unknown;
    try {
      await client.db.insert(content_translations).values({
        contentId: contentB,
        locale: 'uz',
        title: 'Second',
        slug,
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }
    expect(constraint).toBe('content_translations_locale_slug_unique');
  });

  it('rejects duplicate (content_id, tag_id) on content_tags', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();
    const contentId = await insertDraftPost(authorId, categoryId);

    const [tag] = await client.db
      .insert(tags)
      .values({ slug: `content-tag-${randomUUID()}` })
      .returning({ id: tags.id });
    if (!tag) {
      throw new Error('failed to insert tag fixture');
    }

    await client.db.insert(content_tags).values({
      contentId,
      tagId: tag.id,
    });

    let constraint: unknown;
    try {
      await client.db.insert(content_tags).values({
        contentId,
        tagId: tag.id,
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }
    expect(constraint).toBe('content_tags_content_id_tag_id_pk');
  });

  // CRITICAL fix, 2026-08-30 Opus review round 2, finding 1(a)/11(a). DB-level proof that
  // `content_revisions_one_pending_idx` (a partial unique index on `(content_id) WHERE
  // status = 'in_review'`, migration `0024`) is the belt behind `ContentRepository
  // #stagePublishedEdit`'s `content_items` row lock (the primary defense — see that
  // method's own JSDoc): even a raw insert that bypasses the application entirely cannot
  // create a second `in_review` row for the same content item. Mutation-proof: dropping the
  // `.where(...)` clause from the schema's `uniqueIndex(...)` (making it a plain
  // multi-column-less unique constraint on `content_id` alone, which would then ALSO reject
  // two `published`/`rejected` rows for the same item — an invariant this codebase does NOT
  // want) would still pass this specific test; what it would NOT survive is
  // `drizzle-kit generate` producing a DIFFERENT migration body next time the schema is
  // touched, and the `0022`/pre-existing decided-revision rows this branch's own backfill
  // (`0023`) had to clean up first. This test's job is narrower and cheaper: prove the
  // constraint that exists right now actually blocks two pending rows.
  it('rejects a second in_review content_revisions row for the same content_id', async () => {
    const authorId = await createAuthor();
    const categoryId = await defaultCategoryId();
    const contentId = await insertDraftPost(authorId, categoryId);

    await client.db.insert(content_revisions).values({
      contentId,
      revisionNo: 1,
      snapshot: { item: {}, translations: [] },
      status: 'in_review',
      createdBy: authorId,
    });

    let constraint: unknown;
    try {
      await client.db.insert(content_revisions).values({
        contentId,
        revisionNo: 2,
        snapshot: { item: {}, translations: [] },
        status: 'in_review',
        createdBy: authorId,
      });
    } catch (error) {
      constraint = (error as { cause?: { constraint?: string } }).cause?.constraint;
    }
    expect(constraint).toBe('content_revisions_one_pending_idx');
  });
});
