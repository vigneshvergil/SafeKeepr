import * as Crypto from 'expo-crypto';
import Papa from 'papaparse';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { Platform } from 'react-native';
import type { VaultEntry } from '../types/vault';
import { parseVaultEntries } from '../types/vaultValidation';
import SafekeepCrypto from '../../modules/safekeep-crypto/src';

const MAGIC = utf8ToBytes('SAFEKEEP-ENC-CSV-1\n');
const SALT_LENGTH = 16;
const KEY_LENGTH = 32;
const PBKDF2_ITERATIONS = 600_000;
export const MAX_BACKUP_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
const MIN_BACKUP_PASSWORD_LENGTH = 12;
const CSV_COLUMNS = [
  'id',
  'title',
  'username',
  'website',
  'kind',
  'credentials_json',
  'details_json',
] as const;

type CsvRow = Record<(typeof CSV_COLUMNS)[number], string>;

function concatenateBytes(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function passwordBytes(password: string): Uint8Array {
  if (password.length < MIN_BACKUP_PASSWORD_LENGTH) {
    throw new Error('Use a backup password with at least 12 characters.');
  }
  return utf8ToBytes(password);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function deriveBackupKey(
  password: string,
  salt: Uint8Array,
): Promise<Uint8Array> {
  const passwordInput = passwordBytes(password);
  try {
    if (SafekeepCrypto) {
      const keyHex = await SafekeepCrypto.deriveBackupKey(
        password,
        bytesToHex(salt),
      );
      const keyBytes = hexToBytes(keyHex);
      if (keyBytes.length !== KEY_LENGTH) {
        keyBytes.fill(0);
        throw new Error('Native backup encryption returned an invalid key.');
      }
      return keyBytes;
    }

    if (Platform.OS !== 'web') {
      throw new Error(
        'Native backup encryption is unavailable in this app build. Rebuild the app and try again.',
      );
    }

    return await pbkdf2Async(sha256, passwordInput, salt, {
      c: PBKDF2_ITERATIONS,
      dkLen: KEY_LENGTH,
    });
  } finally {
    passwordInput.fill(0);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function parseNestedJson(value: string, fieldName: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new Error(`The backup contains invalid ${fieldName} data.`);
  }
}

function parseCsvRow(row: unknown): unknown {
  if (
    !isRecord(row) ||
    !isString(row.id) ||
    row.id.length === 0 ||
    !isString(row.title) ||
    row.title.trim().length === 0 ||
    !isString(row.username) ||
    !isString(row.website) ||
    (row.kind !== 'website' && row.kind !== 'app') ||
    !isString(row.credentials_json) ||
    !isString(row.details_json)
  ) {
    throw new Error('The backup contains an invalid entry.');
  }

  return {
    id: row.id,
    title: row.title,
    username: row.username,
    website: row.website,
    kind: row.kind,
    credentials: parseNestedJson(row.credentials_json, 'credential'),
    details: parseNestedJson(row.details_json, 'custom detail'),
  };
}

function parseCsv(csv: string): VaultEntry[] {
  const result = Papa.parse<Record<string, unknown>>(csv, {
    header: true,
    skipEmptyLines: 'greedy',
  });
  if (
    result.errors.length > 0 ||
    !result.meta.fields ||
    result.meta.fields.length !== CSV_COLUMNS.length ||
    !CSV_COLUMNS.every((column, index) => result.meta.fields?.[index] === column)
  ) {
    throw new Error('The backup CSV is malformed.');
  }
  if (result.data.length > MAX_ENTRIES) {
    throw new Error('The backup contains too many entries.');
  }

  return parseVaultEntries(result.data.map(parseCsvRow));
}

export function validateBackupPassword(password: string): void {
  passwordBytes(password);
}

export function serializeVault(entries: VaultEntry[]): Uint8Array {
  if (entries.length > MAX_ENTRIES) {
    throw new Error('The vault contains too many entries to back up.');
  }
  const rows: CsvRow[] = entries.map((entry) => ({
    id: entry.id,
    title: entry.title,
    username: entry.username,
    website: entry.website,
    kind: entry.kind,
    credentials_json: JSON.stringify(entry.credentials),
    details_json: JSON.stringify(entry.details),
  }));
  const csv = Papa.unparse({ fields: [...CSV_COLUMNS], data: rows });
  const bytes = utf8ToBytes(csv);
  if (bytes.length > MAX_BACKUP_SIZE_BYTES) {
    throw new Error('The vault backup is too large to export.');
  }
  return bytes;
}

export async function encryptVaultBackup(
  entries: VaultEntry[],
  password: string,
): Promise<Uint8Array> {
  const plaintext = serializeVault(entries);
  const salt = await Crypto.getRandomBytesAsync(SALT_LENGTH);
  const keyBytes = await deriveBackupKey(password, salt);
  const key = await Crypto.AESEncryptionKey.import(keyBytes);
  const sealed = await Crypto.aesEncryptAsync(plaintext, key);
  const ciphertext = await sealed.combined();
  const backup = concatenateBytes(MAGIC, salt, ciphertext);
  if (backup.length > MAX_BACKUP_SIZE_BYTES) {
    throw new Error('The encrypted backup is too large to export.');
  }
  return backup;
}

export async function decryptVaultBackup(
  backup: Uint8Array,
  password: string,
): Promise<VaultEntry[]> {
  if (
    backup.length <= MAGIC.length + SALT_LENGTH ||
    backup.length > MAX_BACKUP_SIZE_BYTES
  ) {
    throw new Error('This is not a valid SafeKeepr encrypted backup.');
  }
  for (let index = 0; index < MAGIC.length; index += 1) {
    if (backup[index] !== MAGIC[index]) {
      throw new Error('This is not a valid SafeKeepr encrypted backup.');
    }
  }

  const saltStart = MAGIC.length;
  const salt = backup.slice(saltStart, saltStart + SALT_LENGTH);
  const ciphertext = backup.slice(saltStart + SALT_LENGTH);
  const keyBytes = await deriveBackupKey(password, salt);

  let plaintext: Uint8Array;
  try {
    const key = await Crypto.AESEncryptionKey.import(keyBytes);
    const sealed = Crypto.AESSealedData.fromCombined(ciphertext, {
      ivLength: 12,
      tagLength: 16,
    });
    plaintext = await Crypto.aesDecryptAsync(sealed, key);
  } catch {
    throw new Error('Incorrect password or damaged backup.');
  }

  if (plaintext.length > MAX_BACKUP_SIZE_BYTES) {
    throw new Error('The decrypted backup is too large to import.');
  }
  return parseCsv(new TextDecoder().decode(plaintext));
}
