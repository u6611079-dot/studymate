import { useCallback, useEffect, useState } from 'react';
import { Alert, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAction } from './editors';
import {
  answers, loadReview, percent, reportQuestion, startQuiz, submitQuiz,
  type Answer, type PlanChange, type Quiz, type QuizReview, type Topic,
} from './studyData';
import { Button, Card, colors, ErrorMessage, Loading, Screen, ui } from './ui';

export function QuizScreen({ topic, onBack, onSubmitted }: {
  topic: Topic;
  onBack: () => void;
  onSubmitted: (attemptId: string) => void;
}) {
  const [quiz, setQuiz] = useState<Quiz>();
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<Record<string, Answer>>({});
  const action = useAction();
  const orderedQuestions = quiz?.questions;
  const question = orderedQuestions?.[index];
  const finalQuestion = index === (orderedQuestions?.length ?? 0) - 1;
  const allAnswered = orderedQuestions?.every(item => selected[item.id]);

  const leaveQuiz = useCallback(() => {
    if (action.busy) return;
    if (!quiz) {
      onBack();
      return;
    }
    Alert.alert('Leave this quiz?', 'Your answers will be lost.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Leave quiz', style: 'destructive', onPress: onBack },
    ]);
  }, [action.busy, onBack, quiz]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leaveQuiz();
      return true;
    });
    return () => subscription.remove();
  }, [leaveQuiz]);

  return (
    <Screen>
      <Button onPress={leaveQuiz} disabled={action.busy} secondary>Back</Button>
      <Text style={ui.overline}>PRACTICE</Text>
      <Text accessibilityRole="header" style={ui.heading}>{topic.name}</Text>
      {question && orderedQuestions ? (
        <>
          <Text style={ui.body}>Question {index + 1} of {orderedQuestions.length}</Text>
          <View style={styles.progressTrack} accessibilityElementsHidden importantForAccessibility="no">
            <View
              style={[styles.progressValue, { width: `${100 * (index + 1) / orderedQuestions.length}%` }]}
            />
          </View>
          <Text accessibilityRole="header" style={ui.section}>{question.question_text}</Text>
          {question.options.map((option, optionIndex) => {
            const letter = answers[optionIndex];
            const active = selected[question.id] === letter;
            return (
              <Pressable
                key={letter}
                accessibilityRole="radio"
                accessibilityState={{ checked: active, disabled: action.busy }}
                disabled={action.busy}
                onPress={() => setSelected(previous => ({ ...previous, [question.id]: letter }))}
                style={[styles.option, active && styles.selectedOption]}
              >
                <Text style={styles.optionLetter}>{letter}</Text>
                <Text style={styles.optionBody}>{option}</Text>
              </Pressable>
            );
          })}
          {index > 0 && (
            <Button secondary disabled={action.busy} onPress={() => setIndex(index - 1)}>Previous question</Button>
          )}
          {action.error !== '' && <ErrorMessage message={action.error} />}
          {finalQuestion ? (
            <Button disabled={!allAnswered || action.busy} onPress={() => void action.run(async () => {
              if (!quiz) return;
              await submitQuiz(quiz.attempt_id, selected);
              onSubmitted(quiz.attempt_id);
            })}>
              {action.busy ? 'Submitting…' : 'Submit quiz'}
            </Button>
          ) : (
            <Button disabled={!selected[question.id]} onPress={() => setIndex(index + 1)}>Next question</Button>
          )}
        </>
      ) : (
        <>
          <Text style={ui.body}>Five questions. Your score helps identify what to study next.</Text>
          {action.error !== '' && <ErrorMessage message={action.error} />}
          {action.busy ? <Loading message="Generating and checking your quiz…" /> : (
            <Button onPress={() => void action.run(async () => setQuiz(await startQuiz(topic.id)))}>
              {action.error ? 'Try again' : 'Start quiz'}
            </Button>
          )}
        </>
      )}
    </Screen>
  );
}

export function QuizReviewScreen({ attemptId, topicName, changes, planError, topics, onBack, onPlan, onChange }: {
  attemptId: string;
  topicName: string;
  changes?: PlanChange[];
  planError: string;
  topics: Topic[];
  onBack: () => void;
  onPlan: () => void;
  onChange: () => void;
}) {
  const [review, setReview] = useState<QuizReview>();
  const action = useAction();
  const { run } = action;
  const questions = review?.questions ?? [];
  const reportsRemaining = 2 * Math.floor(questions.length / 5) -
    questions.filter(question => question.status === 'reported').length;

  // The result belongs to this mounted attempt. The parent keys this screen by attempt ID.
  useEffect(() => { void run(async () => setReview(await loadReview(attemptId))); }, [attemptId, run]);

  return (
    <Screen>
      <Button onPress={onBack} disabled={action.busy} secondary>Back</Button>
      <Text style={ui.overline}>QUIZ RESULTS</Text>
      <Text accessibilityRole="header" style={ui.heading}>{topicName}</Text>
      {action.busy && !review && <Loading message="Loading your results…" />}
      {action.error !== '' && (
        <>
          <ErrorMessage message={action.error} />
          <Button onPress={() => void run(async () => setReview(await loadReview(attemptId)))} secondary>
            Reload results
          </Button>
        </>
      )}
      {review && (
        <>
          <Card>
            <Text style={ui.section}>{review.attempt.score}/{review.attempt.total} correct</Text>
            <Text style={ui.body}>{percent(review.attempt.score, review.attempt.total)}% topic score</Text>
          </Card>
          {planError !== '' && <ErrorMessage message={planError} />}
          {changes && changes.length > 0 && (
            <Card>
              <Text style={ui.cardTitle}>Your plan has changed</Text>
              {changes.map(({ kind, session }) => (
                <Text key={`${kind}-${session.id}`} style={ui.body}>
                  {kind} · {topics.find(topic => topic.id === session.topic_id)?.name ?? 'Study session'} ·{' '}
                  {new Date(session.start_time).toLocaleString(undefined, {
                    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                  })}
                </Text>
              ))}
            </Card>
          )}
          <Button onPress={onPlan} disabled={action.busy}>View study plan</Button>
          {questions.map(question => {
            const reported = question.status === 'reported';
            const correctIndex = question.correct_option ? answers.indexOf(question.correct_option) : -1;
            const chosenIndex = question.chosen_option ? answers.indexOf(question.chosen_option) : -1;
            return (
              <Card key={question.id}>
                <Text style={ui.overline}>
                  {reported ? 'REPORTED' : question.is_correct ? 'CORRECT' : 'NEEDS REVIEW'}
                </Text>
                <Text style={ui.cardTitle}>{question.position}. {question.question_text}</Text>
                {chosenIndex >= 0 && <Text style={ui.body}>Your answer: {question.options[chosenIndex]}</Text>}
                {correctIndex >= 0 && <Text style={ui.body}>Correct answer: {question.options[correctIndex]}</Text>}
                {question.explanation && <Text style={ui.body}>{question.explanation}</Text>}
                {!reported && reportsRemaining > 0 && (
                  <Button
                    secondary
                    disabled={action.busy}
                    onPress={() => Alert.alert(
                      'Report this question?',
                      'It will stop counting toward your score.',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Report', onPress: () => void run(async () => {
                          await reportQuestion(question.id);
                          onChange();
                          setReview(await loadReview(attemptId));
                        }) },
                      ],
                    )}
                  >
                    Report question
                  </Button>
                )}
              </Card>
            );
          })}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  progressTrack: { height: 7, borderRadius: 4, backgroundColor: colors.lavender },
  progressValue: { height: '100%', borderRadius: 4, backgroundColor: colors.purple },
  option: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.white,
    borderColor: colors.fieldBorder,
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
  },
  selectedOption: { backgroundColor: colors.lavender, borderColor: colors.purple },
  optionLetter: { color: colors.purpleDark, fontSize: 16, fontWeight: '700' },
  optionBody: { flex: 1, color: colors.ink, fontSize: 16, lineHeight: 22 },
});
