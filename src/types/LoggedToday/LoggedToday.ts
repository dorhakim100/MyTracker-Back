import { Log } from '../Log/Log'

export interface LoggedToday {
  _id: string
  date: string
  logs: Log[] | string[]
  calories: number
  /** Calories target for this day; keeps intake streak stable when the active goal changes. */
  goalCalories?: number
}
