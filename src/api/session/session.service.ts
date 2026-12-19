import { Session, ISession } from './session.model'
import mongoose from 'mongoose'
import { logger } from '../../services/logger.service'
import { getDateFromISO } from '../../services/utils'
import { InstructionsService } from '../instructions/instructions.service'
import { SetService } from '../set/set.service'
import { Set } from '@/types/Exercise/Set'
import { setTypeOf } from '../set/set-type'
import { WorkoutService } from '../workout/workout.service'

export class SessionService {
  private static getWorkoutLookupPipeline(includeInstructionExercises = false) {
    const workoutLookup = includeInstructionExercises
      ? {
          $lookup: {
            from: 'workouts',
            let: { workoutObjectId: '$workoutObjectId' },
            pipeline: [
              {
                $match: {
                  $expr: { $eq: ['$_id', '$$workoutObjectId'] },
                },
              },
              ...WorkoutService.instructionExercisesPipeline(),
            ],
            as: 'workout',
          },
        }
      : {
          $lookup: {
            from: 'workouts',
            localField: 'workoutObjectId',
            foreignField: '_id',
            as: 'workout',
          },
        }

    return [
      {
        $addFields: {
          workoutObjectId: {
            $cond: [
              { $eq: [{ $type: '$workoutId' }, 'string'] },
              { $toObjectId: '$workoutId' },
              '$workoutId',
            ],
          },
        },
      },
      workoutLookup,
      {
        $addFields: {
          workout: { $arrayElemAt: ['$workout', 0] },
          userId: '$workout.userId',
        },
      },
    ]
  }
  private static getInstructionsLookupPipeline() {
    return [
      {
        $addFields: {
          instructionsObjectId: {
            $cond: [
              { $eq: [{ $type: '$instructionsId' }, 'string'] },
              { $toObjectId: '$instructionsId' },
              '$instructionsId',
            ],
          },
        },
      },
      {
        $lookup: {
          from: 'instructions',
          localField: 'instructionsObjectId',
          foreignField: '_id',
          as: 'instructions',
        },
      },
      {
        $addFields: {
          instructions: { $arrayElemAt: ['$instructions', 0] },
        },
      },
      ...this.getRecordedSetStateStages(),
    ]
  }

  private static getRecordedSetStateStages(): mongoose.PipelineStage[] {
    return [
      {
        $lookup: {
          from: 'sets',
          let: { sessionId: { $toString: '$_id' } },
          pipeline: [
            { $match: { $expr: { $eq: ['$sessionId', '$$sessionId'] } } },
            { $sort: { setNumber: 1, createdAt: 1 } },
          ],
          as: 'recordedSets',
        },
      },
      {
        $addFields: {
          instructions: {
            $cond: [
              { $ifNull: ['$instructions.exercises', false] },
              {
                $mergeObjects: [
                  '$instructions',
                  {
                    exercises: {
                      $map: {
                        input: '$instructions.exercises',
                        as: 'exercise',
                        in: {
                          $mergeObjects: [
                            '$$exercise',
                            {
                              sets: {
                                $let: {
                                  vars: {
                                    recordedForExercise: {
                                      $filter: {
                                        input: '$recordedSets',
                                        as: 'recorded',
                                        cond: {
                                          $eq: [
                                            { $toString: '$$recorded.exerciseId' },
                                            { $toString: '$$exercise.exerciseId' },
                                          ],
                                        },
                                      },
                                    },
                                  },
                                  in: {
                                    $map: {
                                      input: {
                                        $range: [
                                          0,
                                          {
                                            $size: {
                                              $ifNull: ['$$exercise.sets', []],
                                            },
                                          },
                                        ],
                                      },
                                      as: 'index',
                                      in: {
                                        $let: {
                                          vars: {
                                            planned: {
                                              $arrayElemAt: [
                                                '$$exercise.sets',
                                                '$$index',
                                              ],
                                            },
                                            recorded: {
                                              $arrayElemAt: [
                                                '$$recordedForExercise',
                                                '$$index',
                                              ],
                                            },
                                          },
                                          in: {
                                            $cond: [
                                              '$$recorded',
                                              {
                                                $mergeObjects: [
                                                  '$$planned',
                                                  {
                                                    isDone: {
                                                      $ifNull: [
                                                        '$$recorded.isDone',
                                                        false,
                                                      ],
                                                    },
                                                    setId: { $toString: '$$recorded._id' },
                                                    reps: {
                                                      $ifNull: [
                                                        '$$recorded.reps',
                                                        '$$planned.reps',
                                                      ],
                                                    },
                                                    weight: {
                                                      $ifNull: [
                                                        '$$recorded.weight',
                                                        '$$planned.weight',
                                                      ],
                                                    },
                                                    rpe: '$$recorded.rpe',
                                                    rir: '$$recorded.rir',
                                                    restingTime: {
                                                      $ifNull: [
                                                        '$$recorded.restingTime',
                                                        '$$planned.restingTime',
                                                      ],
                                                    },
                                                    isDuringWorkout:
                                                      '$$recorded.isDuringWorkout',
                                                    type: {
                                                      $cond: [
                                                        {
                                                          $eq: [
                                                            {
                                                              $type: '$$recorded.type',
                                                            },
                                                            'object',
                                                          ],
                                                        },
                                                        '$$recorded.type',
                                                        {
                                                          expected: {
                                                            $ifNull: [
                                                              '$$planned.type.expected',
                                                              {
                                                                $ifNull: [
                                                                  '$$planned.type',
                                                                  'normal',
                                                                ],
                                                              },
                                                            ],
                                                          },
                                                          actual: {
                                                            $ifNull: [
                                                              '$$recorded.type',
                                                              'normal',
                                                            ],
                                                          },
                                                        },
                                                      ],
                                                    },
                                                  },
                                                ],
                                              },
                                              {
                                                $mergeObjects: [
                                                  '$$planned',
                                                  { isDone: false },
                                                ],
                                              },
                                            ],
                                          },
                                        },
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                ],
              },
              '$instructions',
            ],
          },
        },
      },
      { $unset: 'recordedSets' },
    ] as mongoose.PipelineStage[]
  }

  private static getCommonProjection() {
    return [
      {
        $project: {
          workoutObjectId: 0,
          instructionsObjectId: 0,
          setsIds: 0,
          setObjectIds: 0,
        },
      },
    ]
  }
  static async getById(sessionId: string): Promise<ISession | null> {
    try {
      const session = await Session.aggregate([
        { $match: { _id: new mongoose.Types.ObjectId(sessionId) } },
        ...this.getWorkoutLookupPipeline(true),
        ...this.getInstructionsLookupPipeline(),
        ...this.getCommonProjection(),
      ])

      const result = session[0] || null
      return result
    } catch (err) {
      logger.error(`SessionService.getById failed for ${sessionId}`, err)
      throw err
    }
  }
  static async playWorkout(
    sessionId: string,
    workoutId: string,
    userId: string
  ): Promise<ISession | null> {
    try {
      const instructions = await InstructionsService.loadForPlay(workoutId)
      if (!instructions) return null

      const instructionsId = String(instructions._id)
      const session = await Session.findByIdAndUpdate(
        sessionId,
        { workoutId, instructionsId },
        { new: true }
      ).lean()
      await InstructionsService.markPlayed(instructions)

      if (!session) return null

      const createdSets = await this.handleSetsCreation(
        instructions.exercises,
        sessionId,
        userId
      )
      let createdIndex = 0
      const exercisesWithSetIds = instructions.exercises.map((exercise) => ({
        ...exercise,
        sets: (exercise.sets || []).map((set: { setId?: string }, index: number) => {
          const created = createdSets[createdIndex]
          createdIndex += 1
          return {
            ...set,
            setNumber: index + 1,
            setId: created ? String(created._id) : undefined,
          }
        }),
      }))
      await InstructionsService.savePlayedExercises(
        instructions._id,
        exercisesWithSetIds
      ).catch((err) => {
        logger.error(
          `Failed to save played instructions ${instructions._id}`,
          err
        )
      })

      return this.getById(sessionId)
    } catch (err) {
      logger.error(`SessionService.playWorkout failed for ${sessionId}`, err)
      throw err
    }
  }
  static async playEmptyWorkout(
    userId: string,
    date?: string
  ): Promise<ISession | null> {
    try {
      let session
      const sessionDate = date || getDateFromISO(new Date().toISOString())
      const sessionQuery = await this.query({
        userId,
        date: sessionDate,
      })

      if (!sessionQuery[0]) {
        session = await this.add({
          userId,
          date: sessionDate,
        })
      } else session = sessionQuery[0]

      const emptyWorkout = await WorkoutService.add(
        WorkoutService.getEmptyWorkout(userId)
      )
      const emptyWorkoutId = emptyWorkout._id

      const emptyInstructions = await InstructionsService.add(
        InstructionsService.getEmptyInstructions(emptyWorkoutId as string)
      )
      if (!emptyInstructions || !emptyWorkout) return null
      const sessionToUpdate = {
        ...session,
        instructionsId: emptyInstructions._id,
        workoutId: emptyWorkout._id,
        userId,
      }

      const updatedSession = await this.update(session._id, sessionToUpdate)

      return (updatedSession as unknown as ISession) || null
    } catch (err) {
      logger.error(`Failed to play empty workout for user ${userId}`, err)
      throw err
    }
  }

  static async getByUserAndDate(
    userId: string,
    date: string
  ): Promise<ISession> {
    try {
      const dateFromISO = getDateFromISO(date)

      const sessions = await Session.aggregate([
        { $match: { userId, date: dateFromISO } },
        ...this.getWorkoutLookupPipeline(true),
        ...this.getInstructionsLookupPipeline(),
        ...this.getCommonProjection(),
        { $sort: { createdAt: -1 } },
      ])

      const sessionResult = sessions[0]

      if (!sessionResult) {
        const newSession = await this.add({ userId, date })

        return newSession || null
      }

      if (!sessionResult.workoutId) {
        return sessionResult || null
      }

      if (sessionResult.instructions) {
        return sessionResult || null
      }
      const instructions =
        await InstructionsService.getNextInstructionsByWorkoutId({
          workoutId: sessions[0].workoutId,
        })

      const sessionToSend = {
        ...sessionResult,
        instructions,
      }

      return sessionToSend || null
    } catch (err) {
      logger.error(
        `SessionService.getByUserAndDate failed for user ${userId} date ${date}`,
        err
      )
      throw err
    }
  }

  static async listByWorkoutWeek(
    userId: string,
    workoutId: string,
    weekNumber: number
  ): Promise<ISession[]> {
    try {
      const sessions = await Session.aggregate([
        { $match: { userId, workoutId } },
        ...this.getInstructionsLookupPipeline(),
        {
          $match: {
            'instructions.weekNumber': weekNumber,
            $or: [
              { statsId: { $nin: [null, ''] } },
              { 'instructions.isFinished': true },
            ],
          },
        },
        ...this.getCommonProjection(),
        { $sort: { date: -1, createdAt: -1 } },
      ])

      return sessions
    } catch (err) {
      logger.error(
        `SessionService.listByWorkoutWeek failed for workout ${workoutId} week ${weekNumber}`,
        err
      )
      throw err
    }
  }

  static async listByUser(
    userId: string,
    limit = 30,
    filterBy: any = {}
  ): Promise<ISession[]> {
    try {
      const matchQuery: any = { userId, ...filterBy }

      const sessions = await Session.aggregate([
        { $match: matchQuery },
        ...this.getWorkoutLookupPipeline(),
        ...this.getCommonProjection(),
        { $sort: { date: -1, createdAt: -1 } },
        { $limit: limit },
      ])

      return sessions
    } catch (err) {
      logger.error(`SessionService.listByUser failed for ${userId}`, err)
      throw err
    }
  }

  static async query(filterBy: any = {}) {
    try {
      const sessions = await Session.aggregate([
        { $match: filterBy },
        ...this.getWorkoutLookupPipeline(),
        ...this.getCommonProjection(),
        { $sort: { date: -1, createdAt: -1 } },
      ])

      return sessions
    } catch (err) {
      logger.error('SessionService.query failed', err)
      throw err
    }
  }

  static async add(session: Partial<ISession>): Promise<ISession> {
    try {
      if (session.date) {
        session.date = getDateFromISO(session.date)
      }

      const addedSession = await Session.create(session)

      return addedSession
    } catch (err) {
      logger.error('SessionService.add failed', err)
      throw err
    }
  }

  static async update(
    sessionId: string,
    sessionToUpdate: Partial<ISession>
  ): Promise<ISession | null> {
    try {
      if (sessionToUpdate.date) {
        sessionToUpdate.date = getDateFromISO(sessionToUpdate.date)
      }

      await Session.findByIdAndUpdate(sessionId, sessionToUpdate, { new: true })

      const session = await this.getById(sessionId)

      return session
    } catch (err) {
      logger.error(`SessionService.update failed for ${sessionId}`, err)
      throw err
    }
  }

  static async remove(sessionId: string): Promise<void> {
    try {
      const session = await this.getById(sessionId)

      if (session?.instructionsId) {
        await InstructionsService.undoPlayWorkout(session.instructionsId)
        await SetService.removeBySessionId(sessionId)
      }
      await Session.findByIdAndDelete(sessionId)
    } catch (err) {
      logger.error(`SessionService.remove failed for ${sessionId}`, err)
      throw err
    }
  }

  static async handleSetsCreation(
    exercises: { exerciseId: string; sets: Set[] }[],
    sessionId: string,
    userId: string
  ) {
    const setsToSave: Omit<
      import('../set/set.model').ISet,
      keyof mongoose.Document
    >[] = []

    exercises.forEach((exercise) => {
      exercise.sets.forEach((set, index) => {
        const setData: any = {
          sessionId,
          userId,
          exerciseId: exercise.exerciseId,
          setNumber: index + 1,
          weight: set.weight,
          reps: set.reps,
          isDone: set.isDone,
          type: setTypeOf(set),
          ...(set.restingTime != null ? { restingTime: set.restingTime } : {}),
          ...(set.isDuringWorkout ? { isDuringWorkout: true } : {}),
        }

        const hasRir = set.rir?.actual != null
        const hasRpe = set.rpe?.actual != null
        if (hasRir && hasRpe) {
          setData.rir = set.rir
          setData.rpe = set.rpe
        } else if (set.rir?.actual != null) {
          setData.rir = {
            expected: set.rir?.expected,
            actual: set.rir?.actual,
          }
        } else if (set.rpe?.actual != null) {
          setData.rpe = {
            expected: set.rpe?.expected,
            actual: set.rpe?.actual,
          }
        }

        setsToSave.push(setData)
      })
    })

    try {
      await SetService.removeBySessionId(sessionId)
      if (!setsToSave.length) return []
      return SetService.addSets(setsToSave)
    } catch (err) {
      logger.error(
        `SessionService.handleSetsCreation failed for ${sessionId}`,
        err
      )
      throw err
    }
  }
}
