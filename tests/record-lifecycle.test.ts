import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const { createCompetitionService } = require('../cloudfunctions/adminAuth/competitions')
const { createMatchService } = require('../cloudfunctions/adminAuth/matches')
const { createStandingsService } = require('../cloudfunctions/adminAuth/standings')
const { createReferenceReader } = require('../cloudfunctions/adminAuth/reference-guard')
const { createPublicCache, query, pathFor } = require('../cloudfunctions/adminAuth/public-cache')
const { createPublicReadService } = require('../cloudfunctions/publicRead/service')
const { normalize, validateData, materialize } = require('../cloudfunctions/adminAuth/recovery-model')
const { createCompetitionMemoryStore } = require('./helpers/competition-store.cjs')
const { createMatchMemoryStore } = require('./helpers/match-store.cjs')

const cid = 'c_' + '1'.repeat(32)
const mid = (digit: string) => 'm_' + digit.repeat(32)
const time = Date.parse('2026-12-16T03:00:00Z')
const options = { authorize: async () => ({ ok: true }), now: () => time, logger: { error() {} } }
const competition = {
  _id: cid, version: 1, displayEnabled: true, name: '社区足球赛', status: 'active',
  registrationEnabled: false, createdAt: time - 1, updatedAt: time - 1,
}
const match = {
  _id: mid('1'), competitionId: cid, version: 1, status: 'scheduled', stage: 'quarter', round: 1,
  slot: 1, scheduledAt: new Date(time).toISOString(), venue: '社区球场', createdAt: time - 1, updatedAt: time - 1,
}

test('赛事仅在零引用时软删，有引用时归档可恢复且保留原展示设置', async () => {
  let references = [{ type: 'registrations', count: 2 }, { type: 'registrationFiles', count: 1 }]
  const { store, records } = createCompetitionMemoryStore(async () => references)
  records.set(cid, competition)
  const service = createCompetitionService({ ...options, store })
  const call = (operation: string, expectedVersion: number) => service({ action: 'competitions.' + operation, id: cid, expectedVersion })

  assert.deepEqual(await call('checkReferences', 1), { ok: true, version: 1, references, canSoftDelete: false })
  const blocked = await call('softDelete', 1)
  assert.equal(blocked.error.code, 'REFERENCES_EXIST')
  assert.deepEqual(blocked.error.references, references)
  assert.deepEqual(records.get(cid), competition)

  assert.equal((await call('archive', 1)).competition.archivedAt, time)
  assert.equal((await call('restore', 1)).error.code, 'CONFLICT')
  assert.equal((await service({ action: 'competitions.listPublic' })).competitions.length, 0)
  assert.equal((await service({ action: 'competitions.getPublic', id: cid })).error.code, 'NOT_FOUND')
  assert.equal((await service({ action: 'competitions.listAdmin', lifecycle: 'archived' })).competitions[0].version, 2)
  assert.equal((await call('restore', 2)).competition.version, 3)
  assert.equal((await service({ action: 'competitions.getPublic', id: cid })).ok, true)

  references = []
  assert.equal((await call('checkReferences', 3)).canSoftDelete, true)
  assert.equal((await call('softDelete', 3)).competition.deletedAt, time)
  assert.equal((await service({ action: 'competitions.listAdmin' })).competitions.length, 0)
  assert.equal((await service({ action: 'competitions.listAdmin', lifecycle: 'deleted' })).competitions[0].version, 4)
  assert.equal((await service({ action: 'competitions.listPublic' })).competitions.length, 0)
  assert.equal(records.size, 1)
})

test('保留归档赛程的晋级关联，软删除只隐藏无引用赛程并检查版本', async () => {
  const dependent = { ...match, _id: mid('2'), stage: 'semi', slot: 2, homeFrom: match._id, scheduledAt: new Date(time + 1).toISOString() }
  const unused = { ...match, _id: mid('3'), slot: 3 }
  const records = new Map([[match._id, match], [dependent._id, dependent], [unused._id, unused]])
  const { store, standingsStore, competitions } = createMatchMemoryStore({ records, competitions: new Map([[cid, competition]]) })
  const service = createMatchService({ ...options, store })
  const standings = createStandingsService({ ...options, store: standingsStore })
  const call = (operation: string, id: string, expectedVersion: number) => service({ action: 'matches.' + operation, id, expectedVersion })

  assert.deepEqual((await call('softDelete', match._id, 1)).error.references, [{ type: 'advancementMatches', count: 1 }])
  assert.equal((await call('archive', match._id, 1)).match.archivedAt, time)
  assert.equal((await call('softDelete', unused._id, 2)).error.code, 'CONFLICT')
  assert.equal((await call('softDelete', unused._id, 1)).match.deletedAt, time)
  assert.deepEqual(records.get(dependent._id), dependent)
  assert.equal(records.size, 3)
  assert.equal((await service({ action: 'matches.getPublic', id: match._id })).error.code, 'NOT_FOUND')
  assert.deepEqual((await service({ action: 'matches.listPublic', competitionId: cid })).matches.map((row: any) => row.id), [dependent._id])
  assert.deepEqual((await standings({ action: 'standings.getPublic', competitionId: cid })).matches.map((row: any) => row.id), [dependent._id])
  assert.equal((await call('restore', match._id, 2)).match.version, 3)
  assert.equal((await service({ action: 'matches.getPublic', id: match._id })).ok, true)
  competitions.set(cid, { ...competition, archivedAt: time })
  assert.equal((await service({ action: 'matches.listPublic', competitionId: cid })).error.code, 'NOT_FOUND')
})

test('引用适配器统计历史记录并对双字段晋级记录去重，查询异常时拒绝软删', async () => {
  const docs: Record<string, Record<string, unknown>[]> = {
    matches: [{ _id: mid('2'), homeFrom: match._id, awayFrom: match._id, archivedAt: time }],
    resultRevisions: [{ matchId: match._id }, { matchId: match._id }],
    newsArticles: [{ matchId: match._id, deletedAt: time }],
  }
  let unavailable = false
  type Clause = Record<string, unknown>
  const database = {
    command: { neq: (value: unknown) => ({ neq: value }), or: (clauses: Clause[]) => clauses },
    collection: (name: string) => ({
      where: (where: Clause | Clause[]) => ({
        async count() {
          if (unavailable && name === 'matches') throw new Error('timeout')
          const clauses = Array.isArray(where) ? where : [where]
          return { total: (docs[name] || []).filter(row => clauses.some(clause => Object.entries(clause).every(([field, value]) => {
            if (value && typeof value === 'object' && 'neq' in value) return row[field] !== value.neq
            return row[field] === value
          }))).length }
        },
      }),
    }),
  }
  const references = createReferenceReader(database, 'matches')
  assert.deepEqual(await references(match._id), [
    { type: 'advancementMatches', count: 1 }, { type: 'resultRevisions', count: 2 }, { type: 'newsArticles', count: 1 },
  ])
  unavailable = true
  const { store, records } = createMatchMemoryStore({ records: new Map([[match._id, match]]) })
  const service = createMatchService({ ...options, store: { ...store, references } })
  assert.equal((await service({ action: 'matches.softDelete', id: match._id, expectedVersion: 1 })).error.code, 'SERVICE_UNAVAILABLE')
  assert.equal(records.get(match._id).deletedAt, undefined)
})

test('恢复保留归档和软删时间并递增版本，拒绝引用已软删目标', () => {
  const archived = { ...competition, archivedAt: time }
  const deleted = { ...match, deletedAt: time }
  const data = normalize({ competitions: [archived], matches: [deleted] })
  const restored = materialize(validateData(data), normalize({ competitions: [competition], matches: [match] }))
  assert.equal(restored.competitions[0].archivedAt, time)
  assert.equal(restored.matches[0].deletedAt, time)
  assert.equal(restored.matches[0].version, 2)
  assert.throws(() => validateData(normalize({ competitions: [archived], matches: [deleted], resultRevisions: [{ _id: 'r1', matchId: match._id }] })), /仍引用已软删/)
})

test('公开备用服务忽略归档过滤上线前的快照，并读取新版快照', async () => {
  const event = { action: 'competitions.listPublic' }
  const data = query(event), key = pathFor(data), environment = 'test'
  const blobs = new Map([[key, Buffer.from(JSON.stringify({
    schemaVersion: 1, environment, query: data, savedAt: time, expiresAt: time + 120000,
    result: { ok: true, competitions: [{ id: cid }] },
  }))]])
  const storage = { download: async (path: string) => blobs.get(path), upload: async (path: string, bytes: Buffer) => { blobs.set(path, bytes) } }
  const fallback = createPublicReadService({ ...options, storage, environment })
  assert.equal((await fallback(event)).error.code, 'SERVICE_UNAVAILABLE')
  const cache = createPublicCache({ ...options, storage, environment, enabled: true })
  await cache(event, async () => ({ ok: true, competitions: [], nextCursor: null }))
  assert.deepEqual((await fallback(event)).competitions, [])
})
