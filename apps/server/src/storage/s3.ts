import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Config } from '../config.ts';
import { storageProblem } from './problem.ts';
import type { Storage, UploadedPart } from './types.ts';

const PART_URL_TTL = 60 * 60;

/** Works with any S3-compatible bucket: Cloudflare R2, Supabase Storage, AWS S3, MinIO. */
export function createS3Storage(config: Config): Storage | null {
  if (config.storageMissing.length > 0) return null;
  const endpoint = config.S3_ENDPOINT!;
  const Bucket = config.S3_BUCKET!;
  const client = new S3Client({
    endpoint,
    region: config.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID!, secretAccessKey: config.S3_SECRET_ACCESS_KEY! },
    // Checksum headers the browser cannot compute would otherwise be baked into signed upload links.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  // Every command goes through here, so every failure is explained the same way.
  const send = client.send.bind(client);
  client.send = ((...args: Parameters<typeof send>) =>
    (send(...args) as unknown as Promise<unknown>).catch((err: unknown) => {
      throw storageProblem(err, Bucket);
    })) as typeof client.send;
  const host = new URL(endpoint).hostname;

  return {
    // The simulator runs on this machine, so it can reach local files. Instagram cannot.
    isPublic: config.sandbox || !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(host),

    async check() {
      await client.send(new ListObjectsV2Command({ Bucket, MaxKeys: 1 }));
    },
    async createMultipart(Key, ContentType) {
      const out = await client.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType }));
      if (!out.UploadId) throw new Error('Storage did not return an upload id');
      return out.UploadId;
    },
    presignPart: (Key, UploadId, PartNumber) =>
      getSignedUrl(client, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn: PART_URL_TTL }),
    async listParts(Key, UploadId) {
      const parts: UploadedPart[] = [];
      let PartNumberMarker: string | undefined;
      do {
        const out = await client.send(new ListPartsCommand({ Bucket, Key, UploadId, PartNumberMarker }));
        for (const p of out.Parts ?? []) parts.push({ partNumber: p.PartNumber!, etag: p.ETag!, size: p.Size ?? 0 });
        PartNumberMarker = out.IsTruncated ? out.NextPartNumberMarker : undefined;
      } while (PartNumberMarker);
      return parts;
    },
    async completeMultipart(Key, UploadId, parts) {
      const Parts = [...parts]
        .sort((a, b) => a.partNumber - b.partNumber)
        .map((p) => ({ PartNumber: p.partNumber, ETag: p.etag }));
      await client.send(new CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts } }));
    },
    async abortMultipart(Key, UploadId) {
      await client.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }));
    },
    presignPut: (Key, ContentType) =>
      getSignedUrl(client, new PutObjectCommand({ Bucket, Key, ContentType }), { expiresIn: PART_URL_TTL }),
    presignGet: (Key, ttl, downloadName) => {
      // Links are signed as of the start of a time window, so the same file keeps the same link
      // within it and the browser can cache thumbnails. Each link stays valid for at least `ttl`.
      const window = ttl * 1000;
      const signingDate = new Date(Math.floor(Date.now() / window) * window);
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key,
          ...(downloadName
            ? { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}` }
            : {}),
        }),
        { expiresIn: ttl * 2, signingDate },
      );
    },
    async head(Key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket, Key }));
        return { sizeBytes: out.ContentLength ?? 0 };
      } catch (err) {
        if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw err;
      }
    },
    async getRange(Key, start, end, abortSignal) {
      const out = await client.send(new GetObjectCommand({ Bucket, Key, Range: `bytes=${start}-${end}` }), { abortSignal });
      return Buffer.from(await out.Body!.transformToByteArray());
    },
    async delete(keys) {
      await Promise.all(keys.map((Key) => client.send(new DeleteObjectCommand({ Bucket, Key }))));
    },
  };
}
