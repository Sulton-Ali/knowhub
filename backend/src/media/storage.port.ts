export type PresignedPutInput = {
  bucket: string;
  objectKey: string;
  expirySeconds: number;
};

export type PutObjectInput = {
  bucket: string;
  objectKey: string;
  body: Buffer;
  contentType: string;
};

/** Object storage abstraction — MinIO today, S3-compatible swap later (docs/02-TECH-STACK.md). */
export interface StoragePort {
  presignedPutUrl(input: PresignedPutInput): Promise<string>;
  ensureBucket(bucket: string): Promise<void>;
  getObject(bucket: string, objectKey: string): Promise<Buffer>;
  putObject(input: PutObjectInput): Promise<void>;
}
