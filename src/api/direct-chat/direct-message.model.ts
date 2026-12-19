import mongoose from 'mongoose'

export type DirectMessageType = 'text' | 'image' | 'video'

export interface IDirectMessage extends mongoose.Document {
  date: Date
  roomId: string
  senderId: string
  type: DirectMessageType
  content: string
  media?: { url: string; mime?: string } | null
  editedAt?: Date | null
  deletedAt?: Date | null
}

const directMessageSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    date: {
      type: Date,
      required: true,
      default: Date.now,
    },
    roomId: {
      type: String,
      required: true,
      index: true,
    },
    senderId: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      required: true,
      enum: ['text', 'image', 'video'],
      default: 'text',
    },
    content: {
      type: String,
      required: true,
    },
    media: {
      type: Object,
      required: false,
      default: null,
    },
    editedAt: {
      type: Date,
      required: false,
      default: null,
    },
    deletedAt: {
      type: Date,
      required: false,
      default: null,
    },
  },
  {
    timestamps: false,
    versionKey: false,
    collection: 'directmessages',
  }
)

directMessageSchema.index({ roomId: 1, date: 1 })

export const DirectMessage = mongoose.model<IDirectMessage>(
  'DirectMessage',
  directMessageSchema
)
