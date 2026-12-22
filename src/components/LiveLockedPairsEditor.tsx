import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { updateRoundLockedPairs, type RoundBoardRound } from '@/db/database';
import { useTheme } from '@/theme/theme';
import { trackLockedPairSave } from '@/utils/lockedPairSaves';

type Pair = [number, number];
type DraftPair = [number | null, number | null];

export function LiveLockedPairsEditor({ round, onSaved, onPendingSave }: { round: RoundBoardRound; onSaved: () => Promise<void>; onPendingSave?: (pending: Promise<void>) => void }) {
  const { theme: { colors } } = useTheme();
  const [draft, setDraft] = useState<{ roundId: number; expected: Pair[]; pairs: DraftPair[] } | null>(null);
  const [picker, setPicker] = useState<{ index: number; slot: 0 | 1 } | null>(null);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const savedPairsKey = JSON.stringify(round.fixedPairIds ?? []);
  useEffect(() => {
    // Refresh a clean editor when the other screen changes the saved pairs.
    // Preserve unfinished picks and failed saves for explicit review.
    if (saving || error || picker) return;
    setDraft(current => current
      && JSON.stringify(current.pairs) === JSON.stringify(current.expected)
      ? { roundId: round.id, expected: JSON.parse(savedPairsKey), pairs: JSON.parse(savedPairsKey) }
      : current);
  }, [round.id, savedPairsKey, saving, error, picker]);
  const trackSave = (pending: Promise<void>) => {
    trackLockedPairSave(round.sessionId, pending);
    onPendingSave?.(pending);
  };
  const byId = new Map([...round.courts.flatMap(court => [...court.team1, ...court.team2]), ...round.sittingOut].map(player => [player.id, player]));
  const players = [...byId.values()].filter(player => round.generationPlayerIds?.includes(player.id)).sort((a, b) => a.name.localeCompare(b.name));
  const name = (id: number | null) => id == null ? 'Choose player' : byId.get(id)?.name ?? 'Unavailable player';
  const staleRound = draft !== null && draft.roundId !== round.id;
  const usedIds = new Set(draft?.pairs.flat().filter(id => id !== null));
  const candidates = query.trim() ? players.filter(player => !usedIds.has(player.id) && player.name.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const incomplete = draft?.pairs.some(pair => pair.some(id => id === null)) ?? false;
  const button = [styles.button, { borderColor: colors.border, backgroundColor: colors.surfaceAlt }];
  const text = { color: colors.text };
  const startEditing = () => {
    setDraft({ roundId: round.id, expected: (round.fixedPairIds ?? []).map(pair => [...pair] as Pair), pairs: (round.fixedPairIds ?? []).map(pair => [...pair] as Pair) });
    setPicker(null);
    setQuery('');
    setError('');
    setNotice('');
    // Opening a different screen must not clear an in-flight or failed save.
    if (error || staleRound) trackSave(Promise.resolve());
  };
  const save = async (nextDraft: NonNullable<typeof draft>) => {
    if (saving || nextDraft.roundId !== round.id) return;
    // An unfinished new row is only a picker draft. Complete pairs are saved immediately.
    const pairs = nextDraft.pairs.filter((pair): pair is Pair => pair[0] !== null && pair[1] !== null);
    const key = (values: Pair[]) => JSON.stringify(values.map(pair => [...pair].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    if (key(pairs) === key(nextDraft.expected) && !error) return;
    setSaving(true);
    setError('');
    setNotice('');
    const pending = updateRoundLockedPairs(nextDraft.roundId, pairs, nextDraft.expected);
    trackSave(pending);
    try {
      await pending;
      setDraft(current => current?.roundId === nextDraft.roundId ? { ...current, expected: pairs } : current);
      setNotice('Locked pairs saved for the next automatically generated round.');
      await onSaved();
    } catch (err) {
      setError(`Not saved: ${err instanceof Error ? err.message : 'Could not save pairs. Your changes have not been confirmed.'}`);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };
  const changePairs = (pairs: DraftPair[]) => {
    if (!draft || saving || staleRound) return;
    const nextDraft = { ...draft, pairs };
    setDraft(nextDraft);
    setPicker(null);
    void save(nextDraft);
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.title, { color: colors.textStrong }]}>Next-round locked pairs</Text>
      <Text style={{ color: colors.muted }}>Complete pairs and removals save automatically. No Save or Regenerate is needed. Published games and scores stay as they are.</Text>
      {!round.autoGenerateNext && <Text style={{ color: colors.warning }}>Auto-generation is off. Enable it before the final score to use these pairs for the next round.</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite" style={{ color: colors.primary }}>{notice}</Text>}
      {saving && <Text accessibilityLiveRegion="polite" style={{ color: colors.primary }}>Saving locked pairs…</Text>}
      {!draft ? <>
        <Text style={text}>{round.fixedPairIds?.length ? `${round.fixedPairIds.length} locked pair${round.fixedPairIds.length === 1 ? '' : 's'} saved` : 'No locked pairs saved'}</Text>
        <TouchableOpacity accessibilityRole="button" onPress={startEditing} style={button}>
          <Text style={text}>Edit next-round locked pairs</Text>
        </TouchableOpacity>
      </> : <>
        {staleRound && <Text accessibilityRole="alert" style={{ color: colors.danger }}>The round advanced while you were editing. Reload current pairs before making more changes.</Text>}
        <ScrollView style={styles.pairs} nestedScrollEnabled>
          {draft.pairs.map((pair, index) => <View key={index} style={[styles.pair, { borderColor: colors.border }]}>
            <Text style={text}>Pair {index + 1}</Text>
            {([0, 1] as const).map(slot => <TouchableOpacity key={slot} accessibilityRole="button" accessibilityLabel={`Pair ${index + 1} player ${slot + 1}: ${name(pair[slot])}`} disabled={saving || staleRound} onPress={() => { setPicker({ index, slot }); setQuery(''); }} style={button}>
              <Text style={text}>{name(pair[slot])}</Text>
            </TouchableOpacity>)}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove pair ${index + 1}`} disabled={saving || staleRound} onPress={() => changePairs(draft.pairs.filter((_, i) => i !== index))} style={button}>
              <Text style={{ color: colors.danger }}>Remove pair</Text>
            </TouchableOpacity>
          </View>)}
        </ScrollView>
        {picker && !staleRound && <View style={styles.pair}>
          <Text style={text}>Choose player {picker.slot + 1} for pair {picker.index + 1}</Text>
          <TextInput accessibilityLabel="Search live players" placeholder="Search live players" placeholderTextColor={colors.muted} value={query} onChangeText={setQuery} editable={!saving} style={[styles.input, text, { backgroundColor: colors.input, borderColor: colors.border }]} />
          {!query.trim() && <Text style={{ color: colors.muted }}>Type a name to find a player.</Text>}
          {!!query.trim() && candidates.length === 0 && <Text style={{ color: colors.muted }}>No available players match. Remove their existing pair first if they are already locked.</Text>}
          {candidates.slice(0, 10).map(player => <TouchableOpacity key={player.id} accessibilityRole="button" accessibilityLabel={`Select ${player.name}`} disabled={saving} style={button} onPress={() => {
            changePairs(draft.pairs.map((pair, index) => index === picker.index ? (picker.slot === 0 ? [player.id, pair[1]] : [pair[0], player.id]) : pair));
          }}><Text style={text}>{player.name}</Text></TouchableOpacity>)}
          {candidates.length > 10 && <Text style={{ color: colors.muted }}>Showing 10 of {candidates.length} matches. Refine your search.</Text>}
        </View>}
        <TouchableOpacity accessibilityRole="button" disabled={saving || staleRound || draft.pairs.length >= Math.floor(players.length / 2)} style={button} onPress={() => { setDraft({ ...draft, pairs: [...draft.pairs, [null, null]] }); setPicker({ index: draft.pairs.length, slot: 0 }); setQuery(''); }}>
          <Text style={text}>Add next-round pair</Text>
        </TouchableOpacity>
        {incomplete && <Text style={{ color: colors.warning }}>Choose both players to activate the new pair. Incomplete pairs are not saved.</Text>}
        {!!error && <Text accessibilityRole="alert" style={{ color: colors.danger }}>{error}</Text>}
        {(staleRound || !!error) && <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={startEditing} style={button}><Text style={text}>Reload current pairs</Text></TouchableOpacity>}
        {!!error && <TouchableOpacity accessibilityRole="button" disabled={saving || staleRound} onPress={() => void save(draft)} style={[button, (saving || staleRound) && styles.disabled]}><Text style={text}>Retry saving pairs</Text></TouchableOpacity>}
        <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={() => { setDraft(null); setPicker(null); setError(''); if (error) trackSave(Promise.resolve()); }} style={button}><Text style={text}>{error ? 'Discard unsaved changes' : 'Done editing pairs'}</Text></TouchableOpacity>
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 14, marginVertical: 12, gap: 10 },
  title: { fontSize: 17, fontWeight: '800' },
  button: { borderWidth: 1, borderRadius: 8, padding: 12, minHeight: 44 },
  pair: { gap: 8, paddingVertical: 10, borderBottomWidth: 1 },
  pairs: { maxHeight: 260 },
  input: { borderWidth: 1, borderRadius: 8, padding: 12, minHeight: 44 },
  disabled: { opacity: 0.45 },
});
