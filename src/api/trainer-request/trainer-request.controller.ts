import { Response } from 'express'
import { TrainerRequestService } from './trainer-request.service'
import { logger } from '../../services/logger.service'
import type { AuthRequest } from '../../middleware/auth.middleware'
import { isTrainerAccount } from '../../services/user-access.service'
import { HealthSocketGateway } from '../../services/socket/health-socket.gateway'

export class TrainerRequestController {
  static async getRequests(req: AuthRequest, res: Response) {
    try {
      const requests = await TrainerRequestService.query(req.query)
      res.json(requests)
    } catch (err: any) {
      logger.error('Failed to get trainer requests', err)
      res.status(500).send({ err: 'Failed to get trainer requests' })
    }
  }

  static async getRequest(req: AuthRequest, res: Response) {
    try {
      const request = await TrainerRequestService.getById(req.params.id)
      if (!request) {
        return res.status(404).send({ err: 'Trainer request not found' })
      }
      res.json(request)
    } catch (err: any) {
      logger.error('Failed to get trainer request', err)
      res.status(500).send({ err: 'Failed to get trainer request' })
    }
  }

  static async listForTrainer(req: AuthRequest, res: Response) {
    try {
      const actorId = String(req.user?._id || req.user?.id || '')
      if (!(await isTrainerAccount(actorId))) {
        return res.status(403).send({ err: 'Not allowed' })
      }
      const page = await TrainerRequestService.listForTrainer(
        req.params.trainerId,
        {
          txt: String(req.query.txt || ''),
          status: String(req.query.status || 'all'),
          skip: String(req.query.skip || '0'),
          limit: String(req.query.limit || '15'),
        }
      )
      res.json(page)
    } catch (err: any) {
      logger.error('Failed to list trainer people', err)
      res.status(500).send({ err: 'Failed to list trainer people' })
    }
  }

  static async getByTrainer(req: AuthRequest, res: Response) {
    try {
      const trainerId = req.params.trainerId
      const requests = await TrainerRequestService.getByTrainerId(trainerId)
      res.json(requests)
    } catch (err: any) {
      logger.error('Failed to get trainer requests by trainer', err)
      res.status(500).send({ err: 'Failed to get trainer requests by trainer' })
    }
  }

  static async getByTrainee(req: AuthRequest, res: Response) {
    try {
      const traineeId = req.params.traineeId
      const requests = await TrainerRequestService.getByTraineeId(traineeId)
      res.json(requests)
    } catch (err: any) {
      logger.error('Failed to get trainer requests by trainee', err)
      res.status(500).send({ err: 'Failed to get trainer requests by trainee' })
    }
  }

  static async getPendingByTrainer(req: AuthRequest, res: Response) {
    try {
      const trainerId = req.params.trainerId
      const requests = await TrainerRequestService.getPendingByTrainerId(
        trainerId
      )
      res.json(requests)
    } catch (err: any) {
      logger.error('Failed to get pending trainer requests by trainer', err)
      res
        .status(500)
        .send({ err: 'Failed to get pending trainer requests by trainer' })
    }
  }

  static async getPendingByTrainee(req: AuthRequest, res: Response) {
    try {
      const traineeId = req.params.traineeId
      const requests = await TrainerRequestService.getPendingByTraineeId(
        traineeId
      )
      res.json(requests)
    } catch (err: any) {
      logger.error('Failed to get pending trainer requests by trainee', err)
      res
        .status(500)
        .send({ err: 'Failed to get pending trainer requests by trainee' })
    }
  }

  static async createRequest(req: AuthRequest, res: Response) {
    try {
      const requestData = req.body

      const request = {
        trainerId: requestData.trainer,
        traineeId: requestData.trainee,
      }

      const newRequest = await TrainerRequestService.create(request)
      HealthSocketGateway.emitToUser(
        String(newRequest.traineeId),
        'trainer-request:pending'
      )
      res.status(201).json(newRequest)
    } catch (err: any) {
      logger.error('Failed to create trainer request', err)
      const statusCode =
        err.message.includes('not found') ||
        err.message.includes('not a trainer') ||
        err.message.includes('yourself') ||
        err.message.includes('already exists')
          ? 400
          : 500
      res
        .status(statusCode)
        .send({ err: err.message || 'Failed to create trainer request' })
    }
  }

  static async updateDisplay(req: AuthRequest, res: Response) {
    try {
      const actorId = String(req.user?._id || req.user?.id || '')
      const result = await TrainerRequestService.updateDisplay(
        req.params.id,
        actorId,
        {
          showWorkouts: req.body?.showWorkouts,
          showDailyMacros: req.body?.showDailyMacros,
          showDiary: req.body?.showDiary,
        }
      )
      res.json(result)
    } catch (err: any) {
      logger.error('Failed to update display prefs', err)
      const message = err.message || 'Failed to update display prefs'
      const statusCode = message.includes('not found')
        ? 404
        : message.includes('Not allowed') || message.includes('not approved')
        ? 400
        : 500
      res.status(statusCode).send({ err: message })
    }
  }

  static async updateRequest(req: AuthRequest, res: Response) {
    try {
      const actorId = String(req.user?._id || req.user?.id || '')
      const action = req.body?.action
      if (action !== 'cancel' && action !== 'rerequest' && action !== 'end') {
        return res.status(400).send({ err: 'Unknown action' })
      }
      const existing = await TrainerRequestService.getById(req.params.id)
      const result = await TrainerRequestService.updateByAction(
        req.params.id,
        actorId,
        action
      )
      if (
        existing &&
        (action === 'cancel' || action === 'rerequest')
      ) {
        HealthSocketGateway.emitToUser(
          String(existing.traineeId),
          'trainer-request:pending'
        )
      }
      res.json(result)
    } catch (err: any) {
      logger.error('Failed to update trainer request', err)
      const message = err.message || 'Failed to update trainer request'
      const statusCode = message.includes('not found')
        ? 404
        : message.includes('Not allowed') ||
          message.includes('not pending') ||
          message.includes('not rejected') ||
          message.includes('not approved') ||
          message.includes('Unknown')
        ? 400
        : 500
      res.status(statusCode).send({ err: message })
    }
  }

  static async approveRequest(req: AuthRequest, res: Response) {
    try {
      const requestId = req.params.id
      const approvedRequest = await TrainerRequestService.approve(requestId)
      res.json(approvedRequest)
    } catch (err: any) {
      logger.error('Failed to approve trainer request', err)
      const statusCode = err.message.includes('not found') ? 404 : 500
      res
        .status(statusCode)
        .send({ err: err.message || 'Failed to approve trainer request' })
    }
  }

  static async rejectRequest(req: AuthRequest, res: Response) {
    try {
      const requestId = req.params.id
      const rejectedRequest = await TrainerRequestService.reject(requestId)
      res.json(rejectedRequest)
    } catch (err: any) {
      logger.error('Failed to reject trainer request', err)
      const statusCode = err.message.includes('not found') ? 404 : 500
      res
        .status(statusCode)
        .send({ err: err.message || 'Failed to reject trainer request' })
    }
  }

  static async deleteRequest(req: AuthRequest, res: Response) {
    try {
      const requestId = req.params.id
      await TrainerRequestService.remove(requestId)
      res.send({ msg: 'Trainer request deleted successfully' })
    } catch (err: any) {
      logger.error('Failed to delete trainer request', err)
      const statusCode = err.message.includes('not found') ? 404 : 500
      res
        .status(statusCode)
        .send({ err: err.message || 'Failed to delete trainer request' })
    }
  }
}
