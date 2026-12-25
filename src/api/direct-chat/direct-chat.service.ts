import mongoose from 'mongoose'
import { DirectRoom } from './direct-room.model'
import { DirectMessage } from './direct-message.model'
import { DirectRead } from './direct-read.model'
import { User } from '../user/user.model'
import { TrainerRequest } from '../trainer-request/trainer-request.model'

export class AccessDeniedError extends Error {
  statusCode = 403
  constructor(message = 'Not allowed') {
    super(message)
  }
}

export class NotFoundError extends Error {
  statusCode = 404
  constructor(message = 'Not found') {
    super(message)
  }
}

function pairIds(userId: string, otherUserId: string) {
  return userId < otherUserId
    ? { userA: userId, userB: otherUserId }
    : { userA: otherUserId, userB: userId }
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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

const SENDER_LOOKUP = [
  {
    $addFields: {
      senderOid: {
        $cond: [
          {
            $regexMatch: {
              input: '$senderId',
              regex: '^[0-9a-fA-F]{24}$',
            },
          },
          { $toObjectId: '$senderId' },
          null,
        ],
      },
    },
  },
  {
    $lookup: {
      from: 'users',
      localField: 'senderOid',
      foreignField: '_id',
      pipeline: [
        {
          $project: {
            'details.fullname': 1,
            'details.imgUrl': 1,
            'details.avatarIcon': 1,
            'details.gender': 1,
          },
        },
      ],
      as: 'senderDocs',
    },
  },
  {
    $addFields: {
      sender: { $arrayElemAt: ['$senderDocs', 0] },
    },
  },
  {
    $project: {
      senderDocs: 0,
      senderOid: 0,
    },
  },
]

export class DirectChatService {
  static async isRelated(userId: string, otherUserId: string) {
    const [user, other] = await Promise.all([
      User.findById(userId).select('trainersIds').lean(),
      User.findById(otherUserId).select('trainersIds').lean(),
    ])
    const userTrainers = (user?.trainersIds || []).map(String)
    const otherTrainers = (other?.trainersIds || []).map(String)
    if (userTrainers.includes(otherUserId) || otherTrainers.includes(userId)) {
      return true
    }

    const approved = await TrainerRequest.findOne({
      status: 'approved',
      $or: [
        { trainerId: userId, traineeId: otherUserId },
        { trainerId: otherUserId, traineeId: userId },
      ],
    })
      .select('_id')
      .lean()
    return Boolean(approved)
  }

  static async findRoom(userId: string, otherUserId: string) {
    if (!userId || !otherUserId || userId === otherUserId) return null
    return DirectRoom.findOne(pairIds(userId, otherUserId))
  }

  static async getRoomOrThrow(roomId: string, userId: string) {
    const room = await DirectRoom.findById(roomId)
    if (!room) throw new NotFoundError('Room not found')
    if (room.userA !== userId && room.userB !== userId) {
      throw new AccessDeniedError()
    }
    return room
  }

  static otherUserId(room: { userA: string; userB: string }, userId: string) {
    return room.userA === userId ? room.userB : room.userA
  }

  static async listMessages(userId: string, otherUserId: string) {
    const room = await this.findRoom(userId, otherUserId)
    if (!room) {
      return { room: null, messages: [], otherUser: await this.getPerson(otherUserId) }
    }
    const messages = await DirectMessage.aggregate([
      { $match: { roomId: String(room._id), deletedAt: null } },
      { $sort: { date: 1 } },
      ...SENDER_LOOKUP,
    ])
    return {
      room: { _id: String(room._id) },
      messages,
      otherUser: await this.getPerson(otherUserId),
    }
  }

  static async getPerson(userId: string) {
    const user = await User.findById(userId)
      .select(
        'email details.fullname details.imgUrl details.avatarIcon details.gender'
      )
      .lean()
    if (!user) throw new NotFoundError('User not found')
    return slimPerson(user)
  }

  static async addMessage(
    userId: string,
    payload: { otherUserId: string; content: string; _id?: string }
  ) {
    const otherUserId = payload.otherUserId
    if (!otherUserId || otherUserId === userId) {
      throw new Error('otherUserId is required')
    }
    const content = (payload.content || '').trim()
    if (!content) throw new Error('Message content is required')

    const other = await User.findById(otherUserId).select('_id').lean()
    if (!other) throw new NotFoundError('User not found')

    const pair = pairIds(userId, otherUserId)
    let room = await DirectRoom.findOne(pair)
    if (!room) {
      room = await DirectRoom.create(pair)
    }

    const id = payload._id || new mongoose.Types.ObjectId().toString()
    await DirectMessage.create({
      _id: id,
      date: new Date(),
      roomId: String(room._id),
      senderId: userId,
      type: 'text',
      content,
    })

    room.lastMessageAt = new Date()
    room.lastMessageText = content
    await room.save()

    const [message] = await DirectMessage.aggregate([
      { $match: { _id: id } },
      ...SENDER_LOOKUP,
    ])
    return {
      roomId: String(room._id),
      otherUserId,
      message,
      related: await this.isRelated(userId, otherUserId),
    }
  }

  static async updateMessage(userId: string, messageId: string, content: string) {
    const trimmed = (content || '').trim()
    if (!trimmed) throw new Error('Message content is required')

    const existing = await DirectMessage.findById(messageId)
    if (!existing || existing.deletedAt) throw new NotFoundError('Message not found')
    if (existing.senderId !== userId) throw new AccessDeniedError()

    await this.getRoomOrThrow(existing.roomId, userId)
    existing.content = trimmed
    existing.editedAt = new Date()
    await existing.save()

    await this.syncRoomPreview(existing.roomId)

    const [message] = await DirectMessage.aggregate([
      { $match: { _id: messageId } },
      ...SENDER_LOOKUP,
    ])
    return message
  }

  static async removeMessage(userId: string, messageId: string) {
    const existing = await DirectMessage.findById(messageId)
    if (!existing || existing.deletedAt) throw new NotFoundError('Message not found')
    if (existing.senderId !== userId) throw new AccessDeniedError()

    await this.getRoomOrThrow(existing.roomId, userId)
    existing.deletedAt = new Date()
    await existing.save()
    await this.syncRoomPreview(existing.roomId)
    return existing
  }

  static async syncRoomPreview(roomId: string) {
    const last = await DirectMessage.findOne({
      roomId,
      deletedAt: null,
    })
      .sort({ date: -1 })
      .lean()
    const lastMessageAt = last?.date || null
    const lastMessageText = last?.content || ''
    await DirectRoom.findByIdAndUpdate(roomId, {
      lastMessageAt,
      lastMessageText,
    })
    return {
      lastMessageAt: lastMessageAt ? new Date(lastMessageAt).toISOString() : '',
      lastMessageText,
    }
  }

  static async markRead(userId: string, roomId: string) {
    await this.getRoomOrThrow(roomId, userId)
    await DirectRead.findOneAndUpdate(
      { userId, roomId },
      { lastReadAt: new Date() },
      { upsert: true, new: true }
    )
    return { ok: true }
  }

  static async inbox(userId: string) {
    const rooms = await DirectRoom.find({
      $or: [{ userA: userId }, { userB: userId }],
    })
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .lean()

    const reads = await DirectRead.find({ userId }).lean()
    const readByRoom = new Map(reads.map((read) => [read.roomId, read.lastReadAt]))

    const rows = []
    for (const room of rooms) {
      const otherId = this.otherUserId(room, userId)
      const other = await User.findById(otherId)
        .select(
        'email details.fullname details.imgUrl details.avatarIcon details.gender'
      )
        .lean()
      if (!other) continue

      const lastReadAt = readByRoom.get(String(room._id))
      const unreadMatch: Record<string, unknown> = {
        roomId: String(room._id),
        senderId: { $ne: userId },
        deletedAt: null,
      }
      if (lastReadAt) unreadMatch.date = { $gt: lastReadAt }
      const unreadCount = await DirectMessage.countDocuments(unreadMatch)

      rows.push({
        roomId: String(room._id),
        otherUser: slimPerson(other),
        lastMessageAt: room.lastMessageAt || null,
        lastMessageText: room.lastMessageText || '',
        unreadCount,
        related: await this.isRelated(userId, otherId),
      })
    }
    return rows
  }

  static async unreadSummary(userId: string) {
    const rows = await this.inbox(userId)
    let related = 0
    let unrelated = 0
    const byUser: Record<string, number> = {}
    const hasMessages: Record<string, boolean> = {}

    for (const row of rows) {
      hasMessages[row.otherUser._id] = true
      byUser[row.otherUser._id] = row.unreadCount
      if (row.related) related += row.unreadCount
      else unrelated += row.unreadCount
    }

    return { related, unrelated, byUser, hasMessages }
  }

  static async searchPeople(
    userId: string,
    txt: string,
    skip = 0,
    limit = 20
  ) {
    const actor = await User.findById(userId)
      .select('isTrainer trainersIds')
      .lean()
    if (!actor) throw new NotFoundError('User not found')

    const relatedIds = new Set<string>()
    if (actor.isTrainer) {
      const trainees = await User.find({ trainersIds: userId }).select('_id').lean()
      trainees.forEach((trainee) => relatedIds.add(String(trainee._id)))
    }
    ;(actor.trainersIds || []).forEach((trainerId) =>
      relatedIds.add(String(trainerId))
    )

    const query: Record<string, unknown> = {
      _id: { $ne: new mongoose.Types.ObjectId(userId) },
    }
    const trimmed = (txt || '').trim()
    if (trimmed) {
      const regex = new RegExp(escapeRegex(trimmed), 'i')
      query.$or = [
        { 'details.fullname': regex },
        { email: regex },
      ]
    } else if (relatedIds.size) {
      query._id = {
        $in: [...relatedIds]
          .filter((id) => mongoose.isValidObjectId(id))
          .map((id) => new mongoose.Types.ObjectId(id)),
      }
    } else {
      return []
    }

    const users = await User.find(query)
      .select(
        'email details.fullname details.imgUrl details.avatarIcon details.gender'
      )
      .lean()

    const sorted = users
      .map((user) => slimPerson(user))
      .sort((a, b) => {
        const aRelated = relatedIds.has(a._id) ? 0 : 1
        const bRelated = relatedIds.has(b._id) ? 0 : 1
        if (aRelated !== bRelated) return aRelated - bRelated
        return a.details.fullname.localeCompare(b.details.fullname)
      })

    const start = Math.max(0, skip)
    const pageSize = Math.max(1, limit)
    return sorted.slice(start, start + pageSize)
  }
}
