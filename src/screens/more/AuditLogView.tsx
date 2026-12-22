import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, RefreshControl } from 'react-native';
import { getMatchAuditEvents, type MatchAuditEvent, type MatchAuditSnapshot } from '@/db/database';
import { formatServerDateTime } from '@/utils/dates';
import { useTheme } from '@/theme/theme';
import { styles, moreThemeStyles } from './moreStyles';
import { MoreScreenSurface, MoreSubHeader } from './MoreShared';

// ---------------------------------------------------------------------------

const AUDIT_ACTION_LABELS: Record<MatchAuditEvent['action'], string> = {
  create: 'Recorded',
  edit: 'Edited',
  delete: 'Deleted',
};

function formatAuditDate(value: string) {
  return formatServerDateTime(value);
}

function auditSnapshotTitle(snapshot: MatchAuditSnapshot | null) {
  if (!snapshot) return 'Match removed';
  const extras = [
    snapshot.sessionName,
    snapshot.courtNumber != null ? `Court ${snapshot.courtNumber}` : null,
    snapshot.gameType === 'rating' ? 'Rating' : snapshot.gameType === 'development' ? 'Development' : snapshot.gameType === 'kotc' ? 'KoTC' : snapshot.gameType === 'intercourt' ? 'Intercourt' : snapshot.gameType,
    snapshot.isRanked ? 'Ranked' : 'Unranked',
  ].filter(Boolean);
  return `${snapshot.team1Score}-${snapshot.team2Score}${extras.length ? ` - ${extras.join(' - ')}` : ''}`;
}

function auditTeamLine(snapshot: MatchAuditSnapshot | null, team: 1 | 2) {
  if (!snapshot) return '';
  return snapshot.players
    .filter((p) => p.team === team)
    .map((p) => p.playerName)
    .join(', ');
}

export function AuditLogView({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const themed = moreThemeStyles(theme.colors);
  const [events, setEvents] = useState<MatchAuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadEvents = useCallback(async () => {
    try {
      const data = await getMatchAuditEvents(100);
      setEvents(data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    loadEvents().finally(() => setLoading(false));
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadEvents();
    setRefreshing(false);
  };

  if (loading) return <ActivityIndicator style={styles.centred} />;
  if (loadError) return (
    <MoreScreenSurface>
      <MoreSubHeader title="Match Audit" onBack={onBack} />
      <View style={styles.centredPad}>
        <Text style={[styles.errorText, { color: theme.colors.danger }]}>Could not load match audit.</Text>
        <TouchableOpacity onPress={() => { setLoadError(false); setLoading(true); loadEvents().finally(() => setLoading(false)); }} style={styles.retryBtn}>
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
      </View>
    </MoreScreenSurface>
  );

  return (
    <MoreScreenSurface>
      <MoreSubHeader title="Match Audit" onBack={onBack} />
      <ScrollView
        contentContainerStyle={[styles.listContent, themed.listContent]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
      >
        {events.length === 0 && (
          <Text style={[styles.empty, themed.emptyText]}>No match changes recorded yet.</Text>
        )}

        {events.map((event) => {
          const primary = event.after ?? event.before;
          const beforeScore = event.before ? `${event.before.team1Score}-${event.before.team2Score}` : null;
          const afterScore = event.after ? `${event.after.team1Score}-${event.after.team2Score}` : null;
          return (
            <View key={event.id} style={[styles.auditCard, themed.card]}>
              <View style={styles.auditHeader}>
                <View>
                  <Text style={[styles.matchDate, themed.mutedText]}>{formatAuditDate(event.createdAt)}</Text>
                  <Text style={[styles.auditActor, themed.menuItemTitle]}>{event.actorUsername}</Text>
                </View>
                <Text style={[
                  styles.auditActionBadge,
                  event.action === 'delete' && styles.auditActionDelete,
                  event.action === 'edit' && styles.auditActionEdit,
                ]}>
                  {AUDIT_ACTION_LABELS[event.action]}
                </Text>
              </View>

              <Text style={[styles.auditTitle, themed.menuItemTitle]}>
                {event.action === 'edit' && beforeScore && afterScore
                  ? `${beforeScore} -> ${afterScore}`
                  : auditSnapshotTitle(primary)}
              </Text>

              {primary && (
                <View style={styles.auditTeams}>
                  <Text style={[styles.auditTeamText, themed.menuItemSub]}>Team 1: {auditTeamLine(primary, 1)}</Text>
                  <Text style={[styles.auditTeamText, themed.menuItemSub]}>Team 2: {auditTeamLine(primary, 2)}</Text>
                </View>
              )}

              {event.action === 'edit' && event.before && event.after && (
                <Text style={[styles.auditMeta, themed.mutedText]}>
                  {auditSnapshotTitle(event.before)} changed to {auditSnapshotTitle(event.after)}
                </Text>
              )}
            </View>
          );
        })}
      </ScrollView>
    </MoreScreenSurface>
  );
}

// ---------------------------------------------------------------------------
// Data Health
