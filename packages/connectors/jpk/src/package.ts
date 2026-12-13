// Pakowanie dokumentu JPK wg "Specyfikacja interfejsow JPK" v4.0 (odczyt 2026-12-12):
// XML -> ZIP -> AES-256-CBC (PKCS#7) -> czesc .zip.001.aes; skroty: SHA-256 (oryginal), MD5 (czesc).
// Dokumenty > 60 MB po spakowaniu (wymagaja podzialu na czesci) nie sa obslugiwane: TOO_LARGE.
import { constants, createCipheriv, createHash, publicEncrypt, randomBytes } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';

export const MAX_PART_BYTES = 62_914_560;
export const FILE_NAME_RE = /^[a-zA-Z0-9_.-]{5,55}$/;

/** Minimalny ZIP z jednym wpisem (deflate). */
export function zipSingle(fileName: string, data: Uint8Array): Buffer {
  const name = Buffer.from(fileName, 'utf8');
  const comp = deflateRawSync(data);
  const crc = crc32(data);
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);
  lh.writeUInt16LE(0x0800, 6); // nazwa UTF-8
  lh.writeUInt16LE(8, 8);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(comp.length, 18);
  lh.writeUInt32LE(data.length, 22);
  lh.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0x0800, 8);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc, 16);
  cd.writeUInt32LE(comp.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(name.length, 28);
  const cdOffset = 30 + name.length + comp.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([lh, name, comp, cd, name, end]);
}

export interface PackagedJpk {
  fileName: string;
  contentLength: number;
  sha256Base64: string;
  partName: string;
  part: Buffer;
  partLength: number;
  partMd5Base64: string;
  ivBase64: string;
  encryptedKeyBase64: string;
}

export class JpkPackageError extends Error {
  constructor(
    readonly code: 'TOO_LARGE' | 'BAD_FILE_NAME',
    message: string,
  ) {
    super(message);
    this.name = 'JpkPackageError';
  }
}

export interface PackageOptions {
  /** Klucz publiczny MF (PEM, RSA); publiczny, nie sekret. */
  mfPublicKeyPem: string;
  /** Wstrzykiwane w testach (domyslnie crypto.randomBytes). */
  randomBytes?: (n: number) => Buffer;
}

export function packageJpk(fileName: string, xml: string, o: PackageOptions): PackagedJpk {
  if (!FILE_NAME_RE.test(fileName)) throw new JpkPackageError('BAD_FILE_NAME', 'nazwa pliku [a-zA-Z0-9_.-]{5,55}');
  const raw = Buffer.from(xml, 'utf8');
  const rnd = o.randomBytes ?? randomBytes;
  const key = rnd(32);
  const iv = rnd(16);
  const zipped = zipSingle(fileName, raw);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  const part = Buffer.concat([cipher.update(zipped), cipher.final()]);
  if (part.length > MAX_PART_BYTES) throw new JpkPackageError('TOO_LARGE', 'czesc > 60 MB: podzial niezaimplementowany');
  const encKey = publicEncrypt({ key: o.mfPublicKeyPem, padding: constants.RSA_PKCS1_PADDING }, key);
  return {
    fileName,
    contentLength: raw.length,
    sha256Base64: createHash('sha256').update(raw).digest('base64'),
    partName: `${fileName}.zip.001.aes`,
    part,
    partLength: part.length,
    partMd5Base64: createHash('md5').update(part).digest('base64'),
    ivBase64: iv.toString('base64'),
    encryptedKeyBase64: encKey.toString('base64'),
  };
}

/** Metadane InitUpload (przed podpisem XAdES). Przestrzen nazw wg dokumentacji MF; do weryfikacji na srodowisku testowym. */
export function buildInitUploadXml(p: PackagedJpk, systemCode: string, schemaVersion: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?><InitUpload xmlns="http://e-dokumenty.mf.gov.pl"><DocumentType>JPK</DocumentType><Version>01.02.01.20160617</Version>` +
    `<EncryptionKey algorithm="RSA" mode="ECB" padding="PKCS#1" encoding="Base64">${p.encryptedKeyBase64}</EncryptionKey>` +
    `<DocumentList><Document><FormCode systemCode="${systemCode}" schemaVersion="${schemaVersion}">JPK_VAT</FormCode><FileName>${p.fileName}</FileName>` +
    `<ContentLength>${p.contentLength}</ContentLength><HashValue algorithm="SHA-256" encoding="Base64">${p.sha256Base64}</HashValue>` +
    `<FileSignatureList filesNumber="1"><Packaging><SplitZip type="split" mode="zip"/></Packaging><Encryption><AES size="256" block="16" mode="CBC" padding="PKCS#7"><IV bytes="16" encoding="Base64">${p.ivBase64}</IV></AES></Encryption>` +
    `<FileSignature><OrdinalNumber>1</OrdinalNumber><FileName>${p.partName}</FileName><ContentLength>${p.partLength}</ContentLength>` +
    `<HashValue algorithm="MD5" encoding="Base64">${p.partMd5Base64}</HashValue></FileSignature></FileSignatureList></Document></DocumentList></InitUpload>`
  );
}
