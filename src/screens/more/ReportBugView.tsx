import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator } from 'react-native';
import { submitBugReport, getBugReports, updateBugReportStatus, type BugReport, type BugReportArea, type BugReportStatus, type BugReportType } from '@/db/database';
import { formatServerDateTime } from '@/utils/dates';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

const BUG_AREAS: BugReportArea[] = ['General', 'Players', 'Matchup', 'Sessions', 'Record Result', 'Stats', 'More', 'Other'];
const STATUS_LABELS: Record<BugReportStatus, string> = { open: 'Open', acknowledged: 'Acknowledged', resolved: 'Resolved' };
const STATUS_NEXT: Record<BugReportStatus, BugReportStatus | null> = { open: 'acknowledged', acknowledged: 'resolved', resolved: null };
const TYPE_LABELS: Record<BugReportType, string> = { bug: 'Bug', feature: 'Feature' };

export function ReportBugView({ onBack, isAdmin }: { onBack: () => void; isAdmin: boolean }) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);

  // Submission form state
  const [area, setArea] = useState<BugReportArea>('General');
  const [areaDropdownOpen, setAreaDropdownOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // Admin list state
  const [reports, setReports] = useState<BugReport[]>([]);
  const [loadingReports, setLoadingReports] = useState(isAdmin);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    getBugReports()
      .then(setReports)
      .catch(() => {})
      .finally(() => setLoadingReports(false));
  }, [isAdmin]);

  const handleSubmit = async () => {
    if (!description.trim()) { setSubmitError('Please describe the bug before submitting.'); return; }
    if (submitting) return;
    setSubmitError(null);
    setSubmitting(true);
    try {
      await submitBugReport(area, description.trim());
      setSubmitted(true);
      setAreaDropdownOpen(false);
      setDescription('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (report: BugReport) => {
    const next = STATUS_NEXT[report.status];
    if (!next || updatingId === report.id) return;
    setUpdatingId(report.id);
    try {
      await updateBugReportStatus(report.id, next);
      setReports((prev) => prev.map((r) => r.id === report.id ? { ...r, status: next } : r));
    } catch {
      // silent — status badge stays as-is
    } finally {
      setUpdatingId(null);
    }
  };

  const formatDate = (iso: string) => formatServerDateTime(iso);

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Report a Bug" onBack={onBack} />

      <ScrollView contentContainerStyle={[styles.listContent, themed.listContent]} keyboardShouldPersistTaps="handled">
        {/* Submission form */}
        <Text style={[styles.exportSectionLabel, themed.sectionLabel]}>Submit a Bug Report</Text>
        <Text style={[styles.menuItemSub, themed.menuItemSub, { marginBottom: 10 }]}>
          Describe what went wrong and where. Your report will be reviewed before the next session.
        </Text>

        {submitted ? (
          <View style={styles.bugSuccessBox}>
            <Text style={styles.bugSuccessText}>✓ Report submitted — thank you!</Text>
            <TouchableOpacity onPress={() => setSubmitted(false)} style={styles.bugAnotherBtn}>
              <Text style={styles.bugAnotherBtnText}>Submit another</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={[styles.roleSelectorLabel, themed.menuItemSub]}>Area</Text>
            <View style={styles.bugAreaDropdownWrap}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Choose bug report area"
                onPress={() => setAreaDropdownOpen((open) => !open)}
                style={[styles.bugAreaDropdownTrigger, themed.dropdownTrigger]}
              >
                <Text style={[styles.bugAreaDropdownValue, themed.menuItemTitle]}>{area}</Text>
                <Text style={[styles.bugAreaDropdownChevron, themed.menuChevron]}>{areaDropdownOpen ? '^' : 'v'}</Text>
              </TouchableOpacity>

              {areaDropdownOpen && (
                <View style={[styles.bugAreaDropdownList, themed.dropdownList]}>
                  {BUG_AREAS.map((a) => (
                    <TouchableOpacity
                      key={a}
                      accessibilityRole="button"
                      accessibilityLabel={`Bug report area option ${a}`}
                      style={[styles.bugAreaDropdownOption, themed.dropdownOption, area === a && themed.selectedCard]}
                      onPress={() => {
                        setArea(a);
                        setAreaDropdownOpen(false);
                      }}
                    >
                      <Text style={[styles.bugAreaDropdownOptionText, themed.menuItemTitle, area === a && themed.primaryText]}>
                        {a}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            <TextInput
              style={[styles.userInput, themed.input, styles.bugDescInput]}
              value={description}
              onChangeText={setDescription}
              placeholder="What happened? Steps to reproduce, what you expected vs. what occurred…"
              placeholderTextColor={theme.colors.mutedSubtle}
              multiline
              maxLength={2000}
            />
            <Text style={[styles.menuItemSub, themed.menuItemSub, { textAlign: 'right', marginTop: -6, marginBottom: 10 }]}>
              {description.length}/2000
            </Text>

            {submitError && <Text style={styles.bugErrorText}>{submitError}</Text>}

            <TouchableOpacity
              style={[styles.userAddBtn, submitting && styles.btnDisabled]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting
                ? <ActivityIndicator color="#fff" />
                : <Text style={styles.userAddBtnText}>Submit Report</Text>}
            </TouchableOpacity>
          </>
        )}

        {/* Admin: list of all reports */}
        {isAdmin && (
          <>
            <Text style={[styles.exportSectionLabel, themed.sectionLabel, { marginTop: 24 }]}>All Reports</Text>
            {loadingReports && <ActivityIndicator style={{ marginTop: 12 }} />}
            {!loadingReports && reports.length === 0 && (
              <Text style={[styles.empty, themed.emptyText]}>No bug reports yet.</Text>
            )}
            {reports.map((r) => {
              const next = STATUS_NEXT[r.status];
              return (
                <View key={r.id} style={[styles.bugReportCard, themed.card]}>
                  <View style={styles.bugReportHeader}>
                    <Text style={styles.bugTypeBadge}>{TYPE_LABELS[r.type] ?? 'Bug'}</Text>
                    <Text style={[styles.bugReportMeta, themed.mutedText]}>
                      {r.username} · {r.area} · {formatDate(r.createdAt)}
                    </Text>
                    <TouchableOpacity
                      onPress={() => handleStatusChange(r)}
                      disabled={!next || updatingId === r.id}
                      style={[
                        styles.bugStatusBadge,
                        r.status === 'resolved' && styles.bugStatusResolved,
                        r.status === 'acknowledged' && styles.bugStatusAcknowledged,
                      ]}
                    >
                      <Text style={styles.bugStatusText}>
                        {updatingId === r.id ? '…' : STATUS_LABELS[r.status]}{next ? ' →' : ''}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={[styles.bugReportDesc, themed.menuItemTitle]}>{r.description}</Text>
                </View>
              );
            })}
          </>
        )}
      </ScrollView>
    </MoreScreenSurface>
  );
}
