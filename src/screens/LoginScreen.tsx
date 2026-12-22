import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { componentChrome, isV2Colors, useTheme, type ThemeColors } from '@/theme/theme';

export function LoginScreen() {
  const { login, requestPasswordReset, resetPassword, requestAccess } = useAppStore();
  const { theme } = useTheme();
  const colors = theme.colors;
  const themed = loginThemeStyles(colors);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
  const [accessName, setAccessName] = useState('');
  const [accessEmail, setAccessEmail] = useState('');
  const [accessClub, setAccessClub] = useState('');
  const [accessRole, setAccessRole] = useState('');
  const [accessMessage, setAccessMessage] = useState('');
  const [mode, setMode] = useState<'login' | 'forgot' | 'reset' | 'request'>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('resetToken');
    if (token) {
      setResetToken(token);
      setMode('reset');
      setError(null);
      setSuccess(null);
    }
  }, []);

  const handleLogin = async () => {
    if (!username.trim() || !password) {
      setError('Please enter your username and password.');
      return;
    }
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async () => {
    if (!resetIdentifier.trim()) {
      setError('Enter your username or verified email address.');
      return;
    }
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      await requestPasswordReset(resetIdentifier.trim());
      setSuccess('If that account has a verified email, a reset link has been sent.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request a reset link.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    if (!resetToken) {
      setError('Reset token is missing.');
      return;
    }
    if (resetPasswordValue.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (resetPasswordValue !== resetPasswordConfirm) {
      setError('The new passwords do not match.');
      return;
    }
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      await resetPassword(resetToken, resetPasswordValue);
      setSuccess('Password reset. You can now sign in.');
      setMode('login');
      setPassword('');
      setResetPasswordValue('');
      setResetPasswordConfirm('');
      setResetToken(null);
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password.');
    } finally {
      setLoading(false);
    }
  };

  const handleAccessRequest = async () => {
    if (!accessName.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(accessEmail.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    setError(null);
    setSuccess(null);
    setLoading(true);
    try {
      await requestAccess({
        name: accessName.trim(),
        email: accessEmail.trim(),
        club: accessClub.trim() || undefined,
        role: accessRole.trim() || undefined,
        message: accessMessage.trim() || undefined,
      });
      setAccessName('');
      setAccessEmail('');
      setAccessClub('');
      setAccessRole('');
      setAccessMessage('');
      setSuccess('Request sent. A coordinator will review it and follow up if access is approved.');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the access request.');
    } finally {
      setLoading(false);
    }
  };

  const returnToLogin = () => {
    setMode('login');
    setError(null);
    setSuccess(null);
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, themed.container]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.hero, themed.hero]}>
          <View style={[styles.brandMark, themed.brandMark]}>
            <Text style={[styles.brandMarkText, themed.brandMarkText]}>PB</Text>
          </View>
          <Text style={[styles.heroEyebrow, themed.heroEyebrow]}>Court Control</Text>
          <Text style={styles.heroTitle}>Pickleball Manager</Text>
          <Text style={[styles.heroBody, themed.heroBody]}>
            Sessions, matchups, and live scoring for coordinators running the day.
          </Text>
        </View>

        <View style={styles.sheet}>
          <View style={[styles.card, themed.card]}>
            <Text style={[styles.title, themed.title]}>
              {mode === 'login'
                ? 'Sign in to continue'
                : mode === 'forgot'
                  ? 'Reset your password'
                  : mode === 'request'
                    ? 'Request access'
                    : 'Choose a new password'}
            </Text>
            <Text style={[styles.subtitle, themed.subtitle]}>
              {mode === 'login'
                ? 'Keep today\'s games moving from one place.'
                : mode === 'forgot'
                  ? 'Enter your username or verified email and we\'ll send a reset link.'
                  : mode === 'request'
                    ? 'Tell us who you are. A coordinator will review the request before creating an account.'
                    : 'Choose a new password, then head back to sign in.'}
            </Text>

            {error && (
              <View style={[styles.errorBox, themed.errorBox]}>
                <Text style={[styles.errorText, themed.errorText]}>{error}</Text>
              </View>
            )}
            {success && (
              <View style={[styles.successBox, themed.successBox]}>
                <Text style={[styles.successText, themed.successText]}>{success}</Text>
              </View>
            )}

          {mode === 'login' && (
            <>
              <TextInput
                style={[styles.input, themed.input]}
                placeholder="Username"
                placeholderTextColor={colors.mutedSubtle}
                value={username}
                onChangeText={setUsername}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                editable={!loading}
              />
              <TextInput
                style={[styles.input, themed.input]}
                placeholder="Password"
                placeholderTextColor={colors.mutedSubtle}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                returnKeyType="go"
                onSubmitEditing={handleLogin}
                editable={!loading}
              />

              <TouchableOpacity
                style={[styles.button, themed.button, loading && styles.buttonDisabled]}
                onPress={handleLogin}
                disabled={loading}
              >
                {loading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.buttonText}>Sign In</Text>
                }
              </TouchableOpacity>
              <TouchableOpacity onPress={() => { setMode('forgot'); setError(null); setSuccess(null); }} disabled={loading}>
                <Text style={[styles.linkText, themed.linkText]}>Forgot password?</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => { setMode('request'); setError(null); setSuccess(null); }} disabled={loading}>
                <Text style={[styles.secondaryLinkText, themed.linkText]}>Request access</Text>
              </TouchableOpacity>
            </>
          )}

          {mode === 'forgot' && (
            <>
              <TextInput
                style={[styles.input, themed.input]}
                placeholder="Username or verified email"
                placeholderTextColor={colors.mutedSubtle}
                value={resetIdentifier}
                onChangeText={setResetIdentifier}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="send"
                onSubmitEditing={handleForgot}
                editable={!loading}
              />
              <TouchableOpacity
                style={[styles.button, themed.button, loading && styles.buttonDisabled]}
                onPress={handleForgot}
                disabled={loading}
              >
                {loading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.buttonText}>Send Reset Link</Text>
                }
              </TouchableOpacity>
              <TouchableOpacity onPress={returnToLogin} disabled={loading}>
                <Text style={[styles.linkText, themed.linkText]}>Back to sign in</Text>
              </TouchableOpacity>
            </>
          )}

          {mode === 'reset' && (
            <>
              <TextInput
                style={[styles.input, themed.input]}
                placeholder="New password"
                placeholderTextColor={colors.mutedSubtle}
                value={resetPasswordValue}
                onChangeText={setResetPasswordValue}
                secureTextEntry
                editable={!loading}
              />
              <TextInput
                style={[styles.input, themed.input]}
                placeholder="Confirm new password"
                placeholderTextColor={colors.mutedSubtle}
                value={resetPasswordConfirm}
                onChangeText={setResetPasswordConfirm}
                secureTextEntry
                returnKeyType="go"
                onSubmitEditing={handleReset}
                editable={!loading}
              />
              <TouchableOpacity
                style={[styles.button, themed.button, loading && styles.buttonDisabled]}
                onPress={handleReset}
                disabled={loading}
              >
                {loading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={styles.buttonText}>Reset Password</Text>
                }
              </TouchableOpacity>
              <TouchableOpacity onPress={returnToLogin} disabled={loading}>
                <Text style={[styles.linkText, themed.linkText]}>Back to sign in</Text>
              </TouchableOpacity>
            </>
          )}

            {mode === 'request' && (
              <>
                <TextInput
                  style={[styles.input, themed.input]}
                  placeholder="Your name"
                  placeholderTextColor={colors.mutedSubtle}
                  value={accessName}
                  onChangeText={setAccessName}
                  editable={!loading}
                  maxLength={120}
                />
                <TextInput
                  style={[styles.input, themed.input]}
                  placeholder="Email address"
                  placeholderTextColor={colors.mutedSubtle}
                  value={accessEmail}
                  onChangeText={setAccessEmail}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  editable={!loading}
                  maxLength={254}
                />
                <TextInput
                  style={[styles.input, themed.input]}
                  placeholder="Club or group"
                  placeholderTextColor={colors.mutedSubtle}
                  value={accessClub}
                  onChangeText={setAccessClub}
                  editable={!loading}
                  maxLength={120}
                />
                <TextInput
                  style={[styles.input, themed.input]}
                  placeholder="Requested role or use"
                  placeholderTextColor={colors.mutedSubtle}
                  value={accessRole}
                  onChangeText={setAccessRole}
                  editable={!loading}
                  maxLength={80}
                />
                <TextInput
                  style={[styles.input, styles.messageInput, themed.input]}
                  placeholder="Anything else I should know?"
                  placeholderTextColor={colors.mutedSubtle}
                  value={accessMessage}
                  onChangeText={(value) => setAccessMessage(value.slice(0, 1000))}
                  editable={!loading}
                  multiline
                  maxLength={1000}
                />
                <TouchableOpacity
                  style={[styles.button, themed.button, loading && styles.buttonDisabled]}
                  onPress={handleAccessRequest}
                  disabled={loading}
                >
                  {loading
                    ? <ActivityIndicator color="#fff" />
                    : <Text style={styles.buttonText}>Send Request</Text>
                  }
                </TouchableOpacity>
                <TouchableOpacity onPress={returnToLogin} disabled={loading}>
                  <Text style={[styles.linkText, themed.linkText]}>Back to sign in</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f0f4f0',
  },
  scrollContent: { flexGrow: 1 },
  hero: {
    paddingTop: 56,
    paddingHorizontal: 28,
    paddingBottom: 76,
  },
  brandMark: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  brandMarkText: {
    fontSize: 18,
    fontWeight: '900',
  },
  heroEyebrow: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  heroTitle: {
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '900',
    color: '#fff',
    marginBottom: 10,
  },
  heroBody: {
    fontSize: 15,
    lineHeight: 22,
    maxWidth: 360,
  },
  sheet: {
    marginTop: -30,
    paddingHorizontal: 18,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#fff',
    borderRadius: 26,
    padding: 28,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 20,
    elevation: 4,
  },
  title: { fontSize: 25, fontWeight: '800', color: '#1b5e20', marginBottom: 6 },
  subtitle: { fontSize: 14, color: '#888', marginBottom: 24, lineHeight: 21 },
  errorBox: {
    width: '100%',
    backgroundColor: '#ffebee',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  errorText: { color: '#c62828', fontSize: 14, textAlign: 'center' },
  successBox: {
    width: '100%',
    backgroundColor: '#e8f5e9',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  successText: { color: '#2e7d32', fontSize: 14, textAlign: 'center' },
  input: {
    width: '100%',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    marginBottom: 12,
    backgroundColor: '#fafafa',
  },
  button: {
    width: '100%',
    backgroundColor: '#2e7d32',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  linkText: { color: '#1565c0', fontWeight: '700', fontSize: 14, marginTop: 14 },
  secondaryLinkText: { color: '#1565c0', fontWeight: '700', fontSize: 14, marginTop: 10 },
  messageInput: { minHeight: 88, textAlignVertical: 'top' },
});

function loginThemeStyles(colors: ThemeColors) {
  const chrome = componentChrome(colors);
  const isV2 = isV2Colors(colors);
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    hero: { backgroundColor: colors.primary },
    brandMark: { backgroundColor: colors.accentSoft },
    brandMarkText: { color: colors.primaryStrong },
    heroEyebrow: { color: colors.accentSoft },
    heroBody: { color: '#f6fbf4' },
    card: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      shadowColor: colors.shadow,
      ...(isV2 ? chrome.card : { borderWidth: 1 }),
    },
    title: { color: colors.primaryStrong },
    subtitle: { color: colors.muted },
    errorBox: { backgroundColor: colors.dangerSoft },
    errorText: { color: colors.danger },
    successBox: { backgroundColor: colors.primarySoft },
    successText: { color: colors.primaryStrong },
    input: {
      backgroundColor: colors.input,
      borderColor: colors.border,
      color: colors.text,
      ...(isV2 ? chrome.input : {}),
    },
    button: { backgroundColor: colors.primary, ...(isV2 ? chrome.button : {}) },
    linkText: { color: colors.accent },
  });
}
