import { encryptField, type SubjectKeys } from '@acos/crypto';
import type { PiiVaultRepo } from '@acos/db';
import type { WhistleVault } from './routes.js';

// Adapter PiiVaultRepo na WhistleVault (M1-T15): treść zgłoszenia szyfrowana jest kluczem
// instancji (kopertowo, jak cała reszta PII), a kopia koperty AES-GCM leży w whistle_reports.ciphertext,
// żeby rekord odczytu pozostał samowystarczalny nawet po usunięciu rekordu z pii_vault.
//
// Podmiot jest stały (wszystkie zgłoszenia w jednym podmiocie "whistle"): zgłoszenia mają być
// anonimowe, więc podmiot nie niesie żadnej tożsamości zgłaszającego.
const WHISTLE_SUBJECT = '00000000-0000-5000-8000-0000000000f1';

export class InstanceWhistleVault implements WhistleVault {
  constructor(
    private readonly vault: PiiVaultRepo,
    private readonly keys: SubjectKeys,
  ) {}

  async write(_subjectId: string, field: string, value: string): Promise<{ id: string; ciphertext: Buffer }> {
    // Szyfrogram koperty do kolumny: ta sama operacja, którą wykona vault (identyczny klucz i AAD).
    const { ciphertext } = await encryptField(this.keys, WHISTLE_SUBJECT, field, Buffer.from(value, 'utf8'));
    const { id } = await this.vault.write(WHISTLE_SUBJECT, field, value);
    return { id, ciphertext };
  }

  async read(id: string): Promise<string> {
    return this.vault.read(id);
  }
}
