export const EQUIPMENT_GROUP_IDS = [
  'barbell',
  'dumbbell',
  'machine',
  'smith',
  'cable',
  'bodyweight',
  'bands',
  'kettlebell',
] as const

export type EquipmentGroupId = (typeof EQUIPMENT_GROUP_IDS)[number]

const GROUPS: { id: EquipmentGroupId; match: string[] }[] = [
  {
    id: 'barbell',
    match: ['barbell', 'ez barbell', 'olympic barbell', 'trap bar'],
  },
  { id: 'dumbbell', match: ['dumbbell'] },
  { id: 'smith', match: ['smith machine', 'smith'] },
  {
    id: 'machine',
    match: [
      'machine',
      'leverage machine',
      'sled machine',
      'smith machine',
      'smith',
      'stepmill machine',
      'elliptical machine',
      'skierg machine',
      'upper body ergometer',
      'stationary bike',
    ],
  },
  { id: 'cable', match: ['cable'] },
  {
    id: 'bodyweight',
    match: ['body weight', 'bodyweight', 'weighted', 'assisted'],
  },
  { id: 'bands', match: ['band', 'bands', 'resistance band'] },
  { id: 'kettlebell', match: ['kettlebell'] },
]

function groupForStored(value: string) {
  const name = value.toLowerCase().trim()
  const specific = GROUPS.find(
    (group) => group.id !== 'machine' && group.match.includes(name)
  )
  if (specific) return specific.id
  return GROUPS.find((group) => group.match.includes(name))?.id
}

export function chartGroupsForEquipment(exercise: {
  equipments?: string[]
  equipment?: string[] | string
}): EquipmentGroupId[] {
  const raw = exercise.equipments?.length
    ? exercise.equipments
    : Array.isArray(exercise.equipment)
      ? exercise.equipment
      : exercise.equipment
        ? [exercise.equipment]
        : []

  const ids: EquipmentGroupId[] = []
  for (const value of raw) {
    const id = groupForStored(String(value || ''))
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}
