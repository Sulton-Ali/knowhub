import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';

import {
  ErrorCode,
  type Certificate,
  type LocaleCode,
  type ManualIssueCertificateRequest,
  type MeCertificatesQuery,
  type MeCertificatesResponse,
  type VerifyCertificateResponse,
} from '@knowhub/contracts';

import { AuthzService } from '../auth/guards/authz.service';
import { buildCursorPage, clampCursorLimit, decodeCursor } from '../http/cursor-pagination';
import { foldCertificateCodeInput } from './certificate-code';
import { CertificateStorageService } from './certificate-storage.service';
import { CERTIFICATE_DOWNLOAD_URL_EXPIRY_SECONDS } from './certificates.constants';
import { assertCertificateIssuer, throwCertificatesDomainError } from './certificates-domain.error';
import {
  CertificatesIdempotencyService,
  hashIdempotencyBody,
} from './certificates-idempotency.service';
import {
  CertificatesRepository,
  type CertificateRow,
  type MineCursorAfter,
  type TestTranslationTitleRow,
} from './certificates.repository';
import { CertificateRenderQueueService } from './render/certificate-render-queue.service';

const idempotencyKeySchema = z.uuid();

function mapCertificateRow(row: CertificateRow): Certificate {
  return {
    id: row.id,
    code: row.code,
    testId: row.testId,
    attemptId: row.attemptId,
    holderName: row.holderName,
    title: row.titleSnapshot,
    issuerName: row.issuerName,
    scorePercent: row.scorePercent === null ? null : Number(row.scorePercent),
    issuedAt: row.issuedAt.toISOString(),
    expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
    revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
    revocationReason: row.revocationReason,
    verificationCount: row.verificationCount,
  };
}

/**
 * Two-step title-snapshot resolution: requested locale, then the test's
 * `original_locale` (docs/03-ARCHITECTURE.md § Internationalisation, "Content language
 * resolution"). A published test always has its `original_locale` translation (step 3 of
 * that same section — "never return an item with no translation at all"), so the second
 * step resolves in practice.
 *
 * Deliberately NOT the extended three-step resolver `attempts/attempt-locale.ts` and
 * `content/content-locale.ts` use (requested -> original -> "any available" ->
 * `LOCALE_ORDER` walk): that third step exists there to cover uz-only seed data during
 * development, not a documented rule, and this file stays out of `backend/src/attempts/**`
 * by this task's file scope — duplicating a 15-line pure function locally is simpler than
 * importing across a module boundary this task does not own.
 */
function resolveTitleSnapshot(
  translations: TestTranslationTitleRow[],
  requestedLocale: LocaleCode,
  originalLocale: LocaleCode,
): string | undefined {
  const byLocale = new Map(translations.map((tr) => [tr.locale, tr.title]));
  return byLocale.get(requestedLocale) ?? byLocale.get(originalLocale);
}

@Injectable()
export class CertificatesService {
  private readonly logger = new Logger(CertificatesService.name);

  constructor(
    private readonly repository: CertificatesRepository,
    private readonly idempotency: CertificatesIdempotencyService,
    private readonly storage: CertificateStorageService,
    private readonly authz: AuthzService,
    private readonly renderQueue: CertificateRenderQueueService,
  ) {}

  /**
   * Enqueues `certificate.render` right after a certificate row is committed — the same
   * "never let this fail the request that triggered it" shape
   * `incrementVerificationCount`'s caller uses in `verify` below: awaited (so a caller
   * synchronously observing the queue, e.g. an integration test, sees the job land before
   * the HTTP response returns), but any failure is logged and swallowed rather than
   * thrown. A lost enqueue (Redis blip, or a throw this catch missed) is recovered by
   * `CertificateRenderSweepService`'s 15-minute catch-up
   * (`render/certificate-render.constants.ts`), not by retrying here.
   */
  private async enqueueRenderBestEffort(certificateId: string): Promise<void> {
    try {
      await this.renderQueue.enqueueRender(certificateId);
    } catch (err) {
      this.logger.error(
        `certificate.render enqueue failed for certificateId=${certificateId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private validateIdempotencyKey(raw: string | undefined): string {
    const parsed = idempotencyKeySchema.safeParse(raw);
    if (!parsed.success) {
      throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
        fields: [{ path: 'Idempotency-Key', code: 'INVALID_FORMAT' }],
      });
    }
    return parsed.data;
  }

  /**
   * Auto-issue path, exposed for the later grading-integration task. Idempotent via the
   * `(user_id, test_id, attempt_id)` DB unique — a retried call (e.g. a retried grading
   * job) returns the SAME row, never a second one.
   */
  async issueForAttempt(attemptId: string): Promise<Certificate> {
    const attempt = await this.repository.findSafeAttempt(attemptId);
    if (attempt === undefined) {
      throw new Error(`issueForAttempt: no attempt ${attemptId}`);
    }

    const isPassingTerminalAttempt =
      (attempt.status === 'submitted' || attempt.status === 'expired') && attempt.passed === true;
    if (!isPassingTerminalAttempt) {
      throw new Error(
        `issueForAttempt: attempt ${attemptId} is not a passing terminal attempt ` +
          `(status=${attempt.status}, passed=${String(attempt.passed)})`,
      );
    }

    const existing = await this.repository.findByUserTestAttempt(
      attempt.userId,
      attempt.testId,
      attempt.id,
    );
    if (existing !== undefined) {
      return mapCertificateRow(existing);
    }

    const test = await this.repository.findTestForCertificate(attempt.testId);
    if (test === undefined || !test.grantsCertificate) {
      throw new Error(`issueForAttempt: test ${attempt.testId} does not grant a certificate`);
    }

    const templateId =
      test.certificateTemplateId ?? (await this.repository.findSystemDefaultTemplateId());
    if (templateId === undefined) {
      // `cert_needs_template` (docs/04-DATA-MODEL.md § 7) guarantees
      // `certificateTemplateId` whenever `grantsCertificate` is true, so this branch is
      // defensive today — the system default is seeded by a later task. Fail loudly.
      throw new Error(
        `issueForAttempt: no certificate template resolved for test ${test.id} ` +
          '(no system default template row exists yet)',
      );
    }

    const [holderName, issuerName, studentLocale, translations] = await Promise.all([
      this.repository.findDisplayName(attempt.userId),
      this.repository.findDisplayName(test.authorId),
      this.repository.findProfileLocale(attempt.userId),
      this.repository.findTestTranslationTitles(test.id),
    ]);
    if (holderName === undefined || issuerName === undefined) {
      throw new Error('issueForAttempt: holder or issuer auth_user row missing');
    }

    const titleSnapshot = resolveTitleSnapshot(
      translations,
      studentLocale ?? 'uz',
      test.originalLocale,
    );
    if (titleSnapshot === undefined) {
      throw new Error(`issueForAttempt: test ${test.id} has no title translation to snapshot`);
    }

    const inserted = await this.repository.insertForAttempt({
      userId: attempt.userId,
      testId: test.id,
      attemptId: attempt.id,
      issuedBy: test.authorId,
      templateId,
      holderName,
      titleSnapshot,
      issuerName,
      scorePercent: attempt.scorePercent,
      expiresAt: null,
    });
    await this.enqueueRenderBestEffort(inserted.id);
    return mapCertificateRow(inserted);
  }

  /**
   * `POST /certificates`, teacher only. Replaying `idempotencyKeyRaw` returns the
   * ORIGINAL certificate — the only replay protection this path has (the design note;
   * `docs/05-API.md` § Certificates).
   */
  async manualIssue(
    issuedBy: string,
    idempotencyKeyRaw: string | undefined,
    body: ManualIssueCertificateRequest,
  ): Promise<Certificate> {
    const idempotencyKey = this.validateIdempotencyKey(idempotencyKeyRaw);

    // `docs/05-API.md` § Errors: "Validation failures list every offending field at once,
    // not just the first." Every body-field check below runs regardless of the others —
    // none short-circuits — and any failures are collected into ONE throw, before the
    // idempotency claim (and therefore before Redis or the DB is written to).
    const fieldErrors: Array<{ path: string; code: string }> = [];

    // Server-clock check, at request time — a certificate issued already-expired is
    // useless and almost certainly a mistake. `<=` (not `<`): a certificate expiring at
    // the exact instant it is issued is just as useless as one expiring a moment earlier.
    if (body.expiresAt !== undefined && new Date(body.expiresAt).getTime() <= Date.now()) {
      fieldErrors.push({ path: 'expiresAt', code: 'MUST_BE_FUTURE' });
    }

    const [userExists, templateExists] = await Promise.all([
      this.repository.userExists(body.userId),
      body.templateId === undefined ? true : this.repository.templateExists(body.templateId),
    ]);
    if (!userExists) {
      fieldErrors.push({ path: 'userId', code: 'NOT_FOUND' });
    }
    if (body.templateId !== undefined && !templateExists) {
      fieldErrors.push({ path: 'templateId', code: 'NOT_FOUND' });
    }

    if (fieldErrors.length > 0) {
      throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, { fields: fieldErrors });
    }

    const bodyHash = hashIdempotencyBody(body);

    return this.idempotency.executeIssueIdempotent(issuedBy, idempotencyKey, bodyHash, async () => {
      let templateId = body.templateId;
      if (templateId === undefined) {
        const systemDefault = await this.repository.findSystemDefaultTemplateId();
        if (systemDefault === undefined) {
          // Same "not seeded yet" gap as issueForAttempt — fail loudly, do not guess a
          // template. Integration tests create their own template row.
          throwCertificatesDomainError(ErrorCode.INTERNAL_ERROR);
        }
        templateId = systemDefault;
      }

      const [holderName, issuerName] = await Promise.all([
        this.repository.findDisplayName(body.userId),
        this.repository.findDisplayName(issuedBy),
      ]);
      if (holderName === undefined || issuerName === undefined) {
        throwCertificatesDomainError(ErrorCode.INTERNAL_ERROR);
      }

      const inserted = await this.repository.insertManual({
        userId: body.userId,
        testId: null,
        attemptId: null,
        issuedBy,
        templateId,
        holderName,
        titleSnapshot: body.title,
        issuerName,
        scorePercent: null,
        expiresAt: body.expiresAt === undefined ? null : new Date(body.expiresAt),
      });
      await this.enqueueRenderBestEffort(inserted.id);
      return mapCertificateRow(inserted);
    });
  }

  private async assertCanRevoke(actorId: string, row: CertificateRow): Promise<void> {
    const isModerator = await this.authz.satisfiesRoleRequirement(actorId, 'moderator');
    if (isModerator) {
      return;
    }
    const isTeacher = await this.authz.satisfiesRoleRequirement(actorId, 'teacher');
    if (!isTeacher) {
      throwCertificatesDomainError(ErrorCode.ACCESS_DENIED);
    }
    assertCertificateIssuer(row.issuedBy, actorId);
  }

  /**
   * Teacher (issuer) or moderator. Idempotent double-revoke: `CertificatesRepository
   * #revoke` only touches a row with `revoked_at IS NULL`, so a second call — from
   * anyone who still passes `assertCanRevoke` — returns the FIRST revocation's state
   * unchanged, `200`, never a `409`.
   */
  async revoke(actorId: string, certificateId: string, reason: string): Promise<Certificate> {
    const row = await this.repository.findById(certificateId);
    if (row === undefined) {
      throwCertificatesDomainError(ErrorCode.NOT_FOUND);
    }
    await this.assertCanRevoke(actorId, row);

    const updated = await this.repository.revoke(certificateId, reason, new Date());
    if (updated === undefined) {
      // The row existed just above; certificates are never deleted, so this is
      // unreachable in practice. Loud rather than a silent NOT_FOUND with no cause.
      throw new Error(`revoke: certificate ${certificateId} disappeared mid-request`);
    }
    return mapCertificateRow(updated);
  }

  /**
   * `GET /certificates/verify/{code}`, public. `verification_count` is incremented in a
   * separate, isolated call — a failure there is logged and swallowed, never allowed to
   * turn a successful lookup into a `500` (this task's design note).
   */
  async verify(codeRaw: string): Promise<VerifyCertificateResponse> {
    const folded = foldCertificateCodeInput(codeRaw);
    if (folded === undefined) {
      throwCertificatesDomainError(ErrorCode.NOT_FOUND);
    }

    const row = await this.repository.findByCode(folded);
    if (row === undefined) {
      throwCertificatesDomainError(ErrorCode.NOT_FOUND);
    }

    try {
      await this.repository.incrementVerificationCount(row.id);
    } catch (err) {
      this.logger.warn(
        `verification_count increment failed for certificate ${row.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }

    // `valid` is false when revoked OR past `expiresAt` (owner ruling, 2026-08-29,
    // `docs/05-API.md` § Certificates). Revocation is the only thing that ever sets
    // `revokedAt` — an expired-but-not-revoked certificate keeps `revokedAt: null` and
    // relies on `expiresAt` in the response to explain the `false`. Server clock only,
    // never a client-supplied time (`AGENTS.md` hard rule 4's spirit — no client time in
    // anything that gates a response).
    const isExpired = row.expiresAt !== null && row.expiresAt.getTime() <= Date.now();
    return {
      code: row.code,
      valid: row.revokedAt === null && !isExpired,
      holderName: row.holderName,
      title: row.titleSnapshot,
      issuerName: row.issuerName,
      scorePercent: row.scorePercent === null ? null : Number(row.scorePercent),
      issuedAt: row.issuedAt.toISOString(),
      expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
      revokedAt: row.revokedAt === null ? null : row.revokedAt.toISOString(),
    };
  }

  /**
   * `GET /certificates/{id}/download`, auth + holder. A wrong holder is `404 NOT_FOUND`,
   * indistinguishable from a missing id — the same existence-opaque carve-out attempts
   * use (`docs/05-API.md` § Authorization; this task's design note), not `403 NOT_OWNER`.
   */
  async download(userId: string, certificateId: string): Promise<string> {
    const row = await this.repository.findById(certificateId);
    if (row === undefined || row.userId !== userId) {
      throwCertificatesDomainError(ErrorCode.NOT_FOUND);
    }
    if (row.pdfMediaId === null) {
      throwCertificatesDomainError(ErrorCode.CERTIFICATE_NOT_RENDERED);
    }

    const objectKey = await this.repository.findMediaObjectKey(row.pdfMediaId);
    if (objectKey === undefined) {
      // `pdf_media_id` is a real FK (ON DELETE SET NULL) so a non-null value always
      // points at a real row today — unreachable, but loud rather than a broken redirect.
      throw new Error(`download: media_assets row missing for pdf_media_id ${row.pdfMediaId}`);
    }

    // No `ensureBucket()` here: control only reaches this point once `pdf_media_id` is
    // set, which means the PDF (and therefore the bucket) already exists — the render
    // worker/infra provisions `S3_BUCKET_CERTIFICATES`, not this read path.
    return this.storage.presignedDownloadUrl(objectKey, CERTIFICATE_DOWNLOAD_URL_EXPIRY_SECONDS);
  }

  async listMine(userId: string, query: MeCertificatesQuery): Promise<MeCertificatesResponse> {
    const limit = clampCursorLimit(query.limit);

    let after: MineCursorAfter | undefined;
    if (query.cursor !== undefined && query.cursor.trim().length > 0) {
      const payload = decodeCursor(query.cursor);
      const issuedAtRaw = payload['issuedAt'];
      const idRaw = payload['id'];
      if (typeof issuedAtRaw !== 'string' || typeof idRaw !== 'string') {
        throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      const issuedAt = new Date(issuedAtRaw);
      if (Number.isNaN(issuedAt.getTime())) {
        throwCertificatesDomainError(ErrorCode.VALIDATION_FAILED, {
          fields: [{ path: 'cursor', code: 'INVALID_CURSOR' }],
        });
      }
      after = { issuedAt, id: idRaw };
    }

    const rows = await this.repository.listMineByUser(userId, limit + 1, after);
    const items = rows.map(mapCertificateRow);

    return buildCursorPage({
      items,
      limit,
      toCursorPayload: (item) => ({ issuedAt: item.issuedAt, id: item.id }),
    });
  }
}
