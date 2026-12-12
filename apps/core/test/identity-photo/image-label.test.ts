import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildAiLabelSidecar,
  buildAiLabelXmp,
  crc32,
  detectImageFormat,
  embedAiLabel,
  hasAiLabelXmp,
  IPTC_AI_SOURCE_TYPE,
  isImageAiMetadataEnabled,
  sidecarRef,
} from '../../src/identity-photo/image-label.js';
import { importPhotos, type ImportFs } from '../../src/identity-photo/import.js';
import { PHOTO_AI_LABEL_TEXT } from '../../src/identity-photo/label.js';
import { InMemoryPhotoStore } from '../../src/identity-photo/store.js';

// Minimalny JPEG: SOI, JFIF APP0 (18 bajtow z naglowkiem), EOI. Minimalny PNG: sygnatura, IHDR, IEND.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0'), Buffer.from([0xff, 0xd9])]);
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.alloc(13)), chunk('IEND', Buffer.alloc(0))]);

describe('etykieta AI w metadanych obrazu', () => {
  it('flaga domyslnie wylaczona', () => {
    expect(isImageAiMetadataEnabled({})).toBe(false);
    expect(isImageAiMetadataEnabled({ ACOS_IMAGE_AI_METADATA_ENABLED: '1' })).toBe(true);
  });

  it('crc32 zgodny z wartoscia wzorcowa', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('XMP zawiera IPTC DigitalSourceType i tekst etykiety, znaki specjalne escapowane', () => {
    const x = buildAiLabelXmp('A <b> & "c"');
    expect(x).toContain(IPTC_AI_SOURCE_TYPE);
    expect(x).toContain('A &lt;b&gt; &amp; &quot;c&quot;');
  });

  it('JPEG: APP1 z XMP po APP0, reszta pliku bez zmian', () => {
    expect(detectImageFormat(jpeg)).toBe('jpeg');
    const out = embedAiLabel(jpeg);
    expect(out.method).toBe('embedded');
    expect(hasAiLabelXmp(out.bytes)).toBe(true);
    expect(out.bytes.subarray(0, 20)).toEqual(jpeg.subarray(0, 20));
    expect(out.bytes[20]).toBe(0xff);
    expect(out.bytes[21]).toBe(0xe1);
    expect(out.bytes.readUInt16BE(22)).toBe(out.bytes.length - jpeg.length - 2);
    expect(out.bytes.subarray(out.bytes.length - 2)).toEqual(Buffer.from([0xff, 0xd9]));
    expect(hasAiLabelXmp(jpeg)).toBe(false);
  });

  it('PNG: chunk iTXt po IHDR z poprawnym CRC, IEND zachowany', () => {
    expect(detectImageFormat(png)).toBe('png');
    const out = embedAiLabel(png);
    expect(out.method).toBe('embedded');
    expect(hasAiLabelXmp(out.bytes)).toBe(true);
    expect(out.bytes.subarray(0, 33)).toEqual(png.subarray(0, 33));
    const len = out.bytes.readUInt32BE(33);
    expect(out.bytes.subarray(37, 41).toString('latin1')).toBe('iTXt');
    expect(out.bytes.readUInt32BE(41 + len)).toBe(crc32(out.bytes.subarray(37, 41 + len)));
    expect(out.bytes.subarray(out.bytes.length - 12)).toEqual(png.subarray(png.length - 12));
  });

  it('inny format: bajty bez zmian, metoda sidecar; sidecar niesie etykiete i hash', () => {
    const webp = Buffer.from('RIFF....WEBPVP8 ');
    const out = embedAiLabel(webp);
    expect(out.method).toBe('sidecar');
    expect(out.bytes).toBe(webp);
    const sc = buildAiLabelSidecar('agents/p0001.webp', 'ab'.repeat(32));
    expect(sc).toMatchObject({ ai_generated: true, ai_label: PHOTO_AI_LABEL_TEXT, digital_source_type: IPTC_AI_SOURCE_TYPE });
    expect(sidecarRef('agents/p0001.jpg')).toBe('agents/p0001.jpg.ai.json');
  });

  it('import z labelImages: zapisuje obraz z XMP i sidecar, hash w store dotyczy pliku z etykieta', async () => {
    const written = new Map<string, Buffer>();
    const fs: ImportFs = {
      readFile: async () => jpeg,
      copyIn: async () => {
        throw new Error('copyIn nie powinno byc wolane przy labelImages');
      },
      writeIn: async (rel, bytes) => {
        written.set(rel, bytes);
        return true;
      },
    };
    const store = new InMemoryPhotoStore();
    const rep = await importPhotos({ store, fs, photosDir: '/p', labelImages: true }, [{ id: 'p0001', gender: 'K', age: 30 }], [{ id: 'idn-1', hasPhoto: false }]);
    expect(rep.assigned).toBe(1);
    const img = written.get('agents/p0001.jpg');
    expect(img && hasAiLabelXmp(img)).toBe(true);
    const side = JSON.parse(written.get('agents/p0001.jpg.ai.json')?.toString('utf8') ?? '{}') as { sha256: string; ai_generated: boolean };
    expect(side.ai_generated).toBe(true);
    expect(side.sha256).toBe(createHash('sha256').update(img as Buffer).digest('hex'));
    expect((await store.get('import-p0001'))?.assetSha256).toBe(side.sha256);
  });

  it('import bez labelImages: dotychczasowa sciezka copyIn', async () => {
    let copied = 0;
    const fs: ImportFs = { readFile: async () => jpeg, copyIn: async () => ((copied += 1), true) };
    await importPhotos({ store: new InMemoryPhotoStore(), fs, photosDir: '/p' }, [{ id: 'p0002', gender: 'M', age: 40 }], [{ id: 'idn-2', hasPhoto: false }]);
    expect(copied).toBe(1);
  });
});
