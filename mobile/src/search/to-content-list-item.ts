import type { ContentListItem, SearchContentResult } from '@knowhub/contracts';

/**
 * Adapts a `GET /search` content hit into the `ContentListItem` shape `ContentCard`
 * expects, so the Search tab can reuse that card instead of a near-duplicate one
 * (docs/05-API.md § Search — a content hit carries only `kind`/`id`/`type`/`title`/
 * `summary`/`slug`/`locale`/`highlight`, none of `ContentListItem`'s `categoryId`,
 * `authorId`, `coverMediaId`, `accessLevel`, `originalLocale`, `readingTimeMinutes`,
 * `viewCount` or `publishedAt`).
 *
 * The fields `ContentCard` itself never reads — `categoryId`, `authorId`,
 * `coverMediaId`, `accessLevel`, `originalLocale`, `readingTimeMinutes`, `viewCount` —
 * are filled with harmless placeholders (`''`/`null`/`0`) purely to satisfy the shared
 * type. They are never rendered and never sent anywhere; `cover` is simply omitted
 * (optional on `ContentListItem`) since a search hit carries no cover at all.
 */
export function toContentListItem(result: SearchContentResult): ContentListItem {
  return {
    id: result.id,
    type: result.type,
    categoryId: '',
    authorId: '',
    coverMediaId: null,
    accessLevel: 'public',
    originalLocale: result.locale,
    locale: result.locale,
    translationFallback: false,
    title: result.title,
    slug: result.slug,
    summary: result.summary,
    readingTimeMinutes: null,
    viewCount: 0,
    publishedAt: null,
  };
}
