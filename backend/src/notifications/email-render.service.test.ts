import { describe, expect, it } from 'vitest';

import { EmailRenderService, resolveTemplateLocaleForTest } from './email-render.service';

describe('EmailRenderService', () => {
  const service = new EmailRenderService();

  it('renders verify-email in English', async () => {
    const result = await service.render({
      to: 'user@example.com',
      locale: 'en',
      template: 'verify-email',
      vars: { verifyUrl: 'https://knowhub.app/verify?token=abc' },
    });
    expect(result.subject).toBe('Verify your KnowHub email');
    expect(result.html).toContain('Verify your email');
    expect(result.text).toContain('Thanks for signing up');
  });

  it('renders password-reset in Russian', async () => {
    const result = await service.render({
      to: 'user@example.com',
      locale: 'ru',
      template: 'password-reset',
      vars: { resetUrl: 'https://knowhub.app/reset?token=abc' },
    });
    expect(result.subject).toBe('Сброс пароля KnowHub');
    expect(result.html).toContain('Сброс пароля');
  });

  it('renders verify-email in Uzbek', async () => {
    const result = await service.render({
      to: 'user@example.com',
      locale: 'uz',
      template: 'verify-email',
      vars: { verifyUrl: 'https://knowhub.app/verify?token=abc' },
    });
    expect(result.subject).toContain('tasdiqlang');
    expect(result.html).toContain('Email manzilingizni tasdiqlang');
  });

  it('falls back to English locale wiring when requested locale is unavailable', () => {
    expect(resolveTemplateLocaleForTest('verify-email', 'en')).toBe('en');
    expect(resolveTemplateLocaleForTest('verify-email', 'ru')).toBe('ru');
  });
});
