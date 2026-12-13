// K23: port magazynu plikow w zewnetrznych systemach (S3, SFTP, WebDAV).
// Status: zbudowany wg dokumentacji, niezweryfikowany na zywo (brak kont testowych).
// Logika jest testowana przez wstrzykniete atrapy klientow; realne biblioteki
// (@aws-sdk/client-s3, ssh2-sftp-client, webdav) sa ladowane leniwie w fabrykach,
// wiec build i testy nie wymagaja zainstalowania zaleznosci (Z1 robi install).

/** Metadane pliku zapisywane w magazynie. */
export interface FileMeta {
  contentType?: string;
  /** SHA-256 jawnej tresci (hex) do kontroli integralnosci i idempotencji. */
  sha256?: string;
}

/** Glowa pliku (odpowiednik HEAD / stat). */
export interface FileStat {
  key: string;
  size: number;
  contentType?: string;
  lastModified: Date;
}

/**
 * Tresc pobrana z zewnatrz jest ZAWSZE nieufna (taint untrusted): moze zawierac
 * polecenia (prompt-injection, makra, skrypty). Nie trafia do promptu agenta bez
 * sciezki guardrails.
 */
export interface TaintedContent {
  bytes: Uint8Array;
  meta: FileMeta;
  taint: 'untrusted';
}

/**
 * Port magazynu plikow (plan K23: `FileStorePort { put; get; list; delete }`).
 * `delete` jest jedyna operacja z ryzykiem utraty danych: wymaga akceptacji
 * (tryb execute + bramka executeAllowed, egzekwowana w StorageExtConnector).
 */
export interface FileStorePort {
  /** Zapis pliku. Ten sam klucz i tresc = idempotentnie ten sam skutek. */
  put(key: string, bytes: Uint8Array, meta?: FileMeta): Promise<void>;
  /** Pobranie tresci; undefined, gdy pliku nie ma (404 / NoSuchKey). */
  get(key: string): Promise<TaintedContent | undefined>;
  /** Glowa pliku; undefined, gdy nie istnieje. */
  head(key: string): Promise<FileStat | undefined>;
  /** Lista kluczy pod danym prefiksem (pelne sciezki wzgledem bazy; pusta gdy brak). */
  list(prefix?: string): Promise<string[]>;
  /** Usuniecie pliku; tylko za akceptacja czlowieka. */
  delete(key: string): Promise<void>;
}
