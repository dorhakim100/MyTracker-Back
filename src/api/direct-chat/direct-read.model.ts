import mongoose from 'mongoose'

export interface IDirectRead extends mongoose.Document {
  userId: string
  roomId: string
  lastReadAt: Date
}

const directReadSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
    },
    roomId: {
      type: String,
      required: true,
    },
    lastReadAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: false,
    versionKey: false,
    collection: 'directreads',
  }
)

directReadSchema.index({ userId: 1, roomId: 1 }, { unique: true })

export const DirectRead = mongoose.model<IDirectRead>(
  'DirectRead',
  directReadSchema
)
