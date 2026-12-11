'use strict'
const M = require('./registration-model')
const { keyword, dayRange, literalPattern } = require('./admin-list-filters')

const fields = ['competitionId', 'status', 'teamKeyword', 'from', 'to', 'cursor']
const statuses = ['pending', 'approved', 'rejected', 'cancelled']
function validInstant(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const time = new Date(value)
  return Number.isFinite(+time) && time.toISOString() === value
}
const midnight = day => Date.parse(day + 'T00:00:00+08:00')

async function listOverview(store, event) {
  const { competitionId, status, cursor } = event
  if (competitionId !== undefined && (typeof competitionId !== 'string' || !M.CID.test(competitionId))) M.fail('INVALID_ARGUMENT', '请选择有效的赛事。')
  if (status !== undefined && !statuses.includes(status)) M.fail('INVALID_ARGUMENT', '请选择有效的报名状态。')
  const teamKeyword = keyword(event.teamKeyword, '球队名称', 40, M.fail)
  const { from, to } = dayRange(event.from, event.to, M.fail)
  const lower = from ? new Date(midnight(from)).toISOString() : undefined
  const upper = to ? new Date(midnight(to) + 86400000).toISOString() : undefined
  let before
  if (cursor !== undefined) {
    if (typeof cursor !== 'string') M.fail('INVALID_ARGUMENT', '分页位置无效，请重新筛选。')
    const [submittedAt, id, extra] = cursor.split('/')
    if (extra !== undefined || !validInstant(submittedAt) || !M.RID.test(id) || lower && submittedAt < lower || upper && submittedAt >= upper) {
      M.fail('INVALID_ARGUMENT', '分页位置无效，请重新筛选。')
    }
    before = { submittedAt, id }
  }
  const competition = competitionId ? await store.competition(competitionId) : null
  if (competitionId && !competition) M.fail('NOT_FOUND', '赛事不存在。')
  const rows = await store.listOverview({ competitionId, status, teamKeyword, lower, upper, before, limit: 21 })
  const needle = teamKeyword.toLowerCase()
  if (rows.some(r => !statuses.includes(r.status) || competitionId && r.competitionId !== competitionId ||
      status && r.status !== status || !validInstant(r.submittedAt) || lower && r.submittedAt < lower ||
      upper && r.submittedAt >= upper || needle && !r.form?.teamName?.toLowerCase().includes(needle))) {
    throw new Error('Mismatched registration overview')
  }
  return {
    ok: true,
    registrations: rows.slice(0, 20).map(M.summary),
    nextCursor: rows.length > 20 ? rows[19].submittedAt + '/' + rows[19]._id : null,
    stats: competition ? M.stats(competition) : null,
  }
}

function createOverviewQuery(db) {
  return async ({ competitionId, status, teamKeyword, lower, upper, before, limit }) => {
    const cmd = db.command, collection = db.collection('registrations')
    const where = {
      ...(competitionId ? { competitionId } : {}),
      ...(status ? { status } : {}),
      ...(teamKeyword ? { 'form.teamName': literalPattern(db, teamKeyword) } : {}),
    }
    const newest = async (range, count) => (await collection.where({ ...where, ...range })
      .orderBy('submittedAt', 'desc').orderBy('_id', 'desc').limit(count).get()).data
    const cutoff = before?.submittedAt || upper
    const range = lower && cutoff ? { submittedAt: cmd.gte(lower).and(cmd.lt(cutoff)) }
      : cutoff ? { submittedAt: cmd.lt(cutoff) } : lower ? { submittedAt: cmd.gte(lower) } : {}
    if (!before) return newest(range, limit)
    const tied = await newest({ submittedAt: before.submittedAt, _id: cmd.lt(before.id) }, limit)
    if (tied.length === limit || before.submittedAt === lower) return tied
    return [...tied, ...await newest(range, limit - tied.length)]
  }
}

module.exports = { fields, listOverview, createOverviewQuery }
