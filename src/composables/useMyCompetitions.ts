import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { ProfileRecord, TeamProfileData, TeamRecordSummary } from '../domain/directory'
import { MyCompetitionsError, type MyCompetitionTeam } from '../domain/my-competitions'

interface Readers {
  team: () => Promise<MyCompetitionTeam | null>
  record: (id: string, competitionId?: string, cursor?: string) => Promise<TeamProfileData>
}

/** Identity state controls presentation only; the cloud resolves the bound team. */
export function useMyCompetitions(owner: Readonly<Ref<string | null>>, readers: Readers) {
  const team = ref<MyCompetitionTeam | null>(null)
  const record = ref<ProfileRecord<TeamRecordSummary> | null>(null)
  const selected = ref(''), loading = ref(false), ready = ref(false), error = ref(''), notice = ref('')
  const stale = ref(false)
  let generation = 0, active = true, disposed = false

  function clear(resetSelection = false) {
    generation++; team.value = null; record.value = null; loading.value = false
    ready.value = false; error.value = ''; notice.value = ''; stale.value = false
    if (resetSelection) selected.value = ''
  }
  watch(owner, () => clear(true), { flush: 'sync' })
  onScopeDispose(() => { disposed = true; clear(true) })

  async function load(more = false) {
    if (!active || disposed || !owner.value || loading.value || more && (!record.value?.nextCursor || stale.value)) return
    const selection = selected.value, previous = more ? record.value : null
    const cursor = previous?.nextCursor || undefined
    const previousTeamId = team.value?.id
    if (!more) clear()
    const request = ++generation
    const current = () => request === generation && active && !disposed
    loading.value = true; error.value = ''; notice.value = ''
    try {
      // Re-resolve even for pagination: a changed leader binding must not append
      // records belonging to the previously associated team.
      const bound = await readers.team()
      if (!current()) return
      if (more && bound?.id !== previousTeamId) {
        clear(true); team.value = bound; stale.value = true
        error.value = '球队归属已变化，请刷新我的赛事。'
        return
      }
      team.value = bound
      if (!bound) { ready.value = true; return }
      let result: TeamProfileData
      try { result = await readers.record(bound.id, selection || undefined, cursor) }
      catch (failure: any) {
        if (!current()) return
        if (failure?.code !== 'NOT_FOUND' || more) throw failure
        if (!selection) { ready.value = true; return }
        // A selected competition can be hidden or archived while this page is open.
        selected.value = ''
        notice.value = '所选赛事暂不可用，已切换到全部赛事。'
        try { result = await readers.record(bound.id) }
        catch (retry: any) {
          if (!current()) return
          if (retry?.code === 'NOT_FOUND') { ready.value = true; return }
          throw retry
        }
      }
      if (!current()) return
      if (result.team.id !== bound.id) throw new MyCompetitionsError('INVALID_RESPONSE', '赛事数据与所属球队不一致，请刷新。')
      if (previous) {
        if (result.record.nextCursor === cursor || result.record.matches.some(row => previous.matches.some(old => old.match.id === row.match.id))) {
          throw new MyCompetitionsError('CONFLICT', '比赛记录已变化，请刷新后继续。')
        }
        result.record.matches = [...previous.matches, ...result.record.matches]
      }
      record.value = result.record; ready.value = true
    } catch (failure: any) {
      if (!current()) return
      stale.value = ['CONFLICT', 'NOT_FOUND', 'AUTH_REQUIRED', 'FORBIDDEN', 'INVALID_RESPONSE'].includes(failure?.code)
      // A revoked selection or identity must not leave previously shown records.
      if (stale.value) { record.value = null; ready.value = false }
      if (['AUTH_REQUIRED', 'FORBIDDEN'].includes(failure?.code)) { team.value = null; selected.value = '' }
      error.value = failure instanceof Error ? failure.message : '我的赛事读取失败，请重试。'
    } finally { if (current()) loading.value = false }
  }
  async function select(id: string) {
    if (id && !record.value?.competitions.some(c => c.id === id)) return
    generation++; loading.value = false; selected.value = id
    await load()
  }
  function suspend() { active = false; clear() }
  function resume() { active = true; return load() }
  return { team, record, selected, loading, ready, error, notice, stale, load, select, suspend, resume }
}
