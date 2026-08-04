#!/bin/sh
# Creates the KnowHub buckets and policies. Idempotent — safe to re-run.
# Scripted with `mc` on purpose: do not build any procedure that assumes the MinIO
# web console exists (docs/02-TECH-STACK.md).
set -eu

mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"

# Originals: private, always. Only the worker and presigned URLs ever touch this.
mc mb --ignore-existing local/knowhub-originals

# Processed image variants: public read, served through cdn.knowhub.app.
mc mb --ignore-existing local/knowhub-media
mc anonymous set download local/knowhub-media

# Certificate PDFs: private. Downloads go through short-lived signed URLs only.
mc mb --ignore-existing local/knowhub-certificates

# Expire unprocessed originals that were never completed.
mc ilm rule add --expire-days 30 local/knowhub-originals 2>/dev/null || true

echo "MinIO buckets ready: knowhub-originals (private), knowhub-media (public read), knowhub-certificates (private)"
