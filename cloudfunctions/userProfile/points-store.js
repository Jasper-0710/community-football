'use strict'

const { LEDGER } = require('./points-model')

function createPointsStore(database) {
  const read = async (name, id) => (await database.collection(name).doc(id).get()).data
  return {
    read,
    async scan(name, filters, field, direction, cursor, limit) {
      const where = cursor ? { ...filters, [field]: database.command[direction === 'asc' ? 'gt' : 'lt'](cursor) } : filters
      return (await database.collection(name).where(where).orderBy(field, direction).limit(limit).get()).data
    },
    async list(userId, through, limit) {
      return (await database.collection(LEDGER).where({ userId, sequence: database.command.lte(through) })
        .orderBy('sequence', 'desc').limit(limit).get()).data
    },
    atomic: callback => database.runTransaction(tx => callback({
      async get(name, id) { return (await tx.collection(name).doc(id).get()).data },
      async set(name, id, value) {
        const { _id, ...data } = value
        await tx.collection(name).doc(id).set({ data })
      },
    })),
  }
}

module.exports = { createPointsStore }
