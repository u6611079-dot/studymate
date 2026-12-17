import ArrowRight from 'lucide-react-native/icons/arrow-right';
import BookOpen from 'lucide-react-native/icons/book-open';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAction } from './editors';
import {
  addDays, dateKey, hasPlannerInputs, setSessionStatus, startOfWeek, studyWindow,
  type PlannerWarning, type StudyData, type StudySession, type Topic,
} from './studyData';
import { Button, colors, ErrorMessage, fonts, Loading, ui, Wordmark } from './ui';

const dayLabel = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const monthLabel = new Intl.DateTimeFormat('en-GB', { month: 'long' });
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function hours(minutes: number) {
  return Number((minutes / 60).toFixed(2)).toString();
}

function scheduledInWeek(sessions: StudySession[], firstDay: Date) {
  const start = dateKey(firstDay);
  const end = dateKey(addDays(firstDay, 7));
  return sessions.filter(session => {
    const day = dateKey(new Date(session.start_time));
    return day >= start && day < end;
  });
}

function duration(sessions: StudySession[]) {
  return sessions.reduce((total, session) => total + session.duration_min, 0);
}

export function Dashboard({ data, planning, onPlan, onSubjects, onPractice, onInsights }: {
  data: StudyData;
  planning: boolean;
  onPlan: (date?: string) => void;
  onSubjects: () => void;
  onPractice: (topic: Topic) => void;
  onInsights: () => void;
}) {
  const now = new Date();
  const { weekStart } = studyWindow();
  const week = scheduledInWeek(data.sessions, weekStart);
  const planned = week.filter(session => session.status === 'planned');
  const completed = week.filter(session => session.status === 'done').length;
  const total = planned.length + completed;
  const progress = total ? Math.round(100 * completed / total) : 0;
  const next = data.sessions.find(session => session.status === 'planned' && new Date(session.start_time) >= now)
    ?? planned.find(session => dateKey(new Date(session.start_time)) === dateKey(now));
  const practice = data.topics.find(topic => topic.id === next?.topic_id) ?? data.topics[0];
  const firstName = data.name.trim().split(/\s+/)[0] || 'there';
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <Wordmark />
      <View style={styles.homeHeading}>
        <Text accessibilityRole="header" style={ui.heading}>{greeting}, {firstName}.</Text>
        <Text style={ui.body}>{dayLabel.format(now)} · Let’s take one step.</Text>
      </View>

      <View style={styles.weekCard}>
        <Text style={ui.overline}>YOUR WEEK, AT A GLANCE</Text>
        <Text style={styles.weekTitle}>{hours(duration(planned))} h planned</Text>
        <Text style={styles.meta}>{planned.length} {planned.length === 1 ? 'session' : 'sessions'} planned · {completed} completed</Text>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Weekly study progress"
          accessibilityValue={{ min: 0, max: 100, now: progress }}
          style={styles.progressTrack}
        >
          <View style={[styles.progressValue, { width: `${progress}%` }]} />
        </View>
      </View>

      {planning ? <Loading message="Updating your study plan…" /> : (
        <PlannerWarnings warnings={data.lastPlan?.warnings ?? []} />
      )}

      <View style={styles.nextSection}>
        <View style={styles.sectionHeader}>
          <Text accessibilityRole="header" style={ui.section}>Up next</Text>
          <Pressable accessibilityRole="link" onPress={() => onPlan()} style={styles.inlineLink}>
            <Text style={styles.linkText}>Full plan</Text>
          </Pressable>
        </View>
        {next ? (
          <SessionSummary session={next} data={data} onPress={() => onPlan(dateKey(new Date(next.start_time)))} />
        ) : (
          <View style={styles.emptyCard}>
            <Text style={ui.cardTitle}>No upcoming sessions</Text>
            {data.exams.some(exam => exam.exam_date >= dateKey(now)) ? (
              <Text style={styles.meta}>Your next session will appear here when it’s scheduled.</Text>
            ) : (
              <Pressable accessibilityRole="link" onPress={onSubjects} style={styles.inlineLink}>
                <Text style={styles.linkText}>Add an exam</Text>
                <ArrowRight size={15} color={colors.purpleDark} accessible={false} />
              </Pressable>
            )}
          </View>
        )}
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={() => practice ? onPractice(practice) : onSubjects()}
        style={styles.practiceCard}
      >
        <BookOpen size={22} color={colors.purpleDark} strokeWidth={1.8} accessible={false} />
        <View style={styles.practiceCopy}>
          <Text style={ui.cardTitle}>A quick check-in</Text>
          <Text style={styles.meta}>5 questions to see what’s sticking.</Text>
          <View style={styles.textWithArrow}>
            <Text style={styles.linkText}>{practice ? 'Start Quick Practice' : 'Add a topic to practice'}</Text>
            <ArrowRight size={15} color={colors.purpleDark} accessible={false} />
          </View>
        </View>
      </Pressable>

      <Pressable accessibilityRole="link" onPress={onInsights} style={[styles.inlineLink, styles.insightsLink]}>
        <Text style={styles.linkText}>Explore your topic insights</Text>
        <ArrowRight size={15} color={colors.purpleDark} accessible={false} />
      </Pressable>
    </>
  );
}

export function Schedule({ data, initialDay, planning, onGenerate, onAvailability, onSubjects, onPractice, onUpdated }: {
  data: StudyData;
  initialDay?: string;
  planning: boolean;
  onGenerate: () => Promise<StudyData | undefined>;
  onAvailability: () => void;
  onSubjects: () => void;
  onPractice: (topic: Topic) => void;
  onUpdated: () => Promise<unknown>;
}) {
  const { start, weekStart } = studyWindow();
  const nextWeek = addDays(weekStart, 7);
  const [selectedDay, setSelectedDay] = useState(initialDay ?? dateKey(start));
  const selected = new Date(`${selectedDay}T12:00:00`);
  const first = startOfWeek(selected);
  const last = addDays(first, 6);
  const followingWeek = dateKey(first) > dateKey(weekStart);
  const sessions = scheduledInWeek(data.sessions, first);
  const sessionsForDay = sessions.filter(session => dateKey(new Date(session.start_time)) === selectedDay);
  const planned = sessions.filter(session => session.status === 'planned');
  const plannedForDay = sessionsForDay.filter(session => session.status === 'planned');
  const history = sessionsForDay.filter(session => session.status !== 'planned');
  const dayOff = data.availability.find(day => day.free_minutes === 0);
  const budget = data.availability.reduce((total, day) => total + day.free_minutes, 0);
  const ready = hasPlannerInputs(data);
  const firstMonth = first.getMonth() === last.getMonth() ? '' : ` ${monthLabel.format(first)}`;
  const range = `${first.getDate()}${firstMonth}–${last.getDate()} ${monthLabel.format(last)} ${last.getFullYear()}`;

  async function generate() {
    const updated = await onGenerate();
    const upcoming = updated?.sessions.filter(session => session.status === 'planned' &&
      new Date(session.start_time).getTime() >= Date.now()) ?? [];
    if (!upcoming.some(session => dateKey(new Date(session.start_time)) === selectedDay) && upcoming[0]) {
      setSelectedDay(dateKey(new Date(upcoming[0].start_time)));
    }
  }

  return (
    <>
      <View style={styles.pageHeading}>
        <Text accessibilityRole="header" style={ui.heading}>Your study week.</Text>
        <View style={styles.sectionHeader}>
          <Text style={[ui.body, styles.rangeText]}>{range} · {hours(duration(planned))} h planned</Text>
          {followingWeek && (
            <Pressable accessibilityRole="button" accessibilityLabel="This week" onPress={() => setSelectedDay(dateKey(start))} style={styles.weekArrow}>
              <ChevronLeft size={19} color={colors.purpleDark} accessible={false} />
            </Pressable>
          )}
          {!followingWeek && scheduledInWeek(data.sessions, nextWeek).length > 0 && (
            <Pressable accessibilityRole="button" accessibilityLabel="Next week" onPress={() => setSelectedDay(dateKey(nextWeek))} style={styles.weekArrow}>
              <ChevronRight size={19} color={colors.purpleDark} accessible={false} />
            </Pressable>
          )}
        </View>
      </View>

      <View style={styles.plannerControls}>
        <Button disabled={planning || !ready} onPress={() => void generate()}>
          {planning ? 'Updating plan…' : data.sessions.length ? 'Rebuild plan' : 'Generate plan'}
        </Button>
        {!ready && (
          <Pressable accessibilityRole="link" onPress={onSubjects} style={styles.inlineLink}>
            <Text style={styles.linkText}>Add an exam and a topic</Text>
            <ArrowRight size={15} color={colors.purpleDark} accessible={false} />
          </Pressable>
        )}
      </View>
      {!planning && <PlannerWarnings warnings={data.lastPlan?.warnings ?? []} />}

      <View style={styles.days}>
        {weekdays.map((day, index) => {
          const date = addDays(first, index);
          const key = dateKey(date);
          const activeDay = key === selectedDay;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={dayLabel.format(date)}
              accessibilityState={{ selected: activeDay }}
              onPress={() => setSelectedDay(key)}
              style={[styles.day, activeDay && styles.activeDay]}
            >
              <Text style={[styles.weekday, activeDay && styles.activeDayText]}>{day[0]}</Text>
              <Text style={[styles.dayNumber, activeDay && styles.activeDayText]}>{date.getDate()}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.dayHeading}>
        <Text accessibilityRole="header" style={ui.section}>{dayLabel.format(selected)}</Text>
        <View style={styles.dayTotal}>
          <Text style={styles.pillText}>
            {plannedForDay.length} {plannedForDay.length === 1 ? 'session' : 'sessions'} planned · {hours(duration(plannedForDay))} h
          </Text>
        </View>
      </View>

      {plannedForDay.length > 0 ? (
        <View style={styles.sessionList}>
          {plannedForDay.map(session => (
            <EditableSession key={session.id} session={session} data={data} onPractice={onPractice} onUpdated={onUpdated} />
          ))}
        </View>
      ) : (
        <View style={styles.emptyCard}><Text style={ui.body}>No sessions planned for this day.</Text></View>
      )}

      {history.length > 0 && (
        <View style={styles.sessionHistory}>
          <Text accessibilityRole="header" style={ui.section}>Session history</Text>
          {history.map(session => (
            <EditableSession key={session.id} session={session} data={data} onPractice={onPractice} onUpdated={onUpdated} />
          ))}
        </View>
      )}

      <View style={styles.planTip}>
        <Text style={styles.linkText}>A plan that fits your life</Text>
        <Text style={styles.meta}>
          {dayOff && `${weekdays[dayOff.weekday - 1]} stays free. `}
          Your weekly limit is {hours(budget)} hours.
        </Text>
        <Pressable accessibilityRole="link" onPress={onAvailability} style={styles.inlineLink}>
          <Text style={styles.linkText}>Edit free time</Text>
          <ArrowRight size={15} color={colors.purpleDark} accessible={false} />
        </Pressable>
      </View>
    </>
  );
}

function PlannerWarnings({ warnings }: { warnings: PlannerWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <View style={styles.warnings}>
      {warnings.map((warning, index) => (
        <View key={`${warning.type}-${index}`} style={styles.warning}>
          <Text style={styles.warningText}>{warning.message}</Text>
        </View>
      ))}
    </View>
  );
}

function SessionSummary({ session, data, onPress, expanded }: {
  session: StudySession;
  data: StudyData;
  onPress: () => void;
  expanded?: boolean;
}) {
  const topic = data.topics.find(item => item.id === session.topic_id);
  const subject = data.subjects.find(item => item.id === topic?.subject_id);
  const time = new Date(session.start_time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const status = session.status === 'planned' ? null : session.status === 'done' ? 'Completed' : 'Missed';
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onPress} style={styles.session}>
      <Text style={styles.sessionTime}>{time}</Text>
      <View style={styles.sessionDetails}>
        <Text style={ui.cardTitle}>{topic?.name ?? 'Study session'}</Text>
        {(subject || status) && <Text style={styles.sessionMeta}>{[subject?.name, status].filter(Boolean).join(' · ')}</Text>}
        <View style={styles.durationPill}><Text style={styles.pillText}>{session.duration_min} min</Text></View>
      </View>
    </Pressable>
  );
}

function EditableSession({ session, data, onPractice, onUpdated }: {
  session: StudySession;
  data: StudyData;
  onPractice: (topic: Topic) => void;
  onUpdated: () => Promise<unknown>;
}) {
  const [expanded, setExpanded] = useState(false);
  const action = useAction();
  const topic = data.topics.find(item => item.id === session.topic_id);

  function update(status: 'done' | 'missed') {
    void action.run(async () => {
      await setSessionStatus(session.id, status);
      await onUpdated();
    });
  }

  return (
    <View style={styles.sessionCard}>
      <SessionSummary session={session} data={data} expanded={expanded} onPress={() => setExpanded(value => !value)} />
      {expanded && (
        <View style={styles.sessionActions}>
          {action.error !== '' && <ErrorMessage message={action.error} />}
          {session.status === 'planned' && (
            <View style={styles.sessionActionRow}>
              <Button secondary disabled={action.busy} onPress={() => update('done')}>Mark done</Button>
              <Button secondary disabled={action.busy} onPress={() => update('missed')}>Mark missed</Button>
            </View>
          )}
          {topic && <Button disabled={action.busy} onPress={() => onPractice(topic)}>Practice quiz</Button>}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  homeHeading: { marginTop: 10, gap: 8 },
  pageHeading: { gap: 7 },
  weekCard: { marginTop: 12, padding: 20, gap: 11, borderRadius: 21, backgroundColor: colors.lavender },
  weekTitle: { color: colors.ink, fontSize: 21, lineHeight: 27, fontFamily: fonts.semibold },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 19, fontFamily: fonts.regular },
  progressTrack: { height: 5, overflow: 'hidden', borderRadius: 4, backgroundColor: colors.white },
  progressValue: { height: '100%', borderRadius: 4, backgroundColor: colors.purple },
  nextSection: { marginTop: 8, gap: 7 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  inlineLink: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44, alignSelf: 'flex-start' },
  linkText: { color: colors.purpleDark, fontSize: 14, lineHeight: 19, fontFamily: fonts.semibold },
  emptyCard: { backgroundColor: colors.white, borderRadius: 20, padding: 17, gap: 3 },
  practiceCard: { backgroundColor: colors.lavender, borderRadius: 21, padding: 19, gap: 13, flexDirection: 'row', alignItems: 'flex-start' },
  practiceCopy: { flex: 1, gap: 6 },
  textWithArrow: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  insightsLink: { marginTop: 12 },
  rangeText: { flexShrink: 1 },
  weekArrow: { justifyContent: 'center', alignItems: 'center', minWidth: 44, minHeight: 38 },
  days: { flexDirection: 'row', gap: 5, marginTop: 13 },
  day: { flex: 1, paddingVertical: 11, minHeight: 68, alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 14, borderWidth: 1, borderColor: colors.white, backgroundColor: colors.white },
  activeDay: { backgroundColor: colors.lavender, borderColor: colors.purple },
  weekday: { color: colors.muted, fontSize: 11, fontFamily: fonts.medium },
  dayNumber: { color: colors.muted, fontSize: 17, fontFamily: fonts.semibold },
  activeDayText: { color: colors.ink },
  dayHeading: { gap: 13, marginTop: 16 },
  dayTotal: { minWidth: '60%', alignSelf: 'flex-start', borderRadius: 8, backgroundColor: colors.lavender, paddingHorizontal: 10, paddingVertical: 6 },
  pillText: { color: colors.purpleDark, fontSize: 12, lineHeight: 16, fontFamily: fonts.medium },
  sessionList: { gap: 15, marginTop: 3 },
  sessionHistory: { gap: 12, marginTop: 16 },
  sessionCard: { backgroundColor: colors.white, borderRadius: 21, overflow: 'hidden' },
  session: { flexDirection: 'row', alignItems: 'flex-start', padding: 17, gap: 14, borderRadius: 21, backgroundColor: colors.white },
  sessionTime: { minWidth: 48, marginTop: 2, color: colors.purpleDark, fontSize: 13, lineHeight: 18, fontFamily: fonts.semibold },
  sessionDetails: { flex: 1, gap: 5, borderLeftWidth: 3, borderLeftColor: colors.lavender, paddingLeft: 15 },
  sessionMeta: { color: colors.muted, fontSize: 12, lineHeight: 16, fontFamily: fonts.regular },
  durationPill: { alignSelf: 'flex-start', minWidth: 75, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.lavender },
  sessionActions: { padding: 16, paddingTop: 0, gap: 8 },
  sessionActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  planTip: { backgroundColor: colors.lavender, padding: 16, gap: 5, borderRadius: 15, marginTop: 5 },
  plannerControls: { gap: 3 },
  warnings: { gap: 8 },
  warning: { padding: 14, borderRadius: 12, backgroundColor: '#F7EBDF' },
  warningText: { color: '#853C24', fontSize: 13, fontFamily: fonts.regular, lineHeight: 19 },
});
