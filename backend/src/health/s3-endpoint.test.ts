import { describe, expect, it } from 'vitest';

import { parseS3Endpoint } from './s3-endpoint';

describe('parseS3Endpoint', () => {
  it('parses local MinIO HTTP endpoint', () => {
    expect(parseS3Endpoint('http://localhost:9000')).toEqual({
      endPoint: 'localhost',
      port: 9000,
      useSSL: false,
    });
  });

  it('defaults HTTPS port when omitted', () => {
    expect(parseS3Endpoint('https://s3.example.com')).toEqual({
      endPoint: 's3.example.com',
      port: 443,
      useSSL: true,
    });
  });
});
