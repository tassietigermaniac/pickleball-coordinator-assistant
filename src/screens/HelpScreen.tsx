import React, { useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useTheme, type ThemeColors } from '@/theme/theme';

type Section = {
  id: string;
  title: string;
  content: HelpItem[];
};

type HelpItem =
  | { type: 'p'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'step'; n: number; text: string }
  | { type: 'tip'; text: string }
  | { type: 'note'; text: string }
  | { type: 'bullet'; text: string };

const SECTIONS: Section[] = [
  {
    id: 'overview',
    title: '📋 Overview',
    content: [
      { type: 'p', text: 'Pickleball Manager helps you organise casual club sessions. It handles player rosters, generates fair matchups, records results, and tracks everyone\'s stats and ratings over time.' },
      { type: 'p', text: 'Everything lives on your own server — no accounts with third parties, no subscription fees.' },
      { type: 'h3', text: 'User Roles' },
      { type: 'bullet', text: 'Admin — full access: manages clubs, users, and all data.' },
      { type: 'bullet', text: 'Coordinator — manages players, sessions and matchups for their assigned club.' },
      { type: 'bullet', text: 'Viewer — read-only access to see players and stats.' },
    ],
  },
  {
    id: 'quickstart',
    title: '🚀 Quick Start',
    content: [
      { type: 'p', text: 'New to the app? The Games tab is the easiest place to start.' },
      { type: 'p', text: 'Use Guided Setup to choose players, game style, courts, and Ranked or Social scoring from one place. More experienced users can still open Matchup directly.' },
      { type: 'step', n: 1, text: 'Build your club roster on the Players tab, or import it with OpenSports Sync. Give each player a skill rating from 1 (beginner) to 10 (advanced) — 5 is a good default.' },
      { type: 'step', n: 2, text: 'On Games, open Guided Setup. Step 1 is Session players: tick who is playing this session. The last selection is kept, so usually you only change a few names.' },
      { type: 'step', n: 3, text: 'Go to the Sessions tab and tap New Session. This creates a record to group today\'s games together.' },
      { type: 'step', n: 4, text: 'Go to the Matchup tab. Choose a game mode, enter how many courts you have (optional — it will calculate automatically), and tap Generate.' },
      { type: 'step', n: 5, text: 'Go to the Record tab. Enter the scores for each court and tap Record. Ratings update automatically.' },
      { type: 'step', n: 6, text: 'Repeat steps 4–5 for each round. Check Stats at any time to see the leaderboard.' },
      { type: 'tip', text: 'Tip: Late arrival or someone leaving? On Live, tap Manage players. Changes apply from the next round without losing your session.' },
    ],
  },
  {
    id: 'players',
    title: '👤 Managing Players',
    content: [
      { type: 'h3', text: 'Adding Players' },
      { type: 'p', text: 'Type the player\'s name and a skill rating (1–10), then tap Add. A rating of 5 is a good starting point if you\'re unsure.' },
      { type: 'note', text: 'Duplicate names within the same club are not allowed. Each player must have a unique name.' },
      { type: 'h3', text: 'Editing Players' },
      { type: 'p', text: 'Tap the ✎ pencil icon next to any player to edit their name or rating. Tap Save when done, or ✕ to cancel.' },
      { type: 'h3', text: 'Deleting Players' },
      { type: 'p', text: 'Tap the ✎ pencil, then Delete player, then Delete again to confirm. Players with recorded matches cannot be deleted.' },
      { type: 'h3', text: 'Session players' },
      { type: 'p', text: 'The Players tab is the club roster. Who is playing in the current session is chosen in one place: Session players, which opens from Games (Guided Setup, step 1) and from Live (Manage players).' },
      { type: 'bullet', text: 'Tick a name to include that player; untick to leave them out. Counts show how many courts you can fill and how many sit out.' },
      { type: 'bullet', text: 'Search for a name. If they are not on the roster, tap Add new player to add them with a provisional rating of 5 and mark them as playing.' },
      { type: 'bullet', text: 'Changes during a live session apply from the next round. Published courts and scores are kept; queued rounds are cleared so they can be regenerated.' },
      { type: 'h3', text: 'Sorting & Searching' },
      { type: 'bullet', text: 'A–Z — alphabetical order.' },
      { type: 'bullet', text: 'Skill — highest rated players first.' },
      { type: 'bullet', text: 'Win % — most wins per game first.' },
      { type: 'bullet', text: 'Recent — players who played most recently at the top.' },
      { type: 'p', text: 'Use the search bar to filter by name.' },
      { type: 'h3', text: 'OpenSports Sync (More menu)' },
      { type: 'p', text: 'If your club uses opensports.net to manage attendance, you can sync directly. Go to More → OpenSports Sync, paste the event URL, tap Fetch Attendees, then Sync. The app will add any new players and mark only the attendees as playing this session. Session players has a Sync from OpenSports button too.' },
    ],
  },
  {
    id: 'sessions',
    title: '📅 Sessions',
    content: [
      { type: 'p', text: 'A session groups all the matches from one playing day together. Sessions let you view per-session statistics and track results over time.' },
      { type: 'h3', text: 'Creating a Session' },
      { type: 'p', text: 'Go to the Sessions tab and tap New Session. A session is created with today\'s date and time as the name. You can rename it by tapping the ✎ icon.' },
      { type: 'h3', text: 'Active Session' },
      { type: 'p', text: 'Only one session can be active at a time. The active session is automatically attached to any matches you record. Tap Set Active on a session to make it current, or tap the active session\'s Set Inactive button to deactivate it.' },
      { type: 'tip', text: 'Tip: When you generate matchups with no active session, the app will offer to create and activate one for you.' },
      { type: 'h3', text: 'Session Detail' },
      { type: 'p', text: 'Tap on any session to see all its matches and a per-player breakdown of wins, losses, and rating changes within that session.' },
      { type: 'h3', text: 'Deleting a Session' },
      { type: 'p', text: 'Tap ✕ next to a session and confirm with the Delete button. The session record is removed but all match results and player stat changes are kept.' },
    ],
  },
  {
    id: 'matchups',
    title: '🎾 Generating Matchups',
    content: [
      { type: 'p', text: 'The Matchup tab generates court assignments for your available players. You can choose from several game modes.' },
      { type: 'h3', text: 'Skill Balanced' },
      { type: 'p', text: 'Teams are formed so that each court has roughly equal combined skill ratings. Best for competitive play where you want fair matches.' },
      { type: 'h3', text: 'Max Variety' },
      { type: 'p', text: 'Teams are formed to minimise how often the same players oppose each other during the session. Best for social sessions where mixing things up matters more than balance.' },
      { type: 'h3', text: 'Development Mix' },
      { type: 'p', text: 'Pairs stronger and newer players together where possible. Set the preferred partner skill gap, then choose Balance courts or More random depending on how structured you want the round to be.' },
      { type: 'h3', text: 'Rating Order' },
      { type: 'p', text: 'Players are sorted by rating so the highest-rated group is on Court 1, then the next group flows to Court 2, and so on. If there are spare players, the coordinator chooses who sits out before the round is generated.' },
      { type: 'h3', text: 'King of the Court (KoTC)' },
      { type: 'p', text: 'A rotating competition format. Winners move up towards Court 1, losers move down. Teams are randomly split each round to keep things social.' },
      { type: 'step', n: 1, text: 'Select King 👑 mode, enter the number of courts, and tap Start.' },
      { type: 'step', n: 2, text: 'Record results for each court on the Record tab.' },
      { type: 'step', n: 3, text: 'Return to Matchup and tap Continue Round to generate the next rotation.' },
      { type: 'step', n: 4, text: 'Tap End Game when you\'re done.' },
      { type: 'note', text: 'KoTC results are always recorded as Ranked regardless of the Ranked/Unranked toggle.' },
      { type: 'h3', text: 'Ranked vs Unranked' },
      { type: 'p', text: 'Ranked games update player skill ratings using an Elo-style calculation — winners gain points, losers lose a small amount. Unranked games are recorded for stats (wins/losses/points) but do not change skill ratings.' },
      { type: 'tip', text: 'Tip: Use Unranked for warm-up rounds or when skill levels are too mixed for fair ratings.' },
      { type: 'h3', text: 'Court count' },
      { type: 'p', text: 'Leave the court count blank and the app will use as many courts as possible based on how many players are available (every 4 players = 1 court). Or type a specific number to leave some players sitting out in rotation.' },
      { type: 'h3', text: 'Sit-out rotation' },
      { type: 'p', text: 'When there are leftover players, the app automatically tracks who has sat out and shares sit-outs evenly. Nobody sits out twice in a row unless there are not enough other players to take a turn. Tap Reset sit-out rotation on the Matchup tab to clear this history.' },
    ],
  },
  {
    id: 'recording',
    title: '📝 Recording Results',
    content: [
      { type: 'p', text: 'After generating matchups, go to the Record tab to enter scores.' },
      { type: 'step', n: 1, text: 'Enter the score for Team 1 and Team 2 in the boxes for each court.' },
      { type: 'step', n: 2, text: 'Tap Record next to each court. Scores must be different — there must be a winner.' },
      { type: 'step', n: 3, text: 'Once recorded, the result turns green. You can tap Edit to correct a mistake — this will reverse the rating change and let you re-enter the score.' },
      { type: 'tip', text: 'Tip: In King of the Court mode you can also use Fill Results (Admin/Coordinator only) to quickly fill incomplete scores for testing.' },
      { type: 'h3', text: 'Clearing matchups' },
      { type: 'p', text: 'Tap Clear on the Record tab to remove the current matchups from the screen without deleting any already-recorded results.' },
    ],
  },
  {
    id: 'stats',
    title: '📊 Stats & Ratings',
    content: [
      { type: 'h3', text: 'Leaderboard' },
      { type: 'p', text: 'The Stats tab shows all players ranked by their current skill rating. Tap any player to see their detailed profile.' },
      { type: 'h3', text: 'Player Profile' },
      { type: 'bullet', text: 'Overall record (wins / losses / win %).' },
      { type: 'bullet', text: 'Points won and lost across all games.' },
      { type: 'bullet', text: 'Rating history over time.' },
      { type: 'bullet', text: 'Top opponents (most frequent matches against).' },
      { type: 'bullet', text: 'Full match history with scores, teammates and opponents.' },
      { type: 'h3', text: 'How Ratings Work' },
      { type: 'p', text: 'Ratings use an Elo-style system (similar to chess rankings). When you win, you gain points; when you lose, you lose points. The amount gained or lost depends on the rating difference — beating a higher-rated opponent earns more points than beating a lower-rated one.' },
      { type: 'p', text: 'Ratings are clamped between 1.0 and 10.0.' },
      { type: 'note', text: 'Only Ranked matches affect ratings. Unranked matches count towards win/loss records and points totals but not ratings.' },
    ],
  },
  {
    id: 'history',
    title: '📋 Match History',
    content: [
      { type: 'p', text: 'Go to More → Match History to see all recorded matches across all sessions.' },
      { type: 'h3', text: 'Badges' },
      { type: 'bullet', text: 'Court X — which court the match was played on.' },
      { type: 'bullet', text: '🔀 Variety — generated using Max Variety mode.' },
      { type: 'bullet', text: 'Rating — generated using Rating Order mode.' },
      { type: 'bullet', text: '👑 KoTC — generated as part of a King of the Court session.' },
      { type: 'bullet', text: 'Unranked — result was recorded but did not affect ratings.' },
      { type: 'h3', text: 'Editing and Deleting Matches' },
      { type: 'p', text: 'Tap the ✎ pencil icon on a match to correct the score. This reverses the original rating changes and applies new ones based on the corrected score.' },
      { type: 'p', text: 'Tap the 🗑 trash icon to delete a match. This fully reverses all rating and stat changes from that match.' },
    ],
  },
  {
    id: 'more',
    title: '⋯ More Menu',
    content: [
      { type: 'h3', text: 'Change Password' },
      { type: 'p', text: 'Update your login password at any time from More → Change Password.' },
      { type: 'h3', text: 'Manage Users (Admin & Coordinator)' },
      { type: 'p', text: 'Admins can create, edit and delete user accounts of any role. Coordinators can manage Viewer accounts only. Each user can be assigned to a specific club.' },
      { type: 'h3', text: 'OpenSports Sync (Admin & Coordinator)' },
      { type: 'p', text: 'Import today\'s attendees from an opensports.net event URL. The app adds any new players to the club roster and marks only the attendees as available.' },
      { type: 'h3', text: 'Export Data' },
      { type: 'p', text: 'Download player stats or session stats as a CSV file for use in spreadsheets.' },
      { type: 'h3', text: 'Manage Clubs (Admin only)' },
      { type: 'p', text: 'Create, rename and delete clubs. Switch which club you are currently viewing using the pill buttons in this screen.' },
      { type: 'h3', text: 'Reset All Data (Admin only)' },
      { type: 'p', text: 'Permanently deletes all players, sessions, matches and statistics. This cannot be undone. You will be asked to confirm twice before the data is deleted.' },
    ],
  },
  {
    id: 'tips',
    title: '💡 Tips & Best Practices',
    content: [
      { type: 'bullet', text: 'Start each playing day with a new session so you can review per-session stats later.' },
      { type: 'bullet', text: 'For new players, assign a rating of 5 and let it adjust naturally over a few sessions.' },
      { type: 'bullet', text: 'Use Max Variety mode for social sessions and Skill Balanced for more competitive play.' },
      { type: 'bullet', text: 'Run a couple of Unranked warm-up rounds before switching to Ranked for the main games.' },
      { type: 'bullet', text: 'If someone arrives late, tick them on the Players tab and they\'ll be included in the next generated round.' },
      { type: 'bullet', text: 'If someone needs to leave early, untick them and the next round will redistribute the remaining players.' },
      { type: 'bullet', text: 'Check the Stats tab at the end of a session to see who improved the most.' },
      { type: 'bullet', text: 'You can open the app on multiple devices at the same time — switching tabs refreshes data from the server automatically.' },
    ],
  },
];

export function HelpScreen() {
  const [openId, setOpenId] = useState<string>('quickstart');
  const { theme } = useTheme();
  const themed = helpThemeStyles(theme.colors);

  const toggle = (id: string) => setOpenId((prev) => (prev === id ? '' : id));

  return (
    <ScrollView contentContainerStyle={[styles.container, themed.container]}>
      <Text style={[styles.heading, themed.heading]}>Help & Guide</Text>
      <Text style={[styles.intro, themed.intro]}>
        Everything you need to know about running a session with Pickleball Manager.
      </Text>

      {SECTIONS.map((section) => {
        const isOpen = openId === section.id;
        return (
          <View key={section.id} style={[styles.section, themed.section]}>
            <TouchableOpacity
              style={[styles.sectionHeader, themed.sectionHeader, isOpen && styles.sectionHeaderOpen, isOpen && themed.sectionHeaderOpen]}
              onPress={() => toggle(section.id)}
              activeOpacity={0.7}
            >
              <Text style={[styles.sectionTitle, themed.sectionTitle, isOpen && styles.sectionTitleOpen, isOpen && themed.sectionTitleOpen]}>
                {section.title}
              </Text>
              <Text style={[styles.chevron, themed.chevron]}>{isOpen ? '▾' : '▸'}</Text>
            </TouchableOpacity>

            {isOpen && (
              <View style={[styles.sectionBody, themed.sectionBody]}>
                {section.content.map((item, i) => {
                  if (item.type === 'p') {
                    return <Text key={i} style={[styles.para, themed.bodyText]}>{item.text}</Text>;
                  }
                  if (item.type === 'h3') {
                    return <Text key={i} style={[styles.h3, themed.headingSmall]}>{item.text}</Text>;
                  }
                  if (item.type === 'step') {
                    return (
                      <View key={i} style={styles.stepRow}>
                        <View style={[styles.stepBadge, themed.stepBadge]}>
                          <Text style={styles.stepNum}>{item.n}</Text>
                        </View>
                        <Text style={[styles.stepText, themed.bodyText]}>{item.text}</Text>
                      </View>
                    );
                  }
                  if (item.type === 'tip') {
                    return (
                      <View key={i} style={[styles.tipBox, themed.tipBox]}>
                        <Text style={[styles.tipText, themed.tipText]}>{item.text}</Text>
                      </View>
                    );
                  }
                  if (item.type === 'note') {
                    return (
                      <View key={i} style={[styles.noteBox, themed.noteBox]}>
                        <Text style={[styles.noteText, themed.noteText]}>{item.text}</Text>
                      </View>
                    );
                  }
                  if (item.type === 'bullet') {
                    return (
                      <View key={i} style={styles.bulletRow}>
                        <Text style={[styles.bullet, themed.bullet]}>•</Text>
                        <Text style={[styles.bulletText, themed.bodyText]}>{item.text}</Text>
                      </View>
                    );
                  }
                  return null;
                })}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 40, backgroundColor: '#fff' },
  heading: { fontSize: 24, fontWeight: '800', color: '#1b5e20', marginBottom: 6 },
  intro: { fontSize: 14, color: '#555', marginBottom: 20, lineHeight: 20 },

  section: {
    borderWidth: 1,
    borderColor: '#e0e0e0',
    borderRadius: 12,
    marginBottom: 10,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    backgroundColor: '#fff',
  },
  sectionHeaderOpen: { backgroundColor: '#f1f8e9' },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#333', flex: 1 },
  sectionTitleOpen: { color: '#1b5e20' },
  chevron: { fontSize: 16, color: '#888', marginLeft: 8 },

  sectionBody: { padding: 14, paddingTop: 4, borderTopWidth: 1, borderTopColor: '#e8f5e9' },

  para: { fontSize: 14, color: '#444', lineHeight: 21, marginBottom: 10 },
  h3: { fontSize: 14, fontWeight: '800', color: '#1b5e20', marginTop: 10, marginBottom: 6 },

  stepRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 10, gap: 10 },
  stepBadge: {
    width: 24, height: 24, borderRadius: 12,
    backgroundColor: '#2e7d32', alignItems: 'center', justifyContent: 'center',
    flexShrink: 0, marginTop: 1,
  },
  stepNum: { color: '#fff', fontWeight: '800', fontSize: 12 },
  stepText: { flex: 1, fontSize: 14, color: '#444', lineHeight: 21 },

  tipBox: {
    backgroundColor: '#e8f5e9', borderLeftWidth: 3, borderLeftColor: '#2e7d32',
    borderRadius: 6, padding: 10, marginBottom: 10,
  },
  tipText: { fontSize: 13, color: '#2e7d32', lineHeight: 19 },

  noteBox: {
    backgroundColor: '#fff8e1', borderLeftWidth: 3, borderLeftColor: '#f57f17',
    borderRadius: 6, padding: 10, marginBottom: 10,
  },
  noteText: { fontSize: 13, color: '#e65100', lineHeight: 19 },

  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 6, gap: 8 },
  bullet: { fontSize: 16, color: '#2e7d32', lineHeight: 21, flexShrink: 0 },
  bulletText: { flex: 1, fontSize: 14, color: '#444', lineHeight: 21 },
});

function helpThemeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    container: { backgroundColor: colors.background },
    heading: { color: colors.primaryStrong },
    intro: { color: colors.muted },
    section: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    sectionHeader: { backgroundColor: colors.surface },
    sectionHeaderOpen: { backgroundColor: colors.surfaceAlt },
    sectionTitle: { color: colors.textStrong },
    sectionTitleOpen: { color: colors.primaryStrong },
    chevron: { color: colors.muted },
    sectionBody: { borderTopColor: colors.border },
    bodyText: { color: colors.text },
    headingSmall: { color: colors.primaryStrong },
    stepBadge: { backgroundColor: colors.primary },
    tipBox: {
      backgroundColor: colors.primarySoft,
      borderLeftColor: colors.primary,
    },
    tipText: { color: colors.primaryStrong },
    noteBox: {
      backgroundColor: colors.warningSoft,
      borderLeftColor: colors.warning,
    },
    noteText: { color: colors.warning },
    bullet: { color: colors.primary },
  });
}
