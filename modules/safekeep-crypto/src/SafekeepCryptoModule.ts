import { NativeModule, requireOptionalNativeModule } from 'expo';

declare class SafekeepCryptoNativeModule extends NativeModule {
  deriveBackupKey(password: string, saltHex: string): Promise<string>;
}

export default requireOptionalNativeModule<SafekeepCryptoNativeModule>(
  'SafekeepCrypto',
);
