import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';

import type { Env } from '../config/env.schema';
import { parseS3Endpoint } from '../health/s3-endpoint';

/**
 * MinIO client for certificate PDFs (`S3_BUCKET_CERTIFICATES`) — presigned GET for the
 * download path, and (T8) `ensureBucket`/`putObject`/`getObject` for the render worker.
 *
 * There is no shared "storage port" this module can reuse: `media/storage.port.ts`
 * exists but is scoped to `media/**`, out of this task's file scope, and its
 * `StoragePort` interface has no presigned-GET method today (only PUT). Rather than
 * widen a module this task does not own, this is a small, self-contained MinIO client —
 * the design note explicitly allows this ("mirror how the media module signs things if
 * a precedent exists; otherwise the minio client's presignedGetObject"). Construction
 * mirrors `media/minio-storage.adapter.ts` exactly (same env vars, same `parseS3Endpoint`
 * helper), so a later task that DOES want to unify the two has a one-shape diff to make.
 * `putObject`/`ensureBucket`/`getObject` below mirror `MinioStorageAdapter`'s own method
 * shapes for the same reason — this is deliberately NOT importing that class from
 * `media/**` (out of file scope), just matching its interface by hand.
 */
@Injectable()
export class CertificateStorageService {
  private readonly client: Client;

  constructor(private readonly config: ConfigService<Env, true>) {
    const endpoint = this.config.get('S3_ENDPOINT', { infer: true });
    const accessKey = this.config.get('S3_ACCESS_KEY', { infer: true });
    const secretKey = this.config.get('S3_SECRET_KEY', { infer: true });
    const { endPoint, port, useSSL } = parseS3Endpoint(endpoint);

    this.client = new Client({ endPoint, port, useSSL, accessKey, secretKey });
  }

  /** Bucket used for every certificate PDF object key. */
  bucket(): string {
    return this.config.get('S3_BUCKET_CERTIFICATES', { infer: true });
  }

  async presignedDownloadUrl(objectKey: string, expirySeconds: number): Promise<string> {
    return this.client.presignedGetObject(this.bucket(), objectKey, expirySeconds);
  }

  /** Creates `S3_BUCKET_CERTIFICATES` if it does not exist yet — called by the render
   * worker before its first PUT, the same place `media-process.service.ts` calls its own
   * `ensureBucket` (never by the download-only read path above). */
  async ensureCertificatesBucket(): Promise<void> {
    const exists = await this.client.bucketExists(this.bucket());
    if (!exists) {
      await this.client.makeBucket(this.bucket(), this.config.get('S3_REGION', { infer: true }));
    }
  }

  async putCertificatePdf(objectKey: string, body: Buffer): Promise<void> {
    await this.client.putObject(this.bucket(), objectKey, body, body.length, {
      'Content-Type': 'application/pdf',
    });
  }

  /** Generic bucket-parameterised GET — used by the render worker to fetch an optional
   * background image, which lives in `S3_BUCKET_MEDIA`, not the certificates bucket. */
  async getObject(bucket: string, objectKey: string): Promise<Buffer> {
    const stream = await this.client.getObject(bucket, objectKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
}
