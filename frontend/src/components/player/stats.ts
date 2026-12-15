import type { EditionSummary } from '../../api'
export interface EventRow {
  id: string
  name: string
  date: string
  editionId: string
  points: number
  position: number
  accumulated: number
  rank: number | null
  image?: string | null
}
export interface Comment {
  eventId: string
  points: number
  justification: string
}
export const labels = {
  points: 'Puntos totales',
  events: 'Eventos',
  average: 'Puntos / evento',
  wins: 'Victorias',
  record: 'Récord personal',
  podiums: 'Podios',
  participation: 'Participación',
}
type Metric = keyof typeof labels
type Player = { id: string; name: string }
export interface Profile {
  player: Player
  players: Player[]
  editionId: string | null
  editions: EditionSummary[]
  locked: boolean
  summary: Record<Exclude<Metric, 'participation'>, number | null> & { rank: number | null }
  comparisons: {
    key: Metric
    value: number
    mean: number | null
    rank: number | null
    max: number
  }[]
  history: EventRow[]
  best: EventRow | null
  worst: EventRow | null
  comments: Comment[]
}
export function format(n: number | null, key?: Metric) {
  return n === null
    ? '—'
    : n.toLocaleString('es-ES', { maximumFractionDigits: 1 }) +
        (key === 'participation' ? ' %' : '')
}
export const place = (n: number | null) => (n ? n + '.º' : '—')
