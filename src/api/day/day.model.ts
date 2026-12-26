import mongoose from 'mongoose'

export interface DayGoal {
  calories: number
  protein: number
  carbs: number
  fat: number
  fiber?: number
  sugar?: number
}

export interface IDay extends mongoose.Document {
  userId?: string
  date: string
  logs: string[]
  calories: number
  goalCalories?: number
  dayGoal?: DayGoal
  createdAt: Date
  updatedAt: Date
}

const daySchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },
    date: {
      type: String,
      required: true,
      index: true,
    },
    logs: {
      type: [String],
      default: [],
      required: true,
    },
    calories: {
      type: Number,
      default: 0,
    },
    goalCalories: {
      type: Number,
      required: false,
    },
    dayGoal: {
      type: new mongoose.Schema(
        {
          calories: Number,
          protein: Number,
          carbs: Number,
          fat: Number,
          fiber: Number,
          sugar: Number,
        },
        { _id: false }
      ),
      required: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
)

daySchema.index({ userId: 1, date: 1 }, { unique: true })

export const Day = mongoose.model<IDay>('Day', daySchema)
