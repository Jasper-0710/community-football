'use strict'
const { literalPattern } = require('./admin-list-filters')

function createCompetitionStore(database) {
  return {
    async list({ publicOnly, cursor, before, limit, filters }) {
      const collection = database.collection('competitions'), command = database.command
      if (publicOnly) {
        return (await collection.where({ displayEnabled: true, ...(cursor ? { _id: command.gt(cursor) } : {}) }).orderBy('_id', 'asc').limit(limit).get()).data
      }
      const filter = {
        ...(filters?.keyword ? { name: literalPattern(database, filters.keyword) } : {}),
        ...(filters?.from ? { endDate: command.gte(filters.from) } : {}),
        ...(filters?.to ? { startDate: command.lte(filters.to) } : {}),
      }
      const newest = async (where, count) => (await collection.where({ ...filter, ...where }).orderBy('createdAt', 'desc').orderBy('_id', 'desc').limit(count).get()).data
      if (!before) return newest({}, limit)
      // Two bounded ranges avoid offset pagination and keep equal timestamps
      // stable without combining a logical OR with ordinary CloudBase filters.
      const sameTime = await newest({ createdAt: before.createdAt, _id: command.lt(before.id) }, limit)
      if (sameTime.length === limit) return sameTime
      const older = await newest({ createdAt: command.lt(before.createdAt) }, limit - sameTime.length)
      return [...sameTime, ...older]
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
