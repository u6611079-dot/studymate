import BookOpen from 'lucide-react-native/icons/book-open';
import CalendarDays from 'lucide-react-native/icons/calendar-days';
import House from 'lucide-react-native/icons/house';
import UserRound from 'lucide-react-native/icons/user-round';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AvailabilityScreen, EditEntry, useAction, type EditTarget } from './editors';
import { QuizReviewScreen, QuizScreen } from './QuizScreens';
import { Dashboard, Schedule } from './StudyHome';
import { Insights, Profile, Settings, SubjectDetails, Subjects, TopicDetails } from './StudyLibrary';
import {
  buildStudyPlan, hasPlanToday, hasPlannerInputs, loadStudyData, messageFor, planChanges,
  type StudyData, type StudySession, type Topic,
} from './studyData';
import { supabase } from './supabase';
import { Button, colors, ErrorMessage, fonts, Loading, Screen, ui } from './ui';

const tabs = [
  { name: 'Home', Icon: House },
  { name: 'Subjects', Icon: BookOpen },
  { name: 'Schedule', Icon: CalendarDays },
  { name: 'Profile', Icon: UserRound },
] as const;

type Tab = typeof tabs[number]['name'];
type Route =
  | { kind: 'availability' | 'settings' | 'insights'; previous?: Route }
  | { kind: 'subject' | 'topic'; id: string; previous?: Route }
  | { kind: 'edit'; target: EditTarget; previous?: Route }
  | { kind: 'quiz'; topic: Topic; previous?: Route }
  | { kind: 'review'; attemptId: string; topicName: string; before?: StudySession[]; previous?: Route };

export function StudyApp({ userId, email, onSignedOut }: { userId: string; email: string; onSignedOut: () => void }) {
  const [tab, setTab] = useState<Tab>('Home');
  const [route, setRoute] = useState<Route>();
  const [scheduleDate, setScheduleDate] = useState<string>();
  const [data, setData] = useState<StudyData>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState('');
  const request = useRef(0);
  const buildQueue = useRef<Promise<StudyData | undefined>>(Promise.resolve(undefined));
  const queuedBuilds = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setBusy(true);
    setError('');
    try {
      const updated = await loadStudyData();
      if (request.current === id) {
        setData(updated);
        return updated;
      }
    } catch (reason) {
      if (request.current === id) setError(messageFor(reason));
    } finally {
      if (request.current === id) setBusy(false);
    }
  }, []);

  const rebuild = useCallback(() => {
    queuedBuilds.current += 1;
    setPlanning(true);
    const next = buildQueue.current.then(async () => {
      setPlanError('');
      let completed = false;
      try {
        await buildStudyPlan();
        completed = true;
      } catch (reason) {
        setPlanError(`Could not update your study plan. ${messageFor(reason)}`);
      }
      try {
        const updated = await refresh();
        return completed ? updated : undefined;
      } finally {
        queuedBuilds.current -= 1;
        if (queuedBuilds.current === 0) setPlanning(false);
      }
    });
    buildQueue.current = next;
    return next;
  }, [refresh]);

  useEffect(() => {
    let active = true;
    async function checkPlan() {
      const current = await refresh();
      if (active && current && queuedBuilds.current === 0 && hasPlannerInputs(current) && !hasPlanToday(current)) {
        void rebuild();
      }
    }
    void checkPlan();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void checkPlan();
    });
    return () => {
      active = false;
      subscription.remove();
      request.current += 1;
    };
  }, [rebuild, refresh]);

  const back = useCallback(() => setRoute(current => current?.previous), []);
  useEffect(() => {
    if (!route || route.kind === 'quiz') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => subscription.remove();
  }, [back, route]);

  function switchTab(next: Tab) {
    setTab(next);
    setRoute(undefined);
  }

  function openPlan(day?: string) {
    setScheduleDate(day);
    switchTab('Schedule');
    void refresh();
  }

  function saved() {
    back();
    void rebuild();
  }

  function edit(target: EditTarget) {
    setRoute({ kind: 'edit', target, previous: route });
  }

  function openQuiz(topic: Topic) {
    setRoute({ kind: 'quiz', topic, previous: route });
  }

  function openAvailability() {
    setRoute({ kind: 'availability', previous: route });
  }

  function openInsights() {
    setRoute({ kind: 'insights', previous: route });
  }

  function openSubject(id: string) {
    setRoute({ kind: 'subject', id });
  }

  async function signOut() {
    const result = await supabase?.auth.signOut({ scope: 'local' });
    if (result?.error) throw result.error;
    onSignedOut();
  }

  if (!data) {
    return (
      <BottomSafeScreen>
        <Screen>
          <Text accessibilityRole="header" style={ui.heading}>StudyMate</Text>
          {busy && <Loading message="Loading your study space…" />}
          {error !== '' && (
            <>
              <ErrorMessage message={error} />
              <Button onPress={() => void refresh()}>Try again</Button>
            </>
          )}
          <SignOut onSignOut={signOut} />
        </Screen>
      </BottomSafeScreen>
    );
  }

  if (route?.kind === 'availability') {
    return (
      <BottomSafeScreen>
        <AvailabilityScreen
          days={data.availability}
          studyStartTime={data.studyStartTime}
          userId={userId}
          onBack={back}
          onSaved={saved}
          onSignOut={signOut}
        />
      </BottomSafeScreen>
    );
  }

  if (route?.kind === 'edit') {
    return <BottomSafeScreen><EditEntry target={route.target} data={data} onBack={back} onSaved={saved} /></BottomSafeScreen>;
  }

  if (route?.kind === 'quiz') {
    return (
      <BottomSafeScreen>
        <QuizScreen
          topic={route.topic}
          onBack={back}
          onSubmitted={attemptId => {
            setRoute({
              kind: 'review', attemptId, topicName: route.topic.name,
              before: data.sessions, previous: route.previous,
            });
            void rebuild();
          }}
        />
      </BottomSafeScreen>
    );
  }

  if (route?.kind === 'review') {
    return (
      <BottomSafeScreen>
        <QuizReviewScreen
          key={route.attemptId}
          attemptId={route.attemptId}
          topicName={route.topicName}
          changes={route.before && !busy && !error && !planning && !planError ? planChanges(route.before, data.sessions) : undefined}
          planError={planError}
          topics={data.topics}
          onBack={back}
          onPlan={() => openPlan()}
          onChange={() => void rebuild()}
        />
      </BottomSafeScreen>
    );
  }

  if (route?.kind === 'insights') {
    return (
      <BottomSafeScreen>
        <Screen top={10}>
          <Insights
            data={data}
            onBack={back}
            onPlan={() => openPlan()}
            onReview={(attemptId, topicName) => setRoute({ kind: 'review', attemptId, topicName, previous: route })}
          />
        </Screen>
      </BottomSafeScreen>
    );
  }

  let detail: ReactNode;
  if (route?.kind === 'subject') {
    const subject = data.subjects.find(item => item.id === route.id);
    if (subject) {
      detail = <SubjectDetails
        subject={subject} data={data} onBack={back} onEdit={edit} onPractice={openQuiz}
        onTopic={id => setRoute({ kind: 'topic', id, previous: route })}
      />;
    }
  }
  if (route?.kind === 'topic') {
    const topic = data.topics.find(item => item.id === route.id);
    const subject = data.subjects.find(item => item.id === topic?.subject_id);
    if (topic && subject) {
      detail = <TopicDetails
        topic={topic}
        subject={subject}
        exam={data.exams.find(exam => exam.id === topic.exam_id)}
        onBack={back}
        onEdit={() => edit({ kind: 'topic', subject, topic })}
        onPractice={() => openQuiz(topic)}
      />;
    }
  }
  if (route?.kind === 'settings') {
    detail = <Settings email={email} onBack={back} onAvailability={openAvailability} onInsights={openInsights} />;
  }
  const screenKey = detail && route ? ('id' in route ? route.id : route.kind) : tab;

  return (
    <View style={styles.workspace}>
      <Screen
        key={screenKey}
        top={detail || tab === 'Home' ? 16 : 65}
        refreshing={busy}
        onRefresh={() => void refresh()}
      >
        {error !== '' && <ErrorMessage message={error} />}
        {planError !== '' && <ErrorMessage message={planError} />}
        {detail ?? (
          <>
            {tab === 'Home' && (
              <Dashboard
                data={data}
                planning={planning}
                onPlan={openPlan}
                onSubjects={() => switchTab('Subjects')}
                onPractice={openQuiz}
                onInsights={openInsights}
              />
            )}
            {tab === 'Schedule' && (
              <Schedule
                key={scheduleDate ?? 'today'}
                data={data}
                initialDay={scheduleDate}
                planning={planning}
                onGenerate={rebuild}
                onAvailability={openAvailability}
                onSubjects={() => switchTab('Subjects')}
                onPractice={openQuiz}
                onUpdated={rebuild}
              />
            )}
            {tab === 'Subjects' && (
              <Subjects data={data} onAdd={() => edit({ kind: 'subject' })} onSubject={openSubject} />
            )}
            {tab === 'Profile' && (
              <Profile
                data={data}
                email={email}
                onAvailability={openAvailability}
                onSettings={() => setRoute({ kind: 'settings' })}
                onSubjects={() => switchTab('Subjects')}
                signOut={signOut}
              />
            )}
          </>
        )}
      </Screen>
      <TabBar selected={tab} onSelect={switchTab} />
    </View>
  );
}

function BottomSafeScreen({ children }: { children: ReactNode }) {
  return <SafeAreaView style={styles.workspace} edges={['bottom']}>{children}</SafeAreaView>;
}

function TabBar({ selected, onSelect }: { selected: Tab; onSelect: (tab: Tab) => void }) {
  return (
    <SafeAreaView style={styles.tabBar} edges={['bottom']}>
      <View style={styles.tabs} accessibilityRole="tablist">
        {tabs.map(({ name, Icon }) => {
          const active = name === selected;
          return (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onSelect(name)}
              style={styles.tab}
            >
              <View style={[styles.iconPill, active && styles.selectedIcon]}>
                <Icon size={21} strokeWidth={1.9} color={active ? colors.purple : colors.muted} accessible={false} />
              </View>
              <Text style={[styles.tabText, active && styles.selectedTabText]}>{name}</Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

function SignOut({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const action = useAction();
  return (
    <>
      {action.error !== '' && <ErrorMessage message={action.error} />}
      <Button disabled={action.busy} onPress={() => void action.run(onSignOut)} secondary>Log out</Button>
    </>
  );
}

const styles = StyleSheet.create({
  workspace: { flex: 1, backgroundColor: colors.background },
  tabBar: { backgroundColor: colors.white },
  tabs: { flexDirection: 'row', width: '100%', maxWidth: 500, alignSelf: 'center', paddingTop: 6, paddingBottom: 5 },
  tab: { flex: 1, minHeight: 49, justifyContent: 'center', alignItems: 'center', gap: 4 },
  iconPill: { width: 42, height: 29, justifyContent: 'center', alignItems: 'center', borderRadius: 12, overflow: 'hidden' },
  selectedIcon: { backgroundColor: colors.lavender },
  tabText: { color: colors.muted, fontSize: 11, lineHeight: 15, fontFamily: fonts.regular },
  selectedTabText: { color: colors.purpleDark, fontFamily: fonts.semibold },
});
