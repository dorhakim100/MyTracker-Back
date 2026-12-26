import mongoose from 'mongoose'

import { User, IUser } from './user.model'
import {
  applyDailyStepsGoalUpdate,
  DEFAULT_DAILY_STEPS_GOAL,
  normalizeUserDetails,
  type UserDetailsFields,
} from './user-details.util'
import { sanitizeUserUpdate } from './user-update.util'
import { logger } from '../../services/logger.service'
import { Goal } from '@/types/Goal/Goal'
import { GoalService } from '../goal/goal.service'
import { LogService } from '../log/log.service'
import { WeightService } from '../weight/weight.service'
import { TrainerRequestService } from '../trainer-request/trainer-request.service'
import { WorkoutService } from '../workout/workout.service'
import { DayService } from '../day/day.service'
import { IntakePageService } from '../day/intake-page.service'
import { ActivityPageService } from '../health/activity-page.service'
import type { ActivityVendor } from '../health/activity-day.model'
import { getDateFromISO } from '../../services/utils'

const streakTypes = {
  steps: 'steps',
  consumed: 'consumed',
  burned: 'burned',
} as const

export class UserService {
  static async query(filterBy: { txt?: string; searchingUserId?: string }) {
    try {
      const users = await User.aggregate([
        {
          $match: {
            // search by fullname or email
            $or: [
              { fullname: { $regex: filterBy.txt, $options: 'i' } },
              { email: { $regex: filterBy.txt, $options: 'i' } },
            ],
            // exclude the user who is searching
            _id: { $ne: new mongoose.Types.ObjectId(filterBy.searchingUserId) },
          },
        },

        { $project: { password: 0 } },
      ])
      return users
    } catch (err) {
      logger.error('Failed to query users', err)
      throw err
    }
  }

  static async getPublicProfile(userId: string) {
    const user = await User.findById(userId)
      .select(
        'email details.fullname details.imgUrl details.avatarIcon details.gender isWorkoutsPublic'
      )
      .lean()
    if (!user) return null
    if (user.isWorkoutsPublic === false) return null
    return {
      _id: String(user._id),
      email: user.email || '',
      details: {
        fullname: user.details?.fullname || '',
        imgUrl: user.details?.imgUrl || '',
        avatarIcon: user.details?.avatarIcon || '',
        gender: user.details?.gender || 'male',
      },
      isWorkoutsPublic: true,
    }
  }

  static async getById(userId: string, vendor?: ActivityVendor) {
    try {
      const today = getDateFromISO(new Date().toISOString())
      const dayObject = await DayService.getByUserAndDate(userId, today)

      const [user] = await User.aggregate([
        // 1) Find the user
        { $match: { _id: new mongoose.Types.ObjectId(userId) } },

        // 2) Hide password
        { $project: { password: 0 } },

        // 3) Normalize `loggedToday` -> ObjectId | null (handles string/ObjectId/missing)
        {
          $set: {
            _loggedTodayOid: {
              $switch: {
                branches: [
                  {
                    case: {
                      $and: [
                        { $eq: [{ $type: '$loggedToday' }, 'string'] },
                        {
                          $regexMatch: {
                            input: '$loggedToday',
                            regex: '^[0-9a-fA-F]{24}$',
                          },
                        },
                      ],
                    },
                    then: { $toObjectId: '$loggedToday' },
                  },
                  {
                    case: { $eq: [{ $type: '$loggedToday' }, 'objectId'] },
                    then: '$loggedToday',
                  },
                ],
                default: null,
              },
            },
          },
        },

        // 4) Lookup Day by normalized id; inside, keep date & calories and populate logs
        {
          $lookup: {
            from: 'days',
            let: { dayId: '$_loggedTodayOid' },
            pipeline: [
              { $match: { $expr: { $eq: ['$_id', '$$dayId'] } } },

              // Keep only what we need from Day and normalize its logs (string/ObjectId -> ObjectId[])
              {
                $project: {
                  _id: 1,
                  date: 1,
                  calories: 1,
                  goalCalories: 1,
                  dayGoal: 1,
                  logs: {
                    $filter: {
                      input: {
                        $map: {
                          input: { $ifNull: ['$logs', []] },
                          as: 'id',
                          in: {
                            $switch: {
                              branches: [
                                {
                                  case: {
                                    $and: [
                                      { $eq: [{ $type: '$$id' }, 'string'] },
                                      {
                                        $regexMatch: {
                                          input: '$$id',
                                          regex: '^[0-9a-fA-F]{24}$',
                                        },
                                      },
                                    ],
                                  },
                                  then: { $toObjectId: '$$id' },
                                },
                                {
                                  case: {
                                    $eq: [{ $type: '$$id' }, 'objectId'],
                                  },
                                  then: '$$id',
                                },
                              ],
                              default: null,
                            },
                          },
                        },
                      },
                      as: 'oid',
                      cond: { $ne: ['$$oid', null] },
                    },
                  },
                },
              },

              // Populate Day.logs -> full Log docs
              {
                $lookup: {
                  from: 'logs',
                  localField: 'logs',
                  foreignField: '_id',
                  as: 'logs',
                },
              },
            ],
            as: '_dayAgg',
          },
        },

        // 5) Flatten: user.loggedToday = the Day doc (or null)
        {
          $set: {
            loggedToday: { $first: '$_dayAgg' },
          },
        },

        // 6) Cleanup temp fields
        { $unset: ['_loggedTodayOid', '_dayAgg'] },

        // 7) Convert mealsIds (strings/ObjectIds) -> ObjectId[]
        {
          $addFields: {
            mealsObjectIds: {
              $filter: {
                input: {
                  $map: {
                    input: { $ifNull: ['$mealsIds', []] },
                    as: 'id',
                    in: {
                      $switch: {
                        branches: [
                          {
                            case: { $eq: [{ $type: '$$id' }, 'objectId'] },
                            then: '$$id',
                          },
                          {
                            case: { $eq: [{ $type: '$$id' }, 'string'] },
                            then: { $toObjectId: '$$id' },
                          },
                        ],
                        default: null,
                      },
                    },
                  },
                },
                as: 'oid',
                cond: { $ne: ['$$oid', null] },
              },
            },
          },
        },

        // 8) Lookup meals by normalized ids
        {
          $lookup: {
            from: 'meals',
            let: { ids: '$mealsObjectIds' },
            pipeline: [
              { $match: { $expr: { $in: ['$_id', '$$ids'] } } },
              {
                $addFields: { sortIndex: { $indexOfArray: ['$$ids', '$_id'] } },
              },
              { $sort: { sortIndex: 1 } },
              { $project: { sortIndex: 0 } },
            ],
            as: 'meals',
          },
        },
        {
          $addFields: {
            weightsObjectIds: {
              $filter: {
                input: {
                  $map: {
                    input: { $ifNull: ['$weightsIds', []] },
                    as: 'id',
                    in: {
                      $switch: {
                        branches: [
                          {
                            case: { $eq: [{ $type: '$$id' }, 'objectId'] },
                            then: '$$id',
                          },
                          {
                            case: { $eq: [{ $type: '$$id' }, 'string'] },
                            then: { $toObjectId: '$$id' },
                          },
                        ],
                        default: null,
                      },
                    },
                  },
                },
                as: 'oid',
                cond: { $ne: ['$$oid', null] },
              },
            },
          },
        },
        {
          $lookup: {
            from: 'weights',
            // Define uid as the user's ObjectId as a string
            let: { uid: { $toString: '$_id' } },
            pipeline: [
              // Match let variable uid with userId, must be $expr and $eq
              { $match: { $expr: { $eq: ['$userId', '$$uid'] } } },
              { $sort: { createdAt: -1 } },
              { $limit: 1 },
            ],
            as: '_lastWeight',
          },
        },
        { $set: { lastWeight: { $first: '$_lastWeight' } } },
        {
          $project: {
            mealsObjectIds: 0,
            weightsObjectIds: 0,
            mealsIds: 0,
            weightsIds: 0,
            _lastWeight: 0,
            'lastWeight.userId': 0,
          },
        },
        {
          $lookup: {
            from: 'goals',
            let: { uid: '$_id' },
            pipeline: [
              {
                $match: { $expr: { $eq: ['$userId', { $toString: '$$uid' }] } },
              },
              { $sort: { startDate: -1 } },
            ],
            as: 'goals',
          },
        },
        {
          $set: {
            currGoal: {
              $first: {
                $filter: {
                  input: '$goals',
                  as: 'g',
                  cond: { $eq: ['$$g.isSelected', true] },
                },
              },
            },
          },
        },
        {
          $project: {
            mealsObjectIds: 0,
            weightsObjectIds: 0,
            mealsIds: 0,
            weightsIds: 0,
            goalsIds: 0,
          },
        },
      ])

      if (!user) {
        return null
      }

      const countedUserId = String(user._id)
      const activeWorkoutsCount = await WorkoutService.getActiveWorkoutsCount(
        countedUserId
      )

      if (user.activeWorkoutsCount !== activeWorkoutsCount) {
        await User.findByIdAndUpdate(countedUserId, { activeWorkoutsCount })
      }

      const activityVendor: ActivityVendor =
        vendor ?? (user.googleHealthConnectedAt ? 'google' : 'native')
      const [activityStreaks, consumed] = await Promise.all([
        ActivityPageService.getLiveStreaks(countedUserId, activityVendor),
        IntakePageService.getLiveStreak(countedUserId),
      ])

      return {
        ...user,
        isRpeRir: user.isRpeRir !== false,
        isWorkoutsPublic: user.isWorkoutsPublic !== false,
        isTrackFiber: user.isTrackFiber === true,
        isTrackSugar: user.isTrackSugar === true,
        weightUnit: user.weightUnit === 'lbs' ? 'lbs' : 'kg',
        heightUnit: user.heightUnit === 'ft' ? 'ft' : 'cm',
        foodUnit: user.foodUnit === 'oz' ? 'oz' : 'g',
        distanceUnit: user.distanceUnit === 'mi' ? 'mi' : 'km',
        details: normalizeUserDetails(user.details as UserDetailsFields),
        activeWorkoutsCount,
        streaks: {
          steps: { ...activityStreaks.steps, type: streakTypes.steps },
          consumed: { ...consumed, type: streakTypes.consumed },
          burned: { ...activityStreaks.burned, type: streakTypes.burned },
        },
      }
    } catch (err) {
      logger.error(`Failed to get user ${userId}`, err)
      throw err
    }
  }

  static async getByEmail(email: string) {
    try {
      const user = await User.findOne({ email })
      const aggregatedUser = await UserService.getById(user?._id as string)
      return aggregatedUser
    } catch (err) {
      logger.error(`Failed to get user by email ${email}`, err)
      throw err
    }
  }

  static async remove(userId: string) {
    try {
      await User.findByIdAndDelete(userId)

      // no need to await these
      LogService.removeAllByUserId(userId)
      GoalService.removeAllByUserId(userId)
      WeightService.removeAllByUserId(userId)
    } catch (err) {
      logger.error(`Failed to remove user ${userId}`, err)
      throw err
    }
  }

  static async update(
    userId: string,
    userToUpdate: Partial<IUser>,
    vendor?: ActivityVendor
  ) {
    try {
      const sanitized = sanitizeUserUpdate(
        userToUpdate as unknown as Record<string, unknown>
      )

      if ('isRpeRir' in sanitized && typeof sanitized.isRpeRir !== 'boolean') {
        throw new Error('isRpeRir must be a boolean')
      }
      if (
        'isWorkoutsPublic' in sanitized &&
        typeof sanitized.isWorkoutsPublic !== 'boolean'
      ) {
        throw new Error('isWorkoutsPublic must be a boolean')
      }
      if (
        'isTrackFiber' in sanitized &&
        typeof sanitized.isTrackFiber !== 'boolean'
      ) {
        throw new Error('isTrackFiber must be a boolean')
      }
      if (
        'isTrackSugar' in sanitized &&
        typeof sanitized.isTrackSugar !== 'boolean'
      ) {
        throw new Error('isTrackSugar must be a boolean')
      }
      if (
        'weightUnit' in sanitized &&
        sanitized.weightUnit !== 'kg' &&
        sanitized.weightUnit !== 'lbs'
      ) {
        throw new Error('weightUnit must be a valid unit')
      }
      if (
        'heightUnit' in sanitized &&
        sanitized.heightUnit !== 'cm' &&
        sanitized.heightUnit !== 'ft'
      ) {
        throw new Error('heightUnit must be a valid unit')
      }
      if (
        'foodUnit' in sanitized &&
        sanitized.foodUnit !== 'g' &&
        sanitized.foodUnit !== 'oz'
      ) {
        throw new Error('foodUnit must be a valid unit')
      }
      if (
        'distanceUnit' in sanitized &&
        sanitized.distanceUnit !== 'km' &&
        sanitized.distanceUnit !== 'mi'
      ) {
        throw new Error('distanceUnit must be a valid unit')
      }

      if (sanitized.details) {
        const existingUser = await User.findById(userId).select('details')
        if (!existingUser) {
          throw new Error('User not found')
        }

        sanitized.details = applyDailyStepsGoalUpdate(
          existingUser.details as UserDetailsFields,
          sanitized.details as Partial<UserDetailsFields>
        )
      }

      await User.findByIdAndUpdate(userId, { $set: sanitized }, { new: true })

      const aggregatedUser = await UserService.getById(userId, vendor)

      return aggregatedUser
    } catch (err) {
      logger.error(`Failed to update user ${userId}`, err)
      throw err
    }
  }

  static async updateSettings(
    userId: string,
    body: Record<string, unknown> | null
  ) {
    try {
      const boolFields = [
        'isFixedMenu',
        'isRpeRir',
        'isWorkoutsPublic',
        'isTrackFiber',
        'isTrackSugar',
      ] as const
      const unitFields = {
        weightUnit: ['kg', 'lbs'],
        heightUnit: ['cm', 'ft'],
        foodUnit: ['g', 'oz'],
        distanceUnit: ['km', 'mi'],
      } as const
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new Error('No settings to update')
      }

      const update: Record<string, boolean | string> = {}
      for (const field of boolFields) {
        if (!(field in body)) continue
        const value = body[field]
        if (typeof value !== 'boolean') {
          throw new Error(`${field} must be a boolean`)
        }
        update[field] = value
      }
      for (const field of Object.keys(unitFields) as Array<
        keyof typeof unitFields
      >) {
        if (!(field in body)) continue
        const value = body[field]
        if (
          typeof value !== 'string' ||
          !unitFields[field].includes(value as never)
        ) {
          throw new Error(`${field} must be a valid unit`)
        }
        update[field] = value
      }

      if (Object.keys(update).length === 0) {
        throw new Error('No settings to update')
      }

      const updatedUser = await User.findByIdAndUpdate(
        userId,
        { $set: update },
        { new: true }
      )
      if (!updatedUser) {
        throw new Error(`Failed to update user ${userId}`)
      }

      return update
    } catch (err) {
      logger.error(`Failed to update settings for user ${userId}`, err)
      throw err
    }
  }

  static async addTrainerId(traineeId: string, trainerId: string) {
    await User.findByIdAndUpdate(traineeId, {
      $addToSet: { trainersIds: trainerId },
    })
  }

  static async removeTrainerId(traineeId: string, trainerId: string) {
    await User.findByIdAndUpdate(traineeId, {
      $pull: { trainersIds: trainerId },
    })
  }

  static async addTrainee(traineeForm: {
    trainerId: string
    email: string
    fullname: string
  }) {
    try {
      const isExists = await User.findOne({ email: traineeForm.email })
      if (isExists) {
        throw new Error('Trainee already exists with this email')
      }

      const userToCreate = {
        email: traineeForm.email,
        details: UserService.getDefaultDetails(traineeForm.fullname),
        password: '',
        isAddedByTrainer: true,
        isRpeRir: true,
        isWorkoutsPublic: true,
      }

      const trainee = await User.create(userToCreate)
      const traineeId = (trainee._id as mongoose.Types.ObjectId).toString()

      await TrainerRequestService.create({
        trainerId: traineeForm.trainerId,
        traineeId,
        status: 'approved',
      })
      return trainee
    } catch (err) {
      logger.error('Failed to add trainee', err)
      throw err
    }
  }
  static getDefaultGoal(): Goal {
    const id = new mongoose.Types.ObjectId().toString()
    return {
      _id: id,
      isSelected: true,
      updatedAt: new Date(),
      title: 'My Goal',
      dailyCalories: 2400,
      macros: {
        calories: 2400,
        protein: 180,
        carbs: 300,
        fat: 53,
      },
    }
  }

  static getDefaultDetails(fullname?: string): IUser['details'] {
    return {
      fullname: fullname || '',
      imgUrl:
        'https://cdn.pixabay.com/photo/2020/07/01/12/58/icon-5359553_1280.png',
      avatarIcon: '',
      birthdate: 946684800000,
      height: 170,
      gender: 'male',
      activity: 'sedentary',
      dailyStepsGoal: DEFAULT_DAILY_STEPS_GOAL,
    }
  }
}
