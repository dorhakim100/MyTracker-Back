import mongoose from 'mongoose'

export interface IDirectRoom extends mongoose.Document {
  userA: string
  userB: string
  lastMessageAt?: Date | null
  lastMessageText?: string
}

const directRoomSchema = new mongoose.Schema(
  {
    userA: {
      type: String,
      required: true,
      index: true,
    },
    userB: {
      type: String,
      required: true,
      index: true,
    },
    lastMessageAt: {
      type: Date,
      required: false,
      default: null,
    },
    lastMessageText: {
      type: String,
      required: false,
      default: '',
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: 'directrooms',
  }
)

directRoomSchema.index({ userA: 1, userB: 1 }, { unique: true })

export const DirectRoom = mongoose.model<IDirectRoom>(
  'DirectRoom',
  directRoomSchema
)
