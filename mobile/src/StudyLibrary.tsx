import ArrowRight from 'lucide-react-native/icons/arrow-right';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Plus from 'lucide-react-native/icons/plus';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAction, type EditTarget } from './editors';
import { hours } from './StudyHome';
import { dateKey, percent, type Exam, type StudyData, type Subject, type Topic } from './studyData';
import { Button, colors, ErrorMessage, fonts, ScreenHeader, ui } from './ui';

const fullDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function daysToExam(exam: Exam) {
  const today = Date.parse(`${dateKey(new Date())}T00:00:00Z`);
  return Math.round((Date.parse(`${exam.exam_date}T00:00:00Z`) - today) / 86400000);
}

function examIn(exam: Exam) {
  const days = daysToExam(exam);
  if (days === 0) return 'Exam today';
  return `Exam in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function Subjects({ data, onAdd, onSubject }: {
  data: StudyData;
  onAdd: () => void;
  onSubject: (id: string) => void;
}) {
  return (
    <>
      <View style={styles.title}>
        <Text accessibilityRole="header" style={ui.heading}>Your subjects.</Text>
        <Text style={ui.body}>One place for every upcoming exam.</Text>
      </View>
      <View style={styles.subjectList}>
        {data.subjects.map(subject => {
          const exam = data.exams.find(item => item.subject_id === subject.id && daysToExam(item) >= 0);
          const topics = data.topics.filter(item => item.subject_id === subject.id);
          const assessed = topics.filter(topic => topic.last_quiz_score !== null).length;
          return (
            <Pressable key={subject.id} accessibilityRole="button" onPress={() => onSubject(subject.id)} style={styles.subjectCard}>
              <Text style={ui.section}>{subject.name}</Text>
              <Text style={styles.meta}>{exam ? examIn(exam) : 'No upcoming exam'}</Text>
              <View style={styles.subjectStats}>
                <Text style={styles.subjectStat}>{topics.length} {topics.length === 1 ? 'topic' : 'topics'}</Text>
                <View style={styles.statDot} />
                <Text style={styles.subjectStat}>{assessed > 0 ? `${assessed} assessed` : 'Not assessed yet'}</Text>
              </View>
            </Pressable>
          );
        })}
        <Pressable accessibilityRole="button" onPress={onAdd} style={styles.addSubject}>
          <View style={styles.addSubjectHeading}>
            <Plus size={23} color={colors.purple} strokeWidth={1.7} accessible={false} />
            <Text style={styles.addSubjectText}>{data.subjects.length ? 'Add another subject' : 'Add a subject'}</Text>
          </View>
          <Text style={styles.meta}>Keep each exam’s plan in one place.</Text>
        </Pressable>
      </View>
      <View style={styles.subjectTip}>
        <Text style={ui.section}>Start small. Stay consistent.</Text>
        <Text style={ui.body}>
          {data.subjects.length === 1
            ? `Your first plan focuses on ${data.subjects[0].name}. Add other subjects when you’re ready.`
            : 'Start with an upcoming exam and the topics you want to practise.'}
        </Text>
      </View>
    </>
  );
}

export function SubjectDetails({ subject, data, onBack, onEdit, onTopic, onPractice }: {
  subject: Subject;
  data: StudyData;
  onBack: () => void;
  onEdit: (target: EditTarget) => void;
  onTopic: (id: string) => void;
  onPractice: (topic: Topic) => void;
}) {
  const exams = data.exams.filter(exam => exam.subject_id === subject.id);
  const topics = data.topics.filter(topic => topic.subject_id === subject.id);
  const nextExam = exams.find(exam => daysToExam(exam) >= 0);
  return (
    <>
      <ScreenHeader onBack={onBack} label="Back to subjects" />
      <View style={styles.title}>
        <Text accessibilityRole="header" style={ui.heading}>{subject.name}</Text>
        <Text style={ui.body}>{topics.length} {topics.length === 1 ? 'topic' : 'topics'}</Text>
      </View>
      {nextExam && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${nextExam.title}`} onPress={() => onEdit({ kind: 'exam', subject, exam: nextExam })} style={styles.examCard}>
          <Text style={ui.overline}>{nextExam.title.toUpperCase()}</Text>
          <Text style={styles.profileName}>{fullDate.format(new Date(`${nextExam.exam_date}T12:00:00`))}</Text>
          <Text style={styles.subjectStat}>{examIn(nextExam)} · {topics.filter(topic => topic.exam_id === nextExam.id).length} topics</Text>
        </Pressable>
      )}
      <View style={styles.rows}>
        <View style={styles.rowHeading}>
          <Text accessibilityRole="header" style={ui.section}>Exams</Text>
          <TextLink label="Add exam" onPress={() => onEdit({ kind: 'exam', subject })} />
        </View>
        {exams.length === 0 && <Text style={ui.body}>Add an exam to start planning.</Text>}
        {exams.filter(exam => exam.id !== nextExam?.id).map(exam => (
          <Row key={exam.id} title={exam.title} detail={fullDate.format(new Date(`${exam.exam_date}T12:00:00`))}
            onPress={() => onEdit({ kind: 'exam', subject, exam })} />
        ))}
      </View>
      <View style={styles.rows}>
        <View style={styles.rowHeading}>
          <Text accessibilityRole="header" style={ui.section}>Topics</Text>
          <TextLink label="Add topic" onPress={() => onEdit({ kind: 'topic', subject, exam: nextExam })} />
        </View>
        {topics.length === 0 && <Text style={ui.body}>Add the topics you want to practise.</Text>}
        {topics.map(topic => <Row key={topic.id} title={topic.name} onPress={() => onTopic(topic.id)} arrow />)}
      </View>
      {topics.length > 0 && (
        <Button onPress={() => {
          const topic = topics.find(item => item.last_quiz_score === null) ?? topics[0];
          onPractice(topic);
        }}>Practice this subject</Button>
      )}
      <TextLink label="Edit subject" onPress={() => onEdit({ kind: 'subject', subject })} />
    </>
  );
}

export function TopicDetails({ topic, subject, exam, onBack, onEdit, onPractice }: {
  topic: Topic;
  subject: Subject;
  exam?: Exam;
  onBack: () => void;
  onEdit: () => void;
  onPractice: () => void;
}) {
  return (
    <>
      <ScreenHeader onBack={onBack} />
      <View style={styles.title}>
        <Text accessibilityRole="header" style={ui.heading}>{topic.name}</Text>
        <Text style={ui.body}>{subject.name}{exam ? ` · ${exam.title}` : ''}</Text>
      </View>
      <View style={styles.examCard}>
        <Text style={ui.overline}>TOPIC OVERVIEW</Text>
        <Text style={ui.cardTitle}>{['Easy', 'Medium', 'Hard'][topic.difficulty - 1]} · {topic.estimated_hours} hr</Text>
        <Text style={ui.body}>{topic.last_quiz_score === null ? 'Not assessed yet' : `Last quiz: ${topic.last_quiz_score}%`}</Text>
      </View>
      <Button onPress={onPractice}>Practice this topic</Button>
      <TextLink label="Edit topic" onPress={onEdit} />
    </>
  );
}

export function Profile({ data, email, onAvailability, onSettings, onSubjects, signOut }: {
  data: StudyData;
  email: string;
  onAvailability: () => void;
  onSettings: () => void;
  onSubjects: () => void;
  signOut: () => Promise<void>;
}) {
  const studyHours = hours(data.availability.reduce((total, day) => total + day.free_minutes, 0));
  const action = useAction();
  return (
    <>
      <View style={styles.title}>
        <Text accessibilityRole="header" style={ui.heading}>Your space.</Text>
        <Text style={ui.body}>Keep your plan working for you.</Text>
      </View>
      <View style={styles.profileCard}>
        <Text style={styles.profileName}>{data.name || 'StudyMate student'}</Text>
        {email !== '' && <Text style={ui.body}>{email}</Text>}
        <View style={styles.profileBadge}><Text style={styles.subjectStat}>University student</Text></View>
      </View>
      <View style={styles.preferences}>
        <Text accessibilityRole="header" style={ui.section}>Your study preferences</Text>
        <Row title="Study availability" detail={`${studyHours} hours / week`} onPress={onAvailability} />
        <Row title="Settings" detail="Account & app preferences" onPress={onSettings} />
        <Row title="My subjects" detail={`${data.subjects.length} active ${data.subjects.length === 1 ? 'subject' : 'subjects'}`} onPress={onSubjects} />
      </View>
      <View style={styles.logout}>
        {action.error !== '' && <ErrorMessage message={action.error} />}
        <TextLink label={action.busy ? 'Logging out…' : 'Log out'} disabled={action.busy} onPress={() => void action.run(signOut)} />
      </View>
    </>
  );
}

export function Settings({ email, onBack, onAvailability, onInsights }: {
  email: string;
  onBack: () => void;
  onAvailability: () => void;
  onInsights: () => void;
}) {
  return (
    <>
      <ScreenHeader onBack={onBack} />
      <View style={styles.title}>
        <Text accessibilityRole="header" style={ui.heading}>Settings</Text>
        {email !== '' && <Text style={ui.body}>{email}</Text>}
      </View>
      <Row title="Study availability" onPress={onAvailability} />
      <Row title="Quiz history" onPress={onInsights} />
    </>
  );
}

export function Insights({ data, onBack, onPlan, onReview }: {
  data: StudyData;
  onBack: () => void;
  onPlan: () => void;
  onReview: (id: string, name: string) => void;
}) {
  const scores = data.topics.filter(topic => topic.last_quiz_score !== null || topic.priority_score !== null);
  return (
    <>
      <ScreenHeader onBack={onBack} />
      <View style={styles.title}>
        <Text accessibilityRole="header" style={ui.heading}>Know where to focus.</Text>
        <Text style={ui.body}>Based on your latest quiz scores.</Text>
      </View>
      <View style={styles.scoreCard}>
        <Text style={ui.overline}>A SNAPSHOT, NOT A LABEL</Text>
        {scores.length === 0 && <Text style={ui.body}>Complete a quiz to see your topic scores.</Text>}
        {scores.map(topic => {
          const score = topic.last_quiz_score ?? 0;
          return (
            <View key={topic.id} style={styles.rows}>
              <View style={styles.rowHeading}>
                <Text style={ui.label}>{topic.name}</Text>
                <Text style={styles.subjectStat}>{topic.last_quiz_score === null ? 'Not assessed yet' : `${score}%`}</Text>
              </View>
              {topic.last_quiz_score !== null && (
                <View style={styles.scoreTrack}><View style={[styles.scoreValue, { width: `${score}%` }]} /></View>
              )}
              {topic.priority_score !== null && <Text style={styles.meta}>Study priority: {topic.priority_score}</Text>}
            </View>
          );
        })}
      </View>
      <Button onPress={onPlan}>View study schedule</Button>
      <Text accessibilityRole="header" style={ui.section}>Quiz history</Text>
      {data.history.length === 0 && <Text style={ui.body}>Your completed quizzes will appear here.</Text>}
      {data.history.map(attempt => {
        const name = data.topics.find(topic => topic.id === attempt.topic_id)?.name ?? 'Study quiz';
        return (
          <Row key={attempt.id} title={name}
            detail={`${attempt.score}/${attempt.total} correct · ${percent(attempt.score, attempt.total)}%`}
            onPress={() => onReview(attempt.id, name)} />
        );
      })}
    </>
  );
}

function Row({ title, detail, onPress, arrow }: {
  title: string;
  detail?: string;
  onPress: () => void;
  arrow?: boolean;
}) {
  const Icon = arrow ? ArrowRight : ChevronRight;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.row}>
      <View style={styles.rowCopy}>
        <Text style={ui.label}>{title}</Text>
        {detail && <Text style={styles.meta}>{detail}</Text>}
      </View>
      <Icon color={colors.muted} size={19} strokeWidth={2} accessible={false} />
    </Pressable>
  );
}

function TextLink({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="link" disabled={disabled} onPress={onPress} style={styles.textLink}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  title: { gap: 8 },
  meta: { color: colors.muted, fontSize: 13, lineHeight: 18, fontFamily: fonts.regular },
  subjectList: { marginTop: 21, gap: 22 },
  subjectCard: { backgroundColor: colors.white, borderRadius: 13, padding: 19, gap: 5 },
  subjectStats: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 15, marginTop: 12 },
  subjectStat: { color: colors.purpleDark, fontSize: 13, lineHeight: 18, fontFamily: fonts.medium },
  statDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.purpleDark },
  addSubject: { padding: 19, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.fieldBorder, borderRadius: 21, gap: 15 },
  addSubjectHeading: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  addSubjectText: { color: colors.purpleDark, fontSize: 17, lineHeight: 23, fontFamily: fonts.semibold },
  subjectTip: { backgroundColor: colors.lavender, borderRadius: 21, padding: 20, gap: 13, marginTop: 28, paddingBottom: 35 },
  examCard: { padding: 20, borderRadius: 20, backgroundColor: colors.lavender, gap: 9, marginTop: 13 },
  rowHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  rows: { gap: 9 },
  row: { backgroundColor: colors.white, borderRadius: 13, minHeight: 48, paddingVertical: 14, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowCopy: { flex: 1, gap: 5 },
  profileCard: { backgroundColor: colors.lavender, borderRadius: 21, marginTop: 16, padding: 20, gap: 10 },
  profileName: { color: colors.ink, fontSize: 22, lineHeight: 28, fontFamily: fonts.semibold },
  profileBadge: { backgroundColor: colors.white, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, minWidth: '60%', alignSelf: 'flex-start' },
  preferences: { gap: 13, marginTop: 15 },
  logout: { marginTop: 17 },
  textLink: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { color: colors.purpleDark, fontSize: 14, lineHeight: 19, fontFamily: fonts.semibold },
  scoreCard: { padding: 18, backgroundColor: colors.white, borderRadius: 21, gap: 18, marginTop: 15 },
  scoreTrack: { height: 6, overflow: 'hidden', borderRadius: 4, backgroundColor: colors.lavender },
  scoreValue: { height: '100%', borderRadius: 4, backgroundColor: colors.purple },
});
