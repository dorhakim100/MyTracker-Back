import { Request, Response } from 'express'
import { UserService } from './user.service'
import { logger } from '../../services/logger.service'
import { AuthService } from '../auth/auth.service'
import type { ActivityVendor } from '../health/activity-day.model'

function activityVendor(value: unknown): ActivityVendor | undefined {
  if (value === 'google' || value === 'native') return value
  return undefined
}

export class UserController {
  static async getUsers(req: Request, res: Response) {
    try {
      const filter = req.query

      const users = await UserService.query(filter)
      res.json(users)
    } catch (err: any) {
      logger.error('Failed to get users', err)
      res.status(500).send({ err: 'Failed to get users' })
    }
  }

  static async rememberUser(req: Request, res: Response) {
    try {
      const user = await UserService.getById(
        req.params.id,
        activityVendor(req.query.vendor)
      )
      const loginToken = AuthService.getLoginToken(user)
      res.cookie('loginToken', loginToken, { sameSite: 'none', secure: true })
      res.json({ user, loginToken })
    } catch (err: any) {
      logger.error('Failed to remember user', err)
      res.status(500).send({ err: 'Failed to remember user' })
    }
  }

  static async getPublicUser(req: Request, res: Response) {
    try {
      const user = await UserService.getPublicProfile(req.params.id)
      if (!user) {
        return res.status(404).send({ err: 'User not found' })
      }
      res.json(user)
    } catch (err: any) {
      logger.error('Failed to get public user', err)
      res.status(500).send({ err: 'Failed to get public user' })
    }
  }

  static async getUser(req: Request, res: Response) {
    try {
      const user = await UserService.getById(
        req.params.id,
        activityVendor(req.query.vendor)
      )
      res.json(user)
    } catch (err: any) {
      logger.error('Failed to get user', err)
      res.status(500).send({ err: 'Failed to get user' })
    }
  }

  static async updateUser(req: Request, res: Response) {
    try {
      const user = await UserService.update(
        req.params.id,
        req.body,
        activityVendor(req.query.vendor)
      )
      res.json(user)
    } catch (err: any) {
      logger.error('Failed to update user', err)
      const message =
        err instanceof Error ? err.message : 'Failed to update user'
      const isValidationError =
        message.includes('dailyStepsGoal') ||
        message.includes('isRpeRir') ||
        message.includes('isWorkoutsPublic') ||
        message.includes('isTrackFiber') ||
        message.includes('isTrackSugar') ||
        message.includes('must be a valid unit')
      res.status(isValidationError ? 400 : 500).send({ err: message })
    }
  }

  static async updateSettings(req: Request, res: Response) {
    try {
      const settings = await UserService.updateSettings(req.params.id, req.body)
      res.json(settings)
    } catch (err: any) {
      logger.error('Failed to update user settings', err)
      const message =
        err instanceof Error ? err.message : 'Failed to update user settings'
      const isValidationError =
        message.includes('must be a boolean') ||
        message.includes('must be a valid unit') ||
        message.includes('No settings to update')
      res.status(isValidationError ? 400 : 500).send({ err: message })
    }
  }

  static async deleteUser(req: Request, res: Response) {
    try {
      await UserService.remove(req.params.id)
      res.send({ msg: 'Deleted successfully' })
    } catch (err: any) {
      logger.error('Failed to delete user', err)
      res.status(500).send({ err: 'Failed to delete user' })
    }
  }

  static async addTrainee(req: Request, res: Response) {
    try {
      const trainee = await UserService.addTrainee(req.body)
      res.json(trainee)
    } catch (err: any) {
      logger.error('Failed to add trainee', err)
      res.status(500).send({ err: err.message || 'Failed to add trainee' })
    }
  }
}
