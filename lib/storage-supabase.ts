import { currentCoachingOverrides } from './weekly-plan-engine'
import type { ExerciseSettings } from './exercise-settings'
import { requireUserId, supabase } from './supabase'
import type { CoachingOverrides } from './weekly-plan-engine'
export type { CoachingOverrides } from './weekly-plan-engine'

export type BodyMetricRow = {
  id?: string
  user_id?: string
  date: string
  weight?: number | null
  body_fat?: number | null
  water_percent?: number | null
  waist?: number | null
  chest?: number | null
  thigh?: number | null
  bicep?: number | null
  notes?: string | null
  created_at?: string
}

export type CompletedSessionRow = {
  id?: string
  user_id?: string
  workout_id?: string | null
  date: string
  duration_minutes?: number | null
  completed_cardio?: boolean
  completed_sauna?: boolean
  created_at?: string
}

export type WorkoutRow = {
  id: string
  user_id?: string
  date: string
  day_name?: string | null
  focus?: string | null
  status?: string | null
  miss_reason?: string | null
  alternative_reason?: string | null
  outcome_note?: string | null
  counts_for_streak?: boolean | null
  estimated_minutes?: number | null
  actual_minutes?: number | null
  warmup_text?: string | null
  cardio_json?: { text?: string } | null
  exercise_order?: string[] | null
  workout_json?: Record<string, unknown> | null
  created_at?: string
}

export type ExerciseLogRow = {
  id?: string
  user_id?: string
  workout_id: string
  exercise_name: string
  exercise_index?: number | null
  set_number: number
  weight?: number | null
  reps?: number | null
  difficulty?: string | null
  discomfort?: string | null
  calibration_feedback?: string | null
  notes?: string | null
  created_at?: string
  /** Not a column: merged in from the workout's workout_json by the history loader. */
  effort?: string | null
}

export type EquipmentPreferences = {
  user_id?: string
  pressing_preference?: string | null
  row_preference?: string | null
  leg_press_preference?: string | null
  overhead_press_preference?: string | null
  core_preference?: string | null
  cardio_preference?: string | null
  coaching_overrides?: CoachingOverrides | null
}

export type WeeklySettingsRow = {
  id?: string
  user_id?: string
  week_start: string
  basketball_status?: string | null
  basketball_timing?: string | null
  basketball_intensity?: string | null
  basketball_impact?: string | null
  basketball_minutes?: number | null
  basketball_active_calories?: number | null
  basketball_avg_hr?: number | null
  friday_sleep_quality?: string | null
  friday_movement_feel?: string | null
  swap_day_one?: number | null
  swap_day_two?: number | null
  day_order_json?: Record<string, number> | null
  created_at?: string
}

export function getLocalDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function getWorkoutLabelForDay(day: number) {
  switch (day) {
    case 0:
      return 'Sunday: Lower Body / Glutes / Core'
    case 1:
      return 'Monday: Chest / Triceps / Shoulders'
    case 2:
      return 'Tuesday: Back / Biceps / Posture'
    case 3:
      return 'Wednesday: Aerobic Run'
    case 4:
      return 'Thursday: Upper Body / Athletic Taper'
    case 5:
      return 'Friday: Glutes / Core / Mobility'
    case 6:
      return 'Saturday: Endurance Run'
    default:
      return 'Next workout'
  }
}

export function getEffectiveWorkoutDayNumber(
  day: number,
  weeklySettings?: WeeklySettingsRow | null
) {
  const orderMap = weeklySettings?.day_order_json
  if (orderMap && typeof orderMap === 'object') {
    const mapped = orderMap[String(day)]
    if (mapped != null && mapped >= 0 && mapped <= 6) {
      return mapped
    }
  }

  const swapDayOne = weeklySettings?.swap_day_one ?? null
  const swapDayTwo = weeklySettings?.swap_day_two ?? null

  if (
    swapDayOne == null ||
    swapDayTwo == null ||
    swapDayOne === swapDayTwo ||
    swapDayOne < 1 ||
    swapDayOne > 5 ||
    swapDayTwo < 1 ||
    swapDayTwo > 5
  ) {
    return day
  }

  if (day === swapDayOne) return swapDayTwo
  if (day === swapDayTwo) return swapDayOne
  return day
}

export function hasActiveWeeklyReorder(weeklySettings?: WeeklySettingsRow | null): boolean {
  const orderMap = weeklySettings?.day_order_json
  if (orderMap && typeof orderMap === 'object') {
    if (Object.entries(orderMap).some(([calDay, workout]) => Number(calDay) !== workout)) {
      return true
    }
  }
  return (
    weeklySettings?.swap_day_one != null &&
    weeklySettings?.swap_day_two != null &&
    weeklySettings.swap_day_one !== weeklySettings.swap_day_two
  )
}

export function getTomorrowWorkoutLabel(weeklySettings?: WeeklySettingsRow | null) {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  const tomorrowDay = tomorrow.getDay()
  const effectiveDay = getEffectiveWorkoutDayNumber(tomorrowDay, weeklySettings)
  return getWorkoutLabelForDay(effectiveDay)
}

export function getWeekStartDate() {
  const now = new Date()
  const day = now.getDay()
  const mondayOffset = day === 0 ? -6 : 1 - day
  const monday = new Date(now)
  monday.setDate(now.getDate() + mondayOffset)
  monday.setHours(0, 0, 0, 0)
  return getLocalDateString(monday)
}

export async function loadBodyMetricsHistoryFromSupabase(): Promise<BodyMetricRow[]> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('body_metrics')
    .select('*')
    .eq('user_id', userId)
    .order('date', { ascending: true })

  if (error) {
    console.error('Supabase body metrics load error:', error)
    return []
  }

  return (data ?? []) as BodyMetricRow[]
}

export async function loadTodayCheckInFromSupabase(date?: string): Promise<BodyMetricRow | null> {
  const userId = await requireUserId()
  const targetDate = date ?? getLocalDateString()

  const { data, error } = await supabase
    .from('body_metrics')
    .select('*')
    .eq('user_id', userId)
    .eq('date', targetDate)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Supabase today check-in load error:', error)
    return null
  }

  return (data as BodyMetricRow | null) ?? null
}

export async function saveBodyMetricToSupabase(payload: {
  date: string
  weight?: number | null
  body_fat?: number | null
  water_percent?: number | null
  waist?: number | null
  chest?: number | null
  thigh?: number | null
  bicep?: number | null
  notes?: string | null
}) {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('body_metrics')
    .insert([
      {
        user_id: userId,
        ...payload,
      },
    ])
    .select()
    .single()

  if (error) {
    console.error('Supabase body metric save error:', error)
    throw error
  }

  return data
}

type ExerciseSetLog = {
  exercise_name: string
  exercise_index: number
  set_number: number
  weight?: number | null
  reps?: number | null
  difficulty?: string | null
  discomfort?: string | null
  notes?: string | null
}

export async function saveWorkoutAndLogsToSupabase(payload: {
  date: string
  day_name: string
  focus: string
  status?: 'completed' | 'completed_partial'
  outcome_note?: string | null
  estimated_minutes?: number | null
  actual_minutes?: number | null
  strength_minutes?: number | null
  cardio_minutes?: number | null
  warmup_text?: string | null
  cardio_text?: string | null
  completed_cardio?: boolean
  exercise_order?: string[]
  exercise_logs: ExerciseSetLog[]
  /** Extra fields merged into workout_json (e.g. run distance and effort). */
  workout_extra?: Record<string, unknown>
}) {
  const userId = await requireUserId()

  const status = payload.status ?? 'completed'
  const countsForStreak = true

  const { data: workout, error: workoutError } = await supabase
    .from('workouts')
    .insert([
      {
        user_id: userId,
        date: payload.date,
        day_name: payload.day_name,
        focus: payload.focus,
        status,
        counts_for_streak: countsForStreak,
        outcome_note: payload.outcome_note ?? null,
        estimated_minutes: payload.estimated_minutes ?? null,
        actual_minutes: payload.actual_minutes ?? null,
        warmup_text: payload.warmup_text ?? null,
        cardio_json: payload.cardio_text ? { text: payload.cardio_text } : null,
        exercise_order: payload.exercise_order ?? [],
        workout_json: {
          focus: payload.focus,
          completed_cardio: payload.completed_cardio ?? false,
          strength_minutes: payload.strength_minutes ?? null,
          cardio_minutes: payload.cardio_minutes ?? null,
          total_minutes: payload.actual_minutes ?? null,
          ...(payload.workout_extra ?? {}),
        },
      },
    ])
    .select()
    .single()

  if (workoutError) {
    console.error('Supabase workout save error:', workoutError)
    throw workoutError
  }

  if (payload.exercise_logs.length) {
    const { error: logsError } = await supabase
      .from('exercise_logs')
      .insert(
        payload.exercise_logs.map((log) => ({
          user_id: userId,
          workout_id: workout.id,
          ...log,
        }))
      )

    if (logsError) {
      console.error('Supabase exercise logs save error:', logsError)
      throw logsError
    }
  }

  const { error: sessionError } = await supabase
    .from('completed_sessions')
    .insert([
      {
        user_id: userId,
        workout_id: workout.id,
        date: payload.date,
        duration_minutes: payload.actual_minutes ?? null,
        completed_cardio: payload.completed_cardio ?? false,
        completed_sauna: false,
      },
    ])

  if (sessionError) {
    console.error('Supabase completed session save error:', sessionError)
    throw sessionError
  }

  return workout
}

export async function loadCompletedSessionsFromSupabase(): Promise<CompletedSessionRow[]> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('completed_sessions')
    .select('*')
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Supabase completed sessions load error:', error)
    return []
  }

  return (data ?? []) as CompletedSessionRow[]
}

export async function loadTodayWorkoutRecordFromSupabase(
  date?: string
): Promise<WorkoutRow | null> {
  const userId = await requireUserId()
  const targetDate = date ?? getLocalDateString()

  const { data, error } = await supabase
    .from('workouts')
    .select('*')
    .eq('user_id', userId)
    .eq('date', targetDate)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Today workout record load error:', error)
    return null
  }

  return (data as WorkoutRow | null) ?? null
}

export async function saveWorkoutOutcomeToSupabase(payload: {
  date: string
  day_name: string
  focus: string
  status: 'alternative_completed' | 'missed'
  miss_reason?: string | null
  alternative_reason?: string | null
  outcome_note?: string | null
  counts_for_streak?: boolean
}) {
  const userId = await requireUserId()
  const existing = await loadTodayWorkoutRecordFromSupabase(payload.date)

  const record = {
    user_id: userId,
    date: payload.date,
    day_name: payload.day_name,
    focus: payload.focus,
    status: payload.status,
    miss_reason: payload.miss_reason ?? null,
    alternative_reason: payload.alternative_reason ?? null,
    outcome_note: payload.outcome_note ?? null,
    counts_for_streak: payload.counts_for_streak ?? false,
  }

  if (existing?.id) {
    const { data, error } = await supabase
      .from('workouts')
      .update(record)
      .eq('id', existing.id)
      .select()
      .single()

    if (error) {
      console.error('Workout outcome update error:', error)
      throw error
    }

    return data as WorkoutRow
  }

  const { data, error } = await supabase
    .from('workouts')
    .insert([record])
    .select()
    .single()

  if (error) {
    console.error('Workout outcome insert error:', error)
    throw error
  }

  return data as WorkoutRow
}

export async function getWeeklySettings(weekStart: string): Promise<WeeklySettingsRow | null> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('weekly_settings')
    .select('*')
    .eq('user_id', userId)
    .eq('week_start', weekStart)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('weekly settings load error', error)
    return null
  }

  return (data as WeeklySettingsRow | null) ?? null
}

export async function saveWeeklyBasketball(weekStart: string, status: string) {
  const userId = await requireUserId()
  const current = await getWeeklySettings(weekStart)

  const payload: WeeklySettingsRow = {
    user_id: userId,
    week_start: weekStart,
    basketball_status: status,
    basketball_timing: current?.basketball_timing ?? null,
    basketball_intensity: current?.basketball_intensity ?? null,
    basketball_impact: current?.basketball_impact ?? null,
    basketball_minutes: current?.basketball_minutes ?? null,
    basketball_active_calories: current?.basketball_active_calories ?? null,
    basketball_avg_hr: current?.basketball_avg_hr ?? null,
    friday_sleep_quality: current?.friday_sleep_quality ?? null,
    friday_movement_feel: current?.friday_movement_feel ?? null,
    swap_day_one: current?.swap_day_one ?? null,
    swap_day_two: current?.swap_day_two ?? null,
    day_order_json: current?.day_order_json ?? null,
  }

  const { error } = await supabase
    .from('weekly_settings')
    .upsert([payload], { onConflict: 'user_id,week_start' })

  if (error) {
    console.error('weekly basketball save error', error)
  }
}

export async function saveWeeklyRecoverySettings(
  weekStart: string,
  updates: Partial<WeeklySettingsRow>
) {
  const userId = await requireUserId()
  const current = await getWeeklySettings(weekStart)

  const payload: WeeklySettingsRow = {
    user_id: userId,
    week_start: weekStart,
    basketball_status: updates.basketball_status ?? current?.basketball_status ?? 'unsure',
    basketball_timing: updates.basketball_timing ?? current?.basketball_timing ?? null,
    basketball_intensity: updates.basketball_intensity ?? current?.basketball_intensity ?? null,
    basketball_impact: updates.basketball_impact ?? current?.basketball_impact ?? null,
    basketball_minutes: updates.basketball_minutes ?? current?.basketball_minutes ?? null,
    basketball_active_calories:
      updates.basketball_active_calories ?? current?.basketball_active_calories ?? null,
    basketball_avg_hr: updates.basketball_avg_hr ?? current?.basketball_avg_hr ?? null,
    friday_sleep_quality:
      updates.friday_sleep_quality ?? current?.friday_sleep_quality ?? null,
    friday_movement_feel:
      updates.friday_movement_feel ?? current?.friday_movement_feel ?? null,
    swap_day_one: updates.swap_day_one ?? current?.swap_day_one ?? null,
    swap_day_two: updates.swap_day_two ?? current?.swap_day_two ?? null,
    day_order_json: current?.day_order_json ?? null,
  }

  const { error } = await supabase
    .from('weekly_settings')
    .upsert([payload], { onConflict: 'user_id,week_start' })

  if (error) {
    console.error('weekly recovery settings save error', error)
    throw error
  }
}

export async function saveWeeklyDaySwap(
  weekStart: string,
  dayOne: number | null,
  dayTwo: number | null
) {
  const userId = await requireUserId()
  const current = await getWeeklySettings(weekStart)

  const payload: WeeklySettingsRow = {
    user_id: userId,
    week_start: weekStart,
    basketball_status: current?.basketball_status ?? 'unsure',
    basketball_timing: current?.basketball_timing ?? null,
    basketball_intensity: current?.basketball_intensity ?? null,
    basketball_impact: current?.basketball_impact ?? null,
    basketball_minutes: current?.basketball_minutes ?? null,
    basketball_active_calories: current?.basketball_active_calories ?? null,
    basketball_avg_hr: current?.basketball_avg_hr ?? null,
    friday_sleep_quality: current?.friday_sleep_quality ?? null,
    friday_movement_feel: current?.friday_movement_feel ?? null,
    swap_day_one: dayOne,
    swap_day_two: dayTwo,
    day_order_json: current?.day_order_json ?? null,
  }

  const { error } = await supabase
    .from('weekly_settings')
    .upsert([payload], { onConflict: 'user_id,week_start' })

  if (error) {
    console.error('weekly day swap save error', error)
    throw error
  }
}

export async function clearWeeklyDaySwap(weekStart: string) {
  return saveWeeklyDaySwap(weekStart, null, null)
}

export async function saveWeeklyDayOrder(
  weekStart: string,
  orderMap: Record<string, number>
) {
  const userId = await requireUserId()
  const current = await getWeeklySettings(weekStart)

  const payload: WeeklySettingsRow = {
    user_id: userId,
    week_start: weekStart,
    basketball_status: current?.basketball_status ?? 'unsure',
    basketball_timing: current?.basketball_timing ?? null,
    basketball_intensity: current?.basketball_intensity ?? null,
    basketball_impact: current?.basketball_impact ?? null,
    basketball_minutes: current?.basketball_minutes ?? null,
    basketball_active_calories: current?.basketball_active_calories ?? null,
    basketball_avg_hr: current?.basketball_avg_hr ?? null,
    friday_sleep_quality: current?.friday_sleep_quality ?? null,
    friday_movement_feel: current?.friday_movement_feel ?? null,
    swap_day_one: null,
    swap_day_two: null,
    day_order_json: orderMap,
  }

  const { error } = await supabase
    .from('weekly_settings')
    .upsert([payload], { onConflict: 'user_id,week_start' })

  if (error) {
    console.error('weekly day order save error', error)
    throw error
  }
}

export async function clearWeeklyDayOrder(weekStart: string) {
  const userId = await requireUserId()
  const current = await getWeeklySettings(weekStart)

  const payload: WeeklySettingsRow = {
    user_id: userId,
    week_start: weekStart,
    basketball_status: current?.basketball_status ?? 'unsure',
    basketball_timing: current?.basketball_timing ?? null,
    basketball_intensity: current?.basketball_intensity ?? null,
    basketball_impact: current?.basketball_impact ?? null,
    basketball_minutes: current?.basketball_minutes ?? null,
    basketball_active_calories: current?.basketball_active_calories ?? null,
    basketball_avg_hr: current?.basketball_avg_hr ?? null,
    friday_sleep_quality: current?.friday_sleep_quality ?? null,
    friday_movement_feel: current?.friday_movement_feel ?? null,
    swap_day_one: null,
    swap_day_two: null,
    day_order_json: null,
  }

  const { error } = await supabase
    .from('weekly_settings')
    .upsert([payload], { onConflict: 'user_id,week_start' })

  if (error) {
    console.error('weekly day order clear error', error)
    throw error
  }
}

export async function loadWorkoutHistoryBundleFromSupabase(): Promise<{
  workouts: WorkoutRow[]
  logs: ExerciseLogRow[]
}> {
  const userId = await requireUserId()

  const { data: workoutsData, error: workoutsError } = await supabase
    .from('workouts')
    .select('*')
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(30)

  if (workoutsError) {
    console.error('Workout history load error:', workoutsError)
    return { workouts: [], logs: [] }
  }

  const workouts = (workoutsData ?? []) as WorkoutRow[]
  const workoutIds = workouts.map((w) => w.id).filter(Boolean)

  if (!workoutIds.length) {
    return { workouts, logs: [] }
  }

  const { data: logsData, error: logsError } = await supabase
    .from('exercise_logs')
    .select('*')
    .eq('user_id', userId)
    .in('workout_id', workoutIds)
    .order('exercise_index', { ascending: true })
    .order('set_number', { ascending: true })

  if (logsError) {
    console.error('Exercise log history load error:', logsError)
    return { workouts, logs: [] }
  }

  return {
    workouts,
    logs: (logsData ?? []) as ExerciseLogRow[],
  }
}

export async function loadExerciseLogHistoryFromSupabase(
  exerciseNames: string[]
): Promise<ExerciseLogRow[]> {
  if (!exerciseNames.length) return []

  const userId = await requireUserId()
  const uniqueNames = [...new Set(exerciseNames)]

  const { data, error } = await supabase
    .from('exercise_logs')
    .select('*')
    .eq('user_id', userId)
    .in('exercise_name', uniqueNames)
    .order('created_at', { ascending: false })
    .limit(300)

  if (error) {
    console.error('Exercise log suggestion load error:', error)
    return []
  }

  const logs = (data ?? []) as ExerciseLogRow[]
  const workoutIds = [...new Set(logs.map((log) => log.workout_id))]
  if (!workoutIds.length) return logs

  const { data: workouts, error: workoutsError } = await supabase
    .from('workouts')
    .select('id, workout_json')
    .eq('user_id', userId)
    .in('id', workoutIds)

  if (workoutsError) {
    // Without effort the engine simply holds weights, which is the safe outcome.
    console.error('Exercise effort load error:', workoutsError)
    return logs
  }

  const effortByWorkout = new Map(
    (workouts ?? []).map((workout) => [
      workout.id as string,
      (workout.workout_json as { effort_by_exercise?: Record<string, string> } | null)
        ?.effort_by_exercise,
    ])
  )

  return logs.map((log) => ({
    ...log,
    effort: effortByWorkout.get(log.workout_id)?.[log.exercise_name] ?? null,
  }))
}

export async function loadEquipmentPreferences(): Promise<EquipmentPreferences | null> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('user_preferences')
    .select('*')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Error loading preferences', error)
    return null
  }

  return data
}

export type InBodyRow = {
  id?: string
  user_id?: string
  assessment_date: string
  weight?: number | null
  smm?: number | null
  body_fat_mass?: number | null
  body_fat_percent?: number | null
  bmi?: number | null
  visceral_fat_level?: number | null
  ecw_tbw?: number | null
  bmr?: number | null
  lean_right_arm?: number | null
  lean_left_arm?: number | null
  lean_trunk?: number | null
  lean_right_leg?: number | null
  lean_left_leg?: number | null
  lean_right_arm_pct?: number | null
  lean_left_arm_pct?: number | null
  lean_trunk_pct?: number | null
  lean_right_leg_pct?: number | null
  lean_left_leg_pct?: number | null
  fat_trunk?: number | null
  image_path?: string | null
  notes?: string | null
  created_at?: string
}

export async function uploadInBodyImage(file: File): Promise<string> {
  const userId = await requireUserId()
  const ext = file.name.split('.').pop() ?? 'jpg'
  const path = `${userId}/${Date.now()}.${ext}`

  const { error } = await supabase.storage
    .from('inbody-images')
    .upload(path, file, { upsert: false })

  if (error) throw error
  return path
}

export async function getInBodyImageSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('inbody-images')
    .createSignedUrl(path, 3600)

  if (error) throw error
  return data.signedUrl
}

export async function saveInBodyAssessment(
  payload: Omit<InBodyRow, 'id' | 'user_id' | 'created_at'>
): Promise<InBodyRow> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('inbody_assessments')
    .insert([{ user_id: userId, ...payload }])
    .select()
    .single()

  if (error) throw error
  return data as InBodyRow
}

export async function loadInBodyAssessmentsFromSupabase(): Promise<InBodyRow[]> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('inbody_assessments')
    .select('*')
    .eq('user_id', userId)
    .order('assessment_date', { ascending: false })

  if (error) {
    console.error('InBody load error:', error)
    return []
  }

  return (data ?? []) as InBodyRow[]
}

export async function saveEquipmentPreferences(prefs: EquipmentPreferences) {
  const userId = await requireUserId()

  const { error } = await supabase
    .from('user_preferences')
    .upsert(
      [
        {
          user_id: userId,
          ...prefs,
        },
      ],
      { onConflict: 'user_id' }
    )

  if (error) {
    console.error('Error saving preferences', error)
  }
}

export async function saveCoachingOverrides(overrides: CoachingOverrides | null): Promise<void> {
  const userId = await requireUserId()

  const { error } = await supabase
    .from('user_preferences')
    .upsert([{ user_id: userId, coaching_overrides: overrides }], { onConflict: 'user_id' })

  if (error) {
    console.error('Error saving coaching overrides', error)
    throw error
  }
}

export async function loadCoachingOverrides(): Promise<CoachingOverrides | null> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('user_preferences')
    .select('coaching_overrides')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Error loading coaching overrides', error)
    return null
  }

  return currentCoachingOverrides(data?.coaching_overrides as CoachingOverrides | null)
}

export async function loadExerciseSettings(): Promise<ExerciseSettings> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('user_preferences')
    .select('exercise_settings')
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle()

  if (error) {
    console.error('Error loading exercise settings', error)
    return {}
  }

  return (data?.exercise_settings as ExerciseSettings | null) ?? {}
}

export async function saveExerciseSettings(settings: ExerciseSettings): Promise<void> {
  const userId = await requireUserId()

  const { error } = await supabase
    .from('user_preferences')
    .upsert([{ user_id: userId, exercise_settings: settings }], { onConflict: 'user_id' })

  if (error) {
    console.error('Error saving exercise settings', error)
    throw error
  }
}

/** Every discomfort entry for these exercises, so a pain block can't age out of recent history. */
export async function loadPainLogsFromSupabase(exerciseNames: string[]): Promise<ExerciseLogRow[]> {
  if (!exerciseNames.length) return []

  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('exercise_logs')
    .select('*')
    .eq('user_id', userId)
    .in('exercise_name', [...new Set(exerciseNames)])
    .not('discomfort', 'is', null)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Pain log load error:', error)
    return []
  }

  return (data ?? []) as ExerciseLogRow[]
}

export type StreakRecord = Pick<
  WorkoutRow,
  'date' | 'status' | 'counts_for_streak' | 'alternative_reason' | 'miss_reason'
>

/** Every workout outcome, so the streak isn't cut off by the recent-history limit. */
export async function loadStreakRecordsFromSupabase(): Promise<StreakRecord[]> {
  const userId = await requireUserId()

  const { data, error } = await supabase
    .from('workouts')
    .select('date, status, counts_for_streak, alternative_reason, miss_reason')
    .eq('user_id', userId)
    .order('date', { ascending: false })

  if (error) {
    console.error('Streak records load error:', error)
    return []
  }

  return (data ?? []) as StreakRecord[]
}
