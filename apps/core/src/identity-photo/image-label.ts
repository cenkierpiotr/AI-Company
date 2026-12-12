import { PHOTO_AI_LABEL_CODE, PHOTO_AI_LABEL_TEXT } from './label.js';

// Osadzanie etykiety AI w metadanych obrazu twarzy syntetycznej (art. 50 ust. 2 AI Act: oznaczenie w formacie
// nadajacym sie do odczytu maszynowego). JPEG: segment APP1 z XMP; PNG: chunk iTXt "XML:com.adobe.xmp".
// Inne formaty (WebP itd.): plik zostaje bez zmian, a etykieta idzie do sidecara JSON. C2PA pominiete
// (wymaga certyfikatu podpisujacego i biblioteki; XMP z IPTC DigitalSourceType jest standardem odczytywanym przez narzedzia).
// Modul domyslnie WYLACZONY: ACOS_IMAGE_AI_METADATA_ENABLED=1.
type Env = Record<string, string | undefined>;

export const isImageAiMetadataEnabled = (env: Env): boolean => env['ACOS_IMAGE_AI_METADATA_ENABLED'] === '1';

/** Wartosc IPTC dla obrazu w calosci wygenerowanego przez AI. */
export const IPTC_AI_SOURCE_TYPE = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';

export type ImageFormat = 'jpeg' | 'png' | 'other';

export function detectImageFormat(b: Buffer): ImageFormat {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return 'other';
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Pakiet XMP z etykieta AI (UTF-8, bez znacznikow BOM). */
export function buildAiLabelXmp(text: string = PHOTO_AI_LABEL_TEXT): string {
  return [
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:acos="https://acos.local/ns/ai/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    `<Iptc4xmpExt:DigitalSourceType>${IPTC_AI_SOURCE_TYPE}</Iptc4xmpExt:DigitalSourceType>`,
    `<acos:ai_generated>true</acos:ai_generated>`,
    `<acos:ai_label>${esc(text)}</acos:ai_label>`,
    `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(text)}</rdf:li></rdf:Alt></dc:description>`,
    '</rdf:Description>',
    '</rdf:RDF>',
    '</x:xmpmeta>',
    '<?xpacket end="w"?>',
  ].join('');
}

const XMP_JPEG_HEADER = 'http://ns.adobe.com/xap/1.0/\0';

function embedJpeg(img: Buffer, xmp: string): Buffer {
  const payload = Buffer.concat([Buffer.from(XMP_JPEG_HEADER, 'latin1'), Buffer.from(xmp, 'utf8')]);
  if (payload.length + 2 > 0xffff) throw new Error('image-label: XMP za duzy dla segmentu APP1');
  const seg = Buffer.alloc(4);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg.writeUInt16BE(payload.length + 2, 2);
  // Wstawiamy tuz po SOI (i po ewentualnym JFIF APP0, aby zachowac kolejnosc segmentow).
  let pos = 2;
  if (img[2] === 0xff && img[3] === 0xe0) pos = 4 + img.readUInt16BE(4);
  return Buffer.concat([img.subarray(0, pos), seg, payload, img.subarray(pos)]);
}

const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function embedPng(img: Buffer, xmp: string): Buffer {
  // iTXt: keyword\0 compressionFlag(0) compressionMethod(0) language\0 translatedKeyword\0 text
  const data = Buffer.concat([Buffer.from('XML:com.adobe.xmp\0', 'latin1'), Buffer.from([0, 0]), Buffer.from('\0\0', 'latin1'), Buffer.from(xmp, 'utf8')]);
  // Po IHDR: 8 (sygnatura) + 4 (dlugosc) + 4 (typ) + 13 (dane) + 4 (CRC) = 33.
  return Buffer.concat([img.subarray(0, 33), pngChunk('iTXt', data), img.subarray(33)]);
}

export interface AiLabelSidecar {
  ai_generated: true;
  ai_label: string;
  ai_label_code: typeof PHOTO_AI_LABEL_CODE;
  digital_source_type: string;
  asset_ref: string;
  sha256: string;
}

export interface LabeledImage {
  bytes: Buffer;
  /** 'embedded' = XMP w pliku; 'sidecar' = format nieobslugiwany, etykieta tylko w sidecarze. */
  method: 'embedded' | 'sidecar';
  format: ImageFormat;
}

/** Osadza XMP w JPEG/PNG; w innym formacie zwraca oryginal (method 'sidecar'). Zawsze mozna dodatkowo zapisac sidecar. */
export function embedAiLabel(img: Buffer, text: string = PHOTO_AI_LABEL_TEXT): LabeledImage {
  const format = detectImageFormat(img);
  const xmp = buildAiLabelXmp(text);
  if (format === 'jpeg') return { bytes: embedJpeg(img, xmp), method: 'embedded', format };
  if (format === 'png') return { bytes: embedPng(img, xmp), method: 'embedded', format };
  return { bytes: img, method: 'sidecar', format };
}

/** Sidecar JSON (zapisywany obok obrazu jako `<asset>.ai.json`). */
export function buildAiLabelSidecar(assetRef: string, sha256: string, text: string = PHOTO_AI_LABEL_TEXT): AiLabelSidecar {
  return { ai_generated: true, ai_label: text, ai_label_code: PHOTO_AI_LABEL_CODE, digital_source_type: IPTC_AI_SOURCE_TYPE, asset_ref: assetRef, sha256 };
}

export const sidecarRef = (assetRef: string): string => `${assetRef}.ai.json`;

/** Czy bajty zawieraja nasz znacznik XMP (kontrola dla testow i audytu). */
export function hasAiLabelXmp(img: Buffer): boolean {
  return img.includes(Buffer.from(IPTC_AI_SOURCE_TYPE, 'utf8')) && img.includes(Buffer.from('acos:ai_generated', 'utf8'));
}
