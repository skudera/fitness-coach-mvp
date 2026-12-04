'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  rectSwappingStrategy,
  arraySwap,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { getWeekPlan, getTargetForExercise, applyCardioPreference } from '@/lib/workout-data'
import {
  detectBasketballLoad,
  getFridayOutputLabel,
  getFridayOutputType,
  getFridayOutputWhy,
  getFridayWorkoutFromOutput,
} from '@/lib/recovery-governor'
import {
  getEffectiveWorkoutDayNumber,
  getWeekStartDate,
  getWeeklySettings,
  loadEquipmentPreferences,
  loadExerciseSettings,
  loadInBodyAssessmentsFromSupabase,
  loadCoachingOverrides,
  saveWeeklyDayOrder,
  clearWeeklyDayOrder,
  type WeeklySettingsRow,
  type InBodyRow,
  type CoachingOverrides,
} from '@/lib/storage-supabase'
import { getInBodyDayNotes } from '@/lib/coaching-engine'
import { applyExerciseSettings, type ExerciseSettings } from '@/lib/exercise-settings'

function getDayEmphasis(dayName: string) {
  switch (dayName) {
    case 'Sunday':
      return 'Primary lower-body day. Own the eccentric on leg press, bias hamstrings and glutes, and keep leg extensions only if the knee is happy.'
    case 'Monday':
      return 'Primary chest day. Press with control and stay pain-free. Fly and lateral raise are conditional — skip them if the shoulder objects.'
    case 'Tuesday':
      return 'Primary back and lat day. Squeeze the shoulder blades on every row and keep core work anti-rotation and controlled.'
    case 'Wednesday':
      return 'Aerobic run at a conversational pace. This is not race pace.'
    case 'Thursday':
      return 'Second chest and back day for the athletic taper. Quality reps; Y raises stay light and pain-free.'
    case 'Friday':
      return 'Light athletic support: stability, glutes and mobility. Finish fresh for Saturday.'
    case 'Saturday':
      return 'Endurance run. Relaxed effort, walk instead if recovery is poor.'
    default:
      return null
  }
}

function getExerciseCoachingTags(dayName: string, exerciseName: string) {
  const name = exerciseName.toLowerCase()
  const tags: string[] = []

  if (
    name.includes('chest press machine') ||
    name.includes('smith machine incline chest press') ||
    name.includes('vertical traction machine') ||
    name.includes('lat pulldown') ||
    name.includes('leg press')
  ) {
    tags.push('3-sec eccentric')
  }

  if (name.includes('cable crunch') || name.includes('ab machine') || name.includes('dead-bug')) {
    tags.push('high-tension core')
  }

  if (dayName === 'Sunday' && name.includes('hamstring curl')) {
    tags.push('posterior chain priority')
  }

  if (dayName === 'Sunday' && (name.includes('glute bridge') || name.includes('abductor machine'))) {
    tags.push('glute support')
  }

  if (dayName === 'Thursday' && name.includes('lateral raise')) {
    tags.push('strict form')
  }

  if (
    name.includes('chest press machine') ||
    name.includes('smith machine incline chest press') ||
    name.includes('vertical traction machine') ||
    name.includes('lat pulldown') ||
    name.includes('row') ||
    name.includes('hack squat') ||
    name.includes('leg press')
  ) {
    tags.push('form-first progression')
  }

  return tags
}

function shortFocus(focus: string) {
  const first = focus.split(' / ')[0].replace(' (Outdoor)', '')
  if (/endurance run/i.test(first)) return 'Long run'
  if (/run/i.test(first)) return 'Run'
  return first
}

const weekdayOptions = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
]

// Template 0 (Sunday) is a falsy id, so drag ids are strings.
const dragId = (templateDay: number) => `day-${templateDay}`

function SortableWorkoutCard({
  id,
  calendarLabel,
  isSelected,
  isReordered,
  focus,
  onClick,
}: {
  id: string
  calendarLabel: string
  isSelected: boolean
  isReordered: boolean
  focus: string
  onClick: () => void
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })

  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onClick}
      style={{ transform: CSS.Transform.toString(transform), transition, touchAction: 'none' }}
      {...attributes}
      {...listeners}
      className={`relative rounded-xl px-0.5 py-2.5 text-center select-none transition ${
        isDragging ? 'opacity-40 scale-95' : ''
      } ${
        isSelected
          ? 'bg-emerald-500 text-slate-950'
          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
      }`}
    >
      <div className="text-xs font-semibold">{calendarLabel}</div>
      <div className={`mt-1 break-words text-[9px] font-medium leading-tight ${isSelected ? 'text-slate-800' : 'text-slate-400'}`}>
        {shortFocus(focus)}
      </div>
      {isReordered ? (
        <div className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-emerald-400" />
      ) : null}
    </button>
  )
}

export default function PlanPage() {
  const weekPlan = useMemo(() => getWeekPlan(), [])
  const [selectedDay, setSelectedDay] = useState<number>(() => {
    return new Date().getDay()
  })
  const [weeklySettings, setWeeklySettings] = useState<WeeklySettingsRow | null>(null)
  const [exerciseSettings, setExerciseSettings] = useState<ExerciseSettings>({})
  const [cardioPreference, setCardioPreference] = useState<string | null>(null)
  const [slotOrder, setSlotOrder] = useState<number[]>([1, 2, 3, 4, 5, 6, 0])
  const [latestInBody, setLatestInBody] = useState<InBodyRow | null>(null)
  const [coachingOverrides, setCoachingOverrides] = useState<CoachingOverrides | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  useEffect(() => {
    async function loadWeekly() {
      try {
        const weekStart = getWeekStartDate()
        loadExerciseSettings().then(setExerciseSettings).catch(console.error)
        const [weekly, prefs, inbodyRows, overrides] = await Promise.all([
          getWeeklySettings(weekStart),
          loadEquipmentPreferences(),
          loadInBodyAssessmentsFromSupabase(),
          loadCoachingOverrides(),
        ])
        setWeeklySettings(weekly ?? null)
        setCardioPreference(prefs?.cardio_preference ?? null)
        setLatestInBody(inbodyRows[0] ?? null)
        setCoachingOverrides(overrides ?? null)
      } catch (error) {
        console.error('Plan page weekly settings load error', error)
        setWeeklySettings(null)
        setCardioPreference(null)
      }
    }
    loadWeekly()
  }, [])

  useEffect(() => {
    const order = weekdayOptions.map(({ day }) =>
      getEffectiveWorkoutDayNumber(day, weeklySettings)
    )
    setSlotOrder(order)
  }, [weeklySettings])

  const isReorderActive = useMemo(
    () => slotOrder.some((workoutDay, i) => workoutDay !== weekdayOptions[i].day),
    [slotOrder]
  )

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = slotOrder.findIndex((d) => dragId(d) === active.id)
    const newIndex = slotOrder.findIndex((d) => dragId(d) === over.id)
    if (oldIndex < 0 || newIndex < 0) return
    const newOrder = arraySwap(slotOrder, oldIndex, newIndex)
    setSlotOrder(newOrder)

    const weekStart = getWeekStartDate()
    const isDefault = newOrder.every((workoutDay, i) => workoutDay === weekdayOptions[i].day)

    try {
      if (isDefault) {
        await clearWeeklyDayOrder(weekStart)
      } else {
        const orderMap: Record<string, number> = {}
        weekdayOptions.forEach(({ day }, i) => {
          orderMap[String(day)] = newOrder[i]
        })
        await saveWeeklyDayOrder(weekStart, orderMap)
      }
      const refreshed = await getWeeklySettings(weekStart)
      setWeeklySettings(refreshed)
    } catch (error) {
      console.error('Save day order error', error)
      setSlotOrder(slotOrder)
    }
  }

  async function handleResetOrder() {
    const weekStart = getWeekStartDate()
    try {
      await clearWeeklyDayOrder(weekStart)
      const refreshed = await getWeeklySettings(weekStart)
      setWeeklySettings(refreshed)
    } catch (error) {
      console.error('Reset day order error', error)
    }
  }

  const detectedLoad = useMemo(() => detectBasketballLoad({
    minutes: weeklySettings?.basketball_minutes ?? 0,
    activeCalories: weeklySettings?.basketball_active_calories ?? 0,
    avgHr: weeklySettings?.basketball_avg_hr ?? 0,
  }), [weeklySettings])

  return (
    <div className="space-y-6 pb-6">
      <div>
        <div className="label">Weekly Plan</div>
        <h1 className="text-2xl font-semibold tracking-tight">Preview your workouts</h1>
      </div>

      {/* Drag-and-drop reorder grid */}
      <section className="card space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="label">This Week</div>
          {isReorderActive ? (
            <button
              type="button"
              onClick={handleResetOrder}
              className="rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 transition hover:bg-slate-700"
            >
              Reset Order
            </button>
          ) : null}
        </div>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={slotOrder.map(dragId)} strategy={rectSwappingStrategy}>
            <div className="grid grid-cols-7 gap-1">
              {weekdayOptions.map(({ day, label }, index) => {
                const workoutDay = slotOrder[index]
                const workout = weekPlan.find((item) => item.day === workoutDay)?.workout
                return (
                  <SortableWorkoutCard
                    key={workoutDay}
                    id={dragId(workoutDay)}
                    calendarLabel={label}
                    isSelected={selectedDay === day}
                    isReordered={workoutDay !== day}
                    focus={workout?.focus ?? ''}
                    onClick={() => setSelectedDay(day)}
                  />
                )
              })}
            </div>
          </SortableContext>
        </DndContext>

        <p className="text-center text-[10px] text-slate-600">Drag to reorder · tap to expand</p>
      </section>

      {/* Week overview accordion — all 7 days visible */}
      <div className="space-y-2">
        {weekdayOptions.map(({ day, label }, index) => {
          const workoutDay = slotOrder[index]
          const baseWorkout =
            weekPlan.find((item) => item.day === workoutDay)?.workout ??
            weekPlan.find((item) => item.day === 1)!.workout
          const isReordered = workoutDay !== day
          const isExpanded = selectedDay === day
          const emphasis = getDayEmphasis(baseWorkout.dayName)

          const fridayOutput =
            baseWorkout.dayName === 'Friday'
              ? getFridayOutputType({
                  basketballStatus: weeklySettings?.basketball_status ?? null,
                  basketballTiming: weeklySettings?.basketball_timing ?? null,
                  basketballImpact: weeklySettings?.basketball_impact ?? null,
                  fridaySleepQuality: weeklySettings?.friday_sleep_quality ?? null,
                  basketballMinutes: weeklySettings?.basketball_minutes ?? null,
                  basketballActiveCalories: weeklySettings?.basketball_active_calories ?? null,
                  basketballAvgHr: weeklySettings?.basketball_avg_hr ?? null,
                })
              : null

          const displayWorkout = applyExerciseSettings(
            baseWorkout.dayName === 'Friday' && fridayOutput
              ? getFridayWorkoutFromOutput(fridayOutput, cardioPreference)
              : baseWorkout,
            exerciseSettings
          )

          return (
            <div
              key={day}
              className={`rounded-2xl border transition-colors ${
                isExpanded
                  ? 'border-emerald-500/30 bg-slate-900'
                  : 'border-slate-700 bg-slate-900/40'
              }`}
            >
              {/* Row header — always visible, tap to expand */}
              <button
                type="button"
                onClick={() => setSelectedDay(isExpanded ? -1 : day)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`w-7 shrink-0 text-xs font-bold ${
                      isExpanded ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    {label}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-100">
                      {displayWorkout.focus}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {displayWorkout.kind === 'run'
                        ? displayWorkout.estimatedMinutes
                        : `${displayWorkout.exercises.length} exercises · ${displayWorkout.estimatedMinutes}`}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {isReordered ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  ) : null}
                  <span
                    className={`text-lg text-slate-500 transition-transform duration-200 ${
                      isExpanded ? 'rotate-90' : ''
                    }`}
                  >
                    ›
                  </span>
                </div>
              </button>

              {/* Expanded content */}
              {isExpanded ? (
                <div className="space-y-4 border-t border-slate-700/60 px-4 pb-4 pt-3">
                  {/* Reorder note */}
                  {isReordered ? (
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2">
                      <p className="text-xs text-amber-300">
                        This slot normally shows{' '}
                        {weekPlan.find((item) => item.day === day)?.workout.dayName} — swapped this week.
                      </p>
                    </div>
                  ) : null}

                  {/* InBody-informed day notes */}
                  {(() => {
                    const inbodyNotes = getInBodyDayNotes(displayWorkout.dayName, latestInBody)
                    if (!inbodyNotes.length) return null
                    return (
                      <div className="rounded-xl border border-blue-500/20 bg-blue-950/20 px-3 py-2.5 space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-blue-400">
                          InBody insight
                        </div>
                        {inbodyNotes.map((note, i) => (
                          <p key={i} className="text-xs text-slate-300 leading-relaxed">
                            {note}
                          </p>
                        ))}
                      </div>
                    )
                  })()}

                  {/* Emphasis */}
                  {emphasis ? (
                    <p className="text-sm leading-relaxed text-slate-400">{emphasis}</p>
                  ) : null}

                  {/* Warmup */}
                  <div>
                    <div className="label mb-1.5">Warmup</div>
                    <p className="text-sm text-slate-300">{displayWorkout.warmup}</p>
                  </div>

                  {/* Run plan */}
                  {displayWorkout.kind === 'run' && displayWorkout.run ? (
                    <div>
                      <div className="label mb-2">Run</div>
                      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-300">
                        <li>{displayWorkout.run.warmupWalkMinutes} min brisk walk</li>
                        <li>
                          {displayWorkout.run.walkMinutes > 0
                            ? `${displayWorkout.run.rounds} × (${displayWorkout.run.jogMinutes} min easy jog + ${displayWorkout.run.walkMinutes} min walk)`
                            : `${displayWorkout.run.rounds * displayWorkout.run.jogMinutes} min continuous easy jog`}
                        </li>
                        <li>{displayWorkout.run.cooldownWalkMinutes} min easy walk</li>
                      </ol>
                      {(() => {
                        const add = coachingOverrides?.cardio_add_minutes?.[displayWorkout.dayName]
                        if (!add) return null
                        return (
                          <p className="mt-1 text-xs font-semibold text-emerald-400">
                            + {add} min coaching plan adjustment
                          </p>
                        )
                      })()}
                    </div>
                  ) : null}

                  {/* Exercise list */}
                  {displayWorkout.exercises.length ? (
                  <div>
                    <div className="label mb-2">Exercises</div>
                    <div className="space-y-2">
                      {displayWorkout.exercises.map((exercise) => {
                        const target = getTargetForExercise(exercise, displayWorkout)
                        const tags = getExerciseCoachingTags(displayWorkout.dayName, exercise)
                        return (
                          <div
                            key={exercise}
                            className={`rounded-xl border px-3 py-2.5 ${
                              coachingOverrides?.priority_exercises.includes(exercise)
                                ? 'border-emerald-500/30 bg-emerald-950/20'
                                : 'border-slate-700/60 bg-slate-800/50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="text-sm text-slate-100">{exercise}</span>
                                {coachingOverrides?.priority_exercises.includes(exercise) ? (
                                  <span className="shrink-0 text-[10px] font-semibold text-emerald-400">
                                    priority
                                  </span>
                                ) : null}
                              </div>
                              <span className="shrink-0 rounded-full bg-slate-700 px-2.5 py-1 text-xs text-slate-300">
                                {target.sets} × {target.reps}
                              </span>
                            </div>
                            {tags.length ? (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {tags.map((tag) => (
                                  <span
                                    key={`${exercise}-${tag}`}
                                    className="text-[10px] font-semibold text-emerald-400"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  ) : null}

                  {/* Mobility */}
                  {displayWorkout.mobility ? (
                    <div>
                      <div className="label mb-1.5">Mobility finish</div>
                      <p className="text-sm text-slate-300">{displayWorkout.mobility}</p>
                    </div>
                  ) : null}

                  {/* Cardio */}
                  {displayWorkout.kind !== 'run' ? (
                  <div>
                    <div className="label mb-1.5">Cardio</div>
                    <p className="text-sm text-slate-300">
                      {applyCardioPreference(displayWorkout.cardio, cardioPreference)}
                    </p>
                    {(() => {
                      const add = coachingOverrides?.cardio_add_minutes?.[displayWorkout.dayName]
                      if (!add) return null
                      return (
                        <p className="mt-1 text-xs font-semibold text-emerald-400">
                          + {add} min coaching plan adjustment
                        </p>
                      )
                    })()}
                  </div>
                  ) : null}

                  {/* Friday governor summary */}
                  {baseWorkout.dayName === 'Friday' ? (
                    <div className="rounded-xl border border-slate-700 bg-slate-900/60 px-3 py-3 space-y-1.5">
                      <div className="label">Friday Governor</div>
                      <div className="text-sm text-slate-300">
                        Basketball:{' '}
                        <span className="capitalize text-white">
                          {weeklySettings?.basketball_status ?? 'not answered'}
                        </span>
                      </div>
                      {weeklySettings?.basketball_status === 'yes' ? (
                        <>
                          <div className="text-sm text-slate-300">
                            Detected load:{' '}
                            <span className="capitalize text-white">{detectedLoad}</span>
                          </div>
                          <div className="text-sm text-slate-300">
                            Morning feel:{' '}
                            <span className="capitalize text-white">
                              {weeklySettings?.friday_sleep_quality?.replaceAll('_', ' ') ?? 'not set'}
                            </span>
                          </div>
                        </>
                      ) : null}
                      {fridayOutput ? (
                        <div className="mt-2 rounded-lg bg-slate-800/60 px-3 py-2">
                          <div className="text-xs font-semibold text-emerald-400">
                            {getFridayOutputLabel(fridayOutput)}
                          </div>
                          <p className="mt-1 text-xs text-slate-400">
                            {getFridayOutputWhy(fridayOutput)}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600">
                      Weight goes up only when every set tops the range: clean, Easy or Moderate, no discomfort
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      <Link
        href="/workout"
        className="block w-full rounded-[1.75rem] bg-emerald-500 px-5 py-5 text-center text-[1rem] font-semibold text-slate-900 transition hover:bg-emerald-400"
      >
        Go to Workout
      </Link>
    </div>
  )
}
