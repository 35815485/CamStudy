import type { BlobStorage, StoredBlob } from '../ports';

/** R2 实现：只做对象读写，不掺业务规则 */
export class R2BlobStorage implements BlobStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, data: ArrayBuffer, options?: { contentType?: string }): Promise<void> {
    await this.bucket.put(key, data, options?.contentType ? { httpMetadata: { contentType: options.contentType } } : undefined);
  }

  async get(key: string): Promise<StoredBlob | null> {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return {
      body: object.body,
      size: object.size,
      contentType: object.httpMetadata?.contentType,
    };
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }
}
