export type EntryKind = 'website' | 'app';
export type CredentialKind = 'password' | 'pin';

export type Credential = {
  id: string;
  label: string;
  kind: CredentialKind;
  value: string;
};

export type AdditionalDetail = {
  id: string;
  label: string;
  value: string;
};

export type VaultEntry = {
  id: string;
  title: string;
  username: string;
  website: string;
  kind: EntryKind;
  credentials: Credential[];
  details: AdditionalDetail[];
};
