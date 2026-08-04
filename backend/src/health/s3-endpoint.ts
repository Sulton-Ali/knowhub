/** Parses `S3_ENDPOINT` (MinIO in dev) into `minio` client options. */
export function parseS3Endpoint(endpoint: string): {
  endPoint: string;
  port: number;
  useSSL: boolean;
} {
  const url = new URL(endpoint);
  const useSSL = url.protocol === 'https:';
  const port = url.port !== '' ? Number.parseInt(url.port, 10) : useSSL ? 443 : 80;
  return { endPoint: url.hostname, port, useSSL };
}
