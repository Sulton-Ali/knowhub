import { z } from 'zod';

/**
 * Media upload and asset shapes (docs/05-API.md § Media, docs/04-DATA-MODEL.md § 3,
 * docs/03-ARCHITECTURE.md § 3. Image upload).
 *
 * The `size_cap` CHECK on `media_assets.byte_size` (byte_size <= 15 * 1024 * 1024) lives
 * in `backend/src/db/schema/media.schema.ts`. `MEDIA_MAX_UPLOAD_BYTES` is the single
 * source of that number on the contracts side — do not repeat the literal.
 */
export const MEDIA_MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/**
 * MIME types the worker can decode with sharp (docs/02-TECH-STACK.md, backend
 * `ALLOWED_IMAGE_MIME` default). This is what the CLIENT CLAIMS at upload-intent time —
 * the worker overwrites `media_assets.mime_type` with what sharp actually detects once it
 * processes the original, and an asset stays `pending` (never referenced) until then.
 */
export const MEDIA_CLAIMED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
] as const;

export const mediaClaimedMimeTypeSchema = z.enum(MEDIA_CLAIMED_MIME_TYPES);

export const MEDIA_VARIANT_LABELS = ['thumb', 'sm', 'md', 'lg'] as const;

export const mediaVariantLabelSchema = z.enum(MEDIA_VARIANT_LABELS);

export const MEDIA_VARIANT_FORMATS = ['avif', 'webp', 'jpeg'] as const;

export const mediaVariantFormatSchema = z.enum(MEDIA_VARIANT_FORMATS);

export const MEDIA_ASSET_STATUSES = ['pending', 'ready', 'failed'] as const;

export const mediaAssetStatusSchema = z.enum(MEDIA_ASSET_STATUSES);

/** `POST /media/upload-intent` request body. `mimeType` is client-claimed, not trusted. */
export const uploadIntentRequestSchema = z.object({
  mimeType: mediaClaimedMimeTypeSchema,
  byteSize: z.number().int().positive().max(MEDIA_MAX_UPLOAD_BYTES),
});

/** `POST /media/upload-intent` `201` response. */
export const uploadIntentResponseSchema = z.object({
  mediaId: z.string(),
  uploadUrl: z.string(),
  expiresIn: z.number().int().positive(),
});

export const mediaVariantSchema = z.object({
  label: mediaVariantLabelSchema,
  format: mediaVariantFormatSchema,
  objectKey: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  byteSize: z.number().int().positive(),
});

/** `GET /media/{id}` response. */
export const mediaAssetResponseSchema = z.object({
  mediaId: z.string(),
  status: mediaAssetStatusSchema,
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  blurhash: z.string().nullable(),
  variants: z.array(mediaVariantSchema),
});

export type MediaClaimedMimeType = z.infer<typeof mediaClaimedMimeTypeSchema>;
export type MediaVariantLabel = z.infer<typeof mediaVariantLabelSchema>;
export type MediaVariantFormat = z.infer<typeof mediaVariantFormatSchema>;
export type MediaAssetStatus = z.infer<typeof mediaAssetStatusSchema>;
export type UploadIntentRequest = z.infer<typeof uploadIntentRequestSchema>;
export type UploadIntentResponse = z.infer<typeof uploadIntentResponseSchema>;
export type MediaVariant = z.infer<typeof mediaVariantSchema>;
export type MediaAssetResponse = z.infer<typeof mediaAssetResponseSchema>;
