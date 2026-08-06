import {
  mediaVariantFormatSchema,
  mediaVariantLabelSchema,
  type ContentPublicCover,
  type MediaVariantFormat,
  type MediaVariantLabel,
} from '@knowhub/contracts';

import { mediaVariantObjectKey } from '../media/media.constants';

/** Responsive cover labels exposed on public content reads (excludes thumb). */
export const PUBLIC_CONTENT_COVER_LABELS = ['sm', 'md', 'lg'] as const satisfies readonly MediaVariantLabel[];

export function joinPublicObjectUrl(baseUrl: string, objectKey: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const key = objectKey.startsWith('/') ? objectKey.slice(1) : objectKey;
  return `${base}/${key}`;
}

export function buildPublicVariantUrl(
  baseUrl: string,
  mediaId: string,
  label: MediaVariantLabel,
  format: MediaVariantFormat,
): string {
  return joinPublicObjectUrl(baseUrl, mediaVariantObjectKey(mediaId, label, format));
}

export type ReadyCoverVariantRow = {
  label: string;
  format: string;
};

export function parsePublicCoverVariantRow(
  row: ReadyCoverVariantRow,
): { label: MediaVariantLabel; format: MediaVariantFormat } | undefined {
  if (!(PUBLIC_CONTENT_COVER_LABELS as readonly string[]).includes(row.label)) {
    return undefined;
  }
  const labelParsed = mediaVariantLabelSchema.safeParse(row.label);
  const formatParsed = mediaVariantFormatSchema.safeParse(row.format);
  if (!labelParsed.success || !formatParsed.success) {
    return undefined;
  }
  return { label: labelParsed.data, format: formatParsed.data };
}

export function mapReadyCoverToPublic(
  mediaId: string,
  blurhash: string | null,
  variantRows: ReadyCoverVariantRow[],
  baseUrl: string,
): ContentPublicCover | undefined {
  const variants: ContentPublicCover['variants'] = [];
  for (const row of variantRows) {
    const parsed = parsePublicCoverVariantRow(row);
    if (parsed === undefined) {
      continue;
    }
    variants.push({
      label: parsed.label,
      format: parsed.format,
      url: buildPublicVariantUrl(baseUrl, mediaId, parsed.label, parsed.format),
    });
  }

  if (variants.length === 0) {
    return undefined;
  }

  return { blurhash, variants };
}

export type ReadyCoverMediaBundle = {
  mediaId: string;
  blurhash: string | null;
  variants: ReadyCoverVariantRow[];
};

export function indexReadyCoverBundles(
  rows: Array<{
    mediaId: string;
    blurhash: string | null;
    label: string;
    format: string;
  }>,
): Map<string, ReadyCoverMediaBundle> {
  const map = new Map<string, ReadyCoverMediaBundle>();
  for (const row of rows) {
    let bundle = map.get(row.mediaId);
    if (bundle === undefined) {
      bundle = { mediaId: row.mediaId, blurhash: row.blurhash, variants: [] };
      map.set(row.mediaId, bundle);
    }
    bundle.variants.push({ label: row.label, format: row.format });
  }
  return map;
}

export function buildPublicCoverMap(
  bundles: Iterable<ReadyCoverMediaBundle>,
  baseUrl: string,
): Map<string, ContentPublicCover> {
  const covers = new Map<string, ContentPublicCover>();
  for (const bundle of bundles) {
    const cover = mapReadyCoverToPublic(
      bundle.mediaId,
      bundle.blurhash,
      bundle.variants,
      baseUrl,
    );
    if (cover !== undefined) {
      covers.set(bundle.mediaId, cover);
    }
  }
  return covers;
}
