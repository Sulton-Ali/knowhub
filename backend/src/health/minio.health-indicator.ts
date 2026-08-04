import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthIndicatorService } from '@nestjs/terminus';
import { Client } from 'minio';

import type { Env } from '../config/env.schema';
import { parseS3Endpoint } from './s3-endpoint';

@Injectable()
export class MinioHealthIndicator {
  constructor(
    private readonly health: HealthIndicatorService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async ping() {
    const check = this.health.check('minio');
    const endpoint = this.config.get('S3_ENDPOINT', { infer: true });
    const accessKey = this.config.get('S3_ACCESS_KEY', { infer: true });
    const secretKey = this.config.get('S3_SECRET_KEY', { infer: true });
    const { endPoint, port, useSSL } = parseS3Endpoint(endpoint);

    const client = new Client({
      endPoint,
      port,
      useSSL,
      accessKey,
      secretKey,
    });

    try {
      await client.listBuckets();
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'minio_unreachable';
      return check.down({ message });
    }
  }
}
