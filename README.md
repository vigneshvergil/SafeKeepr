# SafeKeepr

A React Native password-manager starter built with Expo and TypeScript.

## Run locally

```sh
npm install
npx expo run:android
```

For iOS, run `npx expo run:ios` on macOS. This project targets native
development/production builds; Expo Go is not supported.

To build a standalone Android release-variant APK for sideload testing, run:

```sh
npm run android:release
```

The APK is written to `android/app/build/outputs/apk/release/app-release.apk`.
If you change Expo native configuration or config plugins, run
`npx expo prebuild --platform android` before building. The release variant is
debug-signed unless production signing is configured; do not upload it to the
Play Store.

## Starter features

- Choose phone biometric/device-passcode authentication or a numeric app PIN on first launch.
- Re-lock after one minute in the background. App PINs use native secure storage.
- Persist vault entries in an AES-256-GCM encrypted app-private file on iOS and Android.
- Autofill matching website logins and Android app logins, with phone authentication required for each fill.
- Save entries as a website or app, with an optional username.
- Add optional labeled details such as an IFSC code to an entry.
- Add multiple labeled passwords and PINs to each entry; PINs accept digits only.
- Search saved entries and reveal or hide each credential independently.
- Create and restore password-protected `.csv.enc` backups from Settings.
- Save backups to a local folder or Google Drive; OneDrive is coming soon.
- Merge restored entries into the local vault, skipping matching entry IDs.
- Responsive, mobile-first vault screen with an empty state.

## Backups

Open Settings from the vault header. Backups contain CSV data encrypted with
AES-256-GCM using a random salt and a password-derived key (PBKDF2-HMAC-SHA-256,
600,000 iterations). The `.csv.enc` file is an app-specific encrypted format,
not a plain CSV; only SafeKeepr can restore it. Use a strong backup password and
store it separately because it cannot be recovered. Native builds perform key
derivation off the JavaScript thread; rebuild the app after changes to the
native crypto module.

Local backups are saved in the app's documents directory and the share sheet
lets you save a copy elsewhere. Restore accepts an encrypted file from the
system file picker. Google Drive uses the native Google Sign-In integration and
the least-privilege `drive.file` scope. Microsoft OneDrive is shown as coming
soon and is not currently available for backup or restore.

### OAuth setup

Copy `.env.example` to `.env.local` and fill in the public Google client ID:

- On Android, set `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` to the Android OAuth
  client ID. In Google Cloud Console, register an Android OAuth client for
  package `com.safekeepr.passwordmanager` and the SHA-1 fingerprint of the
  certificate that signs the installed app. Debug, release, EAS, and
  Play-distributed builds may use different certificates; register each
  applicable SHA-1. The environment variable enables Drive in the app, but
  Google matches the Android app using its package name and signing
  certificate. Enable the Google Drive API and configure the OAuth consent
  screen. For local Android builds, run `cd android` followed by
  `.\gradlew signingReport` to see the signing fingerprints. For Play installs,
  use the app-signing fingerprint shown in Play Console.
- For iOS Google Drive, set `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` to an iOS OAuth
  client ID. The Expo config derives the required Google URL scheme from it.
  Set a unique `ios.bundleIdentifier` in `app.json` before registering the iOS
  OAuth client.

Google Sign-In includes native code, so cloud backup requires a rebuilt
development/production app; it does not work in Expo Go. Rebuild after changing
OAuth configuration. Cloud sign-in was not exercised because client IDs and
provider registrations are not included in this starter.

If Android sign-in shows `DEVELOPER_ERROR` after account selection, check that
the installed app's package name and signing certificate SHA-1 exactly match an
Android OAuth client in the same Google Cloud project. For Play installs, use
the Play App Signing certificate SHA-1, not only the upload key's fingerprint.

## System autofill

SafeKeepr includes native autofill providers for Android 8.0+ and iOS. Build and
install a native development or production app, then enable SafeKeepr in the
phone's autofill/password settings. Autofill prompts for the phone's biometrics
or device passcode before returning a password. PIN credentials are not offered
for autofill, and SafeKeepr does not yet save new credentials submitted by other
apps.

Website entries match their saved website domain. For an Android app entry, add
a custom detail labeled `Android package` with the app's exact package ID. For
iOS apps, save the associated website/domain; the target app must itself be
associated with that domain for iOS Password AutoFill to match it.

iOS autofill is an app extension. Set `ios.appleTeamId` to your Apple Developer
Team ID, register the `group.com.safekeepr.passwordmanager` App Group for that
team, and rebuild after changing the extension or its entitlements. Enable it
under Settings > Passwords > Password Options (the wording varies by iOS
version). Android lets you open the system's autofill-service picker from
SafeKeepr Settings.

## Important

On native iOS and Android, vault entries persist in an app-private file encrypted
with AES-256-GCM. A randomly generated encryption key is stored using the
platform's secure storage (Android Keystore-backed / iOS Keychain-backed); it is
not derived from the app PIN. The app PIN or device authentication gates access,
but the PIN is not itself the vault encryption key.

The local vault and encrypted backup are separate. A local file or key lost or
corrupted outside the app may require restoring an encrypted backup. iOS
Keychain values can survive uninstall while the app-private vault file does not,
so reinstalling may require a backup restore. Android uninstall removes both
the app-private file and secure-storage data. The web preview remains
session-only.

This starter has not undergone a security audit; do not treat it as a
production-ready password manager without independent security review and
testing. Face ID requires an iOS development build because Expo Go does not
support it.
