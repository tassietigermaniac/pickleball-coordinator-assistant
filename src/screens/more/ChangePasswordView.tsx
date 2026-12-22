import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator } from 'react-native';
import { useAppStore } from '@/store/useAppStore';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

export function ChangePasswordView({ onBack }: { onBack: () => void }) {
  const { changePassword, updateEmail, resendEmailVerification, emailMyStats, refreshAuthUser, authUser } = useAppStore();
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState(authUser?.email ?? '');
  const [emailSaving, setEmailSaving] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  const [statsSending, setStatsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    setEmail(authUser?.email ?? '');
  }, [authUser?.email]);

  useEffect(() => {
    refreshAuthUser().catch(() => {});
  }, []);

  const handleSave = async () => {
    if (!current || !next) { setError('Both fields are required.'); return; }
    setError(null); setSuccess(null); setLoading(true);
    try {
      await changePassword(current, next);
      setSuccess('Password changed successfully.'); setCurrent(''); setNext('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password.');
    } finally { setLoading(false); }
  };

  const handleEmailSave = async () => {
    setError(null); setSuccess(null); setEmailSaving(true);
    try {
      const trimmed = email.trim();
      await updateEmail(trimmed ? trimmed : null);
      setSuccess(trimmed
        ? 'Email saved. Check your inbox for a verification link before using password reset.'
        : 'Email address removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update email.');
    } finally { setEmailSaving(false); }
  };

  const handleResendVerification = async () => {
    setError(null); setSuccess(null); setEmailSending(true);
    try {
      await resendEmailVerification();
      await refreshAuthUser();
      setSuccess('Verification email sent. Check your inbox.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification email.');
    } finally { setEmailSending(false); }
  };

  const handleEmailStats = async () => {
    setError(null); setSuccess(null); setStatsSending(true);
    try {
      await refreshAuthUser();
      await emailMyStats();
      await refreshAuthUser();
      setSuccess('Your stats and games played were emailed to you.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to email stats.');
    } finally { setStatsSending(false); }
  };

  const emailVerified = Boolean(authUser?.email && authUser.emailVerifiedAt);

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Account & Security" onBack={onBack} />
      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]} keyboardShouldPersistTaps="handled">
        {error && <View style={styles.userErrorBox}><Text style={styles.userErrorText}>{error}</Text></View>}
        {success && <View style={styles.userSuccessBox}><Text style={styles.userSuccessText}>{success}</Text></View>}
        <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Email Address</Text>
        <Text style={[styles.menuItemSub, { marginBottom: 10 }]}>
          A verified email enables password resets and lets you email yourself your own stats.
        </Text>
        <TextInput
          style={[styles.userInput, themed.input]}
          placeholder="you@example.com"
          placeholderTextColor={theme.colors.mutedSubtle}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
        />
        <TouchableOpacity style={[styles.userAddBtn, emailSaving && { opacity: 0.6 }]} onPress={handleEmailSave} disabled={emailSaving}>
          {emailSaving ? <ActivityIndicator color="#fff" /> : <Text style={styles.userAddBtnText}>Save Email</Text>}
        </TouchableOpacity>
        {authUser?.email ? (
          <View style={[styles.accountStatusCard, themed.card]}>
            <Text style={[styles.menuItemSub, emailVerified ? styles.accountStatusGood : styles.accountStatusWarn]}>
              {emailVerified ? 'Email verified.' : 'Email not verified yet.'}
            </Text>
            {!emailVerified && (
              <TouchableOpacity style={[styles.accountSecondaryBtn, emailSending && { opacity: 0.6 }]} onPress={handleResendVerification} disabled={emailSending}>
                <Text style={styles.accountSecondaryBtnText}>{emailSending ? 'Sending...' : 'Resend verification email'}</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 20 }]}>Personal Stats Email</Text>
        <Text style={[styles.menuItemSub, { marginBottom: 10 }]}>
          Sends only games involving your linked player profile.
        </Text>
        <TouchableOpacity
          style={[styles.userAddBtn, statsSending && { opacity: 0.6 }]}
          onPress={handleEmailStats}
          disabled={statsSending}
        >
          {statsSending ? <ActivityIndicator color="#fff" /> : <Text style={styles.userAddBtnText}>Email My Stats & Games</Text>}
        </TouchableOpacity>
        {!authUser?.linkedPlayerId && (
          <Text style={[styles.menuItemSub, { marginBottom: 12 }]}>
            Your account needs to be linked to a player before stats emails are available.
          </Text>
        )}
        {authUser?.email && !emailVerified && (
          <Text style={[styles.menuItemSub, { marginBottom: 12 }]}>
            Verify your email before sending stats.
          </Text>
        )}

        <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 20 }]}>Password</Text>
        <TextInput style={[styles.userInput, themed.input]} placeholder="Current password" placeholderTextColor={theme.colors.mutedSubtle} value={current} onChangeText={setCurrent} secureTextEntry />
        <TextInput style={[styles.userInput, themed.input]} placeholder="New password (min 6 chars)" placeholderTextColor={theme.colors.mutedSubtle} value={next} onChangeText={setNext} secureTextEntry />
        <TouchableOpacity style={[styles.userAddBtn, loading && { opacity: 0.6 }]} onPress={handleSave} disabled={loading}>
          {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.userAddBtnText}>Save Password</Text>}
        </TouchableOpacity>
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// Clubs
