import { Router } from 'express'
import { DirectChatController } from './direct-chat.controller'
import { requireLogin } from '../../middleware/user-access.middleware'

const router = Router()

router.get('/inbox', requireLogin, DirectChatController.inbox)
router.get('/people', requireLogin, DirectChatController.people)
router.get('/thread', requireLogin, DirectChatController.thread)
router.get('/unread', requireLogin, DirectChatController.unread)
router.post('/message', requireLogin, DirectChatController.add)
router.put('/read', requireLogin, DirectChatController.markRead)
router.put('/message/:id', requireLogin, DirectChatController.update)
router.delete('/message/:id', requireLogin, DirectChatController.remove)

export const directChatRoutes = router
