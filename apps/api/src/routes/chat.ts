import { Router } from 'express';
import {
  createMessageSchema,
  deleteMessageSchema,
  editMessageTextSchema,
  getRoomMessagesSchema,
} from '@repo/validation';
import { createMessage } from '../controllers/chat/createMessage.js';
import { deleteMessage } from '../controllers/chat/deleteMessage.js';
import { editMessageText } from '../controllers/chat/editMessageText.js';
import { getRoomMessages } from '../controllers/chat/getRoomMessages.js';
import { validateRequest } from '../middleware/validation.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getRoomEvents, getRoomSnapshot } from '../controllers/chat/syncRoom.js';

export const chatRouter: Router = Router();

chatRouter.post('/messages', validateRequest(createMessageSchema), asyncHandler(createMessage));
chatRouter.patch('/messages/:id/text', validateRequest(editMessageTextSchema), asyncHandler(editMessageText));
chatRouter.delete('/messages/:id', validateRequest(deleteMessageSchema), asyncHandler(deleteMessage));
chatRouter.get('/rooms/:roomId/messages', validateRequest(getRoomMessagesSchema), asyncHandler(getRoomMessages));
chatRouter.get('/rooms/:roomId/history', validateRequest(getRoomMessagesSchema), asyncHandler(getRoomMessages));
chatRouter.get('/rooms/:roomId/events', asyncHandler(getRoomEvents));
chatRouter.get('/rooms/:roomId/snapshot', asyncHandler(getRoomSnapshot));
