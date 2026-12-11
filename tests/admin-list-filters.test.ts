import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseRegistrationOverview } from '../admin/src/registration-overview'

const require = createRequire(import.meta.url)
const { createRegistrationMemory } = require('./helpers/registration-store.cjs')
const { createAdminRegistrationService } = require('../cloudfunctions/adminAuth/registrations')
const { createCompetitionService } = require('../cloudfunctions/adminAuth/competitions')
const { createAdminTeamService } = require('../cloudfunctions/adminAuth/teams')
const { createAdminTeamStore } = require('../cloudfunctions/adminAuth/team-store')
const { createHttpHandler } = require('../cloudfunctions/adminAuth/http')

const a = 'c_' + 'a'.repeat(32), b = 'c_' + 'b'.repeat(32)
const unauthorized = { ok: false, error: { code: 'UNAUTHORIZED' } }
const token = 'abcdef12'.repeat(8)
const authorize = async (value: string) => value === token ? { ok: true } : unauthorized
const time = '2026-12-10T16:00:00.000Z'
const states = ['pending', 'approved', 'rejected', 'cancelled']
const id = (i: number) => 'r_' + i.toString(16).padStart(64, '0')
const tid = (i: number) => 't_' + i.toString(16).padStart(64, '0')

test('registration overview filters across tournaments and all statuses, paging through tied timestamps', async () => {
  const memory = createRegistrationMemory()
  memory.seed('competitions', a, { registrationStats: { pending: 2, approved: 1, occupied: 3 } })
  memory.seed('competitions', b, { displayEnabled: false })
  function add(i: number, submittedAt = time, teamName = 'U+ 星河') {
    memory.seed('registrations', id(i), {
      competitionId: i % 2 ? a : b, teamId: tid(i), ownerUserId: 'private-owner',
      form: { teamName, district: '黄浦区', project: '男子组', leaderName: '私密领队', contactPhone: 'private-phone' },
      competitionSnapshot: { name: i % 2 ? '甲赛事' : '乙赛事' }, status: states[i % 4],
      attachments: [{ fileID: 'private-file' }], version: 1, createdAt: time, submittedAt, updatedAt: '2026-12-20T08:00:00.000Z',
    })
  }
  for (let i = 1; i <= 24; i++) add(i)
  add(25, '2026-12-11T15:59:59.999Z')
  add(26, '2026-12-10T15:59:59.999Z')
  add(27, '2026-12-11T16:00:00.000Z')
  add(28, '2026-12-11T01:00:00.000Z', 'UU 星河')
  const service = createAdminRegistrationService({ store: memory.registrationStore, authorize })
  const action = 'registrations.overviewAdmin'
  const filters = { teamKeyword: ' u+ ', from: '2026-12-11', to: '2026-12-11' }
  const call = (extra: object = {}) => service({ action, token, ...extra })
  assert.deepEqual(await service({ action }), unauthorized)
  const http = createHttpHandler(service)
  assert.equal((await http({httpMethod:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action})})).statusCode, 401)
  const first = parseRegistrationOverview(await call(filters), filters)
  const second = parseRegistrationOverview(await call({ ...filters, cursor: first.nextCursor }), filters)
  const rows = [...first.registrations, ...second.registrations]
  assert.equal(first.registrations.length, 20)
  assert.equal(second.nextCursor, null)
  assert.equal(first.stats, null)
  assert.deepEqual(rows.map(x => x.id), Array.from({ length: 25 }, (_, i) => id(25 - i)))
  assert.deepEqual(new Set(rows.map(x => x.status)), new Set(states))
  assert.deepEqual(new Set(rows.map(x => x.competitionId)), new Set([a, b]))
  const specific = { ...filters, competitionId: a, status: 'approved' as const }
  const reply = await call(specific)
  assert.doesNotMatch(JSON.stringify(reply), /private-owner|private-phone|private-file|私密领队/)
  const picked = parseRegistrationOverview(reply, specific)
  assert.deepEqual(picked.registrations.map(x => x.id), [25, 21, 17, 13, 9, 5, 1].map(id))
  assert.equal(picked.stats?.occupied, 3)
  assert.equal((await call({ ...filters, teamKeyword: '不存在' })).registrations.length, 0)
  for (const invalid of [{ cursor: 'not-a-cursor' }, { status: 'reviewed' }, { from: '2026-02-29' }, { from: '2026-12-12', to: '2026-12-11' }]) {
    assert.equal((await call(invalid)).error.code, 'INVALID_ARGUMENT')
  }
})

test('competition name and overlapping dates combine without changing creation order or public API', async () => {
  const memory = createRegistrationMemory()
  const base = { name: '冬季杯 (B)', description: '赛事说明', format: 'round_robin', formatDescription: '循环赛', venue: '社区球场',
    startDate: '2026-12-08', endDate: '2026-12-10', registrationRequirements: '参赛要求', displayEnabled: true, version: 1 }
  for (let i = 1; i <= 24; i++) memory.seed('competitions', 'c_' + i.toString(16).padStart(32,'0'), { ...base, createdAt: i, updatedAt: i })
  memory.seed('competitions', a, { ...base, createdAt: 30, updatedAt: 30, name: '冬季杯 B' })
  memory.seed('competitions', b, { ...base, createdAt: 31, updatedAt: 31, endDate: '2026-12-09' })
  const service = createCompetitionService({ store: memory.competitionStore, authorize })
  const event = { action: 'competitions.listAdmin', token, keyword: '(b)', from: '2026-12-10', to: '2026-12-10' }
  const first = await service(event)
  const second = await service({ ...event, cursor: first.nextCursor })
  assert.equal(first.competitions.length, 20)
  assert.equal(second.nextCursor, null)
  assert.deepEqual([...first.competitions, ...second.competitions].map(c => Date.parse(c.createdAt)), Array.from({ length: 24 }, (_, i) => 24 - i))
  assert.equal((await service({ ...event, action: 'competitions.listPublic' })).error.code, 'INVALID_ARGUMENT')
})

test('team names and districts filter together across pages, including archived teams', async () => {
  const memory = createRegistrationMemory()
  for (let i = 1; i <= 26; i++) memory.seed('teams', tid(i), {
    name: i === 1 ? '星河A' : '星河[A]', district: i < 3 ? '浦东新区' : '黄浦区', roster: [],
    contactPhone: '021-12345678', version: 1, status: i === 26 ? 'dissolved' : 'active',
  })
  const service = createAdminTeamService({ store: createAdminTeamStore(memory.queryDb), authorize })
  const event = { action: 'teams.listAdmin', token, keyword: '[a]', district: '黄浦区' }
  const first = await service(event)
  const second = await service({ ...event, cursor: first.nextCursor })
  assert.deepEqual([...first.teams, ...second.teams].map(team => team.id), Array.from({ length: 24 }, (_, i) => tid(i + 3)))
  assert.equal(second.teams[3].status, 'dissolved')
  assert.equal((await service({ ...event, district: '无效区' })).error.code, 'INVALID_ARGUMENT')
})
