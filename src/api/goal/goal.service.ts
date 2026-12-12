import { GoalModel, IGoal } from './goal.model'
import { logger } from '../../services/logger.service'
import { DayService } from '../day/day.service'

export class GoalService {
  static async listByUser(userId: string) {
    try {
      const goals = await GoalModel.find({ userId }).sort({ startDate: -1 })
      return goals
    } catch (err) {
      logger.error(`GoalService.listByUser failed for ${userId}`, err)
      throw err
    }
  }

  static async getById(id: string) {
    try {
      const goal = await GoalModel.findById(id)
      return goal
    } catch (err) {
      logger.error(`GoalService.getById failed for ${id}`, err)
      throw err
    }
  }

  static async add(goal: Partial<IGoal> & { userId: string }) {
    try {
      const previous = await GoalModel.findOne({
        userId: goal.userId,
        isSelected: true,
      }).select('dailyCalories startDate')

      const goalToSave = {
        isSelected: true,
        title: goal.title,
        dailyCalories: goal.dailyCalories,
        macros: goal.macros,
        startDate: goal.startDate,
        endDate: goal.endDate,
        target: goal.target,
        targetWeight: goal.targetWeight,
        updatedAt: Date.now(),
        endedAt: null,
        userId: goal.userId,
      }
      await this.setAllGoalsAsNotSelected(goal.userId)
      if (previous?._id) {
        await GoalModel.updateOne(
          { _id: previous._id },
          { $set: { endedAt: Date.now() } }
        )
      }
      const created = await GoalModel.create(goalToSave)
      if (previous?.dailyCalories) {
        await DayService.freezePastDaysGoalCalories(
          goal.userId,
          previous.dailyCalories,
          previous.startDate
        )
      }
      await DayService.stampTodayGoalCalories(
        goal.userId,
        created.dailyCalories
      )

      return created
    } catch (err) {
      logger.error('GoalService.add failed', err)
      throw err
    }
  }

  static async update(id: string, goalToUpdate: Partial<IGoal>) {
    try {
      const existing = await GoalModel.findById(id)
      if (!existing) return null

      const oldCalories = Math.round(Number(existing.dailyCalories) || 0)
      const nextCalories =
        goalToUpdate.dailyCalories == null
          ? oldCalories
          : Math.round(Number(goalToUpdate.dailyCalories) || 0)
      const caloriesChanged = nextCalories > 0 && nextCalories !== oldCalories

      goalToUpdate.updatedAt = Date.now()
      const updated = await GoalModel.findByIdAndUpdate(id, goalToUpdate, {
        new: true,
      })
      if (updated?.isSelected && updated.userId) {
        if (caloriesChanged && oldCalories > 0) {
          await DayService.freezePastDaysGoalCalories(
            updated.userId,
            oldCalories,
            existing.startDate
          )
        }
        await DayService.stampTodayGoalCalories(
          updated.userId,
          updated.dailyCalories
        )
      }
      return updated
    } catch (err) {
      logger.error(`GoalService.update failed for ${id}`, err)
      throw err
    }
  }

  static async remove(id: string) {
    try {
      await GoalModel.findByIdAndDelete(id)
    } catch (err) {
      logger.error(`GoalService.remove failed for ${id}`, err)
      throw err
    }
  }

  static async select(userId: string, goalId: string) {
    try {
      const previous = await GoalModel.findOne({
        userId,
        isSelected: true,
      }).select('dailyCalories startDate')

      await GoalModel.updateMany({ userId }, { $set: { isSelected: false } })

      if (previous?._id && String(previous._id) !== String(goalId)) {
        await GoalModel.updateOne(
          { _id: previous._id },
          { $set: { endedAt: Date.now() } }
        )
      }

      const updated = await GoalModel.findByIdAndUpdate(
        goalId,
        {
          isSelected: true,
          endedAt: null,
          updatedAt: Date.now(),
        },
        { new: true }
      )
      if (previous?.dailyCalories) {
        await DayService.freezePastDaysGoalCalories(
          userId,
          previous.dailyCalories,
          previous.startDate
        )
      }
      if (updated?.dailyCalories) {
        await DayService.stampTodayGoalCalories(userId, updated.dailyCalories)
      }

      return updated
    } catch (err) {
      logger.error(`GoalService.select failed for ${goalId}`, err)
      throw err
    }
  }

  static async setAllGoalsAsNotSelected(userId: string) {
    try {
      await GoalModel.updateMany({ userId }, { $set: { isSelected: false } })
    } catch (err) {
      logger.error(
        `GoalService.setAllGoalsAsNotSelected failed for ${userId}`,
        err
      )
      throw err
    }
  }

  static async removeAllByUserId(userId: string) {
    try {
      await GoalModel.deleteMany({ userId })
    } catch (err) {
      logger.error(`GoalService.removeAllByUserId failed for ${userId}`, err)
      throw err
    }
  }
}
