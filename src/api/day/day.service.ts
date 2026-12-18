import { Day, DayGoal, IDay } from './day.model'
import mongoose from 'mongoose'
import { logger } from '../../services/logger.service'
import { LoggedToday } from '@/types/LoggedToday/LoggedToday'
import { getDateFromISO } from '../../services/utils'
import { User } from '../user/user.model'
import { GoalModel } from '../goal/goal.model'
import { todayKey } from '../health/activity-dates'

export class DayService {
  static async stampTodayGoalCalories(userId: string, goalCalories: number) {
    const calories = Math.round(Number(goalCalories) || 0)
    if (!userId || !calories) return

    try {
      await Day.updateOne(
        { userId, date: todayKey() },
        { $set: { goalCalories: calories } }
      )
    } catch (err) {
      logger.error('DayService.stampTodayGoalCalories failed', err)
      throw err
    }
  }

  /**
   * Freeze days in the previous goal's window to that calorie target so charts
   * keep the old band after a calorie edit / goal switch.
   * `sinceStartMs` limits the stamp to that goal's start → yesterday.
   */
  static async freezePastDaysGoalCalories(
    userId: string,
    goalCalories: number,
    sinceStartMs?: number
  ) {
    const calories = Math.round(Number(goalCalories) || 0)
    if (!userId || !calories) return

    const dateFilter: { $lt: string; $gte?: string } = { $lt: todayKey() }
    if (sinceStartMs != null) {
      dateFilter.$gte = keyFromMs(sinceStartMs)
    }

    try {
      await Day.updateMany(
        {
          userId,
          date: dateFilter,
          $or: [
            { goalCalories: { $exists: false } },
            { goalCalories: null },
            { goalCalories: 0 },
          ],
        },
        { $set: { goalCalories: calories } }
      )
    } catch (err) {
      logger.error('DayService.freezePastDaysGoalCalories failed', err)
      throw err
    }
  }

  static async upsertFromLoggedToday(params: {
    userId: string
    date: string
    logs: Array<string | mongoose.Types.ObjectId | { _id: string }>
    calories: number
    goalCalories?: number
  }): Promise<IDay> {
    try {
      const { userId, date, logs, calories, goalCalories } = params
      const logIdsAsStrings = (logs || [])
        .map((id: any) => {
          if (!id) return null
          if (typeof id === 'string') return id
          if (id instanceof mongoose.Types.ObjectId) return id.toString()
          if (typeof id === 'object' && id._id) return String(id._id)
          return null
        })
        .filter(Boolean) as string[]

      const $set: {
        logs: string[]
        calories: number
        goalCalories?: number
      } = { logs: logIdsAsStrings, calories }
      const stamped = Math.round(Number(goalCalories) || 0)
      if (stamped > 0) $set.goalCalories = stamped

      const day = await Day.findOneAndUpdate(
        { userId, date },
        { $set },
        { new: true, upsert: true }
      )
      return day
    } catch (err) {
      logger.error('DayService.upsertFromLoggedToday failed', err)
      throw err
    }
  }

  static async getById(dayId: string): Promise<IDay | null> {
    try {
      //   return await Day.findById(dayId)
      const day = await Day.aggregate([
        { $match: { _id: new mongoose.Types.ObjectId(dayId) } },

        {
          $addFields: {
            logsIds: {
              $map: {
                input: { $ifNull: ['$logs', []] },
                as: 'id',
                in: {
                  $cond: [
                    { $eq: [{ $type: '$$id' }, 'objectId'] },
                    '$$id',
                    {
                      $cond: [
                        { $eq: [{ $type: '$$id' }, 'string'] },
                        { $toObjectId: '$$id' },
                        {
                          $cond: [
                            { $eq: [{ $type: '$$id' }, 'object'] },
                            { $toObjectId: '$$id._id' },
                            null,
                          ],
                        },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
        {
          $addFields: {
            logsIds: {
              $filter: {
                input: '$logsIds',
                as: 'id',
                cond: { $ne: ['$$id', null] },
              },
            },
          },
        },
        {
          $lookup: {
            from: 'logs',
            localField: 'logsIds',
            foreignField: '_id',
            as: 'logs',
          },
        },
        { $addFields: { logs: '$logs' } },
        { $project: { logsIds: 0 } },
      ])

      return day[0]
    } catch (err) {
      logger.error(`DayService.getById failed for ${dayId}`, err)
      throw err
    }
  }

  static async getByUserAndDate(
    userId: string,
    date: string
  ): Promise<IDay | null> {
    try {
      const dateFromISO = getDateFromISO(date)
      const dayStartMs = new Date(`${dateFromISO}T00:00:00.000Z`).getTime()
      const dayEndMs = new Date(`${dateFromISO}T23:59:59.999Z`).getTime()

      const isDayExisting = await Day.findOne({ userId, date: dateFromISO })
      const goals = await GoalModel.find({
        userId,
        startDate: { $lte: dayEndMs },
      })
        .select('dailyCalories startDate endDate endedAt isSelected')
        .lean()
      const covering = pickGoalForDay(goals, dayStartMs, dayEndMs)
      const resolvedCalories = Math.round(
        Number(covering?.dailyCalories) || 0
      )
      const storedCalories = Math.round(
        Number(isDayExisting?.goalCalories) || 0
      )
      // Keep an existing stamp; only fill when missing. Never overwrite a
      // historical day with the currently selected goal's calories.
      const goalCalories = storedCalories || resolvedCalories

      if (!isDayExisting) {
        await Day.create({
          userId,
          date: dateFromISO,
          goalCalories: goalCalories || undefined,
        })
      } else if (!storedCalories && resolvedCalories) {
        await Day.updateOne(
          { _id: isDayExisting._id },
          { $set: { goalCalories: resolvedCalories } }
        )
      }

      const [day] = await Day.aggregate([
        { $match: { userId, date: dateFromISO } },
        {
          $addFields: {
            logObjectIds: {
              $map: {
                input: { $ifNull: ['$logs', []] },
                as: 'id',
                in: {
                  $cond: [
                    { $eq: [{ $type: '$$id' }, 'string'] },
                    { $toObjectId: '$$id' },
                    null,
                  ],
                },
              },
            },
          },
        },
        {
          $addFields: {
            logObjectIds: {
              $filter: {
                input: '$logObjectIds',
                as: 'id',
                cond: { $ne: ['$$id', null] },
              },
            },
          },
        },
        {
          $lookup: {
            from: 'logs',
            localField: 'logObjectIds',
            foreignField: '_id',
            as: 'logs',
          },
        },
        {
          $lookup: {
            from: 'weights',
            let: { uid: '$userId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$userId', '$$uid'] },
                      { $gte: ['$createdAt', dayStartMs] },
                      { $lte: ['$createdAt', dayEndMs] },
                    ],
                  },
                },
              },
              { $sort: { createdAt: -1 } },
              { $limit: 1 },
            ],
            as: 'weightArray',
          },
        },
        {
          $addFields: {
            weight: { $arrayElemAt: ['$weightArray', 0] },
            goalCalories: {
              $ifNull: ['$goalCalories', goalCalories || null],
            },
          },
        },
        { $project: { logObjectIds: 0, weightArray: 0 } },
      ])

      const today = getDateFromISO(new Date().toISOString())
      if (day && dateFromISO === today) {
        await User.updateOne(
          { _id: userId, loggedToday: { $ne: String(day._id) } },
          { $set: { loggedToday: String(day._id) } }
        )
      }

      return day || null
    } catch (err) {
      logger.error(
        `DayService.getByUserAndDate failed for user ${userId} date ${date}`,
        err
      )
      throw err
    }
  }

  static async listByUser(userId: string, limit = 30): Promise<IDay[]> {
    console.log('listByUser', userId, limit)
    try {
      const days = await Day.aggregate([
        { $match: { userId } },
        { $sort: { date: -1 } },
        { $limit: limit },
        {
          $addFields: {
            logObjectIds: {
              $map: {
                input: { $ifNull: ['$logs', []] },
                as: 'id',
                in: {
                  $cond: [
                    { $eq: [{ $type: '$$id' }, 'string'] },
                    { $toObjectId: '$$id' },
                    null,
                  ],
                },
              },
            },
          },
        },
        {
          $addFields: {
            logObjectIds: {
              $filter: {
                input: '$logObjectIds',
                as: 'id',
                cond: { $ne: ['$$id', null] },
              },
            },
          },
        },
        {
          $lookup: {
            from: 'logs',
            localField: 'logObjectIds',
            foreignField: '_id',
            as: 'logs',
          },
        },
        { $project: { logObjectIds: 0 } },
      ])
      return days
    } catch (err) {
      logger.error(`DayService.listByUser failed for ${userId}`, err)
      throw err
    }
  }

  static getDefaultLoggedToday() {
    return {
      _id: new mongoose.Types.ObjectId().toString() as string,
      date: getDateFromISO(new Date().toISOString()),
      logs: [],
      calories: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
  }

  static async add(day: IDay, userId: string) {
    try {
      const addedDay = await Day.create({ ...day, userId })
      return addedDay
    } catch (err) {
      logger.error('DayService.add failed', err)
      throw err
    }
  }

  static async update(day: Partial<IDay>, userId?: string) {
    try {
      const dayId = day._id

      let dayToUpdate: Partial<IDay> & { userId?: string }

      if (userId) {
        dayToUpdate = { ...day, userId }
      } else {
        dayToUpdate = day
      }

      const updatedDay = await Day.findByIdAndUpdate(
        dayId,
        { ...dayToUpdate },
        { new: true }
      )
      return updatedDay
    } catch (err) {
      logger.error('DayService.update failed', err)
      throw err
    }
  }

  /** Existing day, or nothing. Does not insert and does not stamp calories. */
  static async findByUserAndDate(userId: string, date: string) {
    const key = dayKey(date)
    if (!userId || !key) return null
    return Day.findOne({ userId, date: key }).lean()
  }

  /** Creates the day only here. Leaves logs, eaten calories, and goalCalories. */
  static async saveDayGoal(userId: string, date: string, dayGoal: DayGoal) {
    const key = dayKey(date)
    if (!userId || !key) throw new Error('Invalid day goal')

    const existing = await Day.findOne({ userId, date: key })
    if (existing) {
      await Day.updateOne({ _id: existing._id }, { $set: { dayGoal } })
      return Day.findById(existing._id).lean()
    }

    const created = await Day.create({
      userId,
      date: key,
      logs: [],
      calories: 0,
      dayGoal,
    })

    if (key === todayKey()) {
      await User.updateOne(
        { _id: userId, loggedToday: { $ne: String(created._id) } },
        { $set: { loggedToday: String(created._id) } }
      )
    }

    return created
  }
}

type GoalForDay = {
  dailyCalories?: number
  startDate?: number
  endDate?: number | null
  endedAt?: number | null
  isSelected?: boolean
}

/** Goal that covered this day. `endedAt` / `endDate` may be undefined. */
function pickGoalForDay(
  goals: GoalForDay[],
  dayStartMs: number,
  dayEndMs: number
): GoalForDay | null {
  let match: GoalForDay | null = null
  for (const goal of goals) {
    if (goal.startDate == null || goal.startDate > dayEndMs) continue
    const endMs = goal.endedAt ?? goal.endDate
    if (endMs != null && endMs < dayStartMs) continue
    if (!match || (goal.startDate ?? 0) > (match.startDate ?? 0)) {
      match = goal
    }
  }
  if (match) return match

  let selected: GoalForDay | null = null
  for (const goal of goals) {
    if (!goal.isSelected || goal.startDate == null) continue
    if (goal.startDate > dayEndMs) continue
    if (
      !selected ||
      (goal.startDate ?? 0) > (selected.startDate ?? 0)
    ) {
      selected = goal
    }
  }
  return selected
}

function dayKey(date: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date
  return getDateFromISO(date)
}

function keyFromMs(ms: number) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
  }).format(new Date(ms))
}
