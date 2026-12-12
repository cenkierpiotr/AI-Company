import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR } from '@acos/db';

const sql = readFileSync(join(DEFAULT_DIR, '0134_acl.sql'), 'utf8');

describe('0134_acl.sql', () => {
  it('tabele ACL dla dokumentow i KB', () => {
    expect(sql).toMatch(/CREATE TABLE document_acl /);
    expect(sql).toMatch(/CREATE TABLE kb_acl /);
  });
  it('slowniki podmiotu i uprawnien z CHECK, klucz zlozony', () => {
    expect(sql).toMatch(/subject_type IN \('person', 'team', 'org_unit', 'agent'\)/);
    expect(sql).toMatch(/permission IN \('read', 'write'\)/);
    expect(sql).toMatch(/PRIMARY KEY \(document_id, subject_type, subject_id, permission\)/);
    expect(sql).toMatch(/PRIMARY KEY \(article_id, subject_type, subject_id, permission\)/);
  });
});
