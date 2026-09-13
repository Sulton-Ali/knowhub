import { z } from 'zod';

import { testAuthoringDetailResponseSchema } from './assessment.js';
import { contentMineDetailResponseSchema, contentStatusSchema } from './content.js';
import { pathDetailResponseSchema } from './learning-paths.js';
import { libraryDetailResponseSchema } from './library.js';
import { personSummarySchema } from './people.js';

/**
 * `GET /moderation/{targetType}/{id}` (docs/05-API.md § Moderation (admin panel), Phase 7
 * T4c — owner ruling 2026-08-30). One polymorphic route, following the same
 * `{targetType}` path-param pattern `POST /moderation/{targetType}/{id}/approve` and
 * `/reject` already use, rather than four separately-named routes. Every variant reuses
 * the EXISTING composed schema its own module already serves an authoring/public caller —
 * no redeclaration, see each schema's own file for its field list:
 * - `content` → `contentMineDetailResponseSchema` (`content.ts` — `GET /content/mine/{id}`'s
 *   shape: full per-locale translations incl. `bodyJson`, `latestReview`, `gallery`).
 * - `test` → `testAuthoringDetailResponseSchema` (`assessment.ts` — `PUT
 *   /tests/{id}/questions`'s response shape: full per-locale translations plus `pool`, a
 *   flat `{ questionId, sortOrder, pointsOverride }[]`). This shape never expanded a
 *   question's options or short-answer keys — `question_options.is_correct`,
 *   `short_answer_keys.*` and `question_translations.explanation` (AGENTS.md hard rule 3)
 *   are structurally unreachable through it, not filtered out on this read.
 * - `library_item` → `libraryDetailResponseSchema` (`library.ts` — `GET /library/{id}`'s
 *   shape, minus that endpoint's `published`-only gate), `.extend({ status })`.
 * - `path` → `pathDetailResponseSchema` (`learning-paths.ts` — `GET /paths/{slug}`'s
 *   shape, minus that endpoint's `published`-only gate), `.extend({ status })`.
 *
 * `library_item`/`path` are `.extend({ status: contentStatusSchema })` here, MODERATION
 * ONLY (owner ruling, 2026-08-30) — `libraryDetailResponseSchema`/`pathDetailResponseSchema`
 * themselves stay unchanged, since `GET /library/{id}` (published-only) and `GET
 * /paths/{slug}` (published-only) never need to distinguish a status a reader can only
 * ever see one value of. `content`/`test` already carry `status` as part of their own
 * reused schema (`contentAuthoringItemFields`/`testAuthoringCoreFields`), so no `.extend()`
 * is needed for those two variants.
 *
 * Placed in its own file, not `moderation.ts`: `content.ts` already imports
 * `moderationDecisionSchema` from `./moderation.js`, and `assessment.ts`/`library.ts`/
 * `learning-paths.ts` all import from `content.ts` — so `moderation.ts` importing any of
 * the four back (directly or transitively) would create a cycle, the same reasoning
 * `contentDiffResponseSchema`'s own comment in `content.ts` gives for keeping THAT schema
 * out of `moderation.ts` too. This file sits downstream of all five instead — it imports
 * from them, nothing imports it back — so no cycle exists. `index.ts` exports it after
 * `./learning-paths.js` (the last of its five dependencies) for the same module-evaluation-
 * order reason `index.ts`'s own "content-before-moderation" note already documents.
 *
 * `author` (`personSummarySchema`, `./people.js`) is a TOP-LEVEL sibling of `item`, the
 * same target-owning user each variant's own `authorId`/`submittedBy` field already names,
 * resolved to a display name (docs/05-API.md § Moderation "Person summaries" — owner
 * finding, 2026-09-13). Deliberately not folded into `item` itself: `item` is reused
 * verbatim from each module's own authoring/public schema, and those schemas serve
 * endpoints far outside moderation — adding a person summary inside `item` would put it on
 * every one of those unrelated reads too.
 */
export const moderationDetailItemSchema = z.discriminatedUnion('targetType', [
  z.object({
    targetType: z.literal('content'),
    item: contentMineDetailResponseSchema,
    author: personSummarySchema,
  }),
  z.object({
    targetType: z.literal('test'),
    item: testAuthoringDetailResponseSchema,
    author: personSummarySchema,
  }),
  z.object({
    targetType: z.literal('library_item'),
    item: libraryDetailResponseSchema.extend({ status: contentStatusSchema }),
    author: personSummarySchema,
  }),
  z.object({
    targetType: z.literal('path'),
    item: pathDetailResponseSchema.extend({ status: contentStatusSchema }),
    author: personSummarySchema,
  }),
]);
export type ModerationDetailItem = z.infer<typeof moderationDetailItemSchema>;
