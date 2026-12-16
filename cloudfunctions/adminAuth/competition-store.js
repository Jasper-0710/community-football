'use strict'
const { literalPattern } = require('./admin-list-filters')

const { includesLifecycle } = require('./record-visibility')
const { createReferenceReader } = require('./reference-guard')

function createCompetitionStore(database) {
  return {
    references: createReferenceReader(database, 'competitions'),
    async list({ publicOnly, cursor, before, limit, filters, lifecycle = publicOnly ? 'active' : 'all' }) {
      const collection = database.collection('competitions'), command = database.command
      const filter = publicOnly ? { displayEnabled: true } : {
        ...(filters?.keyword ? { name: literalPattern(database, filters.keyword) } : {}),
        ...(filters?.from ? { endDate: command.gte(filters.from) } : {}),
        ...(filters?.to ? { startDate: command.lte(filters.to) } : {}),
      }
      const newest = async (where, count) => (await collection.where({ ...filter, ...where }).orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(count).get()).data
      const rows = []
      // Walk the existing indexed cursor ranges so legacy documents without
      // lifecycle fields are included and filtering cannot truncate a page.
      let count = limit
      while (rows.length < limit) {
        let page
        if (publicOnly) {
          page = (await collection.where({ ...filter, ...(cursor ? { _id: command.gt(cursor) } : {}) }).orderBy('_id', 'asc').limit(count).get()).data
        } else if (before) {
          const sameTime = await newest({ createdAt: before.createdAt, _id: command.lt(before.id) }, count)
          page = sameTime.length === count ? sameTime : [...sameTime, ...await newest({ createdAt: command.lt(before.createdAt) }, count - sameTime.length)]
        } else {
          page = await newest({}, count)
        }
        rows.push(...page.filter(row => includesLifecycle(row, lifecycle)))
        if (page.length < count) break
        count = 100
        const last = page.at(-1)
        cursor = last._id
        before = { id: last._id, createdAt: last.createdAt }
      }
      return rows.slice(0, limit)
    },
    async read(id) { return (await database.collection('competitions').doc(id).get()).data },
    async transaction(id, callback) {
      return database.runTransaction(async tx => {
        const ref = tx.collection('competitions').doc(id)
        const { data } = await ref.get()
        return callback(data, async record => {
          const { _id, _openid, ...fields } = record
          await ref.set({ data: fields })
        })
      })
    },
  }
}

module.exports = { createCompetitionStore }
