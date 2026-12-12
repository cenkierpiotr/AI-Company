import type { ObjectClient, ObjectMetadata, ObjectStat } from '../src/minio-adapter.js';

/** Atrapa klienta S3/MinIO w pamieci (bez sieci i Dockera). */
export class FakeObjectClient implements ObjectClient {
  readonly objects = new Map<string, { bytes: Buffer; metadata: ObjectMetadata }>();
  calls: string[] = [];

  async putObject(key: string, bytes: Buffer, metadata: ObjectMetadata): Promise<void> {
    this.calls.push('put');
    this.objects.set(key, { bytes: Buffer.from(bytes), metadata: { ...metadata } });
  }
  async getObject(key: string): Promise<Buffer | undefined> {
    const o = this.objects.get(key);
    return o ? Buffer.from(o.bytes) : undefined;
  }
  async statObject(key: string): Promise<ObjectStat | undefined> {
    const o = this.objects.get(key);
    return o ? { size: o.bytes.length, metadata: { ...o.metadata } } : undefined;
  }
  async replaceMetadata(key: string, metadata: ObjectMetadata): Promise<void> {
    const o = this.objects.get(key);
    if (o) this.objects.set(key, { bytes: o.bytes, metadata: { ...metadata } });
  }
  async removeObject(key: string): Promise<void> {
    this.calls.push('remove');
    this.objects.delete(key);
  }
  async listKeys(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }
}
