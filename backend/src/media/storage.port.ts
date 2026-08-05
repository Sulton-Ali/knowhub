export type PresignedPutInput = {
  bucket: string;
  objectKey: string;
  expirySeconds: number;
};

/** Object storage abstraction — MinIO today, S3-compatible swap later (docs/02-TECH-STACK.md). */
export interface StoragePort {
  presignedPutUrl(input: PresignedPutInput): Promise<string>;
  ensureBucket(bucket: string): Promise<void>;
}
