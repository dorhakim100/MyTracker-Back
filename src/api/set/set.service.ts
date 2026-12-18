import { Set, ISet } from './set.model'
import { logger } from '../../services/logger.service'
import mongoose from 'mongoose'
import { SetFilter } from '@/types/Exercise/Set'
import { aggregateVolume } from './set.volume'
import { countsInVolume } from './set-type'
import { buildSetChart, SetChartViewBy } from './set.chart'
import {
  ChartRange,
  daysAgo,
  rangeDayCount,
} from '../../utils/chart-series.util'

export class SetService {
  /**
   * Ensures RPE and RIR are mutually exclusive.
   * If RIR has an actual value, RPE should be undefined.
   * If RPE has an actual value, RIR should be undefined.
   */
  private static sanitizeRpeRir(set: Partial<ISet>): Partial<ISet> {
    const sanitized: any = { ...set }

    // Check if RIR has an actual value (not null/undefined)
    const hasRir = sanitized.rir?.actual != null

    // Check if RPE has an actual value (not null/undefined)
    const hasRpe = sanitized.rpe?.actual != null

    if (hasRir && hasRpe) {
      return sanitized
    } else if (hasRir) {
      // If RIR exists, remove RPE (set to undefined so it's not included)
      sanitized.rpe = undefined
    } else if (hasRpe) {
      // If RPE exists, remove RIR (set to undefined so it's not included)
      sanitized.rir = undefined
    } else {
      // If neither has actual value, remove both
      sanitized.rpe = undefined
      sanitized.rir = undefined
    }

    // Remove undefined fields to ensure they're not saved
    Object.keys(sanitized).forEach((key) => {
      if (sanitized[key] === undefined) {
        delete sanitized[key]
      }
    })

    return sanitized
  }
  static async query(filterBy: SetFilter = {}) {
    try {
      const {
        from: fromRaw,
        to: toRaw,
        skip: skipRaw,
        limit: limitRaw,
        calculation,
        ...rest
      } = filterBy
      const from = fromRaw ? new Date(fromRaw) : undefined
      const skip = Number(skipRaw) || 0
      const limit = Number(limitRaw) || 0

      const criteria: Record<string, unknown> = { ...rest, isDone: true }
      if (from) criteria.createdAt = { $gte: from }
      logger.info('criteria', criteria)

      let query = Set.find(criteria)
      query = query.sort({ createdAt: -1, setNumber: 1 })

      const isVolume =
        calculation === 'daily_volume' || calculation === 'weekly_volume'
      if (!isVolume && skip > 0) query = query.skip(skip)
      if (!isVolume && limit > 0) query = query.limit(limit)

      const sets = await query
      if (isVolume) {
        return aggregateVolume(
          sets
            .filter((set) => countsInVolume(set))
            .map((set) => ({
              createdAt: set.get('createdAt') as Date | undefined,
              weight: set.weight,
              reps: set.reps,
            })),
          calculation
        )
      }
      return sets
    } catch (err) {
      logger.error('Failed to query sets', err)
      throw err
    }
  }

  static async getChart(
    userId: string,
    exerciseId: string,
    range: ChartRange,
    viewBy: SetChartViewBy
  ) {
    try {
      const count = rangeDayCount(range)
      const from = count ? daysAgo(count) : new Date(0)
      const sets = await Set.find({
        userId,
        exerciseId,
        isDone: true,
        createdAt: { $gte: from },
      })
        .select({ createdAt: 1, weight: 1, reps: 1, type: 1 })
        .sort({ createdAt: -1, setNumber: 1 })
        .lean()

      return buildSetChart(
        sets.filter((set) => countsInVolume(set)),
        range,
        viewBy
      )
    } catch (err) {
      logger.error('Failed to get set chart', err)
      throw err
    }
  }

  static async getById(setId: string) {
    try {
      const set = await Set.findById(setId)
      return set
    } catch (err) {
      logger.error(`Failed to get set ${setId}`, err)
      throw err
    }
  }

  static async getBySessionId(sessionId: string) {
    try {
      const sets = await Set.find({ sessionId }).sort({
        exerciseId: 1,
        setNumber: 1,
      })
      return sets
    } catch (err) {
      logger.error(`Failed to get sets by session id ${sessionId}`, err)
      throw err
    }
  }

  static async getBySessionIdAndExerciseId(
    sessionId: string,
    exerciseId: string
  ) {
    try {
      const sets = await Set.find({ sessionId, exerciseId }).sort({
        setNumber: 1,
      })
      return sets
    } catch (err) {
      logger.error(
        `Failed to get sets by session id ${sessionId} and exercise id ${exerciseId}`,
        err
      )
      throw err
    }
  }

  static async add(set: Partial<ISet>) {
    try {
      const sanitizedSet = this.sanitizeRpeRir(set)
      const addedSet = await Set.create(sanitizedSet)
      return addedSet
    } catch (err) {
      logger.error('Failed to add set', err)
      throw err
    }
  }
  static async bulkSave(sets: Partial<ISet>[]) {
    try {
      const sanitizedSets = sets.map((set) => this.sanitizeRpeRir(set))
      const savedSets = await Set.insertMany(sanitizedSets)
      return savedSets
    } catch (err) {
      logger.error('Failed to bulk save sets', err)
      throw err
    }
  }

  static async update(setId: string, setToUpdate: Partial<ISet>) {
    try {
      const sanitizedSet = this.sanitizeRpeRir(setToUpdate)
      delete (sanitizedSet as { setNumber?: number }).setNumber
      delete (sanitizedSet as { setId?: string }).setId
      delete (sanitizedSet as { _id?: string })._id

      // Build update object with $unset for fields that need to be removed
      const update: any = { ...sanitizedSet }
      const unset: any = {}

      // If RPE/RIR were in the update but removed by sanitization, unset them
      if (
        !('rpe' in sanitizedSet) &&
        ('rpe' in setToUpdate || 'rir' in setToUpdate)
      ) {
        unset.rpe = ''
      }
      if (
        !('rir' in sanitizedSet) &&
        ('rpe' in setToUpdate || 'rir' in setToUpdate)
      ) {
        unset.rir = ''
      }

      if (Object.keys(unset).length > 0) {
        update.$unset = unset
      }

      const set = await Set.findByIdAndUpdate(setId, update, {
        new: true,
      })
      return set
    } catch (err) {
      logger.error(`Failed to update set ${setId}`, err)
      throw err
    }
  }

  static async renumber(orderedSetIds: string[], skipId = '') {
    await Promise.all(
      orderedSetIds.map((id, index) => {
        if (!id || id === skipId) return Promise.resolve()
        return Set.updateOne({ _id: id }, { $set: { setNumber: index + 1 } })
      })
    )
  }

  static async remove(setId: string, orderedSetIds: string[] = []) {
    try {
      await Set.findByIdAndDelete(setId)
      await this.renumber(orderedSetIds, setId)
    } catch (err) {
      logger.error(`Failed to remove set ${setId}`, err)
      throw err
    }
  }

  static async removeBySessionId(sessionId: string) {
    try {
      await Set.deleteMany({ sessionId })
    } catch (err) {
      logger.error(`Failed to remove sets by session id ${sessionId}`, err)
      throw err
    }
  }

  static async removeBySessionIdAndExerciseId(
    sessionId: string,
    exerciseId: string
  ) {
    try {
      await Set.deleteMany({ sessionId, exerciseId })
    } catch (err) {
      logger.error(
        `Failed to remove sets by session id ${sessionId} and exercise id ${exerciseId}`,
        err
      )
      throw err
    }
  }

  static async addSets(sets: Omit<ISet, keyof mongoose.Document>[]) {
    try {
      const sanitizedSets = sets.map((set) => this.sanitizeRpeRir(set))
      return Set.insertMany(sanitizedSets)
    } catch (err) {
      logger.error(`Failed to add sets`, err)
      throw err
    }
  }

  static async saveBySessionIdAndExerciseIdAndSetIndex(
    sessionId: string,
    exerciseId: string,
    setIndex: number,
    set: Partial<ISet>
  ) {
    try {
      const setId = (set as { setId?: string }).setId
      if (setId) return this.update(setId, set)

      const sanitizedSet = this.sanitizeRpeRir(set)

      // Build update object with $unset for fields that need to be removed
      const update: any = { ...sanitizedSet }
      const unset: any = {}

      // If RPE/RIR were in the update but removed by sanitization, unset them
      if (!('rpe' in sanitizedSet) && ('rpe' in set || 'rir' in set)) {
        unset.rpe = ''
      }
      if (!('rir' in sanitizedSet) && ('rpe' in set || 'rir' in set)) {
        unset.rir = ''
      }

      if (Object.keys(unset).length > 0) {
        update.$unset = unset
      }

      const savedSet = await Set.findOneAndUpdate(
        { sessionId, exerciseId, setNumber: setIndex + 1 },
        update,
        { new: true }
      )
      return savedSet
    } catch (err) {
      logger.error(
        `Failed to save set by session id and exercise id and set index`,
        err
      )
      throw err
    }
  }

  static async addBySessionIdAndExerciseIdAndSetIndex(
    sessionId: string,
    exerciseId: string,
    setIndex: number,
    set: Partial<ISet>
  ) {
    try {
      const sanitizedSet = this.sanitizeRpeRir(set)
      const addedSet = await Set.create({
        ...sanitizedSet,
        sessionId,
        exerciseId,
        setNumber: setIndex + 1,
      })
      return addedSet
    } catch (err) {
      logger.error(
        `Failed to add set by session id and exercise id and set index`,
        err
      )
      throw err
    }
  }

  static async removeBySessionIdAndExerciseIdAndSetIndex(
    sessionId: string,
    exerciseId: string,
    setIndex: number,
    orderedSetIds: string[] = []
  ) {
    try {
      await Set.deleteOne({ sessionId, exerciseId, setNumber: setIndex + 1 })
      await this.renumber(orderedSetIds)
    } catch (err) {
      logger.error(
        `Failed to remove set by session id and exercise id and set index`,
        err
      )
      throw err
    }
  }
}
