'use strict'

const { lifecycleState } = require('./record-visibility')

const REFERENCE_FIELDS = {
  competitions: {
    registrations: ['competitionId'],
    registrationFiles: ['competitionId'],
    matches: ['competitionId'],
    resultRevisions: ['competitionId'],
    newsArticles: ['competitionId'],
    matchLiveEntries: ['competitionId'],
    evaluationConfigs: ['competitionId'],
    players: ['competitionId'],
    playerRatings: ['competitionId'],
    playerComments: ['competitionId'],
    playerAwards: ['competitionId'],
  },
  matches: {
    advancementMatches: ['homeFrom', 'awayFrom'],
    resultRevisions: ['matchId'],
    newsArticles: ['matchId'],
    matchLiveEntries: ['matchId'],
    evaluationConfigs: ['matchId'],
    playerRatings: ['matchId'],
    playerComments: ['matchId'],
    playerAwards: ['matchId'],
  },
}

const referenceCollection = type => type === 'advancementMatches' ? 'matches' : type
const hasRecordedResult = row => row.result != null || ['live', 'finished'].includes(row.status)
const FILTERS = ['all', 'active', 'archived', 'deleted']
const OPERATIONS = ['checkReferences', 'archive', 'restore', 'softDelete']

function createReferenceReader(database, entity) {
  return async id => {
    const counts = await Promise.all(Object.entries(REFERENCE_FIELDS[entity]).map(async ([type, fields]) => {
      const clauses = fields.map(field => ({ [field]: id, ...(type === 'advancementMatches' ? { _id: database.command.neq(id) } : {}) }))
      const where = clauses.length === 1 ? clauses[0] : database.command.or(clauses)
      let total
      try {
        ({ total } = await database.collection(referenceCollection(type)).where(where).count())
      } catch (error) {
        if ([-502005, '-502005', 'DATABASE_COLLECTION_NOT_EXIST', 'TCB_DB_COLLECTION_NOT_EXISTS'].includes(error?.errCode)
          || ['DATABASE_COLLECTION_NOT_EXIST', 'TCB_DB_COLLECTION_NOT_EXISTS'].includes(error?.code)) total = 0
        else throw error
      }
      if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid reference count')
      return { type, count: total }
    }))
    return counts.filter(row => row.count > 0)
  }
}

async function changeLifecycle({ operation, row, references, version, now, save, fail, present, key }) {
  if (!row) fail('NOT_FOUND', '记录不存在，请刷新列表。')
  if (row.version !== version) fail('CONFLICT', '记录已更新，请刷新后重试。')
  const state = lifecycleState(row)
  if (operation === 'restore' ? state !== 'archived' : state === 'deleted') fail('CONFLICT', '记录当前状态不支持该操作，请刷新列表。')

  if (operation === 'checkReferences' || operation === 'softDelete') {
    const details = await references(row._id)
    if (key === 'match' && hasRecordedResult(row)) details.push({ type: 'recordedResult', count: 1 })
    if (operation === 'checkReferences') return { ok: true, version, references: details, canSoftDelete: details.length === 0 }
    if (details.length) return { ok: false, error: { code: 'REFERENCES_EXIST', message: '记录有关联资料，请使用归档。', references: details } }
  }

  if (operation === 'archive' && state === 'archived') return { ok: true, [key]: await present(row) }

  const updatedAt = now()
  const updated = { ...row, version: version + 1, updatedAt }
  if (operation === 'archive') updated.archivedAt = updatedAt
  if (operation === 'restore') delete updated.archivedAt
  if (operation === 'softDelete') {
    delete updated.archivedAt
    updated.deletedAt = updatedAt
  }
  await save(updated)
  return { ok: true, [key]: await present(updated) }
}

module.exports = { REFERENCE_FIELDS, referenceCollection, hasRecordedResult, createReferenceReader, changeLifecycle, FILTERS, OPERATIONS }
