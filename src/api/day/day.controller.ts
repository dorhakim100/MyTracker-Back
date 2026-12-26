import { Request, Response } from 'express'
import { DayGoal } from './day.model'
import { DayService } from './day.service'
import { IntakePageService } from './intake-page.service'
import { isMonthKey } from '../health/activity-dates'

export class DayController {
  static async intake(req: Request, res: Response) {
    const { userId, frame, end } = req.query as {
      userId?: string
      frame?: string
      end?: string
    }
    try {
      if (!userId || !frame || !IntakePageService.isFrame(frame)) {
        return res.status(400).send({ err: 'Invalid intake page request' })
      }
      const page = await IntakePageService.getPage(userId, frame, end)
      return res.json(page)
    } catch {
      return res.status(500).send({ err: 'Failed to get intake' })
    }
  }

  static async intakeDates(req: Request, res: Response) {
    const { userId, month } = req.query as {
      userId?: string
      month?: string
    }
    try {
      if (!userId || !month || !isMonthKey(month)) {
        return res.status(400).send({ err: 'Invalid intake dates request' })
      }
      const dates = await IntakePageService.goalDatesForMonth(userId, month)
      return res.json(dates)
    } catch {
      return res.status(500).send({ err: 'Failed to get intake dates' })
    }
  }

  static async get(req: Request, res: Response) {
    const { date, userId } = req.query as { date: string; userId: string }
    try {
      const days = await DayService.getByUserAndDate(userId, date)

      res.json(days)
    } catch (err: any) {
      res.status(500).send({ err: 'Failed to get days' })
    }
  }

  static async upsert(req: Request, res: Response) {
    try {
      const { userId, date, logs, calories, goalCalories } = req.body
      const day = await DayService.upsertFromLoggedToday({
        userId,
        date,
        logs,
        calories,
        goalCalories,
      })
      res.json(day)
    } catch (err: any) {
      res.status(400).send({ err: err.message || 'Failed to upsert day' })
    }
  }

  static async lookup(req: Request, res: Response) {
    const { userId, date } = req.query as { userId?: string; date?: string }
    try {
      if (!userId || !date) {
        return res.status(400).send({ err: 'Invalid day lookup' })
      }
      const day = await DayService.findByUserAndDate(userId, date)
      return res.json(day)
    } catch {
      return res.status(500).send({ err: 'Failed to look up day' })
    }
  }

  static async saveDayGoal(req: Request, res: Response) {
    const { userId, date, dayGoal } = req.body as {
      userId?: string
      date?: string
      dayGoal?: DayGoal
    }
    try {
      const goal = readDayGoal(dayGoal)
      if (!userId || !date || !goal) {
        return res.status(400).send({ err: 'Invalid day goal' })
      }
      const day = await DayService.saveDayGoal(userId, date, goal)
      return res.json(day)
    } catch {
      return res.status(400).send({ err: 'Failed to save day goal' })
    }
  }

  static async getById(req: Request, res: Response) {
    try {
      const day = await DayService.getById(req.params.id)
      if (!day) return res.status(404).send({ err: 'Day not found' })
      res.json(day)
    } catch (err: any) {
      res.status(500).send({ err: 'Failed to get day' })
    }
  }

  static async getByDate(req: Request, res: Response) {
    try {
      const { userId } = req.params
      const { date } = req.query as { date: string }
      const day = await DayService.getByUserAndDate(userId, date)
      if (!day) return res.status(404).send({ err: 'Day not found' })
      res.json(day)
    } catch (err: any) {
      res.status(500).send({ err: 'Failed to get day' })
    }
  }

  static async listByUser(req: Request, res: Response) {
    try {
      const { userId } = req.params
      const limit = parseInt(String(req.query.limit || '30'), 10)
      const days = await DayService.listByUser(userId, limit)
      res.json(days)
    } catch (err: any) {
      res.status(500).send({ err: 'Failed to list days' })
    }
  }

  static async update(req: Request, res: Response) {
    try {
      const day = await DayService.update(req.body)
      res.json(day)
    } catch (err: any) {
      res.status(500).send({ err: 'Failed to update day' })
    }
  }
}

function readDayGoal(value: DayGoal | undefined): DayGoal | null {
  if (!value) return null
  const calories = Math.round(Number(value.calories))
  const protein = Math.round(Number(value.protein))
  const carbs = Math.round(Number(value.carbs))
  const fat = Math.round(Number(value.fat))
  const numbers = [calories, protein, carbs, fat]
  if (!numbers.every((n) => Number.isFinite(n) && n >= 0)) return null
  const fiber = readOptionalGrams(value.fiber)
  const sugar = readOptionalGrams(value.sugar)
  return {
    calories,
    protein,
    carbs,
    fat,
    ...(fiber !== undefined && { fiber }),
    ...(sugar !== undefined && { sugar }),
  }
}

function readOptionalGrams(value: number | undefined | null) {
  if (value == null) return undefined
  const grams = Math.round(Number(value))
  if (!Number.isFinite(grams) || grams < 0) return undefined
  return grams
}
