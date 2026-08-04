import { z } from 'zod';

/** Postgres `locale_code` and `Accept-Language` values (docs/04-DATA-MODEL.md, docs/05-API.md). */
export const LOCALE_CODES = ['uz', 'ru', 'en'] as const;

export const localeCodeSchema = z.enum(LOCALE_CODES);

export type LocaleCode = z.infer<typeof localeCodeSchema>;
