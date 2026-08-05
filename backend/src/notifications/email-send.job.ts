import { localeCodeSchema, type LocaleCode } from '@knowhub/contracts';
import { z } from 'zod';

export const EMAIL_TEMPLATE_KEYS = ['verify-email', 'password-reset'] as const;

export type EmailTemplateKey = (typeof EMAIL_TEMPLATE_KEYS)[number];

const emailJobBaseSchema = z.object({
  to: z.email(),
  locale: localeCodeSchema,
});

export const verifyEmailVarsSchema = z.object({
  verifyUrl: z.url(),
});

export const passwordResetVarsSchema = z.object({
  resetUrl: z.url(),
});

export const emailSendJobPayloadSchema = z.discriminatedUnion('template', [
  emailJobBaseSchema.extend({
    template: z.literal('verify-email'),
    vars: verifyEmailVarsSchema,
  }),
  emailJobBaseSchema.extend({
    template: z.literal('password-reset'),
    vars: passwordResetVarsSchema,
  }),
]);

export type EmailSendJobPayload = z.infer<typeof emailSendJobPayloadSchema>;

export function resolveEmailLocale(
  locale: LocaleCode,
  available: readonly LocaleCode[],
): LocaleCode {
  if (available.includes(locale)) {
    return locale;
  }
  return 'en';
}
