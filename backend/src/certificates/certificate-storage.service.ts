import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';

import type { Env } from '../config/env.schema';
import { parseS3Endpoint } from '../health/s3-endpoint';

/**
 * MinIO presigned GET for certificate PDFs (`S3_BUCKET_CERTIFICATES`) — the download
 * half of object storage the render worker's later PUT will produce into.
 *
 * There is no shared "storage port" this module can reuse: `media/storage.port.ts`
 * exists but is scoped to `media/**`, out of this task's file scope, and its
 * `StoragePort` interface has no presigned-GET method today (only PUT). Rather than
 * widen a module this task does not own, this is a small, self-contained MinIO client —
 * the design note explicitly allows this ("mirror how the media module signs things if
 * a precedent exists; otherwise the minio client's presignedGetObject"). Construction
 * mirrors `media/minio-storage.adapter.ts` exactly (same env vars, same `parseS3Endpoint`
 * helper), so a later task that DOES want to unify the two has a one-shape diff to make.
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

  async ensureBucket(): Promise<void> {
    const bucket = this.bucket();
    const exists = await this.client.bucketExists(bucket);
    if (!exists) {
      await this.client.makeBucket(bucket, this.config.get('S3_REGION', { infer: true }));
    }
  }

  async presignedDownloadUrl(objectKey: string, expirySeconds: number): Promise<string> {
    return this.client.presignedGetObject(this.bucket(), objectKey, expirySeconds);
  }
}
