import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'minio';

import type { Env } from '../config/env.schema';
import { parseS3Endpoint } from '../health/s3-endpoint';
import type { PresignedPutInput, PutObjectInput, StoragePort } from './storage.port';

@Injectable()
export class MinioStorageAdapter implements StoragePort {
  private readonly client: Client;

  constructor(private readonly config: ConfigService<Env, true>) {
    const endpoint = this.config.get('S3_ENDPOINT', { infer: true });
    const accessKey = this.config.get('S3_ACCESS_KEY', { infer: true });
    const secretKey = this.config.get('S3_SECRET_KEY', { infer: true });
    const { endPoint, port, useSSL } = parseS3Endpoint(endpoint);

    this.client = new Client({
      endPoint,
      port,
      useSSL,
      accessKey,
      secretKey,
    });
  }

  async ensureBucket(bucket: string): Promise<void> {
    const exists = await this.client.bucketExists(bucket);
    if (!exists) {
      await this.client.makeBucket(bucket, this.config.get('S3_REGION', { infer: true }));
    }
  }

  async presignedPutUrl(input: PresignedPutInput): Promise<string> {
    return this.client.presignedPutObject(input.bucket, input.objectKey, input.expirySeconds);
  }

  async getObject(bucket: string, objectKey: string): Promise<Buffer> {
    const stream = await this.client.getObject(bucket, objectKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async putObject(input: PutObjectInput): Promise<void> {
    await this.client.putObject(input.bucket, input.objectKey, input.body, input.body.length, {
      'Content-Type': input.contentType,
    });
  }
}
