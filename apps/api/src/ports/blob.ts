/**
 * 对象存储端口（可移植性规范 2）：音频、真题 PDF、syllabus PDF 都走这里。
 * R2 / S3 / 本地磁盘均为该接口的不同实现，业务层不感知桶名与 key 规则以外的平台细节。
 */

export interface StoredBlob {
  body: ReadableStream;
  size?: number;
  contentType?: string;
}

export interface PutBlobOptions {
  contentType?: string;
}

export interface BlobStorage {
  put(key: string, data: ArrayBuffer, options?: PutBlobOptions): Promise<void>;
  get(key: string): Promise<StoredBlob | null>;
  delete(key: string): Promise<void>;
}
