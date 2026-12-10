'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { MetricCard } from '@/components/MetricCard'
import { getWorkoutForDay } from '@/lib/workout-data'
import {
  loadBodyMetricsHistoryFromSupabase,
  loadCompletedSessionsFromSupabase,
  loadTodayCheckInFromSupabase,
  loadTodayWorkoutRecordFromSupabase,
  loadStreakRecordsFromSupabase,
  loadWorkoutHistoryBundleFromSupabase,
  type StreakRecord,
  loadInBodyAssessmentsFromSupabase,
  loadCoachingOverrides,
  saveCoachingOverrides,
  getEffectiveWorkoutDayNumber,
  hasActiveWeeklyReorder,
  getLocalDateString,
  getTomorrowWorkoutLabel,
  getWeeklySettings,
  getWeekStartDate,
  type CompletedSessionRow,
  type WorkoutRow,
  type WeeklySettingsRow,
  type ExerciseLogRow,
  type InBodyRow,
  type CoachingOverrides,
} from '@/lib/storage-supabase'
import {
  EXCUSED_MISS_REASONS,
  generateCoachingReport,
  type CoachingFinding,
} from '@/lib/coaching-engine'
import { buildCoachingOverrides } from '@/lib/weekly-plan-engine'

type BodyMetricRow = {
  id?: string
  date: string
  weight?: number | null
  body_fat?: number | null
  water_percent?: number | null
  waist?: number | null
  chest?: number | null
  thigh?: number | null
  bicep?: number | null
  notes?: string | null
}

type CoachContent = {
  title: string
  body: string
  bullets?: string[]
}

function getGreeting() {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function getTodayPlan(weeklySettings?: WeeklySettingsRow | null) {
  const day = new Date().getDay()
  const effectiveDay = getEffectiveWorkoutDayNumber(day, weeklySettings)
  const workout = getWorkoutForDay(effectiveDay)

  return {
    label: workout.dayName,
    focus: workout.focus,
    duration: workout.estimatedMinutes || 'Planned',
  }
}

function parseLocalDate(dateString: string) {
  const [year, month, day] = dateString.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function getCurrentWeekdays() {
  const today = new Date()
  const currentDay = today.getDay()
  const mondayOffset = currentDay === 0 ? -6 : 1 - currentDay
  const monday = new Date(today)
  monday.setDate(today.getDate() + mondayOffset)
  monday.setHours(0, 0, 0, 0)

  const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

  return labels.map((label, index) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + index)
    return {
      label,
      date: getLocalDateString(date),
    }
  })
}

function localDateStr(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function getWorkoutStreak(sessionDates: string[], restDates: string[] = []) {
  if (!sessionDates.length) return 0

  const restSet = new Set(restDates)

  const uniqueSorted = [...new Set(sessionDates)]
    .map((date) => parseLocalDate(date))
    .sort((a, b) => b.getTime() - a.getTime())

  let streak = 1

  for (let i = 1; i < uniqueSorted.length; i += 1) {
    const prev = uniqueSorted[i - 1]
    const curr = uniqueSorted[i]
    const diffDays = Math.round((prev.getTime() - curr.getTime()) / 86400000)

    if (diffDays === 1) {
      streak += 1
    } else {
      // Saturday and Sunday are scheduled sessions now, so only rest days
      // (governor-mandated, or logged as sick / recovery) can explain a gap.
      let allExplained = true
      for (let d = 1; d < diffDays; d++) {
        const gapDate = new Date(curr)
        gapDate.setDate(curr.getDate() + d)
        const isRestDay = restSet.has(localDateStr(gapDate))
        if (!isRestDay) {
          allExplained = false
          break
        }
      }
      if (allExplained) {
        streak += 1
      } else {
        break
      }
    }
  }

  return streak
}

function buildCoachContent(params: {
  latestMetric: BodyMetricRow | null
  oldestMetric: BodyMetricRow | null
  todayCompletedSession: CompletedSessionRow | null
  todayCheckIn: BodyMetricRow | null
  todayWorkoutRecord: WorkoutRow | null
  lastMeaningfulWorkout: CompletedSessionRow | null
  streakCount: number
  basketballStatus: string
  todayPlan: { label: string; focus: string; duration: string }
  nextWorkoutLabel: string
  loading: boolean
}) {
  const {
    latestMetric,
    oldestMetric,
    todayCompletedSession,
    todayCheckIn,
    todayWorkoutRecord,
    lastMeaningfulWorkout,
    streakCount,
    basketballStatus,
    todayPlan,
    nextWorkoutLabel,
    loading,
  } = params

  const isMonday = new Date().getDay() === 1
  const isThursday = new Date().getDay() === 4

  if (loading) {
    return {
      title: 'Coach',
      body: 'Loading coaching guidance…',
    }
  }

  const weightDelta =
    latestMetric?.weight != null && oldestMetric?.weight != null
      ? Number((latestMetric.weight - oldestMetric.weight).toFixed(1))
      : null

  const bodyFatDelta =
    latestMetric?.body_fat != null && oldestMetric?.body_fat != null
      ? Number((latestMetric.body_fat - oldestMetric.body_fat).toFixed(1))
      : null

  if (todayCompletedSession) {
    return {
      title: 'Coach',
      body: `Today’s workout is already complete. Nice job protecting the routine and keeping momentum moving.`,
      bullets: [
        'Hydrate well and keep the rest of the day simple.',
        'Review the workout if you want to double-check sets, reps, and notes.',
        `Next up: ${nextWorkoutLabel}.`,
      ],
    }
  }

  if (todayWorkoutRecord?.status === 'completed_partial') {
    return {
      title: 'Coach',
      body: `Today’s workout was logged as a partial completion. That still keeps the habit alive and gives you useful training data.`,
      bullets: [
        todayWorkoutRecord.outcome_note
          ? `Why it ended early: ${todayWorkoutRecord.outcome_note}`
          : 'You still moved the week forward.',
        'Use the log to learn what got done instead of treating the day like a loss.',
        `Next up: ${nextWorkoutLabel}.`,
      ],
    }
  }

  if (todayWorkoutRecord?.status === 'alternative_completed') {
    return {
      title: 'Coach',
      body: `Today was logged as an alternative workout, which is still a useful way to keep momentum moving when the original plan does not fit.`,
      bullets: [
        `Alternative: ${todayWorkoutRecord.alternative_reason?.replaceAll('_', ' ') ?? 'logged'}.`,
        todayWorkoutRecord.outcome_note
          ? `Note: ${todayWorkoutRecord.outcome_note}`
          : 'Good job making the day work.',
        `Next up: ${nextWorkoutLabel}.`,
      ],
    }
  }

  if (todayWorkoutRecord?.status === 'missed') {
    return {
      title: 'Coach',
      body: `Today’s workout was marked as missed. Log the day honestly, reset cleanly, and be ready for the next scheduled session.`,
      bullets: [
        `Reason: ${todayWorkoutRecord.miss_reason?.replaceAll('_', ' ') ?? 'logged'}.`,
        todayWorkoutRecord.outcome_note
          ? `Note: ${todayWorkoutRecord.outcome_note}`
          : 'One missed day does not erase momentum.',
        `Next up: ${nextWorkoutLabel}.`,
      ],
    }
  }

  if (isMonday && !todayCheckIn) {
    return {
      title: 'Coach',
      body: `Before you start chasing the week, lock in your Monday check-in. A quick body-metrics update keeps your progress honest and easier to interpret.`,
      bullets: [
        'Complete the Monday check-in near the top of the dashboard.',
        `Then start ${todayPlan.focus}.`,
        'Keep the workout simple—good logging beats overthinking.',
      ],
    }
  }

  if (isThursday && basketballStatus === 'yes') {
    return {
      title: 'Coach',
      body: `Basketball is marked in play for Thursday, so today should stay focused on the plan without adding unnecessary extra fatigue.`,
      bullets: [
        'Finish the planned work first.',
        'Do not chase extra volume just because you feel good.',
        'Save your legs and joints for basketball if that is still on tonight.',
      ],
    }
  }

  if (weightDelta != null && weightDelta < 0 && streakCount >= 2) {
    return {
      title: 'Coach',
      body: `Weight is down ${Math.abs(weightDelta)} lbs from your earliest logged checkpoint, and your current streak is ${streakCount}. That’s meaningful momentum.`,
      bullets: [
        `Today’s focus: ${todayPlan.focus}.`,
        `Planned duration: ${todayPlan.duration}.`,
        'Keep logging cleanly and let consistency keep doing the work.',
      ],
    }
  }

  if (bodyFatDelta != null && bodyFatDelta < 0) {
    return {
      title: 'Coach',
      body: `Body fat is down ${Math.abs(bodyFatDelta)}% from your baseline. Stay steady and let consistency keep doing the work.`,
      bullets: [
        `Today’s focus: ${todayPlan.focus}.`,
        'Do not overcomplicate the session.',
        'Complete the plan before worrying about extras.',
      ],
    }
  }

  if (streakCount >= 3) {
    return {
      title: 'Coach',
      body: `You’re on a ${streakCount}-workout streak. Today is less about hype and more about protecting the streak with another solid, clean session.`,
      bullets: [
        `Today’s focus: ${todayPlan.focus}.`,
        'Accurate set logging matters more than forcing progression.',
        'Complete the planned workout before worrying about anything extra.',
      ],
    }
  }

  if (lastMeaningfulWorkout) {
    return {
      title: 'Coach',
      body: `The priority today is straightforward: get back in, complete the planned session, and keep the routine moving.`,
      bullets: [
        `Planned session: ${todayPlan.focus}.`,
        `Expected duration: ${todayPlan.duration}.`,
        'Use the Start Workout button near the top and keep the flow simple.',
      ],
    }
  }

  return {
    title: 'Coach',
    body: `You’ve got the structure in place. Start stacking workouts and the progress data will begin to tell the story.`,
    bullets: [
      `Today’s focus: ${todayPlan.focus}.`,
      'Focus on completion, not perfection.',
      'Once a few workouts are logged, the coaching gets more useful.',
    ],
  }
}

export default function HomePage() {
  const [metrics, setMetrics] = useState<BodyMetricRow[]>([])
  const [todayCheckIn, setTodayCheckIn] = useState<BodyMetricRow | null>(null)
  const [sessions, setSessions] = useState<CompletedSessionRow[]>([])
  const [workouts, setWorkouts] = useState<WorkoutRow[]>([])
  const [streakRecords, setStreakRecords] = useState<StreakRecord[]>([])
  const [exerciseLogs, setExerciseLogs] = useState<ExerciseLogRow[]>([])
  const [inbodyAssessments, setInbodyAssessments] = useState<InBodyRow[]>([])
  const [todayWorkoutRecord, setTodayWorkoutRecord] = useState<WorkoutRow | null>(null)
  const [weeklySettings, setWeeklySettings] = useState<WeeklySettingsRow | null>(null)
  const [basketballStatus, setBasketballStatus] = useState('unsure')
  const [loading, setLoading] = useState(true)
  const [coachingOverrides, setCoachingOverrides] = useState<CoachingOverrides | null>(null)
  const [planSaving, setPlanSaving] = useState(false)

  useEffect(() => {
    async function load() {
      try {
        const weekStart = getWeekStartDate()

        const [metricRows, sessionRows, todayRow, weekly, todayWorkout, workoutBundle, inbodyRows, savedOverrides, streakRows] =
          await Promise.all([
            loadBodyMetricsHistoryFromSupabase(),
            loadCompletedSessionsFromSupabase(),
            loadTodayCheckInFromSupabase(),
            getWeeklySettings(weekStart),
            loadTodayWorkoutRecordFromSupabase(),
            loadWorkoutHistoryBundleFromSupabase(),
            loadInBodyAssessmentsFromSupabase(),
            loadCoachingOverrides(),
            loadStreakRecordsFromSupabase(),
          ])
        setStreakRecords(streakRows)

        setMetrics(Array.isArray(metricRows) ? metricRows : [])
        setSessions(Array.isArray(sessionRows) ? sessionRows : [])
        setWorkouts(Array.isArray(workoutBundle?.workouts) ? workoutBundle.workouts : [])
        setExerciseLogs(Array.isArray(workoutBundle?.logs) ? workoutBundle.logs : [])
        setInbodyAssessments(Array.isArray(inbodyRows) ? inbodyRows : [])
        setCoachingOverrides(savedOverrides ?? null)
        setTodayCheckIn(todayRow ?? null)
        setTodayWorkoutRecord(todayWorkout ?? null)
        setWeeklySettings(weekly ?? null)
        setBasketballStatus(weekly?.basketball_status ?? 'unsure')
      } catch (error) {
        console.error('Home load error', error)
        setMetrics([])
        setSessions([])
        setWorkouts([])
        setStreakRecords([])
        setExerciseLogs([])
        setInbodyAssessments([])
        setCoachingOverrides(null)
        setTodayCheckIn(null)
        setTodayWorkoutRecord(null)
        setWeeklySettings(null)
        setBasketballStatus('unsure')
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [])

  const latestMetric = useMemo(() => {
    const reversed = [...metrics].reverse()
    return reversed.find((row) => row.weight != null || row.body_fat != null || row.water_percent != null) ?? null
  }, [metrics])
  const oldestMetric = useMemo(() => {
    return metrics.find((row) => row.weight != null || row.body_fat != null || row.water_percent != null) ?? null
  }, [metrics])

  const latestWaist = useMemo(() => {
    const reversed = [...metrics].reverse()
    const row = reversed.find((m) => m.waist != null)
    return row?.waist ?? null
  }, [metrics])

  const greeting = getGreeting()
  const todayPlan = useMemo(() => getTodayPlan(weeklySettings), [weeklySettings])
  const todayDate = getLocalDateString()

  const meaningfulSessions = useMemo(
    () => sessions.filter((session) => (session.duration_minutes ?? 0) >= 5),
    [sessions]
  )

  const countedWorkoutDates = useMemo(() => {
    const dates = new Set<string>()

    meaningfulSessions.forEach((session) => {
      if (session.date) dates.add(session.date)
    })

    const GOVERNOR_REST = new Set(['governor_full_rest', 'governor_walk_only'])

    streakRecords.forEach((workout) => {
      if (!workout.date) return

      if (workout.status === 'alternative_completed' && workout.counts_for_streak) {
        // Governor rest days bridge the gap but don't add to the streak count
        if (!GOVERNOR_REST.has(workout.alternative_reason ?? '')) {
          dates.add(workout.date)
        }
      }

      if (workout.status === 'completed_partial') {
        dates.add(workout.date)
      }
    })

    return [...dates]
  }, [meaningfulSessions, streakRecords])

  const restDates = useMemo(() => {
    const GOVERNOR_REST = new Set(['governor_full_rest', 'governor_walk_only'])
    // These pause the streak: they bridge the gap without adding to the count.
    return streakRecords
      .filter(
        (w) =>
          (w.status === 'alternative_completed' &&
            GOVERNOR_REST.has(w.alternative_reason ?? '')) ||
          (w.status === 'missed' && EXCUSED_MISS_REASONS.has(w.miss_reason ?? ''))
      )
      .map((w) => w.date)
      .filter((d): d is string => Boolean(d))
  }, [streakRecords])

  const todayCompletedSession = useMemo(
    () => meaningfulSessions.find((session) => session.date === todayDate) ?? null,
    [meaningfulSessions, todayDate]
  )

  const lastMeaningfulWorkout = useMemo(() => {
    const countedSet = new Set(countedWorkoutDates)
    return (
      meaningfulSessions.find((session) => countedSet.has(session.date)) ??
      meaningfulSessions[0] ??
      null
    )
  }, [meaningfulSessions, countedWorkoutDates])

  const nextWorkoutLabel = useMemo(
    () => getTomorrowWorkoutLabel(weeklySettings),
    [weeklySettings]
  )

  const weekProgress = useMemo(() => {
    const weekdays = getCurrentWeekdays()
    const completedSet = new Set(countedWorkoutDates)

    return weekdays.map((day) => ({
      ...day,
      completed: completedSet.has(day.date),
    }))
  }, [countedWorkoutDates])

  const perfectWeek = useMemo(() => {
    return weekProgress.every((day) => day.completed)
  }, [weekProgress])

  const streakCount = useMemo(
    () => getWorkoutStreak(countedWorkoutDates, restDates),
    [countedWorkoutDates, restDates]
  )

  const coach = useMemo(
    () =>
      buildCoachContent({
        latestMetric,
        oldestMetric,
        todayCompletedSession,
        todayCheckIn,
        todayWorkoutRecord,
        lastMeaningfulWorkout,
        streakCount,
        basketballStatus,
        todayPlan,
        nextWorkoutLabel,
        loading,
      }),
    [
      latestMetric,
      oldestMetric,
      todayCompletedSession,
      todayCheckIn,
      todayWorkoutRecord,
      lastMeaningfulWorkout,
      streakCount,
      basketballStatus,
      todayPlan,
      nextWorkoutLabel,
      loading,
    ]
  )

  const coachReport = useMemo(() => {
    if (loading) return { findings: [], hasEnoughData: false, dataWeeks: 0, staleDataNote: null }
    return generateCoachingReport({ metrics, workouts, exerciseLogs, inbodyAssessments })
  }, [loading, metrics, workouts, exerciseLogs, inbodyAssessments])

  const pendingOverrides = useMemo(
    () => buildCoachingOverrides(coachReport.findings),
    [coachReport.findings]
  )

  async function handleApplyPlan() {
    if (!pendingOverrides) return
    setPlanSaving(true)
    try {
      await saveCoachingOverrides(pendingOverrides)
      setCoachingOverrides(pendingOverrides)
    } catch (e) {
      console.error('Save coaching overrides error', e)
    } finally {
      setPlanSaving(false)
    }
  }

  async function handleClearPlan() {
    setPlanSaving(true)
    try {
      await saveCoachingOverrides(null)
      setCoachingOverrides(null)
    } catch (e) {
      console.error('Clear coaching overrides error', e)
    } finally {
      setPlanSaving(false)
    }
  }

  const todayAlternative = todayWorkoutRecord?.status === 'alternative_completed'
  const todayMissed = todayWorkoutRecord?.status === 'missed'
  const todayPartial = todayWorkoutRecord?.status === 'completed_partial'
  const hasActiveSwap = hasActiveWeeklyReorder(weeklySettings)

  return (
    <div className="space-y-6 pb-6">
      <div>
        <div className="label">Home</div>

        <h1 className="text-[2.15rem] font-semibold leading-tight tracking-tight text-white">
          {greeting}, Jonathan
        </h1>

        <p className="mt-2 text-[1rem] text-slate-300">
          Today&apos;s plan is already adjusted. No decisions needed.
        </p>
      </div>

      {hasActiveSwap ? (
        <section className="card space-y-3 border border-emerald-500/30">
          <div className="label">Weekly Swap Active</div>
          <p className="text-slate-100">
            This week is using a temporary day swap, so today and tomorrow may not match the normal template.
          </p>
        </section>
      ) : null}

      <section className="card space-y-4">
        <div className="label">Momentum</div>

        <div>
          <div className="label">Week Progress</div>
          <div className="mt-3 flex items-center justify-between gap-2">
            {weekProgress.map((day, index) => (
              <div key={`${day.date}-${index}`} className="flex flex-col items-center gap-2">
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold ${
                    day.completed ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {day.completed ? '✓' : day.label}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="pt-2">
          <div className="label">Streak</div>
          <div className="mt-2 text-[1.3rem] font-semibold text-white">
            {loading ? '...' : `${streakCount} workout${streakCount === 1 ? '' : 's'} in a row`}
          </div>

          {perfectWeek && !loading ? (
            <div className="mt-3 text-[1rem] font-semibold text-emerald-400">
              Perfect week: 7 for 7 🔥
            </div>
          ) : null}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-4">
        <Link
          href="/checkin"
          className={`block w-full rounded-[1.75rem] px-5 py-5 text-center text-[1rem] font-semibold transition ${
            todayCheckIn
              ? 'bg-slate-800 text-slate-100 hover:bg-slate-700'
              : 'bg-white text-slate-900 hover:bg-slate-100'
          }`}
        >
          {todayCheckIn ? 'Check-In Complete ✅' : 'Monday Check-In'}
        </Link>

        <Link
          href="/workout"
          className="block w-full rounded-[1.75rem] bg-emerald-500 px-5 py-5 text-center text-[1rem] font-semibold text-slate-900 transition hover:bg-emerald-400"
        >
          {todayCompletedSession
            ? 'Review Workout'
            : todayAlternative || todayMissed || todayPartial
              ? 'View Today'
              : 'Start Workout'}
        </Link>
      </section>

      <section className="card">
        <div className="label">Today</div>

        {todayCompletedSession ? (
          <>
            <div className="mt-3 text-[1.45rem] font-semibold leading-tight text-white">
              {todayPlan.label}: {todayPlan.focus}
            </div>
            <div className="mt-3 text-[1rem] font-semibold text-emerald-400">
              Completed ✅
            </div>
            <div className="mt-3 text-[0.95rem] text-slate-300">
              {todayCompletedSession.duration_minutes} min actual
            </div>
            <div className="mt-3 text-[0.9rem] text-slate-400">
              Next: {nextWorkoutLabel}
            </div>
          </>
        ) : todayPartial ? (
          <>
            <div className="mt-3 text-[1.45rem] font-semibold leading-tight text-white">
              {todayPlan.label}: Partial Workout Logged
            </div>
            <div className="mt-3 text-[1rem] font-semibold text-emerald-400">
              Partial completed ✅
            </div>
            <div className="mt-3 text-[0.95rem] text-slate-300">
              {todayWorkoutRecord?.outcome_note ?? 'Session saved with partial completion'}
            </div>
            <div className="mt-3 text-[0.9rem] text-slate-400">
              Next: {nextWorkoutLabel}
            </div>
          </>
        ) : todayAlternative ? (
          <>
            <div className="mt-3 text-[1.45rem] font-semibold leading-tight text-white">
              {todayPlan.label}: Alternative Workout Logged
            </div>
            <div className="mt-3 text-[1rem] font-semibold text-emerald-400">
              Alternative completed ✅
            </div>
            <div className="mt-3 text-[0.95rem] text-slate-300">
              {todayWorkoutRecord?.alternative_reason?.replaceAll('_', ' ') ??
                'Alternative workout'}
            </div>
            <div className="mt-3 text-[0.9rem] text-slate-400">
              Next: {nextWorkoutLabel}
            </div>
          </>
        ) : todayMissed ? (
          <>
            <div className="mt-3 text-[1.45rem] font-semibold leading-tight text-white">
              {todayPlan.label}: Workout Missed
            </div>
            <div className="mt-3 text-[1rem] font-semibold text-amber-400">
              Logged for today
            </div>
            <div className="mt-3 text-[0.95rem] text-slate-300">
              {todayWorkoutRecord?.miss_reason?.replaceAll('_', ' ') ?? 'Missed workout'}
            </div>
            <div className="mt-3 text-[0.9rem] text-slate-400">
              Next: {nextWorkoutLabel}
            </div>
          </>
        ) : (
          <>
            <div className="mt-3 text-[1.6rem] font-semibold leading-tight text-white">
              {todayPlan.label}: {todayPlan.focus}
            </div>
            <div className="mt-4 text-[1rem] text-slate-300">{todayPlan.duration}</div>
          </>
        )}
      </section>

      <section className="card space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <div className="label">Weekly Coach Review</div>
          {coachReport.dataWeeks > 0 && !loading ? (
            <span className="text-[10px] text-slate-600">{coachReport.dataWeeks}w of data</span>
          ) : null}
        </div>

        {loading ? (
          <p className="text-sm text-slate-400">Analyzing your data…</p>
        ) : !coachReport.hasEnoughData ? (
          <p className="text-sm text-slate-400">
            {coachReport.staleDataNote ??
              'Keep logging — the review gets more useful after a few weeks of check-ins and workouts.'}
          </p>
        ) : coachReport.findings.length === 0 ? (
          <div className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 text-emerald-400">✓</span>
            <div>
              <p className="text-sm font-semibold text-white">All systems on track</p>
              <p className="mt-1 text-sm text-slate-400">
                No flags this week. Keep training consistently and logging accurately.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {coachReport.findings.map((finding: CoachingFinding, i: number) => (
              <div
                key={i}
                className={`rounded-2xl border p-4 space-y-1.5 ${
                  finding.severity === 'action'
                    ? 'border-rose-500/30 bg-rose-950/20'
                    : finding.severity === 'warning'
                      ? 'border-amber-500/30 bg-amber-950/20'
                      : 'border-slate-700 bg-slate-900/40'
                }`}
              >
                <p
                  className={`text-sm font-semibold ${
                    finding.severity === 'action'
                      ? 'text-rose-300'
                      : finding.severity === 'warning'
                        ? 'text-amber-300'
                        : 'text-slate-200'
                  }`}
                >
                  {finding.title}
                </p>
                <p className="text-sm leading-relaxed text-slate-300">{finding.body}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {(pendingOverrides || coachingOverrides) && !loading ? (
        <section className="card space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="label">Coaching Plan</div>
            {coachingOverrides ? (
              <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                Active · {coachingOverrides.generated_at}
              </span>
            ) : (
              <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-semibold text-amber-400">
                Ready to apply
              </span>
            )}
          </div>

          {coachingOverrides ? (
            <>
              <div className="space-y-2">
                {coachingOverrides.decisions.map((d, i) => (
                  <div key={i} className="rounded-xl border border-slate-700 bg-slate-900/40 px-3 py-3 space-y-0.5">
                    <p className="text-sm font-semibold text-white">{d.change}</p>
                    <p className="text-xs text-slate-500">{d.reason}</p>
                  </div>
                ))}
              </div>
              {pendingOverrides && JSON.stringify(pendingOverrides.decisions.map(d => d.type).sort()) !==
                JSON.stringify(coachingOverrides.decisions.map(d => d.type).sort()) ? (
                <p className="text-xs text-amber-400">New analysis available — tap Update to refresh.</p>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                {pendingOverrides ? (
                  <button
                    type="button"
                    onClick={handleApplyPlan}
                    disabled={planSaving}
                    className="rounded-[1.25rem] bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {planSaving ? 'Saving…' : 'Update Plan'}
                  </button>
                ) : <div />}
                <button
                  type="button"
                  onClick={handleClearPlan}
                  disabled={planSaving}
                  className="rounded-[1.25rem] bg-slate-800 px-4 py-3 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-400">
                Based on current findings, these adjustments are recommended for this week:
              </p>
              <div className="space-y-2">
                {pendingOverrides!.decisions.map((d, i) => (
                  <div key={i} className="rounded-xl border border-slate-700 bg-slate-900/40 px-3 py-3 space-y-0.5">
                    <p className="text-sm font-semibold text-white">{d.change}</p>
                    <p className="text-xs text-slate-500">{d.reason}</p>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={handleApplyPlan}
                disabled={planSaving}
                className="w-full rounded-[1.5rem] bg-emerald-500 px-5 py-4 text-center text-[1rem] font-semibold text-slate-900 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                {planSaving ? 'Applying…' : 'Apply this week'}
              </button>
            </>
          )}
        </section>
      ) : null}

      <section className="card space-y-4">
        <div className="label">{coach.title}</div>
        <p className="text-[1rem] leading-8 text-slate-100">{coach.body}</p>

        {coach.bullets?.length ? (
          <>
            <div className="label pt-2">Focus today</div>
            <ul className="space-y-3 pl-6 text-[0.95rem] leading-7 text-slate-200">
              {coach.bullets.map((bullet, index) => (
                <li key={`${bullet}-${index}`} className="list-disc">
                  {bullet}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <section className="grid grid-cols-3 gap-3">
        <MetricCard
          label="Weight"
          value={loading ? '...' : latestMetric?.weight != null ? `${latestMetric.weight} lb` : '—'}
        />
        <MetricCard
          label="Body Fat"
          value={loading ? '...' : latestMetric?.body_fat != null ? `${latestMetric.body_fat}%` : '—'}
        />
        <MetricCard
          label="Waist"
          value={loading ? '...' : latestWaist != null ? `${latestWaist}"` : '—'}
        />
      </section>

      <section className="grid grid-cols-3 gap-4">
        <div className="card">
          <div className="label">Weekly mode</div>
          <div className="mt-3 text-[1.2rem] font-semibold text-white">recomp steady</div>
        </div>

        <div className="card">
          <div className="label">Thursday basketball</div>
          <div className="mt-3 text-[1.2rem] font-semibold capitalize text-white">
            {basketballStatus}
          </div>
        </div>

        <div className="card">
          <div className="label">Last workout</div>
          <div className="mt-3 text-[1.2rem] font-semibold text-white">
            {loading
              ? '...'
              : lastMeaningfulWorkout?.duration_minutes != null
                ? `${lastMeaningfulWorkout.duration_minutes} min`
                : 'No workout yet'}
          </div>
          <div className="mt-3 text-[0.9rem] text-slate-400">
            {loading ? 'Loading…' : lastMeaningfulWorkout?.date ?? 'No completed session'}
          </div>
        </div>
      </section>
    </div>
  )
}