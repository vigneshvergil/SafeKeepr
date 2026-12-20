import { File, Paths } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  decryptVaultBackup,
  encryptVaultBackup,
  MAX_BACKUP_SIZE_BYTES,
  validateBackupPassword,
} from '../backup/backupFormat';
import {
  downloadGoogleDriveBackup,
  listGoogleDriveBackups,
  uploadGoogleDriveBackup,
  type CloudBackupFile,
} from '../backup/cloudProviders';
import type { VaultEntry } from '../types/vault';
import {
  isRunningInExpoGo,
  isAutofillEnabled,
  openAutofillSettings,
} from '../../modules/safekeep-autofill/src';
import { GoogleDriveIcon, Icon } from './SafeKeeprIcons';
import colors from '../theme/colors';
import { INPUT_FONT_FAMILY } from '../theme/typography';

const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GOOGLE_ANDROID_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ?? '';
const GOOGLE_IOS_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';
const IS_EXPO_GO = isRunningInExpoGo();

type BackupTarget = 'local' | 'google';
type PendingAction =
  | { kind: 'backup'; target: BackupTarget }
  | { kind: 'restore'; backup: Uint8Array; name: string };

function targetName(target: BackupTarget): string {
  if (target === 'google') return 'Google Drive';
  return 'local device storage';
}

function googleErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : 'Unknown provider error.';
  if (!/developer.?error|code\s*:?\s*10/i.test(message)) return message;

  return Platform.OS === 'android'
    ? 'Google Sign-In is not configured for this app build. In Google Cloud Console, verify the Android OAuth client uses package com.safekeepr.passwordmanager and the SHA-1 fingerprint for this build’s signing certificate (debug, release, and Play builds can use different certificates). Rebuild and reinstall after updating it.'
    : 'Google Sign-In is not configured for this app. Verify the iOS OAuth client uses this app’s bundle identifier and that its client ID and URL scheme are configured in the app build.';
}

type SettingsScreenProps = {
  entries: VaultEntry[];
  onBack: () => void;
  onRestoreEntries: (entries: VaultEntry[]) => Promise<number>;
};

export default function SettingsScreen({
  entries,
  onBack,
  onRestoreEntries,
}: SettingsScreenProps) {
  const isNative = Platform.OS === 'android' || Platform.OS === 'ios';
  const googleAvailable =
    isNative &&
    !IS_EXPO_GO &&
    (Platform.OS === 'android'
      ? GOOGLE_ANDROID_CLIENT_ID.length > 0
      : GOOGLE_IOS_CLIENT_ID.length > 0);
  const googleConfigured = useRef(false);
  const [action, setAction] = useState<PendingAction | null>(null);
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyMessage, setBusyMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [googleFiles, setGoogleFiles] = useState<CloudBackupFile[]>([]);
  const [autofillEnabled, setAutofillEnabled] = useState(false);
  const [autofillBusy, setAutofillBusy] = useState(false);
  const [autofillChecked, setAutofillChecked] = useState(false);
  const autofillAvailable = isNative && !IS_EXPO_GO;

  const refreshAutofillStatus = useCallback(async () => {
    if (!autofillAvailable) return;
    try {
      setAutofillEnabled(await isAutofillEnabled());
    } catch (error) {
      setNotice(
        `Could not read autofill status: ${
          error instanceof Error ? error.message : 'Unknown native error.'
        }`,
      );
    } finally {
      setAutofillChecked(true);
    }
  }, [autofillAvailable]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshAutofillStatus();
    });
    const initialRefresh = setTimeout(() => {
      void refreshAutofillStatus();
    }, 0);
    return () => {
      clearTimeout(initialRefresh);
      subscription.remove();
    };
  }, [refreshAutofillStatus]);

  const configureAutofill = async () => {
    setAutofillBusy(true);
    setNotice('');
    try {
      await openAutofillSettings();
      setNotice(
        Platform.OS === 'android'
          ? 'Select SafeKeepr as the autofill service in system settings.'
          : 'Enable SafeKeepr under Password Options in iOS Settings.',
      );
    } catch (error) {
      setNotice(
        `Could not open autofill settings: ${
          error instanceof Error ? error.message : 'Unknown native error.'
        }`,
      );
    } finally {
      setAutofillBusy(false);
    }
  };

  const getGoogleAccessToken = useCallback(async () => {
    if (!googleAvailable) {
      throw new Error('Google Drive sign-in is unavailable in this app build.');
    }
    const { GoogleSignin } = await import(
      '@react-native-google-signin/google-signin'
    );
    if (!googleConfigured.current) {
      GoogleSignin.configure({
        scopes: [GOOGLE_DRIVE_SCOPE],
        ...(GOOGLE_IOS_CLIENT_ID ? { iosClientId: GOOGLE_IOS_CLIENT_ID } : {}),
      });
      googleConfigured.current = true;
    }
    if (Platform.OS === 'android') {
      await GoogleSignin.hasPlayServices({
        showPlayServicesUpdateDialog: true,
      });
    }

    const silentResult = GoogleSignin.hasPreviousSignIn()
      ? await GoogleSignin.signInSilently()
      : null;
    const result =
      silentResult?.type === 'success'
        ? silentResult
        : await GoogleSignin.signIn();
    if (result.type === 'cancelled') {
      throw new Error('Google sign-in was cancelled.');
    }
    if (result.type !== 'success') {
      throw new Error('Google sign-in did not complete.');
    }

    if (!result.data.scopes.includes(GOOGLE_DRIVE_SCOPE)) {
      const scopeResult = await GoogleSignin.addScopes({
        scopes: [GOOGLE_DRIVE_SCOPE],
      });
      if (!scopeResult || scopeResult.type !== 'success') {
        throw new Error('Google Drive access was not granted.');
      }
    }
    return (await GoogleSignin.getTokens()).accessToken;
  }, [googleAvailable]);

  const openAction = (nextAction: PendingAction) => {
    setPassword('');
    setPasswordConfirmation('');
    setNotice('');
    setAction(nextAction);
  };

  const handleLocalRestore = async () => {
    setNotice('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const selected = result.assets[0];
      if (!selected) {
        throw new Error('The selected file could not be read.');
      }
      const file = new File(selected.uri);
      if (file.size > MAX_BACKUP_SIZE_BYTES) {
        throw new Error('Selected backup exceeds the 10 MB size limit.');
      }
      openAction({
        kind: 'restore',
        backup: await file.bytes(),
        name: selected.name,
      });
    } catch (error) {
      setNotice(
        `Could not open the selected backup: ${
          error instanceof Error ? error.message : 'Unknown file error.'
        }`,
      );
    }
  };

  const listGoogleFiles = async () => {
    setBusy(true);
    setBusyMessage('Connecting to Google Drive…');
    setNotice('');
    try {
      const accessToken = await getGoogleAccessToken();
      setBusyMessage('Loading backups from Google Drive…');
      const files = await listGoogleDriveBackups(accessToken);
      setGoogleFiles(files);
      setNotice(
        files.length
          ? `Found ${files.length} Google Drive backup${files.length === 1 ? '' : 's'}.`
          : 'No SafeKeepr backups were found in Google Drive.',
      );
    } catch (error) {
      setNotice(
        `Could not list Google Drive backups: ${googleErrorMessage(error)}`,
      );
    } finally {
      setBusy(false);
      setBusyMessage('');
    }
  };

  const restoreGoogleFile = async (file: CloudBackupFile) => {
    setBusy(true);
    setBusyMessage('Connecting to Google Drive…');
    setNotice('');
    try {
      const accessToken = await getGoogleAccessToken();
      setBusyMessage('Downloading encrypted backup…');
      const backup = await downloadGoogleDriveBackup(accessToken, file.id);
      openAction({ kind: 'restore', backup, name: file.name });
    } catch (error) {
      setNotice(
        `Could not download the backup: ${googleErrorMessage(error)}`,
      );
    } finally {
      setBusy(false);
      setBusyMessage('');
    }
  };

  const submitAction = async () => {
    if (!action) return;
    setBusy(true);
    setBusyMessage(
      action.kind === 'backup' ? 'Preparing backup…' : 'Decrypting backup…',
    );
    setNotice('');
    try {
      if (action.kind === 'backup') {
        validateBackupPassword(password);
        if (password !== passwordConfirmation) {
          throw new Error('The backup passwords do not match.');
        }
        setBusyMessage('Encrypting backup…');
        const bytes = await encryptVaultBackup(entries, password);
        const name = `safekeep-backup-${new Date()
          .toISOString()
          .replace(/[:.]/g, '-')}.csv.enc`;

        if (action.target === 'local') {
          setBusyMessage('Saving encrypted backup…');
          const file = new File(Paths.document, name);
          file.create({ overwrite: true });
          await file.write(bytes);
          if (await Sharing.isAvailableAsync()) {
            await Sharing.shareAsync(file.uri, {
              dialogTitle: 'Save encrypted SafeKeepr backup',
              mimeType: 'application/octet-stream',
            });
          }
          setNotice(
            'Encrypted backup saved in SafeKeepr documents. Use the share sheet to save a copy elsewhere.',
          );
        } else if (action.target === 'google') {
          setBusyMessage('Connecting to Google Drive…');
          const accessToken = await getGoogleAccessToken();
          setBusyMessage('Uploading encrypted backup…');
          await uploadGoogleDriveBackup(accessToken, name, bytes);
          setNotice('Encrypted backup uploaded to Google Drive.');
        }
        setAction(null);
        setPassword('');
        setPasswordConfirmation('');
        return;
      }

      const restored = await decryptVaultBackup(action.backup, password);
      const addedCount = await onRestoreEntries(restored);
      setAction(null);
      setPassword('');
      setNotice(
        `Restored ${addedCount} new entr${addedCount === 1 ? 'y' : 'ies'}. Existing entry IDs were skipped.`,
      );
    } catch (error) {
      setNotice(
        `Could not complete the ${action.kind}: ${
          action.kind === 'backup' && action.target === 'google'
            ? googleErrorMessage(error)
            : error instanceof Error
              ? error.message
              : 'Unknown backup error.'
        }`,
      );
    } finally {
      setBusy(false);
      setBusyMessage('');
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to vault"
            onPress={onBack}
            style={styles.backButton}
          >
            <Icon color={colors.primary} name="chevron-left" size={20} />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>PREFERENCES</Text>
            <Text style={styles.heading}>Settings</Text>
          </View>
        </View>

        <View style={styles.introCard}>
          <Text style={[styles.cardTitle, styles.introCardTitle]}>
            Encrypted backups
          </Text>
          <Text style={[styles.bodyText, styles.introCardBody]}>
            Backups contain your vault as CSV encrypted with AES-256-GCM. Choose
            a strong backup password and keep it separate; SafeKeepr cannot
            recover it.
          </Text>
        </View>

        {!isNative && (
          <View style={styles.infoBox}>
            <Text style={styles.infoText}>
              File storage and cloud sign-in are available in an Android or iOS
              development build.
            </Text>
          </View>
        )}

        <Text style={styles.sectionTitle}>System autofill</Text>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {autofillEnabled ? 'SafeKeepr is enabled' : 'Use SafeKeepr in other apps'}
          </Text>
          <Text style={styles.bodyText}>
            {autofillEnabled
              ? 'Phone authentication is required before a saved password can be filled.'
              : 'Enable SafeKeepr as your system autofill provider. Phone authentication is required before a saved password can be filled.'}
          </Text>
          {Platform.OS === 'android' ? (
            <Text style={styles.caption}>
              For app entries, add a custom detail labeled Android package with
              the app&apos;s package ID. Website entries match their domain.
            </Text>
          ) : null}
          {Platform.OS === 'ios' ? (
            <Text style={styles.caption}>
              iOS website matching uses the associated website/domain saved on
              each entry. Apps must be associated with that domain.
            </Text>
          ) : null}
          {!autofillAvailable ? (
            <Text style={styles.warningText}>
              System autofill is available in native iOS and Android builds, not
              the web preview or Expo Go.
            </Text>
          ) : null}
          {autofillAvailable ? (
            <View style={styles.buttonRow}>
              <ActionButton
                disabled={autofillBusy || busy}
                label={
                  autofillBusy
                    ? 'Opening settings…'
                    : autofillEnabled
                      ? 'Manage autofill'
                      : 'Enable autofill'
                }
                onPress={() => void configureAutofill()}
              />
              <ActionButton
                disabled={autofillBusy || busy}
                label={autofillChecked ? 'Refresh status' : 'Checking…'}
                onPress={() => void refreshAutofillStatus()}
                secondary
              />
            </View>
          ) : null}
          {autofillAvailable && !autofillChecked ? (
            <Text style={styles.caption}>Checking system autofill status…</Text>
          ) : null}
        </View>

        <Text style={styles.sectionTitle}>Local folder</Text>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>This device</Text>
          <Text style={styles.bodyText}>
            Save an encrypted copy in app storage and share it to a folder or
            file provider. Restore from any SafeKeepr .csv.enc file.
          </Text>
          <View style={styles.buttonRow}>
            <ActionButton
              disabled={!isNative || busy}
              label="Create backup"
              onPress={() => openAction({ kind: 'backup', target: 'local' })}
              secondary
            />
            <ActionButton
              disabled={!isNative || busy}
              label="Restore file"
              onPress={() => void handleLocalRestore()}
            />
          </View>
        </View>

        <Text style={styles.sectionTitle}>Cloud storage</Text>
        <View style={styles.card}>
          <View style={styles.providerHeading}>
              <View style={styles.titleRow}>
              <Text style={styles.cardTitle}>Google Drive</Text>
              <View style={styles.providerMark}>
                <GoogleDriveIcon size={22} />
              </View>
              </View>
               <Text style={styles.comingSoonBadge}>Coming soon</Text>
          </View>
          {/* <Text style={styles.caption}>
                Uses Google Sign-In and the Drive app folder permission.
           </Text>
          */}
          <Text style={styles.caption}>
                Backup & restore support is coming soon.
          </Text>
          {!googleAvailable && isNative && (
            <Text style={styles.warningText}>
              {IS_EXPO_GO
                ? 'Google Drive needs a development build; Expo Go does not include Google Sign-In.'
                : `Configure a ${Platform.OS === 'android' ? 'Android' : 'iOS'} Google client ID to enable Google Drive here.`}
            </Text>
          )}
         {/* <View style={styles.buttonRow}>
            <ActionButton
              disabled={!googleAvailable || busy}
              label="Create backup"
              onPress={() => openAction({ kind: 'backup', target: 'google' })}
              secondary
            />
            <ActionButton
              disabled={!googleAvailable || busy}
              label="Find backups"
              onPress={() => void listGoogleFiles()}
            />
          </View>
         */}
          <CloudFileList
            files={googleFiles}
            disabled={busy}
            onRestore={(file) => void restoreGoogleFile(file)}
          />
        </View>

        <View style={styles.card}>
          <View style={styles.providerHeading}>
            <View>
              <Text style={styles.cardTitle}>Microsoft OneDrive</Text>
              <Text style={styles.caption}>
                Backup & restore support is coming soon.
              </Text>
            </View>
            <Text style={styles.comingSoonBadge}>Coming soon</Text>
          </View>
        </View>

        <View style={styles.noticeArea} accessibilityLiveRegion="polite">
          {busy && (
            <View style={styles.busyRow}>
              <ActivityIndicator color={colors.primary} />
              <Text style={styles.noticeText}>{busyMessage || 'Working…'}</Text>
            </View>
          )}
          {notice ? <Text style={styles.noticeText}>{notice}</Text> : null}
        </View>

        <Modal
          animationType="slide"
          onRequestClose={() => {
            if (!busy) setAction(null);
          }}
          transparent
          visible={action !== null}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.keyboardAvoiding}
          >
            <View style={styles.modalBackdrop}>
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>
                  {action?.kind === 'backup' ? 'Protect backup' : 'Unlock backup'}
                </Text>
                <Text style={styles.bodyText}>
                  {action?.kind === 'backup'
                    ? `Choose a password for this ${targetName(action.target)} backup.`
                    : `Enter the password for ${action?.kind === 'restore' ? action.name : 'this backup'}.`}
                </Text>
                <TextInput
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!busy}
                  onChangeText={setPassword}
                  placeholder="Backup password"
                  secureTextEntry
                  style={styles.input}
                  value={password}
                />
                {action?.kind === 'backup' && (
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                    onChangeText={setPasswordConfirmation}
                    placeholder="Confirm backup password"
                    secureTextEntry
                    style={styles.input}
                    value={passwordConfirmation}
                  />
                )}
                <Text style={styles.passwordHint}>At least 12 characters.</Text>
                {busy ? (
                  <View style={styles.busyRow}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      accessibilityLiveRegion="polite"
                      style={styles.noticeText}
                    >
                      {busyMessage || 'Working…'}
                    </Text>
                  </View>
                ) : null}
                {notice ? (
                  <Text accessibilityLiveRegion="polite" style={styles.modalError}>
                    {notice}
                  </Text>
                ) : null}
                <View style={styles.buttonRow}>
                  <ActionButton
                    disabled={busy}
                    label="Cancel"
                    onPress={() => setAction(null)}
                    secondary
                  />
                  <ActionButton
                    disabled={busy}
                    label={
                      busy
                        ? action?.kind === 'backup'
                          ? 'Creating backup…'
                          : 'Restoring…'
                        : action?.kind === 'backup'
                          ? 'Create backup'
                          : 'Restore'
                    }
                    onPress={() => void submitAction()}
                  />
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </ScrollView>
    </SafeAreaView>
  );
}

type ActionButtonProps = {
  disabled?: boolean;
  label: string;
  onPress: () => void;
  secondary?: boolean;
};

function ActionButton({
  disabled = false,
  label,
  onPress,
  secondary = false,
}: ActionButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.actionButton,
        secondary && styles.secondaryButton,
        disabled && styles.disabledButton,
      ]}
    >
      <Text
        style={[
          styles.actionButtonText,
          secondary && styles.secondaryButtonText,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

type CloudFileListProps = {
  disabled: boolean;
  files: CloudBackupFile[];
  onRestore: (file: CloudBackupFile) => void;
};

function CloudFileList({ disabled, files, onRestore }: CloudFileListProps) {
  if (files.length === 0) return null;
  return (
    <View style={styles.fileList}>
      {files.map((file) => (
        <View key={file.id} style={styles.fileRow}>
          <View style={styles.fileCopy}>
            <Text numberOfLines={1} style={styles.fileName}>{file.name}</Text>
            {file.modifiedAt ? (
              <Text style={styles.caption}>
                {new Date(file.modifiedAt).toLocaleString()}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => onRestore(file)}
            style={styles.restoreButton}
          >
            <Text style={styles.restoreButtonText}>Restore</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  screen: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 36,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 24,
  },
  backButton: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: colors.surface,
  },
  headerCopy: {
    flex: 1,
  },
  eyebrow: {
    color: colors.primary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  heading: {
    color: colors.ink,
    fontSize: 29,
    fontWeight: '700',
    letterSpacing: -0.8,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 24,
    marginBottom: 10,
  },
  introCard: {
    backgroundColor: colors.navy,
    borderRadius: 20,
    padding: 20,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 4,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 18,
    padding: 18,
    marginBottom: 12,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 9,
    elevation: 1,
  },
  cardTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '700',
  },
  bodyText: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
  },
  introCardTitle: {
    color: colors.surface,
  },
  introCardBody: {
    color: colors.onNavy,
  },
  caption: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  providerHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  providerMark: {
    backgroundColor: colors.primaryTint,
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  comingSoonBadge: {
    color: colors.primary,
    backgroundColor: colors.primaryTint,
    borderRadius: 10,
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 11,
    fontWeight: '700',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 9,
    marginTop: 16,
  },
  actionButton: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
  },
  actionButtonText: {
    color: colors.surface,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  secondaryButton: {
    backgroundColor: colors.primaryTint,
  },
  secondaryButtonText: {
    color: colors.primary,
  },
  disabledButton: {
    opacity: 0.45,
  },
  warningText: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 12,
  },
  infoBox: {
    backgroundColor: colors.primaryTint,
    borderRadius: 12,
    padding: 14,
    marginTop: 16,
  },
  infoText: {
    color: colors.navy,
    fontSize: 12,
    lineHeight: 18,
  },
  fileList: {
    borderTopColor: colors.line,
    borderTopWidth: 1,
    marginTop: 14,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomColor: colors.line,
    borderBottomWidth: 1,
    paddingVertical: 12,
    gap: 12,
  },
  fileCopy: {
    flex: 1,
  },
  fileName: {
    color: colors.ink,
    fontSize: 12,
    fontWeight: '600',
  },
  restoreButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: colors.primaryTint,
  },
  restoreButtonText: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  noticeArea: {
    minHeight: 30,
    marginTop: 8,
  },
  noticeText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(10, 25, 47, 0.48)',
  },
  keyboardAvoiding: {
    flex: 1,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 34,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    elevation: 12,
  },
  modalTitle: {
    color: colors.ink,
    fontSize: 21,
    fontWeight: '700',
    marginBottom: 8,
  },
  input: {
    color: colors.ink,
    fontFamily: INPUT_FONT_FAMILY,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    backgroundColor: colors.background,
    minHeight: 48,
    paddingHorizontal: 14,
    marginTop: 12,
  },
  passwordHint: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 8,
  },
  modalError: {
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 8,
  },
});
