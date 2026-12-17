import { useCallback, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import {
  dateKey, deleteEntry, examDateLabel, messageFor, saveAvailability, saveExam, saveStudyStartTime, saveSubject, saveTopic,
  type Availability, type Exam, type StudyData, type Subject, type Topic,
} from './studyData';
import { Button, ErrorMessage, Field, Screen, ui } from './ui';

type Editor =
  | { kind: 'subject'; subject?: Subject }
  | { kind: 'exam'; subject: Subject; exam?: Exam }
  | { kind: 'topic'; subject: Subject; exam?: Exam; topic?: Topic };

export type EditTarget = Editor;

export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(messageFor(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, error, run };
}

export function EditEntry({ target, data, onBack, onSaved }: {
  target: EditTarget;
  data: StudyData;
  onBack: () => void;
  onSaved: () => void;
}) {
  const entry = target.kind === 'subject' ? target.subject : target.kind === 'exam' ? target.exam : target.topic;
  const initialName = target.kind === 'exam' ? target.exam?.title : (target.kind === 'subject' ? target.subject?.name : target.topic?.name);
  const [name, setName] = useState(initialName ?? '');
  const [date, setDate] = useState(target.kind === 'exam' ? target.exam?.exam_date ?? '' : '');
  const [examId, setExamId] = useState<string | null>(
    target.kind === 'topic' ? target.topic?.exam_id ?? target.exam?.id ?? null : null,
  );
  const [difficulty, setDifficulty] = useState(target.kind === 'topic' ? target.topic?.difficulty ?? 2 : 2);
  const [hours, setHours] = useState(String(target.kind === 'topic' ? target.topic?.estimated_hours ?? 1 : 1));
  const action = useAction();

  function submit() {
    void action.run(async () => {
      const title = name.trim();
      if (!title) throw new Error(`Enter a ${target.kind} name.`);

      if (target.kind === 'subject') {
        await saveSubject(title, entry?.id);
      } else if (target.kind === 'exam') {
        const parsed = new Date(`${date.trim()}T12:00:00`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ||
          Number.isNaN(parsed.getTime()) || dateKey(parsed) !== date.trim()) {
          throw new Error('Enter a valid exam date in YYYY-MM-DD format.');
        }
        await saveExam({ subject_id: target.subject.id, title, exam_date: date.trim() }, entry?.id);
      } else {
        const estimatedHours = Number(hours);
        if (!/^\d+(\.\d{1,2})?$/.test(hours.trim()) || estimatedHours <= 0 || estimatedHours > 99.99) {
          throw new Error('Enter estimated study hours between 0.01 and 99.99.');
        }
        await saveTopic({
          subject_id: target.subject.id, exam_id: examId, name: title,
          difficulty, estimated_hours: estimatedHours,
        }, entry?.id);
      }
      onSaved();
    });
  }

  function remove() {
    if (!entry) return;
    const warning = {
      subject: 'This also deletes its exams, topics, study sessions, and quiz history.',
      exam: 'Its topics will stay in the subject.',
      topic: 'This also deletes its study sessions and quiz history.',
    }[target.kind];
    const table = { subject: 'subjects', exam: 'exams', topic: 'topics' } as const;
    Alert.alert(`Delete this ${target.kind}?`, warning, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void action.run(async () => {
        await deleteEntry(table[target.kind], entry.id);
        onSaved();
      }) },
    ]);
  }

  return (
    <Screen>
      <Button onPress={onBack} disabled={action.busy} secondary>Back to subjects</Button>
      <Text accessibilityRole="header" style={ui.heading}>{entry ? 'Edit' : 'Add'} {target.kind}</Text>
      {target.kind !== 'subject' && <Text style={ui.body}>{target.subject.name}</Text>}
      <Field
        label={target.kind === 'exam' ? 'Exam title' : target.kind === 'topic' ? 'Topic name' : 'Subject name'}
        value={name}
        onChangeText={setName}
        editable={!action.busy}
        autoCapitalize="sentences"
      />
      {target.kind === 'exam' && (
        <Field label="Exam date (YYYY-MM-DD)" value={date} onChangeText={setDate} editable={!action.busy} />
      )}
      {target.kind === 'topic' && (
        <>
          <Text style={ui.label}>Exam</Text>
          <View style={styles.options}>
            <Button onPress={() => setExamId(null)} disabled={action.busy} secondary={examId !== null}>
              No assigned exam
            </Button>
            {data.exams.filter(exam => exam.subject_id === target.subject.id).map(exam => (
              <Button
                key={exam.id}
                onPress={() => setExamId(exam.id)}
                disabled={action.busy}
                secondary={examId !== exam.id}
              >
                {`${exam.title} · ${examDateLabel(exam.exam_date)}`}
              </Button>
            ))}
          </View>
          <Text style={ui.label}>Difficulty</Text>
          <View style={styles.options}>
            {['Easy', 'Medium', 'Hard'].map((label, index) => (
              <Button
                key={label}
                onPress={() => setDifficulty(index + 1)}
                disabled={action.busy}
                secondary={difficulty !== index + 1}
              >
                {label}
              </Button>
            ))}
          </View>
          <Field
            label="Estimated study hours"
            value={hours}
            onChangeText={setHours}
            keyboardType="decimal-pad"
            editable={!action.busy}
          />
        </>
      )}
      {action.error !== '' && <ErrorMessage message={action.error} />}
      <Button disabled={action.busy} onPress={submit}>
        {action.busy ? 'Saving…' : `Save ${target.kind}`}
      </Button>
      {entry && <Button disabled={action.busy} secondary onPress={remove}>{`Delete ${target.kind}`}</Button>}
    </Screen>
  );
}

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function AvailabilityScreen({ days, studyStartTime, userId, onBack, onSaved, onSignOut }: {
  days: Availability[];
  studyStartTime: string;
  userId: string;
  onBack: () => void;
  onSaved: () => void;
  onSignOut: () => Promise<void>;
}) {
  const [values, setValues] = useState(() => weekdays.map((_, index) =>
    String(days.find(day => day.weekday === index + 1)?.free_minutes ?? 0),
  ));
  const [startTime, setStartTime] = useState(studyStartTime);
  const action = useAction();
  const signOut = useAction();
  const busy = action.busy || signOut.busy;

  return (
    <Screen>
      <Button onPress={onBack} disabled={busy} secondary>Back</Button>
      <Text accessibilityRole="header" style={ui.heading}>Study availability</Text>
      <Text style={ui.body}>Enter your start time and free minutes for each day. Use 0 for a day off.</Text>
      <Field
        label="Study start time (24-hour)"
        value={startTime}
        onChangeText={setStartTime}
        placeholder="18:00"
        editable={!busy}
      />
      {weekdays.map((day, index) => (
        <Field
          key={day}
          label={day}
          value={values[index]}
          onChangeText={value => setValues(previous => previous.map((item, i) => i === index ? value : item))}
          keyboardType="number-pad"
          editable={!busy}
        />
      ))}
      {action.error !== '' && <ErrorMessage message={action.error} />}
      <Button disabled={busy} onPress={() => void action.run(async () => {
        const time = startTime.trim();
        if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
          throw new Error('Enter a start time like 18:00.');
        }
        const changed = values.map((raw, index) => {
          const value = raw.trim();
          if (!/^\d+$/.test(value) || Number(value) > 1440) {
            throw new Error(`Enter minutes between 0 and 1440 for ${weekdays[index]}.`);
          }
          return { weekday: index + 1, free_minutes: Number(value) };
        }).filter(day => day.free_minutes !== days.find(item => item.weekday === day.weekday)?.free_minutes);
        await saveAvailability(changed);
        if (time !== studyStartTime) await saveStudyStartTime(userId, time);
        onSaved();
      })}>
        {action.busy ? 'Saving…' : 'Save availability'}
      </Button>
      {signOut.error !== '' && <ErrorMessage message={signOut.error} />}
      <Button disabled={busy} onPress={() => void signOut.run(onSignOut)} secondary>
        {signOut.busy ? 'Logging out…' : 'Log out'}
      </Button>
    </Screen>
  );
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
