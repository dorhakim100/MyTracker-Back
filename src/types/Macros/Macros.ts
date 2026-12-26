export interface Macros {
  calories: number
  protein: number
  carbs: number
  fat: number
  /** Grams. Missing means unknown, which is not the same as 0. */
  fiber?: number
  /** Total sugar in grams. Missing means unknown. */
  sugar?: number
}
