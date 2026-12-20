import { TrainerRequest, ITrainerRequest } from './trainer-request.model'
import { logger } from '../../services/logger.service'
import mongoose from 'mongoose'
import { UserService } from '../user/user.service'
import { User } from '../user/user.model'
import { Weight } from '../weight/weight.model'

const LIST_PAGE = 15
const REQUEST_STATUSES = ['pending', 'approved', 'rejected'] as const
type RequestStatus = (typeof REQUEST_STATUSES)[number]
type ListStatus = 'all' | RequestStatus
type RequestAction = 'cancel' | 'rerequest' | 'end'

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function asObjectId(id: string) {
  if (!mongoose.isValidObjectId(id)) return null
  return new mongoose.Types.ObjectId(id)
}

function slimPerson(user: {
  _id: unknown
  email?: string
  details?: {
    fullname?: string
    imgUrl?: string
    avatarIcon?: string
    gender?: string
  }
}) {
  return {
    _id: String(user._id),
    email: user.email || '',
    details: {
      fullname: user.details?.fullname || '',
      imgUrl: user.details?.imgUrl || '',
      avatarIcon: user.details?.avatarIcon || '',
      gender: user.details?.gender || 'male',
    },
  }
}

export class TrainerRequestService {
  static async query(filterBy: any = {}) {
    try {
      const requests = await TrainerRequest.find(filterBy)
      return requests
    } catch (err) {
      logger.error('Failed to query trainer requests', err)
      throw err
    }
  }

  static async getById(requestId: string) {
    try {
      const request = await TrainerRequest.findById(requestId)
      return request
    } catch (err) {
      logger.error(`Failed to get trainer request ${requestId}`, err)
      throw err
    }
  }

  static async getByTrainerId(trainerId: string) {
    try {
      const requests = await TrainerRequest.aggregate([
        { $match: { trainerId } },
        { $addFields: { traineeObjectId: { $toObjectId: '$traineeId' } } },
        {
          $lookup: {
            from: 'users',
            localField: 'traineeObjectId',
            foreignField: '_id',
            as: 'trainee',
          },
        },
        { $addFields: { trainee: { $arrayElemAt: ['$trainee', 0] } } },
        {
          $project: {
            _id: 1,
            traineeId: 1,
            trainee: 1,
            status: 1,
            trainerId: 1,
          },
        },

        {
          $lookup: {
            from: 'goals',
            let: { uid: '$trainee._id' },
            pipeline: [
              {
                $match: { $expr: { $eq: ['$userId', { $toString: '$$uid' }] } },
              },
              { $sort: { startDate: -1 } },
            ],
            as: 'trainee.goals',
          },
        },
        {
          $set: {
            'trainee.currGoal': {
              $first: {
                $filter: {
                  input: '$trainee.goals',
                  as: 'g',
                  cond: { $eq: ['$$g.isSelected', true] },
                },
              },
            },
          },
        },

        // Convert trainee.mealsIds (strings) to ObjectIds for lookup
        {
          $addFields: {
            mealsObjectIds: {
              $filter: {
                input: {
                  $map: {
                    input: { $ifNull: ['$trainee.mealsIds', []] },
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
          $set: {
            'trainee.meals': '$meals',
          },
        },
        { $unset: ['mealsObjectIds', 'meals'] },
        {
          $addFields: {
            weightsObjectIds: {
              $filter: {
                input: {
                  $map: {
                    input: { $ifNull: ['$trainee.weightsIds', []] },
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
            trainee: {
              goalsIds: 0,
              weightsIds: 0,
              mealsIds: 0,
              weightIds: 0,
            },
          },
        },
      ])
      return requests
    } catch (err) {
      logger.error(
        `Failed to get trainer requests for trainer ${trainerId}`,
        err
      )
      throw err
    }
  }

  static async getByTraineeId(traineeId: string) {
    try {
      const requests = await TrainerRequest.aggregate([
        { $match: { traineeId } },
        { $addFields: { trainerObjectId: { $toObjectId: '$trainerId' } } },
        {
          $lookup: {
            from: 'users',
            localField: 'trainerObjectId',
            foreignField: '_id',
            as: 'trainer',
          },
        },
        { $addFields: { trainer: { $arrayElemAt: ['$trainer', 0] } } },
        {
          $project: {
            _id: 1,
            trainerId: 1,
            trainer: 1,
            status: 1,
            traineeId: 1,
          },
        },
      ])
      return requests
    } catch (err) {
      logger.error(
        `Failed to get trainer requests for trainee ${traineeId}`,
        err
      )
      throw err
    }
  }

  static async getPendingByTrainerId(trainerId: string) {
    try {
      const requests = await TrainerRequest.find({
        trainerId,
        status: 'pending',
      })
      return requests
    } catch (err) {
      logger.error(
        `Failed to get pending trainer requests for trainer ${trainerId}`,
        err
      )
      throw err
    }
  }

  static async getPendingByTraineeId(traineeId: string) {
    try {
      const requests = await TrainerRequest.find({
        traineeId,
        status: 'pending',
      })
      return requests
    } catch (err) {
      logger.error(
        `Failed to get pending trainer requests for trainee ${traineeId}`,
        err
      )
      throw err
    }
  }

  static async create(request: Partial<ITrainerRequest>) {
    try {
      // Validate that trainer exists and is actually a trainer
      const trainerId = request.trainerId
      const traineeId = request.traineeId
      const status = request.status || 'pending'

      if (!trainerId || !traineeId) {
        throw new Error('Could not create request')
      }

      const trainer = await UserService.getById(trainerId)

      if (!trainer) {
        throw new Error('Trainer not found')
      }
      if (!trainer.isTrainer) {
        throw new Error('User is not a trainer')
      }

      // Validate that trainee exists
      const trainee = await UserService.getById(traineeId)
      if (!trainee) {
        throw new Error('Trainee not found')
      }

      // Prevent self-requests
      if (trainerId === traineeId) {
        throw new Error('Cannot request yourself as a trainer')
      }

      // Check if request already exists
      const existingRequest = await TrainerRequest.findOne({
        trainerId,
        traineeId,
      })

      if (existingRequest) {
        throw new Error('Request already exists')
      }

      const newRequest = await TrainerRequest.create({
        ...request,
        status,
      })

      if (status === 'approved') {
        await UserService.addTrainerId(traineeId, trainerId)
      }

      return newRequest
    } catch (err: any) {
      logger.error('Failed to create trainer request', err)
      throw err
    }
  }

  static displayPrefs(request: {
    showWorkouts?: boolean
    showDailyMacros?: boolean
    showDiary?: boolean
  }) {
    return {
      showWorkouts: request.showWorkouts !== false,
      showDailyMacros: request.showDailyMacros !== false,
      showDiary: request.showDiary !== false,
    }
  }

  static async updateDisplay(
    requestId: string,
    actorId: string,
    prefs: {
      showWorkouts?: boolean
      showDailyMacros?: boolean
      showDiary?: boolean
    }
  ) {
    const request = await TrainerRequest.findById(requestId)
    if (!request) throw new Error('Request not found')
    if (String(request.trainerId) !== actorId) throw new Error('Not allowed')
    if (request.status !== 'approved') throw new Error('not approved')

    if (typeof prefs.showWorkouts === 'boolean') {
      request.showWorkouts = prefs.showWorkouts
    }
    if (typeof prefs.showDailyMacros === 'boolean') {
      request.showDailyMacros = prefs.showDailyMacros
    }
    if (typeof prefs.showDiary === 'boolean') {
      request.showDiary = prefs.showDiary
    }
    await request.save()
    return {
      _id: String(request._id),
      ...this.displayPrefs(request),
    }
  }

  static async approve(requestId: string) {
    try {
      const request = await TrainerRequest.findByIdAndUpdate(
        requestId,
        { status: 'approved' },
        { new: true }
      )

      if (!request) {
        throw new Error('Request not found')
      }

      await UserService.addTrainerId(request.traineeId, request.trainerId)

      return request
    } catch (err: any) {
      logger.error(`Failed to approve trainer request ${requestId}`, err)
      throw err
    }
  }

  static async reject(requestId: string) {
    try {
      const request = await TrainerRequest.findByIdAndUpdate(
        requestId,
        { status: 'rejected' },
        { new: true }
      )

      if (!request) {
        throw new Error('Request not found')
      }

      return request
    } catch (err: any) {
      logger.error(`Failed to reject trainer request ${requestId}`, err)
      throw err
    }
  }

  static async remove(requestId: string) {
    try {
      const request = await TrainerRequest.findById(requestId)
      if (!request) {
        throw new Error('Request not found')
      }

      if (request.status === 'approved') {
        await UserService.removeTrainerId(request.traineeId, request.trainerId)
      }

      await TrainerRequest.findByIdAndDelete(requestId)
    } catch (err: any) {
      logger.error(`Failed to remove trainer request ${requestId}`, err)
      throw err
    }
  }

  static async listForTrainer(
    trainerId: string,
    filterBy: { txt?: string; status?: string; skip?: string; limit?: string }
  ) {
    const txt = String(filterBy.txt || '').trim()
    const status: ListStatus = REQUEST_STATUSES.includes(
      filterBy.status as RequestStatus
    )
      ? (filterBy.status as RequestStatus)
      : 'all'
    const skip = Math.max(0, Number(filterBy.skip) || 0)
    const limit = Math.max(1, Number(filterBy.limit) || LIST_PAGE)
    const regex = txt ? new RegExp(escapeRegex(txt), 'i') : null

    const requestMatch: { trainerId: string; status?: RequestStatus } = {
      trainerId,
    }
    if (status !== 'all') requestMatch.status = status

    const requests = await TrainerRequest.aggregate([
      { $match: requestMatch },
      {
        $addFields: {
          traineeObjectId: {
            $convert: {
              input: '$traineeId',
              to: 'objectId',
              onError: null,
              onNull: null,
            },
          },
        },
      },
      {
        $lookup: {
          from: 'users',
          let: { traineeId: '$traineeObjectId' },
          pipeline: [
            { $match: { $expr: { $eq: ['$_id', '$$traineeId'] } } },
            {
              $project: {
                email: 1,
                'details.fullname': 1,
                'details.imgUrl': 1,
                'details.avatarIcon': 1,
                'details.gender': 1,
              },
            },
          ],
          as: 'trainee',
        },
      },
      { $addFields: { trainee: { $arrayElemAt: ['$trainee', 0] } } },
      {
          $project: {
            _id: 1,
            traineeId: 1,
            status: 1,
            trainee: 1,
            showWorkouts: 1,
            showDailyMacros: 1,
            showDiary: 1,
          },
      },
    ])

    const statusOrder: Record<RequestStatus, number> = {
      approved: 0,
      pending: 1,
      rejected: 2,
    }

    const requestRows = requests
      .filter((request) => request.trainee)
      .map((request) => ({
        ...slimPerson(request.trainee),
        requestId: String(request._id),
        status: request.status as RequestStatus,
        showWorkouts: request.showWorkouts !== false,
        showDailyMacros: request.showDailyMacros !== false,
        showDiary: request.showDiary !== false,
      }))
      .filter((row) => {
        if (!regex) return true
        return (
          regex.test(row.details.fullname) || regex.test(row.email)
        )
      })
      .sort((a, b) => {
        const byStatus = statusOrder[a.status] - statusOrder[b.status]
        if (byStatus !== 0) return byStatus
        return a.details.fullname.localeCompare(b.details.fullname)
      })

    const includeFree = Boolean(txt) && status === 'all'
    if (!includeFree) {
      return {
        items: requestRows.slice(skip, skip + limit),
        hasMore: requestRows.length > skip + limit,
      }
    }

    const requestPage = requestRows.slice(skip, skip + limit)
    const freeSkip = Math.max(0, skip - requestRows.length)
    const freeNeed =
      requestPage.length === limit ? 0 : limit - requestPage.length
    const excluded = requests
      .map((request) =>
        asObjectId(String(request.trainee?._id || request.traineeId || ''))
      )
      .filter((id): id is mongoose.Types.ObjectId => Boolean(id))
    const trainerObjectId = asObjectId(trainerId)
    if (trainerObjectId) excluded.push(trainerObjectId)

    const freeQuery = {
      _id: { $nin: excluded },
      $and: [
        {
          $or: [
            { trainersIds: { $exists: false } },
            { trainersIds: { $size: 0 } },
            { trainersIds: null },
          ],
        },
        {
          $or: [{ 'details.fullname': regex }, { email: regex }],
        },
      ],
    }

    if (freeNeed === 0) {
      const extra = await User.countDocuments(freeQuery)
      return {
        items: requestPage,
        hasMore: requestRows.length > skip + limit || extra > 0,
      }
    }

    const freeUsers = await User.find(freeQuery)
      .select(
        'email details.fullname details.imgUrl details.avatarIcon details.gender'
      )
      .sort({ 'details.fullname': 1 })
      .skip(freeSkip)
      .limit(freeNeed + 1)
      .lean()

    const freeRows = freeUsers.slice(0, freeNeed).map((user) => slimPerson(user))

    return {
      items: [...requestPage, ...freeRows],
      hasMore: freeUsers.length > freeNeed,
    }
  }

  static async updateByAction(
    requestId: string,
    actorId: string,
    action: RequestAction
  ) {
    const request = await TrainerRequest.findById(requestId)
    if (!request) throw new Error('Request not found')

    const isTrainer = request.trainerId === actorId
    const isTrainee = request.traineeId === actorId
    if (!isTrainer && !isTrainee) throw new Error('Not allowed')

    if (action === 'cancel') {
      if (!isTrainer) throw new Error('Not allowed')
      if (request.status !== 'pending') throw new Error('Request is not pending')
      await TrainerRequest.findByIdAndDelete(requestId)
      return { removed: true }
    }

    if (action === 'rerequest') {
      if (!isTrainer) throw new Error('Not allowed')
      if (request.status !== 'rejected') {
        throw new Error('Request is not rejected')
      }
      request.status = 'pending'
      await request.save()
      return request
    }

    if (action === 'end') {
      if (request.status !== 'approved') throw new Error('Request is not approved')
      await UserService.removeTrainerId(request.traineeId, request.trainerId)
      await TrainerRequest.findByIdAndDelete(requestId)
      return { removed: true }
    }

    throw new Error('Unknown action')
  }

  static async getByTrainerAndTrainee(trainerId: string, traineeId: string) {
    try {
      const request = await TrainerRequest.findOne({
        trainerId,
        traineeId,
      })
      return request
    } catch (err) {
      logger.error(
        `Failed to get trainer request for trainer ${trainerId} and trainee ${traineeId}`,
        err
      )
      throw err
    }
  }
}
