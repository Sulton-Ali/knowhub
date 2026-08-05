import { LOCALE_CODES, type LocaleCode } from '@knowhub/contracts';
import { Injectable } from '@nestjs/common';
import { render } from '@react-email/render';
import { createElement, type ReactElement } from 'react';

import PasswordResetEmailEn, { passwordResetSubjectEn } from './emails/password-reset.en';
import PasswordResetEmailRu, { passwordResetSubjectRu } from './emails/password-reset.ru';
import PasswordResetEmailUz, { passwordResetSubjectUz } from './emails/password-reset.uz';
import VerifyEmailEn, { verifyEmailSubjectEn } from './emails/verify-email.en';
import VerifyEmailRu, { verifyEmailSubjectRu } from './emails/verify-email.ru';
import VerifyEmailUz, { verifyEmailSubjectUz } from './emails/verify-email.uz';
import {
  resolveEmailLocale,
  type EmailSendJobPayload,
  type EmailTemplateKey,
} from './email-send.job';

type TemplateEntry = {
  Component: (props: Record<string, string>) => ReactElement;
  subject: string;
};

type TemplateRegistry = {
  [K in EmailTemplateKey]: Record<LocaleCode, TemplateEntry>;
};

const templates = {
  'verify-email': {
    en: { Component: VerifyEmailEn as TemplateEntry['Component'], subject: verifyEmailSubjectEn },
    ru: { Component: VerifyEmailRu as TemplateEntry['Component'], subject: verifyEmailSubjectRu },
    uz: { Component: VerifyEmailUz as TemplateEntry['Component'], subject: verifyEmailSubjectUz },
  },
  'password-reset': {
    en: {
      Component: PasswordResetEmailEn as TemplateEntry['Component'],
      subject: passwordResetSubjectEn,
    },
    ru: {
      Component: PasswordResetEmailRu as TemplateEntry['Component'],
      subject: passwordResetSubjectRu,
    },
    uz: {
      Component: PasswordResetEmailUz as TemplateEntry['Component'],
      subject: passwordResetSubjectUz,
    },
  },
} satisfies TemplateRegistry;

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
};

@Injectable()
export class EmailRenderService {
  async render(payload: EmailSendJobPayload): Promise<RenderedEmail> {
    const byLocale = templates[payload.template];
    const locale = resolveEmailLocale(payload.locale, LOCALE_CODES);
    const { Component, subject } = byLocale[locale];
    const element = createElement(Component, payload.vars);
    const html = await render(element);
    const text = await render(element, { plainText: true });
    return { subject, html, text };
  }
}

/** @internal Exported for unit tests of locale fallback wiring. */
export function resolveTemplateLocaleForTest(
  template: EmailTemplateKey,
  locale: LocaleCode,
): LocaleCode {
  const available = LOCALE_CODES.filter((code) => templates[template][code] !== undefined);
  return resolveEmailLocale(locale, available);
}
