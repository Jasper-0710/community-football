'use strict'
const { includesLifecycle } = require('../../cloudfunctions/adminAuth/record-visibility')
function createCompetitionMemoryStore(references = async () => []) {
  const records = new Map(), failures = { read: false, write: false, list: false }
  let queue = Promise.resolve()
  const copy = value => value == null ? value : JSON.parse(JSON.stringify(value))
  const store = {
    references,
    async read(id) { if (failures.read) throw new Error('read unavailable'); return copy(records.get(id)) },
    async list({ publicOnly, cursor, before, limit, lifecycle = 'all' }) {
      if (failures.list) throw new Error('list unavailable')
      const rows = [...records.values()].filter(row => includesLifecycle(row, lifecycle))
      if (publicOnly) return rows.filter(r => r.displayEnabled && (!cursor || r._id > cursor)).sort((a, b) => a._id.localeCompare(b._id)).slice(0, limit).map(copy)
      const createdAt = r => new Date(r.createdAt).getTime()
      return rows.filter(r => !before || createdAt(r) < createdAt(before) || createdAt(r) === createdAt(before) && r._id < before.id)
        .sort((a, b) => createdAt(b) - createdAt(a) || b._id.localeCompare(a._id)).slice(0, limit).map(copy)
    },
    transaction(id, callback) {
      const operation = queue.then(async () => {
        if (failures.read) throw new Error('read unavailable')
        let draft
        const result = await callback(copy(records.get(id)), async record => { if (failures.write) throw new Error('write unavailable'); draft = copy(record) })
        if (draft) records.set(id, draft)
        return result
      })
      queue = operation.catch(() => {})
      return operation
    },
  }
  return { store, records, failures }
}
module.exports = { createCompetitionMemoryStore }
