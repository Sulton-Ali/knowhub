import { z } from 'zod';

const nodeEnv = z.enum(['development', 'production', 'test']);

const positiveInt = z.coerce.number().int().positive();

const commaSeparatedNonEmpty = (field: string) =>
  z
    .string()
    .min(1)
    .transform((value) =>
      value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0),
    )
    .refine((parts) => parts.length > 0, `${field} must list at least one value`);

/**
 * Every key in `infra/.env.example` must appear here — `scripts/guards.sh` enforces that.
 */
const envObjectSchema = z.object({
  NODE_ENV: nodeEnv,
  API_PORT: positiveInt,
  API_BASE_URL: z.url(),
  WEB_BASE_URL: z.url(),
  ADMIN_BASE_URL: z.url(),
  CORS_ORIGINS: commaSeparatedNonEmpty('CORS_ORIGINS'),
  // Expo app-scheme origins trusted by better-auth's origin check (docs/05-API.md §
  // Authentication), on top of CORS_ORIGINS. Required — there is no built-in default,
  // so the owner must add it to `infra/.env`. `exp://` is Expo Go's dev-only origin —
  // the refinement below rejects it outright when NODE_ENV is production.
  MOBILE_TRUSTED_ORIGINS: commaSeparatedNonEmpty('MOBILE_TRUSTED_ORIGINS'),

  POSTGRES_USER: z.string().min(1),
  POSTGRES_PASSWORD: z.string().min(1),
  POSTGRES_DB: z.string().min(1),
  POSTGRES_PORT: positiveInt,
  DATABASE_URL: z.string().min(1),

  REDIS_PORT: positiveInt,
  REDIS_URL: z.string().min(1),

  MEILI_PORT: positiveInt,
  MEILI_URL: z.url(),
  MEILI_MASTER_KEY: z.string().min(16),
  MEILI_ENV: z.string().min(1),
  MEILI_INDEX_PREFIX: z.string().min(1),
  SEARCH_DRAIN_BATCH_SIZE: positiveInt,
  SEARCH_DRAIN_INTERVAL_MS: positiveInt,
  SEARCH_MAX_ATTEMPTS: positiveInt,

  BETTER_AUTH_SECRET: z.string().min(16),
  BETTER_AUTH_URL: z.url(),
  ACCESS_TOKEN_TTL: z.string().min(1),
  REFRESH_TOKEN_TTL: z.string().min(1),

  GOOGLE_CLIENT_ID: z.string(),
  GOOGLE_CLIENT_SECRET: z.string(),
  APPLE_CLIENT_ID: z.string(),
  APPLE_CLIENT_SECRET: z.string(),

  MINIO_PORT: positiveInt,
  MINIO_CONSOLE_PORT: positiveInt,
  MINIO_ROOT_USER: z.string().min(1),
  MINIO_ROOT_PASSWORD: z.string().min(1),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET_ORIGINALS: z.string().min(1),
  S3_BUCKET_MEDIA: z.string().min(1),
  S3_BUCKET_CERTIFICATES: z.string().min(1),
  S3_PUBLIC_BASE_URL: z.url(),

  MAIL_DRIVER: z.enum(['smtp', 'resend']),
  MAIL_FROM: z.string().min(1),
  MAILPIT_SMTP_PORT: positiveInt,
  MAILPIT_UI_PORT: positiveInt,
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: positiveInt,
  RESEND_API_KEY: z.string(),

  MAX_UPLOAD_BYTES: positiveInt,
  ALLOWED_IMAGE_MIME: commaSeparatedNonEmpty('ALLOWED_IMAGE_MIME'),

  ATTEMPT_SUBMIT_GRACE_SECONDS: positiveInt,

  OTEL_EXPORTER_OTLP_ENDPOINT: z.url(),
  OTEL_SERVICE_NAME: z.string().min(1),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']),
  GRAFANA_PASSWORD: z.string().min(1),
});

/**
 * `exp://` is Expo Go's own dev-only origin scheme — not just the literal `exp://`
 * value, but any `exp://<host>:<port>` (e.g. `exp://192.168.1.23:8081`, the LAN address
 * Expo Go actually sends when a physical device is on the dev machine's network), so
 * this checks the prefix, not equality.
 */
const isExpoGoOrigin = (entry: string): boolean => entry.startsWith('exp://');

export const envSchema = envObjectSchema.superRefine((data, ctx) => {
  if (data.NODE_ENV !== 'production') {
    return;
  }
  for (const field of ['CORS_ORIGINS', 'MOBILE_TRUSTED_ORIGINS'] as const) {
    if (data[field].some(isExpoGoOrigin)) {
      ctx.addIssue({
        code: 'custom',
        path: [field],
        message: `${field} must not include an exp:// origin (Expo Go, dev-only) in production`,
      });
    }
  }
});

export type Env = z.infer<typeof envSchema>;

export function formatEnvValidationError(error: z.ZodError): string {
  const fieldErrors = error.flatten().fieldErrors as Record<string, string[] | undefined>;
  const lines = Object.entries(fieldErrors).flatMap(([key, messages]) =>
    (messages ?? []).map((message: string) => `  ${key}: ${message}`),
  );
  return ['Environment validation failed:', ...lines].join('\n');
}

export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(formatEnvValidationError(result.error));
  }
  return result.data;
}

/** Valid fixture mirroring `infra/.env.example` defaults (for tests). */
export const validEnvFixture: Record<string, string> = {
  NODE_ENV: 'development',
  API_PORT: '3000',
  API_BASE_URL: 'http://localhost:3000',
  WEB_BASE_URL: 'http://localhost:4200',
  ADMIN_BASE_URL: 'http://localhost:4201',
  CORS_ORIGINS: 'http://localhost:4200,http://localhost:4201',
  MOBILE_TRUSTED_ORIGINS: 'knowhub://',
  POSTGRES_USER: 'knowhub',
  POSTGRES_PASSWORD: 'knowhub',
  POSTGRES_DB: 'knowhub',
  POSTGRES_PORT: '5432',
  // Deliberately NOT `infra/.env.example`'s real service URLs (`DATABASE_URL`,
  // `REDIS_URL`, `MEILI_URL`, `S3_ENDPOINT` below) — a Testcontainers suite that forgets
  // to layer its container's own env on top of this fixture (or whose container start
  // fails before doing so) must hit a fast, loud connection failure here, never the
  // developer's real `pnpm dev:infra` services. See `testing/infra-containers.ts`'s
  // `assertNotDevComposeUrl`/`assertNoDevComposeServiceUrls`, which reject these same
  // dev Compose host:port pairs on the *resolved* config. For anything going through
  // NestJS's `ConfigService`, merging this fixture into `process.env` is not enough by
  // itself — `testing/integration-config.module.ts`'s doc explains why
  // `.overrideModule(AppConfigModule).useModule(IntegrationConfigModule.register())` (not
  // a plain `IntegrationConfigModule.register()` in `imports`) is the one pattern that
  // actually makes the merge below reach `ConfigService`.
  DATABASE_URL: 'postgresql://knowhub:knowhub@127.0.0.1:1/knowhub',
  REDIS_PORT: '6379',
  REDIS_URL: 'redis://127.0.0.1:1',
  MEILI_PORT: '7700',
  MEILI_URL: 'http://127.0.0.1:1',
  MEILI_MASTER_KEY: 'knowhub-dev-master-key-min-16-bytes',
  MEILI_ENV: 'development',
  MEILI_INDEX_PREFIX: 'knowhub',
  SEARCH_DRAIN_BATCH_SIZE: '200',
  SEARCH_DRAIN_INTERVAL_MS: '2000',
  SEARCH_MAX_ATTEMPTS: '5',
  BETTER_AUTH_SECRET: 'replace-me-with-32-bytes-of-base64',
  BETTER_AUTH_URL: 'http://localhost:3000',
  ACCESS_TOKEN_TTL: '15m',
  REFRESH_TOKEN_TTL: '30d',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  APPLE_CLIENT_ID: '',
  APPLE_CLIENT_SECRET: '',
  MINIO_PORT: '9000',
  MINIO_CONSOLE_PORT: '9001',
  MINIO_ROOT_USER: 'knowhub',
  MINIO_ROOT_PASSWORD: 'knowhub-dev-secret',
  S3_ENDPOINT: 'http://127.0.0.1:1',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY: 'knowhub',
  S3_SECRET_KEY: 'knowhub-dev-secret',
  S3_BUCKET_ORIGINALS: 'knowhub-originals',
  S3_BUCKET_MEDIA: 'knowhub-media',
  S3_BUCKET_CERTIFICATES: 'knowhub-certificates',
  S3_PUBLIC_BASE_URL: 'http://localhost:9000/knowhub-media',
  MAIL_DRIVER: 'smtp',
  MAIL_FROM: 'KnowHub <no-reply@knowhub.app>',
  MAILPIT_SMTP_PORT: '1025',
  MAILPIT_UI_PORT: '8025',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  RESEND_API_KEY: '',
  MAX_UPLOAD_BYTES: '15728640',
  ALLOWED_IMAGE_MIME: 'image/jpeg,image/png,image/webp,image/avif',
  ATTEMPT_SUBMIT_GRACE_SECONDS: '10',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4317',
  OTEL_SERVICE_NAME: 'knowhub-api',
  LOG_LEVEL: 'debug',
  GRAFANA_PASSWORD: 'admin',
};
