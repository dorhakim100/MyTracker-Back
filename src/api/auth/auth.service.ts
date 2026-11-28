import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { User, IUser } from '../user/user.model'
import { logger } from '../../services/logger.service'
import { DayService } from '../day/day.service'
import { IDay } from '../day/day.model'
import { UserService } from '../user/user.service'
import { ItemService } from '../item/item.service'

export class AuthService {
  static async login(email: string, password: string): Promise<IUser> {
    const user = await User.findOne({ email })

    if (!user) throw new Error('Invalid email or password')

    const match = await bcrypt.compare(password, user.password as string)
    if (!match) throw new Error('Invalid email or password')

    const aggregatedUser = await UserService.getById(user._id as string)
    // const favorites = await ItemService.getBySearchIdBulk(
    //   aggregatedUser.favoriteItems
    // )
    // aggregatedUser.favoriteItems = favorites
    delete (aggregatedUser as any).password
    return aggregatedUser as IUser
  }

  static async signup(credentials: {
    email: string
    password: string
    fullname: string
  }): Promise<IUser> {
    const saltRounds = 10
    logger.debug(`Auth.signup: ${credentials.email}`)

    if (!credentials.email || !credentials.password || !credentials.fullname)
      throw new Error('Missing required signup information')

    const userExist = await User.findOne({ email: credentials.email })

    if (userExist && !userExist.isAddedByTrainer)
      throw new Error('Email already exists')

    const hash = await bcrypt.hash(credentials.password, saltRounds)

    const defaultLoggedToday = DayService.getDefaultLoggedToday()

    let user

    if (userExist && userExist.isAddedByTrainer && userExist.password === '') {
      user = await User.findByIdAndUpdate(
        userExist._id,
        {
          $set: {
            email: credentials.email,
            password: hash,
            'details.fullname': credentials.fullname,
            loggedToday: defaultLoggedToday._id,
          },
        },
        { new: true }
      )
    } else if (!userExist) {
      user = await User.create({
        email: credentials.email,
        password: hash,
        details: UserService.getDefaultDetails(credentials.fullname),
        loggedToday: defaultLoggedToday._id,
        isRpeRir: false,
        isWorkoutsPublic: true,
      })
    }

    const createdDay = await DayService.add(
      defaultLoggedToday as any,
      user?._id as string
    )

    const userObj = user?.toObject()
    delete (userObj as any).password
    ;(userObj as any).loggedToday = createdDay

    return userObj as IUser
  }

  static getLoginToken(user: IUser) {
    const userInfo = {
      _id: user._id,
      fullname: user.details.fullname,
      email: user.email,
    }
    return jwt.sign(userInfo, process.env.JWT_SECRET as string, {
      expiresIn: '7d',
    })
  }
}
