import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTournamentStore } from '@/store/tournamentStore';
import { useTheme } from '@/theme/theme';
import type { TournamentDetail, TournamentPlayerImportPreview, TournamentPlayerImportRegistrationAction } from '@/db/database';
import { DIVISION_TYPE_LABELS, formatDate } from './tournamentDetailShared';
import { styles, tournamentDetailThemeStyles } from './tournamentDetailStyles';

function actionLabel(action: TournamentPlayerImportRegistrationAction) {
  switch (action) {
    case 'propose': return 'Proposed';
    case 'unmatched_event': return 'Unmatched event';
    case 'ambiguous_event': return 'Ambiguous event';
    case 'ambiguous_player': return 'Ambiguous player';
    case 'duplicate_registration': return 'Duplicate registration';
    case 'already_registered': return 'Already registered';
    default: return 'Error';
  }
}

function previewLine(preview: TournamentPlayerImportPreview) {
  return [
    `${preview.playerCount} players`,
    `${preview.proposedRegistrationCount} proposed registrations`,
    `${preview.unmatchedEventCount} unmatched events`,
    `${preview.ambiguousEventCount} ambiguous events`,
    `${preview.duplicateRegistrationCount} duplicates`,
    `${preview.partnerResolutionCount} partner checks`,
  ].join(' - ');
}

function canApplyPreview(preview: TournamentPlayerImportPreview, createViewerAccounts: boolean) {
  if (preview.proposedRegistrationCount > 0) return true;
  return createViewerAccounts &&
    preview.registrationCount > 0 &&
    preview.unmatchedEventCount === 0 &&
    preview.ambiguousEventCount === 0 &&
    preview.ambiguousPlayerCount === 0 &&
    preview.missingNameCount === 0;
}

function attendeeCaptureScript() {
  return `(() => {
  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  const run = async () => {
    const pages = [];
    for (let page = 1; page <= 30; page += 1) {
      pages.push({
        page,
        url: location.href,
        text: document.body.innerText,
        html: document.body.innerHTML
      });
      const next = [...document.querySelectorAll('a,button')]
        .find(el => /^next/i.test((el.innerText || el.textContent || '').trim()));
      if (!next || next.disabled || String(next.className || '').includes('disabled')) break;
      next.click();
      await sleep(1800);
    }
    const blob = new Blob([JSON.stringify(pages, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'pickleballbrackets-attendees-pages.json';
    a.click();
  };
  run();
})();`;
}

export function TournamentPlayerImportPanel({
  tournament,
  canEdit,
  canCreateViewerAccounts,
}: {
  tournament: TournamentDetail;
  canEdit: boolean;
  canCreateViewerAccounts: boolean;
}) {
  const { theme } = useTheme();
  const themed = tournamentDetailThemeStyles(theme.colors);
  const previewPlayerImport = useTournamentStore((state) => state.previewPlayerImport);
  const applyPlayerImport = useTournamentStore((state) => state.applyPlayerImport);
  const applyAttendeePartnerImport = useTournamentStore((state) => state.applyAttendeePartnerImport);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<TournamentPlayerImportPreview | null>(null);
  const [applySummary, setApplySummary] = useState<string | null>(null);
  const [viewerLoginMessage, setViewerLoginMessage] = useState<string | null>(null);
  const [viewerAccountIssues, setViewerAccountIssues] = useState<{ playerName: string; reason: string }[]>([]);
  const [viewerLoginsCopied, setViewerLoginsCopied] = useState(false);
  const [createViewerAccounts, setCreateViewerAccounts] = useState(false);
  const [partnerSummary, setPartnerSummary] = useState<string | null>(null);
  const [attendeeUrl, setAttendeeUrl] = useState('');
  const [captureScriptCopied, setCaptureScriptCopied] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  const canPreview = useMemo(() => text.trim().length > 0 && !isWorking, [text, isWorking]);

  if (!canEdit) return null;

  const runPreview = async () => {
    if (!text.trim()) {
      setLocalError('Paste a player export before previewing.');
      return;
    }
    setIsWorking(true);
    setLocalError(null);
    const result = await previewPlayerImport(tournament.id, text);
    setIsWorking(false);
    setPreview(result);
    setApplySummary(null);
    setViewerLoginMessage(null);
    setViewerAccountIssues([]);
    setViewerLoginsCopied(false);
    setPartnerSummary(null);
  };

  const runApply = async () => {
    if (!text.trim()) {
      setLocalError('Paste a player export before applying.');
      return;
    }
    setIsWorking(true);
    setLocalError(null);
    const result = await applyPlayerImport(tournament.id, text, { createViewerAccounts });
    setIsWorking(false);
    if (!result) {
      setLocalError('Player import could not be applied. Check the preview for rows that need attention.');
      return;
    }
    setPreview(result);
    setApplySummary([
      `${result.applied.createdRegistrations} registrations created`,
      `${result.applied.createdPlayers} players created`,
      `${result.applied.needsPartnerResolution} need partners`,
      `${result.applied.skippedExisting} existing skipped`,
      `${result.applied.skippedDuplicate} duplicates skipped`,
      `${result.applied.createdViewerAccounts} viewer logins created`,
    ].join(' - '));
    setViewerLoginMessage(result.applied.viewerLoginMessage || null);
    setViewerAccountIssues(result.applied.viewerAccountIssues || []);
    setViewerLoginsCopied(false);
  };

  const runAttendeePartnerImport = async (jsonText: string) => {
    setIsWorking(true);
    setLocalError(null);
    const result = await applyAttendeePartnerImport(tournament.id, jsonText);
    setIsWorking(false);
    if (!result) {
      setLocalError('Attendees partner import could not be applied.');
      return;
    }
    setPartnerSummary([
      `${result.applied.pairedTeams} teams paired`,
      `${result.applied.mergedRegistrations} duplicate one-player teams merged`,
      `${result.applied.createdRegistrations} team registrations created`,
      `${result.applied.skippedExisting} already paired`,
    ].join(' - '));
  };

  const onPartnerFileSelected = (event: any) => {
    const file = event?.target?.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      if (!value.trim()) {
        setLocalError('Selected attendees partner file was empty.');
        return;
      }
      runAttendeePartnerImport(value);
    };
    reader.onerror = () => setLocalError('Could not read the selected attendees partner file.');
    reader.readAsText(file);
    event.target.value = '';
  };

  const openAttendeesUrl = () => {
    if (Platform.OS !== 'web' || !attendeeUrl.trim()) return;
    window.open(attendeeUrl.trim(), '_blank', 'noopener,noreferrer');
  };

  const copyCaptureScript = async () => {
    const script = attendeeCaptureScript();
    setCaptureScriptCopied(false);
    try {
      await navigator.clipboard.writeText(script);
      setCaptureScriptCopied(true);
    } catch {
      setLocalError('Could not copy the capture script. Select and copy it manually from the box.');
    }
  };

  const copyViewerLoginMessage = async () => {
    if (!viewerLoginMessage) return;
    setViewerLoginsCopied(false);
    try {
      await navigator.clipboard.writeText(viewerLoginMessage);
      setViewerLoginsCopied(true);
    } catch {
      setLocalError('Could not copy the login message. Select and copy it manually from the box.');
    }
  };

  return (
    <View style={[styles.panel, themed.panel]}>
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, themed.titleText]}>Player Import Preview</Text>
        {isWorking && <ActivityIndicator color={theme.colors.primary} />}
      </View>

      <TextInput
        style={[styles.input, styles.csvInput, themed.input]}
        value={text}
        onChangeText={(value) => {
          setText(value);
          setPreview(null);
          setApplySummary(null);
          setViewerLoginMessage(null);
          setViewerAccountIssues([]);
          setViewerLoginsCopied(false);
          setPartnerSummary(null);
        }}
        placeholder="Paste player export CSV or copied spreadsheet rows"
        placeholderTextColor={theme.colors.mutedSubtle}
        multiline
        editable={!isWorking}
      />

      {localError && <Text style={[styles.errorText, themed.errorText]}>{localError}</Text>}
      {applySummary && <Text style={[styles.warningText, themed.warningText]}>{applySummary}</Text>}
      {partnerSummary && <Text style={[styles.warningText, themed.warningText]}>{partnerSummary}</Text>}
      {viewerAccountIssues.map((issue, index) => (
        <Text key={`${issue.playerName}-${index}`} style={[styles.errorText, themed.errorText]}>
          {issue.playerName}: {issue.reason}
        </Text>
      ))}
      {viewerLoginMessage && (
        <View style={[styles.shareBox, themed.shareBox]}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.shareTitle, themed.titleText]}>Viewer Login Message</Text>
            {Platform.OS === 'web' && (
              <TouchableOpacity
                onPress={copyViewerLoginMessage}
                style={[styles.compactButton, themed.secondaryButton]}
              >
                <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>
                  {viewerLoginsCopied ? 'Copied' : 'Copy'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <TextInput
            style={[styles.input, styles.csvInput, themed.input]}
            value={viewerLoginMessage}
            onChangeText={() => undefined}
            multiline
            editable={false}
          />
        </View>
      )}

      <TouchableOpacity
        onPress={runPreview}
        disabled={!canPreview}
        style={[styles.secondaryFullButton, themed.secondaryButton, !canPreview && styles.disabled]}
      >
        <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Preview Player Import</Text>
      </TouchableOpacity>

      {canCreateViewerAccounts && (
        <TouchableOpacity
          onPress={() => setCreateViewerAccounts(value => !value)}
          disabled={isWorking}
          style={[styles.toggleRow, themed.toggleRow, createViewerAccounts && themed.toggleRowActive, isWorking && styles.disabled]}
        >
          <View style={[styles.toggleTrack, createViewerAccounts && styles.toggleTrackOn]}>
            <View style={[styles.toggleThumb, createViewerAccounts && styles.toggleThumbOn]} />
          </View>
          <View style={styles.rowMain}>
            <Text style={[styles.toggleTitle, themed.titleText]}>Create viewer logins</Text>
            <Text style={[styles.metaText, themed.mutedText]}>
              Adds linked viewer accounts for imported players and returns a copyable username/password message.
            </Text>
          </View>
        </TouchableOpacity>
      )}

      {Platform.OS === 'web' && (
        <View style={styles.optionGroup}>
          <Text style={[styles.optionLabel, themed.mutedText]}>Attendees partner capture</Text>
          <TextInput
            style={[styles.input, themed.input]}
            value={attendeeUrl}
            onChangeText={setAttendeeUrl}
            placeholder="Paste PickleballBrackets Attendees page URL"
            placeholderTextColor={theme.colors.mutedSubtle}
            editable={!isWorking}
          />
          <View style={styles.buttonRow}>
            <TouchableOpacity
              onPress={openAttendeesUrl}
              disabled={!attendeeUrl.trim() || isWorking}
              style={[styles.cancelButton, themed.secondaryButton, (!attendeeUrl.trim() || isWorking) && styles.disabled]}
            >
              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>Open Attendees Page</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={copyCaptureScript}
              disabled={isWorking}
              style={[styles.cancelButton, themed.secondaryButton, isWorking && styles.disabled]}
            >
              <Text style={[styles.secondaryButtonText, themed.secondaryButtonText]}>
                {captureScriptCopied ? 'Script Copied' : 'Copy Capture Script'}
              </Text>
            </TouchableOpacity>
          </View>
          <TextInput
            style={[styles.input, styles.csvInput, themed.input]}
            value={attendeeCaptureScript()}
            onChangeText={() => undefined}
            multiline
            editable={false}
          />
          {React.createElement('input', {
            type: 'file',
            accept: '.json,application/json',
            disabled: isWorking,
            onChange: onPartnerFileSelected,
            style: {
              border: `1px solid ${theme.colors.border}`,
              borderRadius: 8,
              padding: 10,
              color: theme.colors.text,
              backgroundColor: theme.colors.input,
            },
          })}
          <Text style={[styles.metaText, themed.mutedText]}>
            Use the JSON captured from the PickleballBrackets attendees page to pair doubles/mixed partners.
          </Text>
        </View>
      )}

      {preview && (
        <View style={[styles.shareBox, themed.shareBox]}>
          <Text style={[styles.shareTitle, themed.titleText]}>{preview.rowCount} rows read</Text>
          <Text style={[styles.metaText, themed.mutedText]}>{previewLine(preview)}</Text>
          <Text style={[styles.metaText, themed.mutedText]}>
            {preview.matchedPlayerCount} matched players - {preview.newPlayerCount} new players - {preview.privateFieldCount} private fields detected
          </Text>
          {preview.warnings.map((warning) => (
            <Text key={warning} style={[styles.warningText, themed.warningText]}>{warning}</Text>
          ))}

          {canApplyPreview(preview, createViewerAccounts) && (
            <TouchableOpacity
              onPress={runApply}
              disabled={isWorking}
              style={[styles.primaryButton, themed.primaryButton, isWorking && styles.disabled]}
            >
              {isWorking ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Apply Player Import</Text>}
            </TouchableOpacity>
          )}

          {preview.registrations.slice(0, 12).map((registration) => (
            <View key={`${registration.rowNumber}-${registration.eventColumn}-${registration.eventName}`} style={[styles.importRow, themed.divisionCard]}>
              <Text style={[styles.registrationName, themed.titleText]}>
                Row {registration.rowNumber}: {actionLabel(registration.action)} - {registration.playerName}
              </Text>
              <Text style={[styles.metaText, themed.mutedText]}>
                {registration.matchedDivisionName || registration.eventName}
                {registration.matchedDivisionType ? ` - ${DIVISION_TYPE_LABELS[registration.matchedDivisionType]}` : ''}
                {registration.matchedDivisionId ? ` - Division #${registration.matchedDivisionId}` : ''}
              </Text>
              {!registration.matchedDivisionName && (
                <Text style={[styles.metaText, themed.mutedText]}>{registration.reason}</Text>
              )}
              <Text style={[styles.metaText, themed.mutedText]}>
                {registration.matchedPlayerId ? `Matched player #${registration.matchedPlayerId}` : registration.playerStatus.replace(/_/g, ' ')}
                {registration.ratingFieldCount > 0 ? ` - ${registration.ratingFieldCount} rating fields` : ''}
                {registration.privateFieldCount > 0 ? ` - ${registration.privateFieldCount} private fields` : ''}
              </Text>
              {registration.warnings.map((warning) => (
                <Text key={warning} style={[styles.warningText, themed.warningText]}>{warning}</Text>
              ))}
              {registration.action === 'ambiguous_event' && registration.candidateDivisions.length > 0 && (
                <View style={styles.optionGroup}>
                  <Text style={[styles.optionLabel, themed.mutedText]}>Candidate divisions</Text>
                  {registration.candidateDivisions.slice(0, 6).map((division) => (
                    <Text key={division.id} style={[styles.metaText, themed.mutedText]}>
                      #{division.id} {division.name} - {DIVISION_TYPE_LABELS[division.type]}
                      {division.startsAt ? ` - ${formatDate(division.startsAt, tournament.timezone)}` : ''}
                      {division.venue ? ` - ${division.venue}` : ''}
                      {` - ${division.registrationCount} registered`}
                    </Text>
                  ))}
                  {registration.candidateDivisions.length > 6 && (
                    <Text style={[styles.metaText, themed.mutedText]}>
                      {registration.candidateDivisions.length - 6} more candidate divisions hidden.
                    </Text>
                  )}
                </View>
              )}
            </View>
          ))}
          {preview.registrations.length > 12 && (
            <Text style={[styles.metaText, themed.mutedText]}>{preview.registrations.length - 12} more proposed registration rows hidden in preview.</Text>
          )}
        </View>
      )}
    </View>
  );
}
