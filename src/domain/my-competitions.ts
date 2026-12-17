import { teamDistricts } from './team'

export interface MyCompetitionTeam { id: string; name: string; district: string }
export class MyCompetitionsError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'MyCompetitionsError' }
}

export function parseMyCompetitionTeam(value: unknown): MyCompetitionTeam | null {
  const v = value as any
  if (v?.ok !== true || !Object.prototype.hasOwnProperty.call(v, 'competitionTeam')) {
    throw new MyCompetitionsError('INVALID_RESPONSE', '球队归属返回异常，请重新读取。')
  }
  const team = v.competitionTeam
  if (team === null) return null
  if (!team || typeof team.id !== 'string' || !/^t_[a-f0-9]{64}$/.test(team.id)
    || typeof team.name !== 'string' || !team.name.trim() || Array.from(team.name).length > 40
    || !teamDistricts.includes(team.district)) {
    throw new MyCompetitionsError('INVALID_RESPONSE', '球队归属返回异常，请重新读取。')
  }
  return { id: team.id, name: team.name, district: team.district }
}
