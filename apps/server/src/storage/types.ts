export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

/** Object storage. Files go straight from the browser to the bucket and never through the API. */
export interface Storage {
  /** Resolves when the bucket exists and the key may use it. */
  check(): Promise<void>;
  createMultipart(key: string, mimeType: string): Promise<string>;
  presignPart(key: string, uploadId: string, partNumber: number): Promise<string>;
  /** Asking the bucket which parts arrived is what makes uploads resumable. */
  listParts(key: string, uploadId: string): Promise<UploadedPart[]>;
  completeMultipart(key: string, uploadId: string, parts: UploadedPart[]): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  presignPut(key: string, mimeType: string): Promise<string>;
  presignGet(key: string, expiresInSeconds: number, downloadName?: string): Promise<string>;
  head(key: string): Promise<{ sizeBytes: number } | null>;
  /** Bytes start..end, both inclusive. */
  getRange(key: string, start: number, end: number, signal?: AbortSignal): Promise<Buffer>;
  delete(keys: string[]): Promise<void>;
  /** False when links only resolve on this machine, which Instagram could never fetch. */
  readonly isPublic: boolean;
}
