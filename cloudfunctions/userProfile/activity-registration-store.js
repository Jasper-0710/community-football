'use strict'

const { COLLECTION } = require('./activity-registration-model')

function createActivityRegistrationStore(database) {
  return {
    async read(name, id) { return (await database.collection(name).doc(id).get()).data },
    async list(where) {
      const rows = []
      let cursor
      for (;;) {
        const { data } = await database.collection(COLLECTION)
          .where({ ...where, ...(cursor ? { _id: database.command.gt(cursor) } : {}) }).orderBy('_id', 'asc').limit(100).get()
        rows.push(...data)
        if (rows.length > 2000) throw new Error('Activity registration list limit exceeded')
        if (data.length < 100) return rows
        cursor = data[data.length - 1]._id
      }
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
module.exports = { createActivityRegistrationStore }
