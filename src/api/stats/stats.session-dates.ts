import { Set as SetModel } from '../set/set.model'
import { sessionIsraelDate } from '../../utils/israel-date.util'
import { asId, sessionsForUser } from './stats.sessions'

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

export function isMonthKey(value: string) {
  return MONTH_PATTERN.test(value)
}

function datesInMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const dates: string[] = []
  for (let day = 1; day <= lastDay; day += 1) {
    dates.push(`${month}-${String(day).padStart(2, '0')}`)
  }
  return dates
}

function hasSessionWork(session: {
  workoutId?: string | null
  instructionsId?: string | null
}) {
  return Boolean(session.workoutId || session.instructionsId)
}

export async function sessionDatesForMonth(forUserId: string, month: string) {
  const dates = datesInMonth(month)
  const sessions = await sessionsForUser(forUserId, dates)
  const sessionIds = sessions.map((session) => asId(session._id)).filter(Boolean)

  const doneSessionIds = new Set<string>()
  if (sessionIds.length) {
    const doneSets = await SetModel.find({
      userId: forUserId,
      sessionId: { $in: sessionIds },
      isDone: true,
    }).select('sessionId')

    for (const set of doneSets) {
      if (set.sessionId) doneSessionIds.add(String(set.sessionId))
    }
  }

  const marked = new Set<string>()
  for (const session of sessions) {
    const date = sessionIsraelDate(session.date || '')
    if (!date) continue
    if (hasSessionWork(session) || doneSessionIds.has(asId(session._id))) {
      marked.add(date)
    }
  }

  return { dates: [...marked].sort() }
}
