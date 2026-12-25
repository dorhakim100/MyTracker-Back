import { Response } from 'express'
import {
  AccessDeniedError,
  DirectChatService,
  NotFoundError,
} from './direct-chat.service'
import { logger } from '../../services/logger.service'
import type { AuthRequest } from '../../middleware/auth.middleware'
import { ChatSocketGateway } from '../../services/socket/chat-socket.gateway'

function getUserId(req: AuthRequest): string | null {
  const id = req.user?._id || req.user?.id
  return id ? String(id) : null
}

async function emitInboxToPair(
  userId: string,
  otherUserId: string,
  roomId: string,
  preview: { lastMessageAt: string; lastMessageText: string },
  related: boolean,
  incrementUnreadForOther: boolean
) {
  const [self, other] = await Promise.all([
    DirectChatService.getPerson(userId),
    DirectChatService.getPerson(otherUserId),
  ])
  ChatSocketGateway.emitDirectInbox(userId, {
    roomId,
    otherUser: other,
    lastMessageAt: preview.lastMessageAt,
    lastMessageText: preview.lastMessageText,
    related,
    incrementUnread: false,
  })
  ChatSocketGateway.emitDirectInbox(otherUserId, {
    roomId,
    otherUser: self,
    lastMessageAt: preview.lastMessageAt,
    lastMessageText: preview.lastMessageText,
    related,
    incrementUnread: incrementUnreadForOther,
  })
}

function toInboxTime(value: unknown) {
  if (!value) return ''
  return new Date(value as string | Date).toISOString()
}

function handleError(res: Response, err: unknown, fallback: string) {
  if (err instanceof AccessDeniedError) {
    return res.status(403).send({ err: err.message })
  }
  if (err instanceof NotFoundError) {
    return res.status(404).send({ err: err.message })
  }
  logger.error(fallback, err)
  const message = err instanceof Error ? err.message : fallback
  return res.status(500).send({ err: message })
}

export class DirectChatController {
  static async inbox(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      res.json(await DirectChatService.inbox(userId))
    } catch (err) {
      handleError(res, err, 'Failed to load inbox')
    }
  }

  static async people(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      const txt = String(req.query.txt || '')
      const skip = Number(req.query.skip || 0)
      const limit = Number(req.query.limit || 20)
      res.json(await DirectChatService.searchPeople(userId, txt, skip, limit))
    } catch (err) {
      handleError(res, err, 'Failed to search people')
    }
  }

  static async thread(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      const otherUserId = String(req.query.withUserId || '')
      if (!otherUserId) {
        return res.status(400).send({ err: 'withUserId is required' })
      }
      res.json(await DirectChatService.listMessages(userId, otherUserId))
    } catch (err) {
      handleError(res, err, 'Failed to load chat')
    }
  }

  static async unread(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      res.json(await DirectChatService.unreadSummary(userId))
    } catch (err) {
      handleError(res, err, 'Failed to load unread')
    }
  }

  static async add(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      const { otherUserId, content, _id } = req.body as {
        otherUserId?: string
        content?: string
        _id?: string
      }
      if (!otherUserId) {
        return res.status(400).send({ err: 'otherUserId is required' })
      }
      const result = await DirectChatService.addMessage(userId, {
        otherUserId,
        content: content || '',
        _id,
      })
      ChatSocketGateway.emitDirectMessageAdded(result.roomId, result.message)
      ChatSocketGateway.emitDirectUnread([otherUserId], {
        roomId: result.roomId,
        otherUserId: userId,
        related: result.related,
      })
      await emitInboxToPair(
        userId,
        otherUserId,
        result.roomId,
        {
          lastMessageAt: toInboxTime(result.message?.date),
          lastMessageText: result.message?.content || content || '',
        },
        result.related,
        true
      )
      res.json(result)
    } catch (err) {
      handleError(res, err, 'Failed to send message')
    }
  }

  static async update(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      const message = await DirectChatService.updateMessage(
        userId,
        req.params.id,
        String(req.body?.content || '')
      )
      ChatSocketGateway.emitDirectMessageUpdated(message.roomId, message)
      const room = await DirectChatService.getRoomOrThrow(message.roomId, userId)
      const otherUserId = DirectChatService.otherUserId(room, userId)
      const preview = await DirectChatService.syncRoomPreview(message.roomId)
      await emitInboxToPair(
        userId,
        otherUserId,
        message.roomId,
        preview,
        await DirectChatService.isRelated(userId, otherUserId),
        false
      )
      res.json(message)
    } catch (err) {
      handleError(res, err, 'Failed to update message')
    }
  }

  static async remove(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      const existing = await DirectChatService.removeMessage(
        userId,
        req.params.id
      )
      ChatSocketGateway.emitDirectMessageRemoved(
        existing.roomId,
        String(existing._id)
      )
      const room = await DirectChatService.getRoomOrThrow(
        existing.roomId,
        userId
      )
      const otherUserId = DirectChatService.otherUserId(room, userId)
      const preview = await DirectChatService.syncRoomPreview(existing.roomId)
      await emitInboxToPair(
        userId,
        otherUserId,
        existing.roomId,
        preview,
        await DirectChatService.isRelated(userId, otherUserId),
        false
      )
      res.json(existing)
    } catch (err) {
      handleError(res, err, 'Failed to remove message')
    }
  }

  static async markRead(req: AuthRequest, res: Response) {
    try {
      const userId = getUserId(req)
      if (!userId) return res.status(401).send({ err: 'Not authenticated' })
      const roomId = String(req.body?.roomId || '')
      if (!roomId) return res.status(400).send({ err: 'roomId is required' })
      res.json(await DirectChatService.markRead(userId, roomId))
    } catch (err) {
      handleError(res, err, 'Failed to mark read')
    }
  }
}
