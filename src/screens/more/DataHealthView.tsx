import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { getDataHealthReport, type DataHealthReport, type DataHealthIssue } from '@/db/database';
import { formatServerDateTime } from '@/utils/dates';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

function formatHealthDate(value: string) {
  return formatServerDateTime(value);
}

function HealthIssueCard({ issue }: { issue: DataHealthIssue }) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const isError = issue.severity === 'error';
  return (
    <View style={[styles.healthIssueCard, themed.card, isError ? styles.healthIssueError : styles.healthIssueWarning]}>
      <View style={styles.healthIssueHeader}>
        <Text style={[styles.healthIssueBadge, isError ? styles.healthIssueBadgeError : styles.healthIssueBadgeWarning]}>
          {isError ? 'Error' : 'Warning'}
        </Text>
        {issue.entityType && (
          <Text style={[styles.healthIssueEntity, themed.mutedText]}>
            {issue.entityType}{issue.entityId != null ? ` #${issue.entityId}` : ''}
          </Text>
        )}
      </View>
      <Text style={[styles.healthIssueTitle, themed.menuItemTitle]}>{issue.title}</Text>
      <Text style={[styles.healthIssueDetail, themed.menuItemSub]}>{issue.detail}</Text>
    </View>
  );
}

export function DataHealthView({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [report, setReport] = useState<DataHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadReport = useCallback(async () => {
    try {
      const data = await getDataHealthReport();
      setReport(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    loadReport().finally(() => setLoading(false));
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadReport();
    setRefreshing(false);
  };

  if (loading) return <ActivityIndicator style={styles.centred} />;
  if (loadError || !report) return (
    <MoreScreenSurface>
      <MoreSubHeader title="Data Health" onBack={onBack} />
      <View style={styles.centredPad}>
        <Text style={[styles.errorText, { color: theme.colors.danger }]}>Could not run data health check.</Text>
        <TouchableOpacity onPress={() => { setLoadError(false); setLoading(true); loadReport().finally(() => setLoading(false)); }} style={styles.retryBtn}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    </MoreScreenSurface>
  );

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Data Health" onBack={onBack} />
      <ScrollView
        contentContainerStyle={[styles.listContent, themed.listContent]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
      >
        <View style={[styles.healthSummaryCard, themed.card, report.issueCount === 0 && styles.healthSummaryGood]}>
          <Text style={[styles.healthSummaryTitle, themed.menuItemTitle]}>
            {report.issueCount === 0 ? 'All clear' : `${report.issueCount} issue${report.issueCount !== 1 ? 's' : ''} found`}
          </Text>
          <Text style={[styles.healthSummarySub, themed.menuItemSub]}>
            {report.errorCount} error{report.errorCount !== 1 ? 's' : ''}, {report.warningCount} warning{report.warningCount !== 1 ? 's' : ''}
          </Text>
          <Text style={[styles.healthSummarySub, themed.menuItemSub]}>
            Checked {report.counts.players} players, {report.counts.matches} matches, {report.counts.sessions} sessions.
          </Text>
          <Text style={[styles.healthSummaryTime, themed.mutedText]}>
            Last run {formatHealthDate(report.checkedAt)}
          </Text>
        </View>

        {report.issueCount === 0 ? (
          <Text style={[styles.empty, themed.emptyText]}>No data problems detected.</Text>
        ) : (
          report.issues.map((issue, index) => (
            <HealthIssueCard key={`${issue.code}-${issue.entityType}-${issue.entityId}-${index}`} issue={issue} />
          ))
        )}
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// Export
