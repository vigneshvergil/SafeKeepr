import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import getSafekeepAutofillModule from './SafekeepAutofillModule';
import type { VaultEntry } from '../../../src/types/vault';

export function isRunningInExpoGo(): boolean {
  return (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient &&
    Constants.expoGoConfig !== null
  );
}

export async function syncAutofillVault(entries: VaultEntry[]): Promise<void> {
  if (Platform.OS === 'web' || isRunningInExpoGo()) return;
  await getSafekeepAutofillModule().syncVault(JSON.stringify(entries));
}

export async function clearAutofillVault(): Promise<void> {
  if (Platform.OS === 'web' || isRunningInExpoGo()) return;
  await getSafekeepAutofillModule().clearVault();
}

export async function isAutofillEnabled(): Promise<boolean> {
  if (Platform.OS === 'web' || isRunningInExpoGo()) return false;
  return getSafekeepAutofillModule().isEnabled();
}

export async function openAutofillSettings(): Promise<void> {
  if (Platform.OS === 'web' || isRunningInExpoGo()) {
    throw new Error('System autofill is only available in native builds.');
  }
  await getSafekeepAutofillModule().openSettings();
}
