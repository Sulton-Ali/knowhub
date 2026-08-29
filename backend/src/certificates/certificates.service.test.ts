import { describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { AuthzService } from '../auth/guards/authz.service';
import { CertificateStorageService } from './certificate-storage.service';
import { CertificatesIdempotencyService } from './certificates-idempotency.service';
import { type CertificateRow, CertificatesRepository } from './certificates.repository';
import { CertificatesService } from './certificates.service';
import { CertificateRenderQueueService } from './render/certificate-render-queue.service';

function baseRow(overrides: Partial<CertificateRow> = {}): CertificateRow {
  return {
    id: 'cert-1',
    code: 'K7H2M9QX4T3B',
    userId: 'student-1',
    testId: 'test-1',
    attemptId: 'attempt-1',
    issuedBy: 'teacher-1',
    templateId: 'template-1',
    holderName: 'Aziza Karimova',
    titleSnapshot: 'Constitutional Law — Foundations',
    issuerName: 'Prof. B. Rakhimov',
    scorePercent: '85.00',
    pdfMediaId: null,
    issuedAt: new Date('2026-08-04T10:30:00.000Z'),
    expiresAt: null,
    revokedAt: null,
    revocationReason: null,
    verificationCount: 0,
    renderFailureCount: 0,
    lastRenderError: null,
    ...overrides,
  };
}

function makeService() {
  const repository = {
    findSafeAttempt: vi.fn(),
    findByUserTestAttempt: vi.fn(),
    findTestForCertificate: vi.fn(),
    findSystemDefaultTemplateId: vi.fn(),
    findDisplayName: vi.fn(),
    findProfileLocale: vi.fn(),
    findTestTranslationTitles: vi.fn(),
    insertForAttempt: vi.fn(),
    userExists: vi.fn(),
    templateExists: vi.fn(),
    insertManual: vi.fn(),
    findById: vi.fn(),
    revoke: vi.fn(),
    findByCode: vi.fn(),
    incrementVerificationCount: vi.fn(),
    findMediaObjectKey: vi.fn(),
    listMineByUser: vi.fn(),
  } as unknown as CertificatesRepository;

  const idempotency = {
    executeIssueIdempotent: vi.fn(
      (_userId: string, _key: string, _bodyHash: string, create: () => Promise<unknown>) =>
        create(),
    ),
  } as unknown as CertificatesIdempotencyService;

  const storage = {
    presignedDownloadUrl: vi.fn(),
  } as unknown as CertificateStorageService;

  const authz = {
    satisfiesRoleRequirement: vi.fn(),
  } as unknown as AuthzService;

  const renderQueue = {
    enqueueRender: vi.fn().mockResolvedValue(undefined),
  } as unknown as CertificateRenderQueueService;

  const service = new CertificatesService(repository, idempotency, storage, authz, renderQueue);
  return { service, repository, idempotency, storage, authz, renderQueue };
}

describe('CertificatesService.issueForAttempt', () => {
  it('throws (invariant) when the attempt is not a passing terminal attempt', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'in_progress',
      passed: null,
      scorePercent: null,
    });

    await expect(service.issueForAttempt('attempt-1')).rejects.toThrow(/not a passing terminal/);
  });

  it('is idempotent: a second call for the same attempt returns the SAME row, no new insert', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(baseRow());

    const result = await service.issueForAttempt('attempt-1');

    expect(result.id).toBe('cert-1');
    expect(repository.insertForAttempt).not.toHaveBeenCalled();
    expect(repository.findTestForCertificate).not.toHaveBeenCalled();
  });

  it('resolves the title snapshot by the student profile locale, falling back to originalLocale', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(undefined);
    vi.mocked(repository.findTestForCertificate).mockResolvedValue({
      id: 'test-1',
      authorId: 'teacher-1',
      grantsCertificate: true,
      certificateTemplateId: 'template-1',
      originalLocale: 'uz',
    });
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Aziza Karimova') // holder
      .mockResolvedValueOnce('Prof. B. Rakhimov'); // issuer
    vi.mocked(repository.findProfileLocale).mockResolvedValue('ru');
    vi.mocked(repository.findTestTranslationTitles).mockResolvedValue([
      { locale: 'uz', title: 'Uz sarlavha' },
      // no `ru` row — must fall back to `uz` (the test's originalLocale), not throw
    ]);
    vi.mocked(repository.insertForAttempt).mockResolvedValue(
      baseRow({ titleSnapshot: 'Uz sarlavha' }),
    );

    const result = await service.issueForAttempt('attempt-1');

    expect(result.title).toBe('Uz sarlavha');
    expect(repository.insertForAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ titleSnapshot: 'Uz sarlavha', scorePercent: '85.00' }),
    );
  });

  it('prefers the requested (profile) locale title over originalLocale when both exist', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'expired',
      passed: true,
      scorePercent: '70.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(undefined);
    vi.mocked(repository.findTestForCertificate).mockResolvedValue({
      id: 'test-1',
      authorId: 'teacher-1',
      grantsCertificate: true,
      certificateTemplateId: 'template-1',
      originalLocale: 'uz',
    });
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Aziza Karimova')
      .mockResolvedValueOnce('Prof. B. Rakhimov');
    vi.mocked(repository.findProfileLocale).mockResolvedValue('ru');
    vi.mocked(repository.findTestTranslationTitles).mockResolvedValue([
      { locale: 'uz', title: 'Uz sarlavha' },
      { locale: 'ru', title: 'Русское название' },
    ]);
    vi.mocked(repository.insertForAttempt).mockResolvedValue(
      baseRow({ titleSnapshot: 'Русское название' }),
    );

    const result = await service.issueForAttempt('attempt-1');
    expect(result.title).toBe('Русское название');
  });

  it('falls back to the system default template when the test carries none', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(undefined);
    vi.mocked(repository.findTestForCertificate).mockResolvedValue({
      id: 'test-1',
      authorId: 'teacher-1',
      grantsCertificate: true,
      certificateTemplateId: null,
      originalLocale: 'uz',
    });
    vi.mocked(repository.findSystemDefaultTemplateId).mockResolvedValue('system-template');
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Aziza Karimova')
      .mockResolvedValueOnce('Prof. B. Rakhimov');
    vi.mocked(repository.findProfileLocale).mockResolvedValue('uz');
    vi.mocked(repository.findTestTranslationTitles).mockResolvedValue([
      { locale: 'uz', title: 'Uz sarlavha' },
    ]);
    vi.mocked(repository.insertForAttempt).mockResolvedValue(baseRow());

    await service.issueForAttempt('attempt-1');

    expect(repository.insertForAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 'system-template' }),
    );
  });

  it('enqueues certificate.render right after a NEW row is committed, keyed on the inserted id', async () => {
    const { service, repository, renderQueue } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(undefined);
    vi.mocked(repository.findTestForCertificate).mockResolvedValue({
      id: 'test-1',
      authorId: 'teacher-1',
      grantsCertificate: true,
      certificateTemplateId: 'template-1',
      originalLocale: 'uz',
    });
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Aziza Karimova')
      .mockResolvedValueOnce('Prof. B. Rakhimov');
    vi.mocked(repository.findProfileLocale).mockResolvedValue('uz');
    vi.mocked(repository.findTestTranslationTitles).mockResolvedValue([
      { locale: 'uz', title: 'Uz sarlavha' },
    ]);
    vi.mocked(repository.insertForAttempt).mockResolvedValue(baseRow({ id: 'new-cert-1' }));

    await service.issueForAttempt('attempt-1');

    expect(renderQueue.enqueueRender).toHaveBeenCalledWith('new-cert-1');
  });

  it('does NOT re-enqueue on the idempotent-replay branch (no new row committed)', async () => {
    const { service, repository, renderQueue } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(baseRow());

    await service.issueForAttempt('attempt-1');

    expect(renderQueue.enqueueRender).not.toHaveBeenCalled();
  });

  it('a failing enqueue is logged and swallowed — issuance still succeeds', async () => {
    const { service, repository, renderQueue } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(undefined);
    vi.mocked(repository.findTestForCertificate).mockResolvedValue({
      id: 'test-1',
      authorId: 'teacher-1',
      grantsCertificate: true,
      certificateTemplateId: 'template-1',
      originalLocale: 'uz',
    });
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Aziza Karimova')
      .mockResolvedValueOnce('Prof. B. Rakhimov');
    vi.mocked(repository.findProfileLocale).mockResolvedValue('uz');
    vi.mocked(repository.findTestTranslationTitles).mockResolvedValue([
      { locale: 'uz', title: 'Uz sarlavha' },
    ]);
    vi.mocked(repository.insertForAttempt).mockResolvedValue(baseRow());
    vi.mocked(renderQueue.enqueueRender).mockRejectedValue(new Error('redis down'));

    await expect(service.issueForAttempt('attempt-1')).resolves.toMatchObject({ id: 'cert-1' });
  });

  it('throws loudly when no template resolves at all (no system default seeded)', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findSafeAttempt).mockResolvedValue({
      id: 'attempt-1',
      userId: 'student-1',
      testId: 'test-1',
      status: 'submitted',
      passed: true,
      scorePercent: '85.00',
    });
    vi.mocked(repository.findByUserTestAttempt).mockResolvedValue(undefined);
    vi.mocked(repository.findTestForCertificate).mockResolvedValue({
      id: 'test-1',
      authorId: 'teacher-1',
      grantsCertificate: true,
      certificateTemplateId: null,
      originalLocale: 'uz',
    });
    vi.mocked(repository.findSystemDefaultTemplateId).mockResolvedValue(undefined);

    await expect(service.issueForAttempt('attempt-1')).rejects.toThrow(
      /no certificate template resolved/,
    );
  });
});

describe('CertificatesService.manualIssue', () => {
  it('rejects an unknown userId with VALIDATION_FAILED', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(false);

    await expect(
      service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
        userId: 'ghost',
        title: 'Some title',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(repository.insertManual).not.toHaveBeenCalled();
  });

  it('rejects a missing Idempotency-Key with VALIDATION_FAILED (mirrors upload-intent)', async () => {
    const { service } = makeService();

    await expect(
      service.manualIssue('teacher-1', undefined, { userId: 'student-1', title: 'Title' }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('rejects an unknown templateId with VALIDATION_FAILED', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(true);
    vi.mocked(repository.templateExists).mockResolvedValue(false);

    await expect(
      service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
        userId: 'student-1',
        title: 'Title',
        templateId: 'ghost-template',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('issues with testId/attemptId/scorePercent NULL and issuedBy = the calling teacher', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(true);
    vi.mocked(repository.templateExists).mockResolvedValue(true);
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Student Name')
      .mockResolvedValueOnce('Teacher Name');
    vi.mocked(repository.insertManual).mockResolvedValue(
      baseRow({ testId: null, attemptId: null, scorePercent: null, titleSnapshot: 'Manual title' }),
    );

    const result = await service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
      userId: 'student-1',
      title: 'Manual title',
      templateId: 'template-1',
    });

    expect(result.testId).toBeNull();
    expect(result.attemptId).toBeNull();
    expect(result.scorePercent).toBeNull();
    expect(repository.insertManual).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'student-1',
        testId: null,
        attemptId: null,
        issuedBy: 'teacher-1',
        titleSnapshot: 'Manual title',
        scorePercent: null,
      }),
    );
  });

  it('enqueues certificate.render right after the row is committed, keyed on the inserted id', async () => {
    const { service, repository, renderQueue } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(true);
    vi.mocked(repository.templateExists).mockResolvedValue(true);
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Student Name')
      .mockResolvedValueOnce('Teacher Name');
    vi.mocked(repository.insertManual).mockResolvedValue(baseRow({ id: 'new-manual-cert' }));

    await service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
      userId: 'student-1',
      title: 'Manual title',
      templateId: 'template-1',
    });

    expect(renderQueue.enqueueRender).toHaveBeenCalledWith('new-manual-cert');
  });

  it('rejects an expiresAt in the past with VALIDATION_FAILED/MUST_BE_FUTURE, before touching Redis', async () => {
    const { service, repository, idempotency } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(true);

    await expect(
      service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
        userId: 'student-1',
        title: 'Title',
        expiresAt: '2020-01-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
      details: { fields: [{ path: 'expiresAt', code: 'MUST_BE_FUTURE' }] },
    });
    expect(idempotency.executeIssueIdempotent).not.toHaveBeenCalled();
    expect(repository.insertManual).not.toHaveBeenCalled();
  });

  it('collects expiresAt AND userId errors into one VALIDATION_FAILED throw, not just the first (docs/05-API.md § Errors)', async () => {
    const { service, repository, idempotency } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(false);

    await expect(
      service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
        userId: 'ghost',
        title: 'Title',
        expiresAt: '2020-01-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_FAILED,
      details: {
        fields: [
          { path: 'expiresAt', code: 'MUST_BE_FUTURE' },
          { path: 'userId', code: 'NOT_FOUND' },
        ],
      },
    });
    expect(idempotency.executeIssueIdempotent).not.toHaveBeenCalled();
  });

  it('rejects expiresAt === now (the exact boundary is invalid, not just the strict past)', async () => {
    const { service, repository, idempotency } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(true);
    const now = new Date('2026-08-29T12:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    try {
      await expect(
        service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
          userId: 'student-1',
          title: 'Title',
          expiresAt: now.toISOString(),
        }),
      ).rejects.toMatchObject({
        code: ErrorCode.VALIDATION_FAILED,
        details: { fields: [{ path: 'expiresAt', code: 'MUST_BE_FUTURE' }] },
      });
      expect(idempotency.executeIssueIdempotent).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes a bodyHash through to the idempotency service', async () => {
    const { service, repository, idempotency } = makeService();
    vi.mocked(repository.userExists).mockResolvedValue(true);
    vi.mocked(repository.templateExists).mockResolvedValue(true);
    vi.mocked(repository.findDisplayName)
      .mockResolvedValueOnce('Student Name')
      .mockResolvedValueOnce('Teacher Name');
    vi.mocked(repository.insertManual).mockResolvedValue(baseRow());

    await service.manualIssue('teacher-1', '11111111-1111-4111-8111-111111111111', {
      userId: 'student-1',
      title: 'Title',
      templateId: 'template-1',
    });

    expect(idempotency.executeIssueIdempotent).toHaveBeenCalledWith(
      'teacher-1',
      '11111111-1111-4111-8111-111111111111',
      expect.any(String),
      expect.any(Function),
    );
  });
});

describe('CertificatesService.revoke', () => {
  it('throws NOT_FOUND for an unknown certificate id', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(undefined);

    await expect(service.revoke('mod-1', 'ghost', 'reason')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('denies a teacher who is not the issuer and not a moderator', async () => {
    const { service, repository, authz } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(baseRow({ issuedBy: 'teacher-1' }));
    vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_id, role) =>
      role === 'teacher' ? true : false,
    );

    await expect(service.revoke('other-teacher', 'cert-1', 'reason')).rejects.toMatchObject({
      code: ErrorCode.NOT_OWNER,
    });
    expect(repository.revoke).not.toHaveBeenCalled();
  });

  it('denies a caller with no teacher and no moderator role', async () => {
    const { service, repository, authz } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(baseRow({ issuedBy: 'teacher-1' }));
    vi.mocked(authz.satisfiesRoleRequirement).mockResolvedValue(false);

    await expect(service.revoke('student-1', 'cert-1', 'reason')).rejects.toMatchObject({
      code: ErrorCode.ACCESS_DENIED,
    });
    expect(repository.revoke).not.toHaveBeenCalled();
  });

  it('allows the issuing teacher', async () => {
    const { service, repository, authz } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(baseRow({ issuedBy: 'teacher-1' }));
    vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_id, role) =>
      role === 'teacher' ? true : false,
    );
    vi.mocked(repository.revoke).mockResolvedValue(
      baseRow({
        issuedBy: 'teacher-1',
        revokedAt: new Date('2026-08-05T00:00:00.000Z'),
        revocationReason: 'reason',
      }),
    );

    const result = await service.revoke('teacher-1', 'cert-1', 'reason');
    expect(result.revokedAt).toBe('2026-08-05T00:00:00.000Z');
  });

  it('allows a moderator regardless of who issued it', async () => {
    const { service, repository, authz } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(baseRow({ issuedBy: 'teacher-1' }));
    vi.mocked(authz.satisfiesRoleRequirement).mockImplementation(async (_id, role) =>
      role === 'moderator' ? true : false,
    );
    vi.mocked(repository.revoke).mockResolvedValue(
      baseRow({
        issuedBy: 'teacher-1',
        revokedAt: new Date(),
        revocationReason: 'moderator reason',
      }),
    );

    await expect(service.revoke('mod-1', 'cert-1', 'moderator reason')).resolves.toMatchObject({
      revocationReason: 'moderator reason',
    });
  });
});

describe('CertificatesService.verify', () => {
  it('treats a code containing U as not found (never hits the database)', async () => {
    const { service, repository } = makeService();

    await expect(service.verify('K7H2M9QXUT3B')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(repository.findByCode).not.toHaveBeenCalled();
  });

  it('folds confusables (o/O -> 0, l/I -> 1) before lookup', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(baseRow());

    await service.verify('k7h2m9qx4t3b'.replace('7', 'o').replace('2', 'l'));

    expect(repository.findByCode).toHaveBeenCalledWith(expect.any(String));
    const calledWith = vi.mocked(repository.findByCode).mock.calls[0]![0];
    expect(calledWith).not.toMatch(/[OL]/);
  });

  it('returns valid:true and revokedAt:null for a non-revoked certificate', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(baseRow());

    const result = await service.verify('K7H2M9QX4T3B');
    expect(result).toMatchObject({ valid: true, revokedAt: null });
  });

  it('returns 200 valid:false with revokedAt set for a revoked certificate — never NOT_FOUND', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(
      baseRow({ revokedAt: new Date('2026-08-06T00:00:00.000Z'), revocationReason: 'fraud' }),
    );

    const result = await service.verify('K7H2M9QX4T3B');
    expect(result.valid).toBe(false);
    expect(result.revokedAt).toBe('2026-08-06T00:00:00.000Z');
  });

  it('returns valid:false with revokedAt:null for a certificate past expiresAt — owner ruling 2026-08-29', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(
      baseRow({ expiresAt: new Date('2020-01-01T00:00:00.000Z') }),
    );

    const result = await service.verify('K7H2M9QX4T3B');
    expect(result.valid).toBe(false);
    expect(result.revokedAt).toBeNull();
    expect(result.expiresAt).toBe('2020-01-01T00:00:00.000Z');
  });

  it('returns valid:true for a certificate that expires in the future', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(
      baseRow({ expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }),
    );

    const result = await service.verify('K7H2M9QX4T3B');
    expect(result.valid).toBe(true);
  });

  it('throws NOT_FOUND for a code that was never issued', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(undefined);

    await expect(service.verify('K7H2M9QX4T3B')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('increments verification_count on a successful lookup', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(baseRow());

    await service.verify('K7H2M9QX4T3B');

    expect(repository.incrementVerificationCount).toHaveBeenCalledWith('cert-1');
  });

  it('swallows an increment failure — the verify response still succeeds', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findByCode).mockResolvedValue(baseRow());
    vi.mocked(repository.incrementVerificationCount).mockRejectedValue(new Error('redis down'));

    await expect(service.verify('K7H2M9QX4T3B')).resolves.toMatchObject({ valid: true });
  });
});

describe('CertificatesService.download', () => {
  it('returns NOT_FOUND for a wrong holder — existence-opaque, not NOT_OWNER', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(baseRow({ userId: 'student-1' }));

    await expect(service.download('someone-else', 'cert-1')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('returns NOT_FOUND for a missing certificate id', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(undefined);

    await expect(service.download('student-1', 'ghost')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('returns CERTIFICATE_NOT_RENDERED when pdf_media_id is NULL', async () => {
    const { service, repository } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(
      baseRow({ userId: 'student-1', pdfMediaId: null }),
    );

    await expect(service.download('student-1', 'cert-1')).rejects.toMatchObject({
      code: ErrorCode.CERTIFICATE_NOT_RENDERED,
    });
  });

  it('returns a signed URL for the holder once rendered', async () => {
    const { service, repository, storage } = makeService();
    vi.mocked(repository.findById).mockResolvedValue(
      baseRow({ userId: 'student-1', pdfMediaId: 'media-1' }),
    );
    vi.mocked(repository.findMediaObjectKey).mockResolvedValue('certificates/cert-1.pdf');
    vi.mocked(storage.presignedDownloadUrl).mockResolvedValue('https://minio.example/signed');

    const url = await service.download('student-1', 'cert-1');
    expect(url).toBe('https://minio.example/signed');
    expect(storage.presignedDownloadUrl).toHaveBeenCalledWith('certificates/cert-1.pdf', 300);
  });
});
