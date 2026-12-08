import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createCompetitionStore } = require('../cloudfunctions/adminAuth/competition-store.js')

// Execute the production adapter's filters and multi-column ordering over
// scrambled rows, rather than substituting the competition memory adapter.
function fixture() {
  const id = (n: number) => 'c_' + n.toString(16).padStart(32, '0')
  const records = [5, 2, 8, 1, 7, 4, 3, 6].map(n => ({ _id: id(n), createdAt: n <= 4 ? 3000 : n <= 6 ? 2000 : 1000, displayEnabled: n % 2 === 1 }))
  const queries: any[] = []
  const database = {
    command: { gt: (value: any) => ({ gt: value }), lt: (value: any) => ({ lt: value }) },
    collection(name: string) {
      assert.equal(name, 'competitions')
      return {
        where(filter: Record<string, any>) {
          const ordering: [string, string][] = []
          let limit: number
          const query = {
            orderBy(field: string, direction: string) { ordering.push([field, direction]); return query },
            limit(count: number) { assert.ok(count > 0 && count <= 21); limit = count; return query },
            async get() {
              queries.push({ filter, ordering, limit })
              const data = records.filter(record => Object.entries(filter).every(([field, expected]) => {
                const value = (record as any)[field]
                return typeof expected === 'object' ? 'gt' in expected ? value > expected.gt : value < expected.lt : value === expected
              })).sort((a, b) => {
                for (const [field, direction] of ordering) {
                  const left = (a as any)[field], right = (b as any)[field]
                  if (left !== right) return (left < right ? -1 : 1) * (direction === 'asc' ? 1 : -1)
                }
                return 0
              }).slice(0, limit)
              return { data }
            },
          }
          return query
        },
      }
    },
  }
  return { store: createCompetitionStore(database), id, records, queries }
}

test('cloud competition adapter sorts the first admin page globally by creation time then ID descending', async () => {
  const f = fixture()
  const rows = await f.store.list({ publicOnly: false, cursor: null, before: null, limit: 5 })
  assert.deepEqual(rows.map((r: any) => r._id), [4, 3, 2, 1, 6].map(f.id))
  assert.deepEqual(f.queries[0].ordering, [['createdAt', 'desc'], ['_id', 'desc']])
})
test('cloud competition adapter fills a page across equal-time and older-time ranges without overlap', async () => {
  const f = fixture()
  const first = await f.store.list({ publicOnly: false, before: { id: f.id(3), createdAt: 3000 }, limit: 5 })
  assert.deepEqual(first.map((r: any) => r._id), [2, 1, 6, 5, 8].map(f.id))
  assert.deepEqual(f.queries.map(q => q.limit), [5, 3])
  const last = await f.store.list({ publicOnly: false, before: { id: f.id(8), createdAt: 1000 }, limit: 5 })
  assert.deepEqual(last.map((r: any) => r._id), [7].map(f.id))
})
test('cloud competition adapter avoids reading older timestamps when the equal-time range fills the page', async () => {
  const f = fixture()
  const rows = await f.store.list({ publicOnly: false, before: { id: f.id(4), createdAt: 3000 }, limit: 2 })
  assert.deepEqual(rows.map((r: any) => r._id), [3, 2].map(f.id))
  assert.equal(f.queries.length, 1)
})
test('public competition reads retain ascending ID pagination and omit hidden records', async () => {
  const f = fixture()
  const rows = await f.store.list({ publicOnly: true, cursor: f.id(3), limit: 21 })
  assert.deepEqual(rows.map((r: any) => r._id), [5, 7].map(f.id))
  assert.deepEqual(f.queries[0].ordering, [['_id', 'asc']])
})
