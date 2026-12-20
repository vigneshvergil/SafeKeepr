import type { VaultEntry } from './vault';

const MAX_ENTRIES = 10_000;
const MAX_FIELDS_PER_ENTRY = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function parseCredential(value: unknown): VaultEntry['credentials'][number] {
  if (
    !isRecord(value) ||
    !isString(value.id) ||
    value.id.length === 0 ||
    !isString(value.label) ||
    !isString(value.value) ||
    value.value.length === 0 ||
    (value.kind !== 'password' && value.kind !== 'pin')
  ) {
    throw new Error('Vault contains an invalid credential.');
  }
  if (value.kind === 'pin' && !/^\d+$/.test(value.value)) {
    throw new Error('Vault contains a PIN with non-numeric characters.');
  }
  return {
    id: value.id,
    label: value.label,
    kind: value.kind,
    value: value.value,
  };
}

function parseDetail(value: unknown): VaultEntry['details'][number] {
  if (
    !isRecord(value) ||
    !isString(value.id) ||
    value.id.length === 0 ||
    !isString(value.label) ||
    !isString(value.value)
  ) {
    throw new Error('Vault contains an invalid custom detail.');
  }
  return { id: value.id, label: value.label, value: value.value };
}

function parseEntry(value: unknown): VaultEntry {
  if (
    !isRecord(value) ||
    !isString(value.id) ||
    value.id.length === 0 ||
    !isString(value.title) ||
    value.title.trim().length === 0 ||
    !isString(value.username) ||
    !isString(value.website) ||
    (value.kind !== 'website' && value.kind !== 'app') ||
    !Array.isArray(value.credentials) ||
    value.credentials.length === 0 ||
    value.credentials.length > MAX_FIELDS_PER_ENTRY ||
    !Array.isArray(value.details) ||
    value.details.length > MAX_FIELDS_PER_ENTRY
  ) {
    throw new Error('Vault contains an invalid entry.');
  }

  return {
    id: value.id,
    title: value.title,
    username: value.username,
    website: value.website,
    kind: value.kind,
    credentials: value.credentials.map(parseCredential),
    details: value.details.map(parseDetail),
  };
}

export function parseVaultEntries(value: unknown): VaultEntry[] {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) {
    throw new Error('Vault contains an invalid number of entries.');
  }
  const entries = value.map(parseEntry);
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
    throw new Error('Vault contains duplicate entry IDs.');
  }
  return entries;
}
