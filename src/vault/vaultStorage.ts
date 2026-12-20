import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import type { VaultEntry } from '../types/vault';
import { parseVaultEntries } from '../types/vaultValidation';

const MAGIC = utf8ToBytes('SAFEKEEP-VAULT-1\n');
const KEY_STORAGE_KEY = 'safekeep.vault-key-v1';
const ACTIVE_SLOT_STORAGE_KEY = 'safekeep.vault-active-slot-v1';
const MAX_VAULT_FILE_BYTES = 10 * 1024 * 1024;
type Slot = 'a' | 'b';

export type VaultLoadResult = {
  entries: VaultEntry[];
  warning?: string;
};

function slotFile(slot: Slot): File {
  return new File(Paths.document, `safekeep-vault-${slot}.enc`);
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const result = new Uint8Array(left.length + right.length);
  result.set(left);
  result.set(right, left.length);
  return result;
}

function hasMagic(bytes: Uint8Array): boolean {
  return MAGIC.every((byte, index) => bytes[index] === byte);
}

function importKey(keyHex: string): Promise<Crypto.AESEncryptionKey> {
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) {
    throw new Error('The local vault encryption key is invalid.');
  }
  return Crypto.AESEncryptionKey.import(keyHex, 'hex');
}

async function decodeVaultFile(
  file: File,
  key: Crypto.AESEncryptionKey,
): Promise<VaultEntry[]> {
  if (!file.exists || file.size > MAX_VAULT_FILE_BYTES) {
    throw new Error('The encrypted local vault file is missing or too large.');
  }
  const contents = await file.bytes();
  if (
    contents.length <= MAGIC.length + 28 ||
    contents.length > MAX_VAULT_FILE_BYTES ||
    !hasMagic(contents)
  ) {
    throw new Error('The encrypted local vault file is malformed.');
  }

  let plaintext: Uint8Array;
  try {
    const sealed = Crypto.AESSealedData.fromCombined(
      contents.slice(MAGIC.length),
      { ivLength: 12, tagLength: 16 },
    );
    plaintext = await Crypto.aesDecryptAsync(sealed, key);
  } catch {
    throw new Error(
      'The local vault could not be decrypted. Restore an encrypted backup or reset the local vault.',
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
  } catch {
    throw new Error('The decrypted local vault contains invalid data.');
  }
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload) ||
    !('version' in payload) ||
    payload.version !== 1 ||
    !('entries' in payload)
  ) {
    throw new Error('The decrypted local vault has an unsupported format.');
  }
  return parseVaultEntries(payload.entries);
}

async function loadNativeVault(): Promise<VaultLoadResult> {
  const [keyHex, activeSlot] = await Promise.all([
    SecureStore.getItemAsync(KEY_STORAGE_KEY),
    SecureStore.getItemAsync(ACTIVE_SLOT_STORAGE_KEY),
  ]);
  const fileA = slotFile('a');
  const fileB = slotFile('b');

  if (!fileA.exists && !fileB.exists) {
    return {
      entries: [],
      warning:
        keyHex || activeSlot
          ? 'The encrypted vault file is missing. Restore an encrypted backup if you expected saved entries.'
          : undefined,
    };
  }
  if (!keyHex) {
    throw new Error(
      'The local vault encryption key is missing. Restore an encrypted backup to continue.',
    );
  }
  const key = await importKey(keyHex);

  if (activeSlot === null) {
    if (fileA.exists === fileB.exists) {
      throw new Error(
        'The local vault index is missing. Restore an encrypted backup or reset the local vault.',
      );
    }
    const slot: Slot = fileA.exists ? 'a' : 'b';
    const entries = await decodeVaultFile(slot === 'a' ? fileA : fileB, key);
    await SecureStore.setItemAsync(ACTIVE_SLOT_STORAGE_KEY, slot);
    return { entries };
  }
  if (activeSlot !== 'a' && activeSlot !== 'b') {
    throw new Error('The local vault index is invalid.');
  }

  const activeFile = activeSlot === 'a' ? fileA : fileB;
  if (!activeFile.exists) {
    throw new Error(
      'The active encrypted vault file is missing. Restore an encrypted backup or reset the local vault.',
    );
  }
  return { entries: await decodeVaultFile(activeFile, key) };
}

async function writeNativeVault(entries: VaultEntry[]): Promise<void> {
  const fileA = slotFile('a');
  const fileB = slotFile('b');
  const [storedKeyHex, activeSlot] = await Promise.all([
    SecureStore.getItemAsync(KEY_STORAGE_KEY),
    SecureStore.getItemAsync(ACTIVE_SLOT_STORAGE_KEY),
  ]);
  const hasExistingFile = fileA.exists || fileB.exists;

  let keyHex = storedKeyHex;
  let key: Crypto.AESEncryptionKey;
  if (keyHex) {
    key = await importKey(keyHex);
  } else {
    if (hasExistingFile) {
      throw new Error(
        'The local vault encryption key is missing. Restore an encrypted backup to continue.',
      );
    }
    key = await Crypto.AESEncryptionKey.generate(256);
    keyHex = await key.encoded('hex');
    await SecureStore.setItemAsync(KEY_STORAGE_KEY, keyHex);
  }

  let nextSlot: Slot;
  if (!hasExistingFile) {
    nextSlot = 'a';
  } else if (activeSlot === 'a' && fileA.exists) {
    nextSlot = 'b';
  } else if (activeSlot === 'b' && fileB.exists) {
    nextSlot = 'a';
  } else {
    throw new Error(
      'The local vault index is unavailable. Reload the vault before saving changes.',
    );
  }

  const plaintext = utf8ToBytes(JSON.stringify({ version: 1, entries }));
  const sealed = await Crypto.aesEncryptAsync(plaintext, key);
  const encrypted = concatBytes(MAGIC, await sealed.combined());
  if (encrypted.length > MAX_VAULT_FILE_BYTES) {
    throw new Error('The encrypted local vault exceeds the 10 MB limit.');
  }

  const nextFile = nextSlot === 'a' ? fileA : fileB;
  nextFile.create({ overwrite: true });
  await nextFile.write(encrypted);
  await SecureStore.setItemAsync(ACTIVE_SLOT_STORAGE_KEY, nextSlot);
}

let writeQueue = Promise.resolve();

export async function loadVaultEntries(): Promise<VaultLoadResult> {
  if (Platform.OS === 'web') {
    return { entries: [] };
  }
  await writeQueue;
  return loadNativeVault();
}

export function saveVaultEntries(entries: VaultEntry[]): Promise<void> {
  if (Platform.OS === 'web') {
    return Promise.resolve();
  }
  const operation = writeQueue.then(() => writeNativeVault(entries));
  writeQueue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

export async function resetVaultStorage(): Promise<void> {
  if (Platform.OS === 'web') return;
  const fileA = slotFile('a');
  const fileB = slotFile('b');
  if (fileA.exists) fileA.delete();
  if (fileB.exists) fileB.delete();
  await SecureStore.deleteItemAsync(KEY_STORAGE_KEY);
  await SecureStore.deleteItemAsync(ACTIVE_SLOT_STORAGE_KEY);
}
