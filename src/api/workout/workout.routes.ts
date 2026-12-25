import { Router } from 'express'
import { WorkoutController } from './workout.controller'
import {
  requireDocAccess,
  requireLogin,
  requireUserAccess,
} from '../../middleware/user-access.middleware'
import { Workout } from './workout.model'
import { WorkoutService } from './workout.service'
import { canAccessUser, canReadUser } from '../../services/user-access.service'
import type { AuthRequest } from '../../middleware/auth.middleware'
import type { NextFunction, Response } from 'express'

const router = Router()

const queryUser = requireUserAccess([
  { from: 'query', name: 'forUserId', required: true },
])
const bodyUser = requireUserAccess([
  { from: 'body', name: 'forUserId', required: true },
])
const ownWorkout = requireDocAccess(Workout, 'forUserId')

async function requireWorkoutRead(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  const actorId = String(req.user?._id || req.user?.id || '')
  if (!actorId) return res.status(401).send({ err: 'Not authenticated' })
  let workout
  try {
    workout = await Workout.findById(req.params.id).select('forUserId').lean()
  } catch {
    return res.status(400).send({ err: 'Invalid workout' })
  }
  if (!workout) return next()
  const ownerId = String(workout.forUserId || '')
  if (await canAccessUser(actorId, ownerId, true)) return next()
  if (await canReadUser(actorId, ownerId)) return next()
  if (await WorkoutService.canReadPublic(req.params.id)) return next()
  return res.status(403).send({ err: 'Not allowed' })
}

router.get('/', queryUser, WorkoutController.getWorkouts)
router.get('/search', requireLogin, queryUser, WorkoutController.searchWorkouts)
router.get(
  '/public/:userId',
  requireLogin,
  WorkoutController.getPublicWorkouts
)
router.get('/:id', requireLogin, requireWorkoutRead, WorkoutController.getWorkout)
router.post('/', bodyUser, WorkoutController.addWorkout)
router.put(
  '/:id',
  ownWorkout,
  requireUserAccess([{ from: 'body', name: 'forUserId' }]),
  WorkoutController.updateWorkout
)
router.delete('/:id', ownWorkout, WorkoutController.deleteWorkout)

export const workoutRoutes = router
