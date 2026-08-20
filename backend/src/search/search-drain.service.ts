import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, inArray, isNull, lt, notLike, or, sql } from 'drizzle-orm';
import type { Task } from 'meilisearch';

import type { Env } from '../config/env.schema';
import { DRIZZLE } from '../db/db.constants';
import type { DbClient } from '../db/client';
import { search_outbox } from '../db/schema/search.schema';
import { MEILISEARCH_CLIENT, type MeilisearchClient } from './meilisearch.client';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import { OUTBOX_CLAIM_LEASE_MS, OUTBOX_CLAIM_PREFIX } from './search-drain.constants';
import type { SearchOutboxRow } from './search-drain.types';

const PHASE_3_ENTITIES = ['content', 'library'] as const;

const MEILI_TASK_TIMEOUT_MS = 120_000;

function taskFailed(task: Task): boolean {
  return task.status === 'failed' || task.status === 'canceled';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.slice(0, 2000);
  }
  return String(error).slice(0, 2000);
}

function outboxClaimMarker(nowMs = Date.now()): string {
  return `${OUTBOX_CLAIM_PREFIX}${nowMs}`;
}

@Injectable()
export class SearchDrainService {
  private readonly logger = new Logger(SearchDrainService.name);

  /** @internal Vitest-only seam — simulates crash after Meili accept, before outbox DELETE. */
  private skipOutboxDeleteForTests = false;

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    @Inject(MEILISEARCH_CLIENT) private readonly meili: MeilisearchClient,
    private readonly config: ConfigService<Env, true>,
    private readonly documentBuilder: SearchDrainDocumentBuilder,
  ) {}

  /** @internal Integration tests only (requires `VITEST=true`). */
  setSkipOutboxDeleteForTests(skip: boolean): void {
    if (skip && process.env['VITEST'] !== 'true') {
      throw new Error('setSkipOutboxDeleteForTests is only available under Vitest');
    }
    this.skipOutboxDeleteForTests = skip;
  }

  async drainOnce(): Promise<{ claimed: number; deleted: number }> {
    const batchSize = this.config.get('SEARCH_DRAIN_BATCH_SIZE', { infer: true });
    const maxAttempts = this.config.get('SEARCH_MAX_ATTEMPTS', { infer: true });
    const indexPrefix = this.config.get('MEILI_INDEX_PREFIX', { infer: true });

    const claimed = await this.claimBatch(batchSize, maxAttempts);
    if (claimed.length === 0) {
      return { claimed: 0, deleted: 0 };
    }

    try {
      const plans = await this.documentBuilder.planForRows(claimed, indexPrefix);
      await this.applyPlansToMeili(plans);
      if (this.skipOutboxDeleteForTests) {
        await this.releaseClaimMarkers(claimed.map((row) => row.id));
        return { claimed: claimed.length, deleted: 0 };
      }
      await this.deleteOutboxRows(claimed.map((row) => row.id));
      return { claimed: claimed.length, deleted: claimed.length };
    } catch (error) {
      await this.recordBatchFailure(claimed, error);
      throw error;
    }
  }

  /**
   * A row is claimable when it is unclaimed, carries a non-claim error, or holds a claim
   * marker whose lease has expired.
   *
   * `${claimTsStart}::int` is load-bearing — do not drop the cast. Bound as a bare
   * parameter, `substring(text from $n)` resolves to `substring(text, text)`, the POSIX
   * *regex* overload: it searches the marker for the pattern `22` instead of reading the
   * timestamp from character 22. A marker whose milliseconds contain "22" then yields the
   * bigint 22, which is below any real `staleClaimBeforeMs`, so a claim made one
   * millisecond ago reads as an expired lease and every concurrent drain re-claims the
   * row. When the digits happen not to contain "22" the expression is NULL instead, so a
   * genuinely stuck claim is never aged out either. The cast forces the intended
   * `substring(text from int)`.
   */
  private outboxEligibleForClaim(maxAttempts: number, staleClaimBeforeMs: number) {
    const claimPattern = `${OUTBOX_CLAIM_PREFIX}%`;
    const claimTsStart = OUTBOX_CLAIM_PREFIX.length + 1;
    return and(
      inArray(search_outbox.entity, [...PHASE_3_ENTITIES]),
      lt(search_outbox.attempts, maxAttempts),
      or(
        isNull(search_outbox.lastError),
        notLike(search_outbox.lastError, claimPattern),
        sql`(
          ${search_outbox.lastError} LIKE ${claimPattern}
          AND substring(${search_outbox.lastError} from ${claimTsStart}::int)::bigint < ${staleClaimBeforeMs}
        )`,
      ),
    );
  }

  /**
   * Claims a batch in ONE statement: the marker write, the eligibility re-check and the
   * row lock all happen together.
   *
   * A SELECT ... FOR UPDATE SKIP LOCKED followed by a separate UPDATE is NOT exclusive,
   * however tight the transaction. Under READ COMMITTED the second drain's SELECT can take
   * its snapshot before the first drain's marker commits — seeing `last_error` still NULL,
   * so eligible — and then reach its lock attempt after that transaction has committed and
   * released the lock, so there is nothing left to skip. Both drains then claim the same
   * row. Keying the UPDATE on ids alone let it through, because the ids still matched: the
   * marker was never part of what the write re-checked.
   *
   * Repeating `outboxEligibleForClaim` on the UPDATE itself is what closes it. When two
   * claims collide, the loser blocks on the row lock, then re-evaluates this predicate
   * against the winner's committed version, sees the claim marker, and updates nothing.
   */
  private async claimBatch(batchSize: number, maxAttempts: number): Promise<SearchOutboxRow[]> {
    const staleClaimBeforeMs = Date.now() - OUTBOX_CLAIM_LEASE_MS;
    const marker = outboxClaimMarker();

    const candidateIds = this.dbClient.db
      .select({ id: search_outbox.id })
      .from(search_outbox)
      .where(this.outboxEligibleForClaim(maxAttempts, staleClaimBeforeMs))
      .orderBy(search_outbox.id)
      .limit(batchSize)
      .for('update', { skipLocked: true });

    return this.dbClient.db
      .update(search_outbox)
      .set({ lastError: marker })
      .where(
        and(
          inArray(search_outbox.id, candidateIds),
          this.outboxEligibleForClaim(maxAttempts, staleClaimBeforeMs),
        ),
      )
      .returning();
  }

  private async releaseClaimMarkers(ids: number[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    await this.dbClient.db
      .update(search_outbox)
      .set({ lastError: null })
      .where(
        and(
          inArray(search_outbox.id, ids),
          sql`${search_outbox.lastError} LIKE ${`${OUTBOX_CLAIM_PREFIX}%`}`,
        ),
      );
  }

  private async applyPlansToMeili(
    plans: Map<string, import('./search-drain.types').MeiliBatchPlan>,
  ): Promise<void> {
    for (const plan of plans.values()) {
      const index = this.meili.index(plan.indexUid);
      if (plan.upserts.length > 0) {
        const task = await index
          .addDocuments(plan.upserts, { primaryKey: 'id' })
          .waitTask({ timeout: MEILI_TASK_TIMEOUT_MS });
        if (taskFailed(task)) {
          throw new Error(
            `meili_add_failed index=${plan.indexUid} task=${task.uid} error=${task.error?.message ?? 'unknown'}`,
          );
        }
      }
      if (plan.deleteIds.length > 0) {
        const task = await index
          .deleteDocuments(plan.deleteIds)
          .waitTask({ timeout: MEILI_TASK_TIMEOUT_MS });
        if (taskFailed(task)) {
          throw new Error(
            `meili_delete_failed index=${plan.indexUid} task=${task.uid} error=${task.error?.message ?? 'unknown'}`,
          );
        }
      }
    }
  }

  private async deleteOutboxRows(ids: number[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    await this.dbClient.db.delete(search_outbox).where(inArray(search_outbox.id, ids));
  }

  private async recordBatchFailure(rows: SearchOutboxRow[], error: unknown): Promise<void> {
    const message = errorMessage(error);
    const ids = rows.map((row) => row.id);
    await this.dbClient.db
      .update(search_outbox)
      .set({
        attempts: sql`${search_outbox.attempts} + 1`,
        lastError: message,
      })
      .where(inArray(search_outbox.id, ids));
    this.logger.warn(`search_drain_batch_failed rows=${ids.length} error=${message}`);
  }
}
