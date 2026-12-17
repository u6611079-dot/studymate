# StudyMate planner: rules and how it works

Rules: **Arkar Ye Htun** (Logic + QA), "Planner Logic Draft V1", with the team's decisions of 14 Dec 2026.
Code: `supabase/functions/build-plan/index.ts` · Tests: `supabase/tests/planner_test.ts` · Database: migration 6.

Every number below is a named constant at the top of `build-plan/index.ts` (`WEIGHTS`, `URGENCY_BANDS`, …),
so tuning a rule is a one-line change plus re-running the tests.

---

## 1. Priority score (0–100)

```
Priority = 0.4 × Urgency + 0.3 × Difficulty + 0.3 × Weakness
```

| Part | Rule |
|---|---|
| Urgency (days to exam) | 0–1 → 100 · 2–3 → 85 · 4–5 → 65 · 6–7 → 45 · 8–14 → 25 · 15+ → 10 |
| Difficulty | (difficulty ÷ 3) × 100, difficulty is 1–3 → 33.3 / 66.7 / 100 |
| Weakness | 100 − latest quiz %, or **50** if there is no quiz yet |

Example (Arkar): exam in 2 days, difficulty 3, quiz 20% → 0.4×85 + 0.3×100 + 0.3×80 = **88**.

Days are counted in the student's time zone (`profiles.timezone`, default Asia/Bangkok).

## 2. Sessions needed per topic

```
needed = ceil(estimated hours × 60 ÷ 45)   (1.5 h → 2 sessions)
       + 2 if latest quiz < 40 %
       + 1 if latest quiz 40–59 %
       − sessions already done
```

- No quiz yet → no extra sessions (weakness 50 already raises the priority).
- Always **recalculated from scratch**, so extra sessions never pile up across runs.
- **Missed sessions don't count as done**, so they are automatically rescheduled.
- A session that is running right now counts as done (so it isn't planned twice).
- Each time slot counts **once**, even if it was somehow saved as done twice (45 min, not 90).

## 3. Free slots

- Each weekday's `free_minutes ÷ 45` slots (90 min → 2 sessions), **back to back** from the student's
  `study_start_time` (default **18:00**). Example: 18:00, 18:45.
- Only slots that start after "now". Never on or after the exam date. Never past midnight.
- **Never a slot that already has a done or missed session.** If a student marks Wednesday 18:00
  missed before it starts, that time is used up: the session moves to the next free slot before the
  exam, or becomes an at-risk warning if there's no room. (Bug found by Nay, fixed 17 Dec.)
- The database also allows only **one session per student per start time** (migration 8).
- One plan covers **all upcoming exams together**, so two subjects never get the same evening.
- A topic without an exam uses its subject's next exam. Subjects with no upcoming exam are skipped.

## 4. Filling the slots

Slots are filled in time order. Each slot gets:

1. the **highest-priority** topic that still needs sessions (ties: earlier exam, then name),
2. but not the same topic twice in a row on the same evening if another topic fits,
3. **deadline guard:** if a topic of an *earlier* exam has exactly as many usable slots left before its
   exam as sessions it still needs, it goes first. Without this, a far-away hard exam could use up a
   near exam's evenings. Within one exam, priority decides.

Pass 1 allows **1 session per topic per day** (spaced practice). Pass 2 fills remaining slots allowing **2 per day**.

## 5. At-risk warnings

Whatever can't be placed becomes a warning per topic:
> "Elasticity is 1 session short (45 min) before Microeconomics midterm. Add free time or start earlier."

When time runs out within one exam, the **lowest-priority** topics are the ones that come up short.
Other warnings: "no free study time set" and "exam is today".

## 6. Replanning

Same function, run again. The app calls `build-plan` after:
a quiz is submitted · a question is reported · a session is marked missed or done ·
an exam, topic or free time changes · the app opens and the last plan isn't from today.

Saving (`apply_plan`, one database transaction, one run at a time per student):
1. planned sessions that already **ended** become **missed**,
2. **future planned** sessions are replaced by the new plan,
3. **done / missed** history is kept,
4. `topics.priority_score` is updated, and the run is logged in `planner_runs`.

## 7. Worked example (from the proposal)

Microeconomics midterm on Friday, today Monday 10:00, 90 min free every day (8 slots Mon–Thu):

| Topic | Difficulty | Last quiz | Priority | Needed |
|---|---|---|---|---|
| Elasticity | 3 | 40% | 0.4×65 + 30 + 18 = **74** | 3 + 1 = 4 |
| Market structures | 2 | none | 26 + 20 + 15 = **61** | 3 |
| Supply & demand | 1 | 80% | 26 + 10 + 6 = **42** | 2 |

9 needed vs 8 slots →

| | 18:00 | 18:45 |
|---|---|---|
| Mon | Elasticity | Market structures |
| Tue | Elasticity | Market structures |
| Wed | Elasticity | Market structures |
| Thu | Elasticity | Supply & demand |

⚠ Supply & demand is 1 session short (45 min). Same as the proposal slide.

## 8. Tests (32 planner tests, all passing)

`cd supabase && deno test --allow-env --allow-read tests/`

- Rules: urgency bands, extra sessions, Arkar's 88 example, time zones and weekdays
- The worked example above, exactly
- Never on/after exam day; slots already started today are skipped
- Spreading: 1 per day first, then 2; topics mixed within an evening
- Replanning: done reduces need, missed doesn't; running session; a weak quiz adds sessions; running twice = same plan
- Edge cases: no free time; two exams close together; exam passed / today; subject without an exam;
  0% scores and bad inputs; late start time; far exam vs near exam (deadline guard);
  same exam short on time → lowest priority short
- Nay's bug (17 Dec): a missed-early slot isn't rebooked; double "done" counts once; a done-early slot isn't reused; rebuilding never doubles a slot
- Arkar's QA test: the last free slot goes to the earlier exam (deadline guard)
- Performance: 10 exams × 10 topics over 4 months in well under 3 seconds
- The HTTP function: login, errors, what it saves

Live check: `node --env-file=.env scripts/test-plan.mjs`

## 9. Open questions for tuning (after user testing)

- Are the urgency bands and 40/30/30 weights right? (The proposal had 40/25/10 + 10/20/30 + ×0.3.)
- Should there be a short break between back-to-back sessions?
- Should students set a start time per weekday instead of one for all days?
- Should the last day before an exam be a review of every topic?
