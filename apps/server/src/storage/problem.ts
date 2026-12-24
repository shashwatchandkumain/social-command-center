import { AppError } from '../lib/errors.ts';

/** Turns S3 errors into something the owner of the server can act on. The worker retries them like any outage. */
export function storageProblem(err: unknown, bucket: string): unknown {
  const e = err as { name?: string; Code?: string; code?: string; $metadata?: { httpStatusCode?: number } };
  const code = e.Code ?? e.name ?? '';
  const status = e.$metadata?.httpStatusCode;
  if (err instanceof AppError || e.name === 'AbortError') return err;
  if (code === 'NoSuchBucket') return new AppError(503, 'storage_problem', `The storage bucket “${bucket}” does not exist. Create it, or correct S3_BUCKET on the server.`);
  if (['InvalidAccessKeyId', 'SignatureDoesNotMatch', 'AccessDenied', 'Unauthorized', 'InvalidArgument'].includes(code) || status === 401 || status === 403)
    return new AppError(503, 'storage_problem', 'File storage refused the server’s access key. Check S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_REGION and the key’s permissions.');
  if (code === 'EntityTooLarge' || status === 413) return new AppError(422, 'storage_too_large', 'This file is larger than your storage plan allows for one file.');
  if (status === undefined || status >= 500) return new AppError(503, 'storage_unavailable', 'File storage is not answering. Try again in a moment.');
  return err;
}
