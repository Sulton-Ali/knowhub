import type {
  ContentPublicCover,
  MediaVariantFormat,
  MediaVariantLabel,
} from '@knowhub/contracts';

import { mediaVariantObjectKey } from '../media/media.constants';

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

export function mapReadyCoverToPublic(
  mediaId: string,
  blurhash: string | null,
  variantRows: ReadyCoverVariantRow[],
  baseUrl: string,
): ContentPublicCover | undefined {
  if (variantRows.length === 0) {
    return undefined;
  }

  const variants = variantRows.map((row) => ({
    label: row.label as MediaVariantLabel,
    format: row.format as MediaVariantFormat,
    url: buildPublicVariantUrl(
      baseUrl,
      mediaId,
      row.label as MediaVariantLabel,
      row.format as MediaVariantFormat,
    ),
  }));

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
