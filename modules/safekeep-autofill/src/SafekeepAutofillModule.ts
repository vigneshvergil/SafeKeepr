import { NativeModule, requireNativeModule } from 'expo';

declare class SafekeepAutofillNativeModule extends NativeModule {
  clearVault(): Promise<void>;
  isEnabled(): Promise<boolean>;
  openSettings(): Promise<void>;
  syncVault(entriesJson: string): Promise<void>;
}

export default function getSafekeepAutofillModule() {
  return requireNativeModule<SafekeepAutofillNativeModule>('SafekeepAutofill');
}
