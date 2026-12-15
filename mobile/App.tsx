import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  initialWindowMetrics,
} from 'react-native-safe-area-context';
import { StudyApp } from './src/StudyApp';
import { supabase, useSession } from './src/supabase';
import { Button, colors, ErrorMessage, fonts, Loading, ui, Wordmark } from './src/ui';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function App() {
  const [screen, setScreen] = useState<'welcome' | 'signup' | 'login'>('welcome');
  const [authEmail, setAuthEmail] = useState('');
  const session = useSession();
  const [fontsReady, fontError] = useFonts({
    [fonts.regular]: Inter_400Regular,
    [fonts.medium]: Inter_500Medium,
    [fonts.semibold]: Inter_600SemiBold,
    [fonts.bold]: Inter_700Bold,
  });

  useEffect(() => {
    if (screen === 'welcome' || session) return;

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setScreen('welcome');
      return true;
    });
    return () => subscription.remove();
  }, [screen, session]);

  let content;
  if (session === undefined || (!fontsReady && !fontError)) {
    content = <View style={styles.startup}><Loading message="Opening StudyMate…" /></View>;
  } else if (session) {
    content = <StudyApp key={session.user.id} userId={session.user.id} email={session.user.email ?? ''} onSignedOut={() => {
      setAuthEmail('');
      setScreen('welcome');
    }} />;
  } else if (screen !== 'welcome') {
    content = (
      <AuthScreen
        key={screen}
        signUp={screen === 'signup'}
        initialEmail={authEmail}
        onBack={() => setScreen('welcome')}
        onSwitch={email => {
          setAuthEmail(email);
          setScreen(screen === 'signup' ? 'login' : 'signup');
        }}
      />
    );
  } else {
    content = (
      <WelcomeScreen
        onCreateAccount={() => setScreen('signup')}
        onLogIn={() => setScreen('login')}
      />
    );
  }

  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <StatusBar style="dark" />
      <SafeAreaView style={styles.screen} edges={session ? ['top', 'left', 'right'] : undefined}>
        {content}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function WelcomeScreen({ onCreateAccount, onLogIn }: {
  onCreateAccount: () => void;
  onLogIn: () => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.scrollContent}>
      <View style={styles.content}>
        <Wordmark large />

        <View style={styles.tagline}>
          <Text style={styles.taglineText}>PLAN → PRACTICE → IMPROVE</Text>
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {'A study plan\nthat changes\nas you learn.'}
        </Text>
        <Text style={styles.description}>
          {'Less guesswork. More progress.\nPrepare for exams, one focused session at a time.'}
        </Text>

        <View style={styles.studyCard}>
          <Text style={styles.cardLabel}>YOUR NEXT SMALL STEP</Text>
          <Text style={styles.cardTitle}>Binary trees</Text>
          <Text style={styles.cardDetails}>45 min · Review + 5 practice questions</Text>
          <View style={styles.cardNote}>
            <Text style={styles.cardNoteText}>Adapts to your quiz results</Text>
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={onCreateAccount}
            style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>Create an account</Text>
          </Pressable>
          <Pressable accessibilityRole="link" onPress={onLogIn} style={styles.loginLink}>
            <Text style={styles.loginText}>Already have an account? Log in</Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}

function AuthScreen({ signUp, initialEmail, onBack, onSwitch }: {
  signUp: boolean;
  initialEmail: string;
  onBack: () => void;
  onSwitch: (email: string) => void;
}) {
  const emailInput = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const requestInProgress = useRef(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<'submit' | 'resend' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const busy = pending !== null;
  const address = email.trim();

  async function runAuth(
    action: 'submit' | 'resend',
    request: (client: NonNullable<typeof supabase>) => Promise<void>,
  ) {
    if (requestInProgress.current) return;
    if (!supabase) {
      setError('StudyMate needs its Supabase project URL and publishable key.');
      return;
    }
    requestInProgress.current = true;
    Keyboard.dismiss();
    setPending(action);
    setError('');
    setNotice('');
    try {
      await request(supabase);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not complete the request. Try again.');
    } finally {
      requestInProgress.current = false;
      setPending(null);
    }
  }

  async function submit() {
    if (requestInProgress.current) return;
    if (signUp && !name.trim()) {
      setError('Enter your full name.');
      return;
    }
    if (!emailPattern.test(address)) {
      setError('Enter a valid email address.');
      return;
    }
    if (signUp && (password.length < 8 || !/[a-z]/i.test(password) || !/\d/.test(password))) {
      setError('Use at least 8 characters, with a letter and a number.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }
    await runAuth('submit', async client => {
      const result = signUp
        ? await client.auth.signUp({
          email: address,
          password,
          options: { data: { name: name.trim() } },
        })
        : await client.auth.signInWithPassword({ email: address, password });
      setNeedsConfirmation(!signUp && result.error?.code === 'email_not_confirmed');
      if (result.error) throw result.error;
      if (signUp && !result.data.session) {
        setPassword('');
        setConfirmationSent(true);
      }
    });
  }

  function resendConfirmation() {
    if (!emailPattern.test(address)) {
      setError('Enter a valid email address.');
      return;
    }
    void runAuth('resend', async client => {
      const { error: resendError } = await client.auth.resend({ type: 'signup', email: address });
      if (resendError) throw resendError;
      setNotice('Check your inbox for the newest confirmation email.');
    });
  }

  const resendButton = (
    <Button onPress={resendConfirmation} disabled={busy} secondary>
      {pending === 'resend' ? 'Requesting link…' : 'Resend confirmation email'}
    </Button>
  );

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.scrollContent, styles.signUpScrollContent]}
    >
      <View style={styles.content}>
        <View style={styles.signUpHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to welcome"
            onPress={onBack}
            disabled={busy}
            style={styles.backButton}
          >
            <ChevronLeft size={22} color={colors.purple} accessible={false} />
          </Pressable>
          <Text style={styles.signUpBrand}>StudyMate</Text>
        </View>

        {confirmationSent ? (
          <>
            <Text accessibilityRole="header" style={styles.signUpTitle}>Check your email</Text>
            <Text style={styles.signUpDescription}>
              Follow the confirmation link sent to {address}, then log in.
            </Text>
            <View style={styles.signUpActions}>
              {error !== '' && <ErrorMessage message={error} />}
              {notice !== '' && <Text accessibilityLiveRegion="polite" style={ui.body}>{notice}</Text>}
              <Pressable accessibilityRole="button" disabled={busy} onPress={() => onSwitch(address)} style={styles.primaryButton}>
                <Text style={styles.primaryButtonText}>Go to log in</Text>
              </Pressable>
              {resendButton}
            </View>
          </>
        ) : (
          <>
            <Text accessibilityRole="header" style={styles.signUpTitle}>
              {signUp ? 'Make room for progress.' : 'Welcome back.'}
            </Text>
            <Text style={styles.signUpDescription}>
              {signUp ? 'A calmer exam season starts here.' : 'Your next small step is waiting.'}
            </Text>

            <View style={styles.form}>
              {signUp && (
                <View>
                  <Text style={styles.fieldLabel}>Full name</Text>
                  <TextInput
                    accessibilityLabel="Full name"
                    autoComplete="name"
                    autoCapitalize="words"
                    placeholder="Alex Morgan"
                    placeholderTextColor={colors.muted}
                    value={name}
                    onChangeText={setName}
                    editable={!busy}
                    returnKeyType="next"
                    submitBehavior="submit"
                    onSubmitEditing={() => emailInput.current?.focus()}
                    style={styles.field}
                  />
                </View>
              )}
              <View>
                <Text style={styles.fieldLabel}>University email</Text>
                <TextInput
                  ref={emailInput}
                  accessibilityLabel="University email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  placeholder="name@university.edu"
                  placeholderTextColor={colors.muted}
                  value={email}
                  onChangeText={value => {
                    setEmail(value);
                    setNeedsConfirmation(false);
                    setNotice('');
                    setError('');
                  }}
                  editable={!busy}
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => passwordInput.current?.focus()}
                  style={styles.field}
                />
              </View>
              <View>
                <Text style={styles.fieldLabel}>Password</Text>
                <View style={styles.passwordField}>
                  <TextInput
                    ref={passwordInput}
                    accessibilityLabel="Password"
                    accessibilityHint={signUp ? 'At least 8 characters, with a letter and a number.' : undefined}
                    autoComplete={signUp ? 'new-password' : 'current-password'}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showPassword}
                    value={password}
                    onChangeText={setPassword}
                    editable={!busy}
                    returnKeyType="done"
                    onSubmitEditing={() => void submit()}
                    style={[styles.field, !signUp && styles.passwordInput]}
                  />
                  {!signUp && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                      onPress={() => setShowPassword(value => !value)}
                      style={styles.passwordToggle}
                    >
                      {showPassword
                        ? <EyeOff size={20} color={colors.muted} accessible={false} />
                        : <Eye size={20} color={colors.muted} accessible={false} />}
                    </Pressable>
                  )}
                </View>
                {signUp && (
                  <Text style={styles.fieldHint}>At least 8 characters, with a letter and a number.</Text>
                )}
              </View>
            </View>

            {signUp && (
              <Text style={styles.signUpTerms}>
                By continuing, you agree to the Terms of Use and Privacy Policy.
              </Text>
            )}
            <View style={styles.signUpActions}>
              {error !== '' && <ErrorMessage message={error} />}
              {notice !== '' && <Text accessibilityLiveRegion="polite" style={ui.body}>{notice}</Text>}
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void submit()}
                style={[styles.primaryButton, busy && ui.dimmed]}
              >
                <Text style={styles.primaryButtonText}>
                  {pending === 'submit' ? (signUp ? 'Creating account…' : 'Logging in…') : (signUp ? 'Create account' : 'Log in')}
                </Text>
              </Pressable>
              {needsConfirmation && resendButton}
              <Pressable accessibilityRole="link" disabled={busy} onPress={() => onSwitch(address)} style={styles.loginLink}>
                <Text style={styles.loginText}>
                  {signUp ? 'Already have an account? Log in' : 'New to StudyMate? Create an account'}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  startup: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    alignItems: 'center',
    paddingHorizontal: 26,
    paddingTop: 36,
    paddingBottom: 28,
  },
  content: {
    width: '100%',
    maxWidth: 460,
  },
  tagline: {
    marginTop: 36,
    width: '80%',
    backgroundColor: colors.lavender,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  taglineText: {
    color: colors.purpleDark,
    fontSize: 12,
    fontFamily: fonts.medium,
  },
  title: {
    marginTop: 28,
    color: colors.ink,
    fontSize: 34,
    lineHeight: 46,
    fontFamily: fonts.semibold,
    letterSpacing: -0.5,
  },
  description: {
    marginTop: 16,
    color: colors.muted,
    fontSize: 17,
    lineHeight: 23,
    fontFamily: fonts.regular,
  },
  studyCard: {
    marginTop: 26,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    borderRadius: 20,
    backgroundColor: colors.lavender,
  },
  cardLabel: {
    color: colors.purpleDark,
    fontSize: 12,
    fontFamily: fonts.semibold,
  },
  cardTitle: {
    marginTop: 16,
    color: colors.ink,
    fontSize: 22,
    fontFamily: fonts.bold,
  },
  cardDetails: {
    marginTop: 5,
    color: colors.muted,
    fontSize: 14,
    lineHeight: 19,
    fontFamily: fonts.regular,
  },
  cardNote: {
    marginTop: 18,
    width: '85%',
    backgroundColor: colors.white,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  cardNoteText: {
    color: colors.purpleDark,
    fontSize: 13,
    fontFamily: fonts.medium,
  },
  actions: {
    marginTop: 44,
    gap: 10,
  },
  primaryButton: {
    minHeight: 52,
    justifyContent: 'center',
    backgroundColor: colors.purple,
    borderRadius: 11,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  primaryButtonText: {
    color: colors.white,
    fontSize: 19,
    fontFamily: fonts.bold,
  },
  pressed: {
    opacity: 0.85,
  },
  loginLink: {
    alignSelf: 'flex-start',
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 8,
  },
  loginText: {
    color: colors.purpleDark,
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  signUpScrollContent: {
    paddingTop: 12,
  },
  signUpHeader: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 48,
  },
  backButton: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 48,
    height: 48,
    justifyContent: 'center',
    paddingLeft: 12,
  },
  signUpBrand: {
    color: colors.ink,
    fontSize: 16,
    fontFamily: fonts.bold,
  },
  signUpTitle: {
    marginTop: 18,
    color: colors.ink,
    fontSize: 28,
    lineHeight: 35,
    fontFamily: fonts.semibold,
    letterSpacing: -0.3,
  },
  signUpDescription: {
    marginTop: 8,
    color: colors.muted,
    fontSize: 15,
    lineHeight: 21,
    fontFamily: fonts.regular,
  },
  form: {
    marginTop: 50,
    gap: 22,
  },
  passwordField: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    paddingRight: 54,
  },
  passwordToggle: {
    position: 'absolute',
    right: 5,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldLabel: {
    marginBottom: 8,
    color: colors.ink,
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  field: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: colors.ink,
    fontSize: 15,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: 12,
  },
  fieldHint: {
    marginTop: 8,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: fonts.regular,
  },
  signUpTerms: {
    marginTop: 28,
    maxWidth: 300,
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: fonts.regular,
  },
  signUpActions: {
    marginTop: 36,
    gap: 12,
  },
});
