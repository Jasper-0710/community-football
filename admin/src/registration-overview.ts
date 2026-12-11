import { parseRegistrationPage, type RegistrationState, type RegistrationSummary } from '../../src/domain/registration'
import { parseRegistrationStats } from '../../src/domain/competition'

export interface RegistrationOverviewFilters {
  competitionId?: string
  status?: RegistrationState
  teamKeyword?: string
  from?: string
  to?: string
}

export function parseRegistrationOverview(value: any, filters: RegistrationOverviewFilters) {
  const cursor = value?.nextCursor
  const rows: RegistrationSummary[] = parseRegistrationPage({ ...value, nextCursor: null }).registrations
  const last = rows[rows.length - 1]
  if (cursor !== null && (!last || rows.length !== 20 || cursor !== last.submittedAt + '/' + last.id)
    || new Set(rows.map(row => row.id)).size !== rows.length
    || rows.some((row, i) => {
      const prev = rows[i - 1]
      return (filters.competitionId && row.competitionId !== filters.competitionId)
        || (filters.status && row.status !== filters.status)
        || (prev && (prev.submittedAt < row.submittedAt || prev.submittedAt === row.submittedAt && prev.id <= row.id))
    })
    || (filters.competitionId ? !value.stats : value.stats !== null)) {
    throw new Error('报名总览返回异常，请重新读取。')
  }
  return { registrations: rows, nextCursor: cursor as string | null,
    stats: filters.competitionId ? parseRegistrationStats(value.stats) : null }
}
