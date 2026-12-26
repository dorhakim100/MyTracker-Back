import { Macros } from '../Macros/Macros'
import { MealItem } from '../MealItem/MealItem'
import { ItemName } from './LocalizedName'

export interface Item {
  _id?: string
  name: ItemName
  searchId?: string
  image?: string
  macros: Macros
  type: 'food' | 'product' | 'meal' | 'custom' | ''
  items?: MealItem[]
  popularity?: number
  isCurated?: boolean
  searchTerms?: string[]
  categories?: string[]
  unit?: 'g' | 'ml'
  /** Values taken from a similar product, not from the exact label. */
  estimatedNutrients?: ('fiber' | 'sugar')[]
}
