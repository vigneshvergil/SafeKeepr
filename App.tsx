import { StatusBar } from 'expo-status-bar';
import { Inter_400Regular } from '@expo-google-fonts/inter';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import {
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SettingsScreen from './src/components/SettingsScreen';
import type {
  AdditionalDetail,
  Credential,
  CredentialKind,
  EntryKind,
  VaultEntry,
} from './src/types/vault';
import {
  loadVaultEntries,
  resetVaultStorage,
  saveVaultEntries,
} from './src/vault/vaultStorage';
import {
  clearAutofillVault,
  syncAutofillVault,
} from './modules/safekeep-autofill/src';
import {
  Icon,
  SafeKeeprHorizontalLogo,
  SafeKeeprShieldLogo,
} from './src/components/SafeKeeprIcons';
import colors from './src/theme/colors';
import { INPUT_FONT_FAMILY } from './src/theme/typography';
import {
  AppState,
  Alert,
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

type UnlockMode = 'device' | 'pin';
type GateScreen =
  | 'loading'
  | 'choose'
  | 'setup-pin'
  | 'confirm-pin'
  | 'unlock-pin'
  | 'unlock-device'
  | 'vault-error'
  | 'error'
  | 'unlocked';

const UNLOCK_MODE_KEY = 'safekeep.unlock-mode';
const APP_PIN_KEY = 'safekeep.app-pin';
const MIN_APP_PIN_LENGTH = 6;
const BACKGROUND_LOCK_TIMEOUT_MS = 60_000;

SplashScreen.preventAutoHideAsync();

export default function App() {
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hide();
    }
    if (fontError) {
      console.error(
        'Could not load the Inter font. Input fields will use the platform font.',
        fontError,
      );
    }
  }, [fontError, fontsLoaded]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const [logins, setLogins] = useState<VaultEntry[]>([]);
  const [vaultWriteBusy, setVaultWriteBusy] = useState(false);
  const [vaultLoadFailed, setVaultLoadFailed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [query, setQuery] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [visiblePasswords, setVisiblePasswords] = useState<string[]>([]);
  const [entryKind, setEntryKind] = useState<EntryKind>('website');
  const [title, setTitle] = useState('');
  const [username, setUsername] = useState('');
  const [website, setWebsite] = useState('');
  const [details, setDetails] = useState<AdditionalDetail[]>([]);
  const [credentials, setCredentials] = useState<Credential[]>([
    { id: 'initial-credential', label: '', kind: 'password', value: '' },
  ]);
  const [gateScreen, setGateScreen] = useState<GateScreen>('loading');
  const [unlockMode, setUnlockMode] = useState<UnlockMode | null>(null);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityMessage, setSecurityMessage] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [pendingPin, setPendingPin] = useState('');
  const [sessionWebPin, setSessionWebPin] = useState('');
  const authenticationInProgress = useRef(false);
  const vaultWriteInProgress = useRef(false);
  const vaultSessionGeneration = useRef(0);
  const loginsRef = useRef<VaultEntry[]>([]);

  const updateVaultEntries = useCallback(
    async (
      update: (entries: VaultEntry[]) => VaultEntry[],
    ): Promise<VaultEntry[]> => {
      if (vaultWriteInProgress.current) {
        throw new Error('The vault is already being saved. Try again shortly.');
      }
      vaultWriteInProgress.current = true;
      setVaultWriteBusy(true);
      try {
        const current = loginsRef.current;
        const generation = vaultSessionGeneration.current;
        const next = update(current);
        if (next !== current) {
          await saveVaultEntries(next);
          if (vaultSessionGeneration.current === generation) {
            loginsRef.current = next;
            setLogins(next);
          }
          try {
            await syncAutofillVault(next);
          } catch (error) {
            Alert.alert(
              'Autofill data was not updated',
              error instanceof Error ? error.message : 'Unknown autofill storage error.',
            );
          }
        }
        return next;
      } finally {
        vaultWriteInProgress.current = false;
        setVaultWriteBusy(false);
      }
    },
    [],
  );

  const loadVaultForSession = useCallback(async () => {
    if (Platform.OS === 'web') return;
    try {
      const result = await loadVaultEntries();
      loginsRef.current = result.entries;
      setLogins(result.entries);
      setVaultLoadFailed(false);
      try {
        await syncAutofillVault(result.entries);
      } catch (error) {
        Alert.alert(
          'Autofill data was not updated',
          error instanceof Error ? error.message : 'Unknown autofill storage error.',
        );
      }
      if (result.warning) {
        Alert.alert('Local vault warning', result.warning);
      }
    } catch (error) {
      setVaultLoadFailed(true);
      throw error;
    }
  }, []);

  const authenticateWithDevice = useCallback(async (saveChoice: boolean) => {
    if (authenticationInProgress.current) return;

    authenticationInProgress.current = true;
    setSecurityBusy(true);
    setSecurityMessage('');
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock SafeKeepr',
        cancelLabel: 'Cancel',
      });

      if (!result.success) {
        setSecurityMessage(
          result.error === 'not_enrolled'
            ? 'No fingerprint or face is enrolled. Enable biometrics in phone settings, or choose an app PIN.'
            : 'Phone authentication was not completed. Try again or choose an app PIN.',
        );
        return;
      }

      if (saveChoice) {
        if (Platform.OS === 'web') {
          throw new Error('Phone security is only available in the mobile app.');
        }
        await SecureStore.setItemAsync(UNLOCK_MODE_KEY, 'device');
        setUnlockMode('device');
      }

      try {
        await loadVaultForSession();
      } catch (error) {
        setSecurityMessage(
          `Could not open the encrypted vault: ${
            error instanceof Error ? error.message : 'Unknown storage error.'
          }`,
        );
        setGateScreen('vault-error');
        return;
      }
      setGateScreen('unlocked');
    } catch (error) {
      setSecurityMessage(
        `Could not unlock SafeKeepr: ${
          error instanceof Error ? error.message : 'Unknown authentication error.'
        }`,
      );
    } finally {
      authenticationInProgress.current = false;
      setSecurityBusy(false);
    }
  }, [authenticationInProgress, loadVaultForSession]);

  const restoreUnlockSettings = useCallback(async () => {
    try {
      const storedMode = await (Platform.OS === 'web'
        ? Promise.resolve(null)
        : SecureStore.getItemAsync(UNLOCK_MODE_KEY));
      setSecurityMessage('');
      if (storedMode === null) {
        setUnlockMode(null);
        setGateScreen('choose');
        return;
      }

      if (storedMode === 'pin') {
        const storedPin = await SecureStore.getItemAsync(APP_PIN_KEY);
        if (!storedPin) {
          throw new Error('The saved app PIN is missing from secure storage.');
        }
        setUnlockMode('pin');
        setGateScreen('unlock-pin');
        return;
      }

      if (storedMode === 'device') {
        setUnlockMode('device');
        setGateScreen('unlock-device');
        await authenticateWithDevice(false);
        return;
      }

      throw new Error('The saved unlock method is not recognized.');
    } catch (error) {
      setSecurityMessage(
        `Could not load unlock settings: ${
          error instanceof Error ? error.message : 'Unknown secure storage error.'
        }`,
      );
      setGateScreen('error');
    } finally {
      setSecurityBusy(false);
    }
  }, [authenticateWithDevice]);

  useEffect(() => {
    void Promise.resolve().then(restoreUnlockSettings);
  }, [restoreUnlockSettings]);

  useEffect(() => {
    if (gateScreen !== 'unlocked') return;

    let backgroundedAt: number | null = null;
    let backgroundLockTimeout: ReturnType<typeof setTimeout> | null = null;
    let hasLocked = false;

    const clearBackgroundLockTimeout = () => {
      if (backgroundLockTimeout !== null) {
        clearTimeout(backgroundLockTimeout);
        backgroundLockTimeout = null;
      }
    };

    const lockSession = () => {
      if (hasLocked) return;
      hasLocked = true;
      clearBackgroundLockTimeout();
      backgroundedAt = null;
      vaultSessionGeneration.current += 1;
      loginsRef.current = [];
      setLogins([]);
      setVisiblePasswords([]);
      setIsAdding(false);
      setTitle('');
      setUsername('');
      setWebsite('');
      setDetails([]);
      setCredentials([
        { id: `${Date.now()}-${Math.random()}`, label: '', kind: 'password', value: '' },
      ]);
      setGateScreen(unlockMode === 'device' ? 'unlock-device' : 'unlock-pin');
      setPinInput('');
      setSecurityMessage('');
    };

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' && backgroundedAt === null) {
        backgroundedAt = Date.now();
        backgroundLockTimeout = setTimeout(
          lockSession,
          BACKGROUND_LOCK_TIMEOUT_MS,
        );
        return;
      }

      if (nextState === 'active' && backgroundedAt !== null) {
        if (Date.now() - backgroundedAt >= BACKGROUND_LOCK_TIMEOUT_MS) {
          lockSession();
        } else {
          clearBackgroundLockTimeout();
          backgroundedAt = null;
        }
      }
    });

    return () => {
      clearBackgroundLockTimeout();
      subscription.remove();
    };
  }, [gateScreen, unlockMode]);

  const filteredLogins = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return logins;

    return logins.filter((login) =>
      `${login.title} ${login.username} ${login.website} ${login.kind} ${login.details
        .map((detail) => `${detail.label} ${detail.value}`)
        .join(' ')} ${login.credentials
          .map((credential) => credential.label)
          .join(' ')}`
        .toLowerCase()
        .includes(normalizedQuery),
    );
  }, [logins, query]);

  const resetForm = () => {
    setEntryKind('website');
    setTitle('');
    setUsername('');
    setWebsite('');
    setDetails([]);
    setCredentials([
      { id: `${Date.now()}-${Math.random()}`, label: '', kind: 'password', value: '' },
    ]);
  };

  const saveLogin = async () => {
    const trimmedTitle = title.trim();
    const trimmedUsername = username.trim();
    const savedCredentials = credentials.map((credential) => ({
      ...credential,
      label: credential.label.trim(),
      value: credential.value.trim(),
    }));
    const savedDetails = details
      .map((detail) => ({
        ...detail,
        label: detail.label.trim(),
        value: detail.value.trim(),
      }))
      .filter((detail) => detail.label || detail.value);

    if (!trimmedTitle || savedCredentials.some((credential) => !credential.value)) {
      Alert.alert(
        'Missing details',
        'Add a name and a value for each password or PIN.',
      );
      return;
    }

    if (savedDetails.some((detail) => !detail.label || !detail.value)) {
      Alert.alert(
        'Incomplete detail',
        'Enter both a label and a value for each additional detail.',
      );
      return;
    }

    const newEntry: VaultEntry = {
      id: `${Date.now()}-${Math.random()}`,
      title: trimmedTitle,
      username: trimmedUsername,
      website: website.trim(),
      kind: entryKind,
      credentials: savedCredentials,
      details: savedDetails,
    };
    try {
      await updateVaultEntries((current) => [newEntry, ...current]);
      resetForm();
      setIsAdding(false);
    } catch (error) {
      Alert.alert(
        'Could not save entry',
        error instanceof Error ? error.message : 'Unknown vault storage error.',
      );
    }
  };

  const closeForm = () => {
    resetForm();
    setIsAdding(false);
  };

  const togglePassword = (id: string) => {
    setVisiblePasswords((current) =>
      current.includes(id)
        ? current.filter((visibleId) => visibleId !== id)
        : [...current, id],
    );
  };

  const updateCredential = (id: string, updates: Partial<Credential>) => {
    setCredentials((current) =>
      current.map((credential) =>
        credential.id === id ? { ...credential, ...updates } : credential,
      ),
    );
  };

  const addCredential = () => {
    setCredentials((current) => [
      ...current,
      {
        id: `${Date.now()}-${Math.random()}`,
        label: '',
        kind: 'password',
        value: '',
      },
    ]);
  };

  const addDetail = () => {
    setDetails((current) => [
      ...current,
      { id: `${Date.now()}-${Math.random()}`, label: '', value: '' },
    ]);
  };

  const updateDetail = (id: string, updates: Partial<AdditionalDetail>) => {
    setDetails((current) =>
      current.map((detail) =>
        detail.id === id ? { ...detail, ...updates } : detail,
      ),
    );
  };

  const handlePinSubmit = async () => {
    setSecurityMessage('');

    if (gateScreen === 'setup-pin') {
      if (pinInput.length < MIN_APP_PIN_LENGTH) {
        setSecurityMessage(`Use at least ${MIN_APP_PIN_LENGTH} digits for your app PIN.`);
        return;
      }
      setPendingPin(pinInput);
      setPinInput('');
      setGateScreen('confirm-pin');
      return;
    }

    if (gateScreen === 'confirm-pin') {
      if (pinInput !== pendingPin) {
        setPinInput('');
        setSecurityMessage('Those PINs do not match. Enter the same PIN again.');
        return;
      }

      setSecurityBusy(true);
      try {
        try {
          if (Platform.OS === 'web') {
            setSessionWebPin(pendingPin);
          } else {
            await SecureStore.setItemAsync(APP_PIN_KEY, pendingPin);
            await SecureStore.setItemAsync(UNLOCK_MODE_KEY, 'pin');
          }
        } catch (error) {
          setSecurityMessage(
            `Could not save your app PIN: ${
              error instanceof Error ? error.message : 'Unknown secure storage error.'
            }`,
          );
          return;
        }

        try {
          await loadVaultForSession();
        } catch (error) {
          setSecurityMessage(
            `Could not open the encrypted vault: ${
              error instanceof Error ? error.message : 'Unknown storage error.'
            }`,
          );
          setGateScreen('vault-error');
          return;
        }
        setUnlockMode('pin');
        setPinInput('');
        setPendingPin('');
        setGateScreen('unlocked');
      } finally {
        setSecurityBusy(false);
      }
      return;
    }

    if (gateScreen === 'unlock-pin') {
      setSecurityBusy(true);
      try {
        const savedPin =
          Platform.OS === 'web'
            ? sessionWebPin
            : await SecureStore.getItemAsync(APP_PIN_KEY);

        if (!savedPin) {
          throw new Error('The saved app PIN is missing from secure storage.');
        }
        if (pinInput !== savedPin) {
          setPinInput('');
          setSecurityMessage('Incorrect PIN. Try again.');
          return;
        }

        try {
          await loadVaultForSession();
        } catch (error) {
          setSecurityMessage(
            `Could not open the encrypted vault: ${
              error instanceof Error ? error.message : 'Unknown storage error.'
            }`,
          );
          setGateScreen('vault-error');
          return;
        }
        setPinInput('');
        setGateScreen('unlocked');
      } catch (error) {
        setSecurityMessage(
          `Could not unlock your vault: ${
            error instanceof Error ? error.message : 'Unknown secure storage error.'
          }`,
        );
      } finally {
        setSecurityBusy(false);
      }
    }
  };

  const returnToUnlockChoices = () => {
    setPinInput('');
    setPendingPin('');
    setSecurityMessage('');
    setGateScreen('choose');
  };

  const restoreEntries = useCallback(
    async (restoredEntries: VaultEntry[]) => {
      let addedCount = 0;
      await updateVaultEntries((current) => {
        const currentIds = new Set(current.map((entry) => entry.id));
        const newEntries = restoredEntries.filter(
          (entry) => !currentIds.has(entry.id),
        );
        addedCount = newEntries.length;
        return newEntries.length ? [...newEntries, ...current] : current;
      });
      return addedCount;
    },
    [updateVaultEntries],
  );

  const resetLocalVault = () => {
    Alert.alert(
      'Reset local vault?',
      'This deletes the encrypted vault stored on this device. You can restore it later from an encrypted backup.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset vault',
          style: 'destructive',
          onPress: () => {
            setSecurityBusy(true);
            void clearAutofillVault()
              .then(() => resetVaultStorage())
              .then(() => {
                loginsRef.current = [];
                setLogins([]);
                setVaultLoadFailed(false);
                setSecurityMessage('');
                setGateScreen('unlocked');
              })
              .catch((error: unknown) => {
                setSecurityMessage(
                  `Could not reset the local vault: ${
                    error instanceof Error ? error.message : 'Unknown storage error.'
                  }`,
                );
              })
              .finally(() => setSecurityBusy(false));
          },
        },
      ],
    );
  };

  if (gateScreen !== 'unlocked') {
    return (
      <UnlockGate
        busy={securityBusy}
        allowVaultReset={vaultLoadFailed}
        message={securityMessage}
        onBackToChoices={returnToUnlockChoices}
        onChooseDevice={() => void authenticateWithDevice(true)}
        onChoosePin={() => {
          setPinInput('');
          setSecurityMessage('');
          setGateScreen('setup-pin');
        }}
        onPinChange={(value) => {
          setPinInput(value.replace(/[^0-9]/g, ''));
          setSecurityMessage('');
        }}
        onRetry={() => {
          setSecurityBusy(true);
          void restoreUnlockSettings();
        }}
        onResetVault={resetLocalVault}
        onSubmitPin={() => void handlePinSubmit()}
        pin={pinInput}
        screen={gateScreen}
      />
    );
  }

  if (showSettings) {
    return (
      <SettingsScreen
        entries={logins}
        onBack={() => setShowSettings(false)}
        onRestoreEntries={restoreEntries}
      />
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brand}>
            <SafeKeeprHorizontalLogo height={32} textColor={colors.ink} />
          </View>
          <Pressable
            accessibilityLabel="Open settings"
            accessibilityRole="button"
            onPress={() => setShowSettings(true)}
            style={styles.profileBadge}
          >
            <Icon color={colors.primary} name="settings" size={19} />
          </Pressable>
        </View>

        <View style={styles.intro}>
          <Text style={styles.eyebrow}>YOUR PERSONAL VAULT</Text>
          <Text style={styles.heading}>Everything safe.{'\n'}Everything simple.</Text>
          <Text style={styles.subtitle}>
            Keep your logins together and easy to find.
          </Text>
        </View>

        <View style={styles.summaryCard}>
          <View style={styles.summaryCopy}>
            <Text style={styles.summaryLabel}>SAVED ITEMS</Text>
            <Text style={styles.summaryCount}>{logins.length}</Text>
            <Text style={styles.summaryHint}>
              {logins.length === 1 ? 'item in your vault' : 'items in your vault'}
            </Text>
          </View>
          <View style={styles.summaryIcon}>
            <SafeKeeprShieldLogo size={42} />
          </View>
          <View style={styles.summaryDecoration} />
        </View>

        <View style={styles.searchBox}>
          <View style={styles.searchIcon}>
            <Icon color={colors.muted} name="search" size={20} />
          </View>
          <TextInput
            accessibilityLabel="Search saved logins"
            onChangeText={setQuery}
            placeholder="Search your vault"
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            style={styles.searchInput}
            value={query}
          />
          {query.length > 0 && (
            <Pressable
              accessibilityLabel="Clear search"
              onPress={() => setQuery('')}
              style={styles.clearSearch}
            >
              <Icon color={colors.muted} name="close" size={18} />
            </Pressable>
          )}
        </View>

        <View style={styles.sectionHeader}>
          <View>
            <Text style={styles.sectionTitle}>Your vault</Text>
            <Text style={styles.sectionSubtitle}>Websites and apps, all in one place</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setIsAdding(true)}
            style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
          >
            <View style={styles.addButtonPlus}>
              <Icon color={colors.surface} name="plus" size={16} />
            </View>
            <Text style={styles.addButtonText}>Add new</Text>
          </Pressable>
        </View>

        {filteredLogins.length === 0 ? (
          <View style={styles.emptyState}>
            <View style={styles.emptyIcon}>
              <Icon
                color={colors.primary}
                name={query ? 'search' : 'plus'}
                size={24}
              />
            </View>
            <Text style={styles.emptyTitle}>
              {query ? 'No matching logins' : 'Your vault is ready'}
            </Text>
            <Text style={styles.emptyCopy}>
              {query
                ? 'Try another search, or clear the search field.'
                : 'Add your first website or app to keep its passwords and PINs together.'}
            </Text>
            {!query && (
              <Pressable
                accessibilityRole="button"
                onPress={() => setIsAdding(true)}
                style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]}
              >
                <Text style={styles.emptyButtonText}>Add your first login</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.loginList}>
            {filteredLogins.map((login) => {
              const initials = login.title.trim().slice(0, 1).toUpperCase();

              return (
                <View key={login.id} style={styles.loginCard}>
                  <View style={styles.loginTopRow}>
                    <View style={styles.loginIdentity}>
                      <View style={styles.loginIcon}>
                        <Text style={styles.loginIconText}>{initials}</Text>
                      </View>
                      <View style={styles.loginText}>
                        <Text numberOfLines={1} style={styles.loginTitle}>
                          {login.title}
                        </Text>
                        {login.username ? (
                          <Text numberOfLines={1} style={styles.loginUsername}>
                            {login.username}
                          </Text>
                        ) : null}
                        {login.details.map((detail) => (
                          <View key={detail.id} style={styles.entryDetailLine}>
                            <Text numberOfLines={1} style={styles.entryDetailLabel}>
                              {detail.label}:
                            </Text>
                            <Text numberOfLines={1} style={styles.entryDetailValue}>
                              {detail.value}
                            </Text>
                          </View>
                        ))}
                        {login.website ? (
                          <Text numberOfLines={1} style={styles.loginUsername}>
                            {login.website}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                    <Text style={styles.loginType}>{login.kind.toUpperCase()}</Text>
                  </View>
                  {login.credentials.map((credential, index) => {
                    const isVisible = visiblePasswords.includes(credential.id);
                    const credentialName =
                      credential.label ||
                      `${credential.kind === 'pin' ? 'PIN' : 'Password'} ${index + 1}`;

                    return (
                      <View key={credential.id} style={styles.savedCredential}>
                        <View style={styles.savedCredentialHeading}>
                          <Text style={styles.savedCredentialLabel}>
                            {credentialName}
                          </Text>
                          <Text style={styles.credentialKind}>
                            {credential.kind.toUpperCase()}
                          </Text>
                        </View>
                        <View style={styles.passwordRow}>
                          <Text numberOfLines={1} style={styles.passwordValue}>
                            {isVisible ? credential.value : '••••••••'}
                          </Text>
                          <Pressable
                            accessibilityLabel={
                              isVisible
                                ? `Hide ${credential.kind}`
                                : `Show ${credential.kind}`
                            }
                            accessibilityRole="button"
                            onPress={() => togglePassword(credential.id)}
                            style={styles.revealButton}
                          >
                            <Icon
                              color={colors.primary}
                              name={isVisible ? 'eye-off' : 'eye'}
                              size={17}
                            />
                            <Text style={styles.revealButtonText}>
                              {isVisible ? 'Hide' : 'Show'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              );
            })}
          </View>
        )}

        <Text style={styles.prototypeNote}>
          {Platform.OS === 'web'
            ? 'Web preview data is session-only.'
            : 'Your vault is encrypted on this device. Keep a separate encrypted backup.'}
        </Text>
      </ScrollView>

      <Modal
        animationType="slide"
        onRequestClose={closeForm}
        transparent
        visible={isAdding}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <Pressable accessibilityLabel="Close add login form" onPress={closeForm} style={styles.backdropPressable} />
          <View style={styles.modalCard}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>Add to your vault</Text>
                <Text style={styles.modalSubtitle}>
                  Save a website or app and its credentials
                </Text>
              </View>
              <Pressable
                accessibilityLabel="Close"
                onPress={closeForm}
                style={styles.modalClose}
              >
                <Icon color={colors.muted} name="close" size={19} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.fieldLabel}>SAVE AS</Text>
              <SegmentedControl
                onChange={setEntryKind}
                options={[
                  { label: 'Website', value: 'website' },
                  { label: 'App', value: 'app' },
                ]}
                value={entryKind}
              />
              <FormField
                autoCapitalize="words"
                label={entryKind === 'website' ? 'WEBSITE NAME' : 'APP NAME'}
                onChangeText={setTitle}
                placeholder={
                  entryKind === 'website' ? 'e.g. Personal email' : 'e.g. Banking app'
                }
                value={title}
              />
              <FormField
                autoCapitalize="none"
                keyboardType="email-address"
                label="USERNAME OR EMAIL (OPTIONAL)"
                onChangeText={setUsername}
                placeholder="Add a username or email"
                value={username}
              />
              <View style={styles.additionalDetailsHeader}>
                <View style={styles.additionalDetailsCopy}>
                  <Text style={styles.formSectionTitle}>Other details</Text>
                  <Text style={styles.formSectionHint}>
                    Add custom fields such as an IFSC code
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  onPress={addDetail}
                  style={({ pressed }) => [
                    styles.addDetailButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Icon color={colors.primary} name="plus" size={14} />
                  <Text style={styles.addDetailButtonText}>Add detail</Text>
                </Pressable>
              </View>
              {details.map((detail, index) => (
                <View key={detail.id} style={styles.detailFormCard}>
                  <View style={styles.detailFormHeader}>
                    <Text style={styles.detailFormTitle}>Detail {index + 1}</Text>
                    <Pressable
                      accessibilityLabel={`Remove detail ${index + 1}`}
                      accessibilityRole="button"
                      onPress={() =>
                        setDetails((current) =>
                          current.filter((item) => item.id !== detail.id),
                        )
                      }
                      style={styles.removeDetailButton}
                    >
                      <Text style={styles.removeDetailText}>Remove</Text>
                    </Pressable>
                  </View>
                  <FormField
                    autoCapitalize="words"
                    label="LABEL"
                    onChangeText={(label) => updateDetail(detail.id, { label })}
                    placeholder="e.g. IFSC Code"
                    value={detail.label}
                  />
                  <FormField
                    label="VALUE"
                    onChangeText={(value) => updateDetail(detail.id, { value })}
                    placeholder="Enter detail"
                    value={detail.value}
                  />
                </View>
              ))}
              <FormField
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                label={
                  entryKind === 'website'
                    ? 'WEBSITE ADDRESS (OPTIONAL)'
                    : 'APP WEBSITE / DOMAIN (OPTIONAL)'
                }
                onChangeText={setWebsite}
                placeholder="example.com"
                value={website}
              />
              {entryKind === 'app' ? (
                <Text style={styles.formSectionHint}>
                  Add a custom detail labeled Android package with the app&apos;s
                  package ID to enable Android app matching.
                </Text>
              ) : null}
              <View style={styles.credentialsFormHeader}>
                <View>
                  <Text style={styles.formSectionTitle}>Passwords &amp; PINs</Text>
                  <Text style={styles.formSectionHint}>
                    Add one or more credentials for this item
                  </Text>
                </View>
              </View>
              {credentials.map((credential, index) => (
                <View key={credential.id} style={styles.credentialFormCard}>
                  <View style={styles.credentialFormHeader}>
                    <Text style={styles.credentialFormTitle}>
                      Credential {index + 1}
                    </Text>
                    {credentials.length > 1 ? (
                      <Pressable
                        accessibilityLabel={`Remove credential ${index + 1}`}
                        accessibilityRole="button"
                        onPress={() =>
                          setCredentials((current) =>
                            current.filter((item) => item.id !== credential.id),
                          )
                        }
                        style={styles.removeCredentialButton}
                      >
                        <Text style={styles.removeCredentialText}>Remove</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <SegmentedControl
                    onChange={(kind) =>
                      updateCredential(credential.id, {
                        kind,
                        value:
                          kind === 'pin'
                            ? credential.value.replace(/[^0-9]/g, '')
                            : credential.value,
                      })
                    }
                    options={[
                      { label: 'Password', value: 'password' },
                      { label: 'PIN', value: 'pin' },
                    ]}
                    value={credential.kind}
                  />
                  <FormField
                    autoCapitalize="words"
                    label="LABEL (OPTIONAL)"
                    onChangeText={(label) =>
                      updateCredential(credential.id, { label })
                    }
                    placeholder="e.g. Personal, work"
                    value={credential.label}
                  />
                  <Text style={styles.fieldLabel}>
                    {credential.kind === 'pin' ? 'PIN' : 'PASSWORD'}
                  </Text>
                  <TextInput
                    accessibilityLabel={`${credential.kind === 'pin' ? 'PIN' : 'Password'} ${index + 1}`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType={credential.kind === 'pin' ? 'number-pad' : 'default'}
                    onChangeText={(value) =>
                      updateCredential(credential.id, {
                        value:
                          credential.kind === 'pin'
                            ? value.replace(/[^0-9]/g, '')
                            : value,
                      })
                    }
                    placeholder={
                      credential.kind === 'pin'
                        ? 'Enter numbers only'
                        : 'Enter password'
                    }
                    placeholderTextColor={colors.muted}
                    secureTextEntry
                    style={styles.fieldInput}
                    value={credential.value}
                  />
                </View>
              ))}
              <Pressable
                accessibilityRole="button"
                onPress={addCredential}
                style={({ pressed }) => [
                  styles.addCredentialButton,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.addCredentialPlus}>
                  <Icon color={colors.primary} name="plus" size={18} />
                </View>
                <Text style={styles.addCredentialText}>
                  Add another password or PIN
                </Text>
              </Pressable>
              <View style={styles.formActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={closeForm}
                  style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={vaultWriteBusy}
                  onPress={saveLogin}
                  style={({ pressed }) => [
                    styles.saveButton,
                    (pressed || vaultWriteBusy) && styles.buttonMuted,
                  ]}
                >
                  <Text style={styles.saveButtonText}>
                    {vaultWriteBusy ? 'Saving…' : 'Save login'}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

type UnlockGateProps = {
  allowVaultReset: boolean;
  busy: boolean;
  message: string;
  onBackToChoices: () => void;
  onChooseDevice: () => void;
  onChoosePin: () => void;
  onPinChange: (value: string) => void;
  onRetry: () => void;
  onResetVault: () => void;
  onSubmitPin: () => void;
  pin: string;
  screen: GateScreen;
};

function UnlockGate({
  allowVaultReset,
  busy,
  message,
  onBackToChoices,
  onChooseDevice,
  onChoosePin,
  onPinChange,
  onRetry,
  onResetVault,
  onSubmitPin,
  pin,
  screen,
}: UnlockGateProps) {
  const heading =
    screen === 'choose'
      ? 'Secure your vault'
      : screen === 'setup-pin'
        ? 'Create an app PIN'
        : screen === 'confirm-pin'
          ? 'Confirm your app PIN'
          : screen === 'unlock-device'
            ? 'Unlock with phone security'
            : screen === 'error'
              ? 'Unlock settings unavailable'
              : screen === 'vault-error'
                ? 'Could not open your vault'
                : 'Unlock SafeKeepr';

  const subtitle =
    screen === 'choose'
      ? 'Choose how you want to unlock the app.'
      : screen === 'setup-pin'
        ? `Choose a numeric PIN with at least ${MIN_APP_PIN_LENGTH} digits.`
        : screen === 'confirm-pin'
          ? 'Enter your PIN one more time to confirm it.'
          : screen === 'unlock-device'
            ? 'Use your fingerprint or face. Your phone may offer its passcode as a fallback.'
            : screen === 'unlock-pin'
              ? 'Enter the app PIN you created.'
              : screen === 'error'
                ? 'SafeKeepr could not read its saved unlock settings.'
                : screen === 'vault-error'
                  ? 'Your encrypted local vault could not be opened.'
                : screen === 'loading'
                  ? 'Loading your secure settings…'
                  : '';

  const isPinScreen =
    screen === 'setup-pin' || screen === 'confirm-pin' || screen === 'unlock-pin';

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={styles.gateScreen}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.gateBrand}>
          <SafeKeeprHorizontalLogo height={42} textColor={colors.ink} />
        </View>

        <View style={styles.gateCard}>
          <View style={styles.gateIcon}>
            <SafeKeeprShieldLogo size={54} />
          </View>
          <Text style={styles.gateHeading}>{heading}</Text>
          <Text style={styles.gateSubtitle}>{subtitle}</Text>

          {screen === 'choose' ? (
            <View style={styles.unlockChoices}>
              {Platform.OS !== 'web' ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={onChooseDevice}
                  style={({ pressed }) => [
                    styles.unlockChoice,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.unlockChoiceTitle}>Use phone security</Text>
                  <Text style={styles.unlockChoiceCopy}>
                    Fingerprint or Face ID, with your phone passcode fallback.
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={onChoosePin}
                style={({ pressed }) => [
                  styles.unlockChoice,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.unlockChoiceTitle}>Set an app PIN</Text>
                <Text style={styles.unlockChoiceCopy}>
                  Create a numeric PIN used just for SafeKeepr.
                </Text>
              </Pressable>
              {Platform.OS === 'web' ? (
                <Text style={styles.gateHint}>
                  Phone security is available in the installed iOS or Android app.
                  This web preview keeps its PIN only for this session.
                </Text>
              ) : null}
            </View>
          ) : null}

          {isPinScreen ? (
            <View style={styles.pinForm}>
              <View style={styles.pinInputWrap}>
                <TextInput
                  accessibilityLabel={
                    screen === 'confirm-pin'
                      ? 'Confirm app PIN'
                      : screen === 'unlock-pin'
                        ? 'App PIN'
                        : 'Create app PIN'
                  }
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="number-pad"
                  onChangeText={onPinChange}
                  onSubmitEditing={onSubmitPin}
                  returnKeyType="done"
                  secureTextEntry
                  style={styles.pinInput}
                  value={pin}
                />
                {pin.length === 0 ? (
                  <Text
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                    pointerEvents="none"
                    style={styles.pinPlaceholder}
                  >
                    Enter numeric PIN
                  </Text>
                ) : null}
              </View>
              {screen !== 'unlock-pin' ? (
                <Text style={styles.gateHint}>
                  Use at least {MIN_APP_PIN_LENGTH} digits. PINs are stored in the
                  device&apos;s secure storage.
                </Text>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={busy || pin.length === 0}
                onPress={onSubmitPin}
                style={({ pressed }) => [
                  styles.gatePrimaryButton,
                  (pressed || busy || pin.length === 0) && styles.buttonMuted,
                ]}
              >
                <Text style={styles.gatePrimaryButtonText}>
                  {busy
                    ? 'Please wait…'
                    : screen === 'setup-pin'
                      ? 'Continue'
                      : screen === 'confirm-pin'
                        ? 'Set app PIN'
                        : 'Unlock'}
                </Text>
              </Pressable>
              {screen !== 'unlock-pin' ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={onBackToChoices}
                  style={styles.gateBackButton}
                >
                  <Text style={styles.gateBackText}>Choose another method</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {screen === 'unlock-device' ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onChooseDevice}
              style={({ pressed }) => [
                styles.gatePrimaryButton,
                (pressed || busy) && styles.buttonMuted,
              ]}
            >
              <Text style={styles.gatePrimaryButtonText}>
                {busy ? 'Waiting for phone…' : 'Authenticate'}
              </Text>
            </Pressable>
          ) : null}

          {screen === 'error' || screen === 'vault-error' ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onRetry}
              style={({ pressed }) => [
                styles.gatePrimaryButton,
                (pressed || busy) && styles.buttonMuted,
              ]}
            >
              <Text style={styles.gatePrimaryButtonText}>
                {busy ? 'Please wait…' : 'Retry'}
              </Text>
            </Pressable>
          ) : null}
          {screen === 'vault-error' && allowVaultReset ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onResetVault}
              style={styles.gateBackButton}
            >
              <Text style={styles.gateBackText}>Reset local vault</Text>
            </Pressable>
          ) : null}

          {message ? <Text style={styles.gateError}>{message}</Text> : null}
        </View>

        <Text style={styles.gateFooter}>
          {Platform.OS === 'web'
            ? 'The web preview is session-only.'
            : 'Your vault is encrypted on this device. Keep a separate encrypted backup.'}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

type SegmentedControlProps<T extends string> = {
  onChange: (value: T) => void;
  options: { label: string; value: T }[];
  value: T;
};

function SegmentedControl<T extends string>({
  onChange,
  options,
  value,
}: SegmentedControlProps<T>) {
  return (
    <View style={styles.segmentedControl}>
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected }}
            key={option.value}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected && styles.selectedSegment]}
          >
            <Text style={[styles.segmentText, selected && styles.selectedSegmentText]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type FormFieldProps = {
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  keyboardType?: 'default' | 'email-address' | 'url';
  label: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  secureTextEntry?: boolean;
  value: string;
};

function FormField({
  autoCapitalize = 'sentences',
  autoCorrect,
  keyboardType = 'default',
  label,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  value,
}: FormFieldProps) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        keyboardType={keyboardType}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        secureTextEntry={secureTextEntry}
        style={styles.fieldInput}
        value={value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  gateScreen: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  gateBrand: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateCard: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    padding: 22,
    marginTop: 28,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 3,
  },
  gateIcon: {
    width: 54,
    height: 54,
    marginBottom: 16,
  },
  gateHeading: {
    color: colors.ink,
    fontSize: 23,
    fontWeight: '700',
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  gateSubtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginTop: 8,
  },
  unlockChoices: {
    width: '100%',
    gap: 10,
    marginTop: 22,
  },
  unlockChoice: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 15,
    backgroundColor: colors.background,
  },
  unlockChoiceTitle: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '700',
  },
  unlockChoiceCopy: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 4,
  },
  pinForm: {
    width: '100%',
    marginTop: 22,
  },
  pinInputWrap: {
    position: 'relative',
  },
  pinInput: {
    height: 52,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
    color: colors.ink,
    fontFamily: INPUT_FONT_FAMILY,
    fontSize: 18,
    letterSpacing: 7,
    textAlign: 'center',
    paddingHorizontal: 14,
  },
  pinPlaceholder: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    color: colors.muted,
    fontFamily: INPUT_FONT_FAMILY,
    fontSize: 14,
    letterSpacing: 0,
    lineHeight: 52,
    textAlign: 'center',
  },
  gatePrimaryButton: {
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    backgroundColor: colors.primary,
    marginTop: 14,
  },
  buttonMuted: {
    opacity: 0.65,
  },
  gatePrimaryButtonText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: '700',
  },
  gateBackButton: {
    alignItems: 'center',
    paddingVertical: 13,
  },
  gateBackText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  gateHint: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 12,
  },
  gateError: {
    width: '100%',
    color: colors.danger,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 14,
  },
  gateFooter: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 18,
    paddingHorizontal: 12,
  },
  screen: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 36,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 34,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  profileBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryTint,
  },
  intro: {
    marginBottom: 24,
  },
  eyebrow: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 11,
  },
  heading: {
    color: colors.ink,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1.2,
    lineHeight: 40,
  },
  subtitle: {
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 10,
  },
  summaryCard: {
    minHeight: 142,
    overflow: 'hidden',
    borderRadius: 20,
    backgroundColor: colors.navy,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    marginBottom: 20,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 18,
    elevation: 5,
  },
  summaryCopy: {
    zIndex: 1,
  },
  summaryLabel: {
    color: '#B9C9E2',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  summaryCount: {
    color: colors.surface,
    fontSize: 38,
    lineHeight: 44,
    fontWeight: '700',
    marginTop: 6,
  },
  summaryHint: {
    color: '#D8E4F4',
    fontSize: 12,
    marginTop: 2,
  },
  summaryIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#14284A',
    zIndex: 1,
  },
  summaryDecoration: {
    position: 'absolute',
    width: 170,
    height: 170,
    borderRadius: 85,
    borderWidth: 1,
    borderColor: colors.accent,
    right: -56,
    top: -84,
    opacity: 0.2,
  },
  searchBox: {
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    marginBottom: 28,
  },
  searchIcon: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    color: colors.ink,
    fontFamily: INPUT_FONT_FAMILY,
    fontSize: 14,
    paddingVertical: 0,
  },
  clearSearch: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  sectionTitle: {
    color: colors.ink,
    fontSize: 19,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sectionSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  addButton: {
    minHeight: 40,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 13,
    backgroundColor: colors.primary,
  },
  addButtonPlus: {
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 5,
  },
  addButtonText: {
    color: colors.surface,
    fontSize: 12,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.8,
  },
  emptyState: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 18,
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 28,
    backgroundColor: colors.surface,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 9,
    elevation: 1,
  },
  emptyIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryTint,
    marginBottom: 14,
  },
  emptyTitle: {
    color: colors.ink,
    fontSize: 16,
    fontWeight: '700',
  },
  emptyCopy: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 7,
    maxWidth: 260,
  },
  emptyButton: {
    marginTop: 18,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 11,
    backgroundColor: colors.primaryTint,
  },
  emptyButtonText: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  loginList: {
    gap: 10,
  },
  loginCard: {
    padding: 15,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 9,
    elevation: 1,
  },
  loginTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  loginIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 10,
  },
  loginIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryTint,
    marginRight: 11,
  },
  loginIconText: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
  },
  loginText: {
    flex: 1,
  },
  loginTitle: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '700',
  },
  loginUsername: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 3,
  },
  entryDetailLine: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
  },
  entryDetailLabel: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: '600',
    marginRight: 4,
  },
  entryDetailValue: {
    flex: 1,
    color: colors.muted,
    fontSize: 11,
  },
  loginType: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  savedCredential: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  savedCredentialHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  savedCredentialLabel: {
    flex: 1,
    color: colors.ink,
    fontSize: 12,
    fontWeight: '600',
    marginRight: 10,
  },
  credentialKind: {
    color: colors.muted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  passwordRow: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 3,
  },
  passwordValue: {
    flex: 1,
    color: colors.ink,
    fontSize: 13,
    letterSpacing: 1,
    marginRight: 12,
  },
  revealButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  revealButtonText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  prototypeNote: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 24,
    paddingHorizontal: 12,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(10, 25, 47, 0.48)',
  },
  backdropPressable: {
    ...StyleSheet.absoluteFill,
  },
  modalCard: {
    maxHeight: '90%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
    paddingHorizontal: 22,
    paddingTop: 10,
    paddingBottom: 26,
    shadowColor: colors.navy,
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.1,
    shadowRadius: 18,
    elevation: 12,
  },
  modalHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    backgroundColor: '#CBD5E1',
    marginBottom: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
  },
  modalTitle: {
    color: colors.ink,
    fontSize: 21,
    fontWeight: '700',
  },
  modalSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 4,
  },
  modalClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  segmentedControl: {
    flexDirection: 'row',
    gap: 6,
    padding: 4,
    borderRadius: 12,
    backgroundColor: '#E8EEF7',
    marginBottom: 15,
  },
  segment: {
    flex: 1,
    minHeight: 38,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  selectedSegment: {
    backgroundColor: colors.surface,
  },
  segmentText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  selectedSegmentText: {
    color: colors.primary,
    fontWeight: '700',
  },
  credentialsFormHeader: {
    marginTop: 3,
    marginBottom: 12,
  },
  formSectionTitle: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '700',
  },
  formSectionHint: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 3,
  },
  additionalDetailsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
    marginBottom: 12,
  },
  additionalDetailsCopy: {
    flex: 1,
    marginRight: 8,
  },
  addDetailButton: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.primaryTint,
  },
  addDetailButtonText: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: '700',
  },
  detailFormCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 13,
    marginBottom: 12,
  },
  detailFormHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  detailFormTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  removeDetailButton: {
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  removeDetailText: {
    color: colors.danger,
    fontSize: 11,
    fontWeight: '600',
  },
  credentialFormCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 13,
    marginBottom: 10,
  },
  credentialFormHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  credentialFormTitle: {
    color: colors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
  removeCredentialButton: {
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  removeCredentialText: {
    color: colors.danger,
    fontSize: 11,
    fontWeight: '600',
  },
  addCredentialButton: {
    minHeight: 43,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#B6C7E0',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  addCredentialPlus: {
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 7,
  },
  addCredentialText: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  field: {
    marginBottom: 15,
  },
  fieldLabel: {
    color: colors.muted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 7,
  },
  fieldInput: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
    color: colors.ink,
    fontFamily: INPUT_FONT_FAMILY,
    fontSize: 14,
    paddingHorizontal: 13,
  },
  formActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 7,
  },
  cancelButton: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  cancelButtonText: {
    color: colors.ink,
    fontSize: 14,
    fontWeight: '600',
  },
  saveButton: {
    flex: 1.5,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  saveButtonText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: '700',
  },
});
