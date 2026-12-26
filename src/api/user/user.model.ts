import { Goal } from '@/types/Goal/Goal'
import mongoose from 'mongoose'
import { UserService } from './user.service'
import { LoggedToday } from '@/types/LoggedToday/LoggedToday'

export interface IUser extends mongoose.Document {
  email: string
  password?: string
  details: UserDetails
  createdAt: Date
  updatedAt: Date
  // favoriteItems: { food: string[]; product: string[] }
  favoriteItems: string[]
  loggedToday: string
  currGoal: Goal
  goals: Goal[]
  mealsIds: string[]
  weightsIds: string[]
  goalsIds: string[]
  isTrainer: boolean
  trainersIds?: string[]
  isAddedByTrainer: boolean
  isFixedMenu: boolean
  googleId?: string
  googleRefreshToken?: string
  googleHealthConnectedAt?: Date
  activeWorkoutsCount?: number
  isRpeRir?: boolean
  isWorkoutsPublic?: boolean
  isTrackFiber?: boolean
  isTrackSugar?: boolean
  weightUnit?: 'kg' | 'lbs'
  heightUnit?: 'cm' | 'ft'
  foodUnit?: 'g' | 'oz'
  distanceUnit?: 'km' | 'mi'
}

interface UserDetails {
  fullname: string
  imgUrl: string
  avatarIcon?: string
  birthdate: number
  height: number
  gender: string
  activity: string
  dailyStepsGoal?: number
}

// const defaultGoal = UserService.getDefaultGoal()
// const defaultLoggedToday = UserService.getLoggedToday()

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
    },
    password: {
      type: String,
      required: false,
    },

    details: {
      type: Object,
      default: {
        fullname: '',
        imgUrl:
          'https://cdn.pixabay.com/photo/2020/07/01/12/58/icon-5359553_1280.png',
        avatarIcon: '',
        birthdate: 946684800000,
        height: 170,
        gender: 'male',
        activity: 'sedentary',
        dailyStepsGoal: 10000,
      },
    },
    favoriteItems: {
      type: Array,
      default: [],
    },
    // favoriteItems: {
    //   type: Object,
    //   default: { food: [], product: [] },
    // },
    goals: {
      type: [Object],
      default: [],
    },
    currGoal: {
      type: Object,
      default: {},
    },
    loggedToday: {
      type: String,
      // default: defaultLoggedToday,
    },
    mealsIds: {
      type: Array,
      default: [],
    },
    weightsIds: {
      type: Array,
      default: [],
    },
    goalsIds: {
      type: Array,
      default: [],
    },
    isTrainer: {
      type: Boolean,
      default: false,
    },
    trainersIds: {
      type: [String],
      default: [],
    },
    isAddedByTrainer: {
      type: Boolean,
      default: false,
    },
    isFixedMenu: {
      type: Boolean,
      default: false,
    },
    googleId: {
      type: String,
      sparse: true,
      unique: true,
    },
    googleRefreshToken: {
      type: String,
      select: false,
    },
    googleHealthConnectedAt: {
      type: Date,
    },
    activeWorkoutsCount: {
      type: Number,
    },
    isRpeRir: {
      type: Boolean,
    },
    isWorkoutsPublic: {
      type: Boolean,
    },
    isTrackFiber: {
      type: Boolean,
      default: false,
    },
    isTrackSugar: {
      type: Boolean,
      default: false,
    },
    weightUnit: {
      type: String,
      enum: ['kg', 'lbs'],
      default: 'kg',
    },
    heightUnit: {
      type: String,
      enum: ['cm', 'ft'],
      default: 'cm',
    },
    foodUnit: {
      type: String,
      enum: ['g', 'oz'],
      default: 'g',
    },
    distanceUnit: {
      type: String,
      enum: ['km', 'mi'],
      default: 'km',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
)

export const User = mongoose.model<IUser>('User', userSchema)
