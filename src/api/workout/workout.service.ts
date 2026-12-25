import { Workout, IWorkout } from './workout.model'
import mongoose from 'mongoose'
import { logger } from '../../services/logger.service'
import { User } from '../user/user.model'

const NON_EMPTY_WORKOUT_MATCH = {
  $or: [{ isEmpty: false }, { isEmpty: { $exists: false } }],
}

export class WorkoutService {
  static getEmptyWorkout(forUserId: string) {
    return {
      name: 'Empty Workout',
      exercises: [],
      muscleGroups: [],
      isActive: true,
      forUserId,
      isEmpty: true,
    }
  }
  static async query(filterBy: {
    from?: string
    to?: string
    forUserId: string
    limit?: number
  }) {
    try {
      const workouts = await Workout.aggregate([
        {
          $match: {
            forUserId: filterBy.forUserId,
            isActive: true,
            ...NON_EMPTY_WORKOUT_MATCH,
          },
        },
        ...this.getIsNewInstructionsPipeline(),
      ])

      const inactiveMatch: Record<string, unknown> = {
        forUserId: filterBy.forUserId,
        isActive: false,
        ...NON_EMPTY_WORKOUT_MATCH,
      }

      if (filterBy.from || filterBy.to) {
        const from = filterBy.from ? new Date(filterBy.from) : new Date(0)
        const to = filterBy.to ? new Date(filterBy.to) : new Date()
        from.setHours(0, 0, 0, 0)
        to.setHours(23, 59, 59, 999)
        inactiveMatch.updatedAt = {
          $gte: from,
          $lte: to,
        }
      }

      const inactivePipeline: any[] = [
        { $match: inactiveMatch },
        { $sort: { updatedAt: -1 } },
      ]

      if (filterBy.limit && filterBy.limit > 0) {
        inactivePipeline.push({ $limit: filterBy.limit })
      }

      inactivePipeline.push(...this.getIsNewInstructionsPipeline())

      const inActiveWorkouts = await Workout.aggregate(inactivePipeline)

      return [...workouts, ...inActiveWorkouts]
    } catch (err) {
      logger.error('Failed to query workouts', err)
      throw err
    }
  }

  static async getActiveWorkoutsCount(forUserId: string) {
    return Workout.countDocuments({
      forUserId,
      isActive: true,
      ...NON_EMPTY_WORKOUT_MATCH,
    })
  }

  static async syncActiveWorkoutsCount(forUserId?: string) {
    if (!forUserId) return 0
    const count = await this.getActiveWorkoutsCount(forUserId)
    await User.findByIdAndUpdate(forUserId, { activeWorkoutsCount: count })
    return count
  }

  static async search(filterBy: {
    forUserId: string
    viewerId: string
    trainerId?: string
    txt?: string
    isPastOnly?: boolean
    isPublic?: boolean
    from?: string
    to?: string
    limit?: number
    all?: boolean
    skip?: number
  }) {
    const txt = String(filterBy.txt || '').trim()
    const hasSkip = filterBy.skip !== undefined && filterBy.skip !== null
    const isPaged =
      hasSkip ||
      Boolean(txt) ||
      Boolean(filterBy.all) ||
      Boolean(filterBy.from) ||
      Boolean(filterBy.to) ||
      Boolean(filterBy.isPublic)
    const skip = hasSkip ? Math.max(0, Number(filterBy.skip) || 0) : 0
    const pageSize =
      filterBy.limit && filterBy.limit > 0 ? filterBy.limit : 10
    const txtMatch = txt
      ? {
          $or: [
            { muscleGroups: { $regex: txt, $options: 'i' } },
            { 'exercises.name': { $regex: txt, $options: 'i' } },
          ],
        }
      : {}

    const scopedMatch: Record<string, unknown> = {
      forUserId: filterBy.forUserId,
      ...NON_EMPTY_WORKOUT_MATCH,
      ...txtMatch,
    }

    if (filterBy.isPastOnly) {
      scopedMatch.isActive = false
    }

    if (!txt && !filterBy.all && (filterBy.from || filterBy.to)) {
      const from = filterBy.from ? new Date(filterBy.from) : new Date(0)
      const to = filterBy.to ? new Date(filterBy.to) : new Date()
      from.setHours(0, 0, 0, 0)
      to.setHours(23, 59, 59, 999)
      scopedMatch.updatedAt = { $gte: from, $lte: to }
    }

    const scopedPipeline: any[] = [
      { $match: scopedMatch },
      { $sort: { isActive: -1, updatedAt: -1 } },
    ]
    if (
      !isPaged &&
      !txt &&
      !filterBy.all &&
      filterBy.limit &&
      filterBy.limit > 0 &&
      !filterBy.from &&
      !filterBy.to
    ) {
      scopedPipeline.push({ $limit: filterBy.limit })
    }
    if (isPaged && (!filterBy.isPublic || filterBy.isPastOnly)) {
      scopedPipeline.push({ $skip: skip })
      scopedPipeline.push({ $limit: pageSize })
    }
    scopedPipeline.push(...this.getIsNewInstructionsPipeline())

    const scoped = await Workout.aggregate(scopedPipeline)
    const scopedRows = await this.withOwners(scoped, filterBy.viewerId)

    if (!filterBy.isPublic || filterBy.isPastOnly) {
      return scopedRows
    }

    const publicOwners = await User.find({
      _id: { $ne: filterBy.forUserId },
      isWorkoutsPublic: { $ne: false },
    })
      .select('_id')
      .lean()
    const publicOwnerIds = publicOwners
      .map((owner) => String(owner._id))
      .filter((id) => id !== filterBy.forUserId && id !== filterBy.viewerId)

    if (filterBy.viewerId !== filterBy.forUserId) {
      publicOwnerIds.push(filterBy.viewerId)
    }

    const publicMatch: Record<string, unknown> = {
      forUserId: { $in: [...new Set(publicOwnerIds)] },
      isActive: true,
      ...NON_EMPTY_WORKOUT_MATCH,
      ...txtMatch,
    }
    const publicWorkouts = await Workout.aggregate([
      { $match: publicMatch },
      { $sort: { updatedAt: -1 } },
      ...this.getIsNewInstructionsPipeline(),
    ])
    const publicRows = await this.withOwners(publicWorkouts, filterBy.viewerId)

    const trainerId = filterBy.trainerId || ''
    const rows = [...scopedRows, ...publicRows].sort((a, b) => {
      const rank = (row: { forUserId?: string }) => {
        if (row.forUserId === filterBy.forUserId) return 2
        if (trainerId && row.forUserId === trainerId) return 1
        if (row.forUserId === filterBy.viewerId) return 1
        return 0
      }
      return rank(a) - rank(b)
    })
    if (!isPaged) return rows
    return rows.slice(skip, skip + pageSize)
  }

  static async withOwners(
    workouts: Array<Record<string, unknown> & { forUserId?: string }>,
    viewerId: string
  ) {
    const ownerIds = [
      ...new Set(workouts.map((workout) => String(workout.forUserId || ''))),
    ].filter(Boolean)
    const owners = await User.find({ _id: { $in: ownerIds } })
      .select(
        'details.fullname details.imgUrl details.avatarIcon details.gender isWorkoutsPublic'
      )
      .lean()
    const ownerById = new Map(
      owners.map((owner) => [String(owner._id), owner])
    )

    return workouts.map((workout) => {
      const owner = ownerById.get(String(workout.forUserId || ''))
      return {
        ...workout,
        isMine: String(workout.forUserId || '') === viewerId,
        owner: owner
          ? {
              _id: String(owner._id),
              details: {
                fullname: owner.details?.fullname || '',
                imgUrl: owner.details?.imgUrl || '',
                avatarIcon: owner.details?.avatarIcon || '',
                gender: owner.details?.gender || 'male',
              },
            }
          : null,
      }
    })
  }

  static async canReadPublic(workoutId: string) {
    const workout = await Workout.findById(workoutId)
      .select('forUserId isEmpty')
      .lean()
    if (!workout || workout.isEmpty) return false
    const owner = await User.findById(workout.forUserId)
      .select('isWorkoutsPublic')
      .lean()
    return owner?.isWorkoutsPublic !== false
  }

  static async listPublicByUser(
    ownerId: string,
    filterBy: { from?: string; to?: string; limit?: number; all?: boolean }
  ) {
    const owner = await User.findById(ownerId).select('isWorkoutsPublic').lean()
    if (!owner || owner.isWorkoutsPublic === false) return []
    return this.query({
      forUserId: ownerId,
      from: filterBy.from,
      to: filterBy.to,
      limit: filterBy.all ? undefined : filterBy.limit,
    })
  }

  static async getById(workoutId: string) {
    try {
      const workouts = await Workout.aggregate([
        { $match: { _id: new mongoose.Types.ObjectId(workoutId) } },
        ...this.getIsNewInstructionsPipeline(),
      ])
      return workouts[0] || null
    } catch (err) {
      logger.error(`Failed to get workout ${workoutId}`, err)
      throw err
    }
  }

  static async add(workout: Partial<IWorkout>) {
    try {
      const addedWorkout = await Workout.create(workout)
      await this.syncActiveWorkoutsCount(addedWorkout.forUserId)
      return (
        (await this.getById(String(addedWorkout._id))) || addedWorkout
      )
    } catch (err) {
      logger.error('Failed to add workout', err)
      throw err
    }
  }

  static async update(workoutId: string, workoutToUpdate: Partial<IWorkout>) {
    try {
      const workout = await Workout.findByIdAndUpdate(
        workoutId,
        workoutToUpdate,
        {
          new: true,
        }
      )
      await this.syncActiveWorkoutsCount(workout?.forUserId)
      if (!workout) return null
      return (await this.getById(workoutId)) || workout
    } catch (err) {
      logger.error(`Failed to update workout ${workoutId}`, err)
      throw err
    }
  }

  static async remove(workoutId: string) {
    try {
      const workout = await Workout.findById(workoutId)
      await Workout.findByIdAndDelete(workoutId)
      await this.syncActiveWorkoutsCount(workout?.forUserId)
    } catch (err) {
      logger.error(`Failed to remove workout ${workoutId}`, err)
      throw err
    }
  }

  private static getIsNewInstructionsPipeline() {
    return [
      {
        $addFields: {
          workoutIdString: {
            $toString: '$_id',
          },
        },
      },
      {
        $lookup: {
          from: 'instructions',
          localField: 'workoutIdString',
          foreignField: 'workoutId',
          as: 'instructions',
        },
      },
      {
        $addFields: {
          isNewInstructions: {
            $cond: [
              {
                $gt: [
                  {
                    $size: {
                      $filter: {
                        input: '$instructions',
                        as: 'instruction',
                        // cond: { $eq: ['$$instruction.isDone', false] },
                        cond: {
                          $and: [
                            {
                              $lt: [
                                '$$instruction.doneTimes',
                                '$$instruction.timesPerWeek',
                              ],
                            },
                            { $eq: ['$$instruction.isDone', false] },
                          ],
                        },
                      },
                    },
                  },
                  0,
                ],
              },
              true,
              false,
            ],
          },
          doneTimes: {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: '$instructions',
                    as: 'instruction',
                    cond: { $eq: ['$$instruction.isDone', false] },
                  },
                },
                as: 'instruction',
                in: '$$instruction.doneTimes',
              },
            },
          },
          timesPerWeek: {
            $let: {
              vars: {
                unfinished: {
                  $arrayElemAt: [
                    {
                      $filter: {
                        input: '$instructions',
                        as: 'instruction',
                        cond: { $eq: ['$$instruction.isDone', false] },
                      },
                    },
                    0,
                  ],
                },
                latest: {
                  $reduce: {
                    input: { $ifNull: ['$instructions', []] },
                    initialValue: null,
                    in: {
                      $cond: [
                        {
                          $or: [
                            { $eq: ['$$value', null] },
                            {
                              $gt: [
                                '$$this.weekNumber',
                                '$$value.weekNumber',
                              ],
                            },
                          ],
                        },
                        '$$this',
                        '$$value',
                      ],
                    },
                  },
                },
              },
              in: {
                $ifNull: [
                  '$$unfinished.timesPerWeek',
                  { $ifNull: ['$$latest.timesPerWeek', 0] },
                ],
              },
            },
          },
          weekNumber: {
            $max: '$instructions.weekNumber',
          },
        },
      },
      {
        $lookup: {
          from: 'sets',
          let: {
            userId: '$forUserId',
            exerciseIds: '$exercises.exerciseId',
          },
          pipeline: [
            {
              $match: {
                isDone: true,
                $expr: {
                  $and: [
                    { $eq: ['$userId', '$$userId'] },
                    {
                      $in: [
                        '$exerciseId',
                        { $ifNull: ['$$exerciseIds', []] },
                      ],
                    },
                  ],
                },
              },
            },
            { $group: { _id: '$exerciseId' } },
          ],
          as: 'doneExercises',
        },
      },
      {
        $addFields: {
          exercises: {
            $map: {
              input: { $ifNull: ['$exercises', []] },
              as: 'exercise',
              in: {
                $mergeObjects: [
                  '$$exercise',
                  {
                    isNew: {
                      $not: {
                        $in: ['$$exercise.exerciseId', '$doneExercises._id'],
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
      {
        $addFields: {
          instructionExerciseIds: this.exerciseIdSet('$instructions'),
        },
      },
      ...this.missingInstructionExercisesLookup(),
      {
        $project: {
          workoutIdString: 0,
          instructions: 0,
          doneExercises: 0,
        },
      },
    ]
  }

  static instructionExercisesPipeline() {
    return [
      {
        $addFields: {
          workoutIdString: { $toString: '$_id' },
        },
      },
      {
        $lookup: {
          from: 'instructions',
          localField: 'workoutIdString',
          foreignField: 'workoutId',
          pipeline: [
            { $project: { _id: 0, exerciseIds: '$exercises.exerciseId' } },
          ],
          as: 'instructionDocs',
        },
      },
      {
        $addFields: {
          instructionExerciseIds: {
            $filter: {
              input: {
                $reduce: {
                  input: { $ifNull: ['$instructionDocs', []] },
                  initialValue: [],
                  in: {
                    $setUnion: [
                      '$$value',
                      { $ifNull: ['$$this.exerciseIds', []] },
                    ],
                  },
                },
              },
              as: 'id',
              cond: {
                $and: [
                  { $eq: [{ $type: '$$id' }, 'string'] },
                  { $ne: ['$$id', ''] },
                ],
              },
            },
          },
        },
      },
      ...this.missingInstructionExercisesLookup(),
      {
        $project: {
          instructionDocs: 0,
          workoutIdString: 0,
        },
      },
    ]
  }

  private static exerciseIdSet(instructionsField: string) {
    return {
      $filter: {
        input: {
          $setUnion: [
            {
              $reduce: {
                input: { $ifNull: [instructionsField, []] },
                initialValue: [],
                in: {
                  $setUnion: [
                    '$$value',
                    {
                      $map: {
                        input: { $ifNull: ['$$this.exercises', []] },
                        as: 'exercise',
                        in: '$$exercise.exerciseId',
                      },
                    },
                  ],
                },
              },
            },
            [],
          ],
        },
        as: 'id',
        cond: {
          $and: [
            { $eq: [{ $type: '$$id' }, 'string'] },
            { $ne: ['$$id', ''] },
          ],
        },
      },
    }
  }

  private static missingInstructionExercisesLookup() {
    return [
      {
        $lookup: {
          from: 'exercises',
          let: {
            exerciseIds: {
              $setDifference: [
                { $ifNull: ['$instructionExerciseIds', []] },
                {
                  $map: {
                    input: { $ifNull: ['$exercises', []] },
                    as: 'exercise',
                    in: '$$exercise.exerciseId',
                  },
                },
              ],
            },
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $in: ['$exerciseId', { $ifNull: ['$$exerciseIds', []] }],
                },
              },
            },
            {
              $project: {
                _id: 0,
                name: 1,
                image: 1,
                gifUrl: 1,
                exerciseId: 1,
                muscleGroups: 1,
                mainMuscles: 1,
                secondaryMuscles: 1,
                equipments: {
                  $cond: {
                    if: {
                      $gt: [{ $size: { $ifNull: ['$equipments', []] } }, 0],
                    },
                    then: '$equipments',
                    else: { $ifNull: ['$equipment', []] },
                  },
                },
              },
            },
          ],
          as: 'instructionExercises',
        },
      },
    ]
  }
}
