'use strict'
const {createTeamMemory}=require('./team-store.cjs')
const {createListQueryDb}=require('./list-query-db.cjs')
const {createOverviewQuery}=require('../../cloudfunctions/adminAuth/registration-overview')
const {createCompetitionStore}=require('../../cloudfunctions/adminAuth/competition-store')
// Shares one atomic transaction queue with real team service tests, so booking,
// team dissolution and competition configuration operate on the same records.
exports.createRegistrationMemory=()=>{
 const memory=createTeamMemory()
 const queryDb=createListQueryDb(collection=>{
  if(memory.failures.read)throw new Error('read unavailable')
  return [...memory.records].filter(([key])=>key.startsWith(collection+'/')).map(([,r])=>r)
 })
 const list=async({ownerUserId,competitionId,status,cursor,limit})=>{
  if(memory.failures.read)throw new Error('read unavailable')
  return [...memory.records].filter(([key,r])=>key.startsWith('registrations/')&&(!ownerUserId||r.ownerUserId===ownerUserId)&&(!competitionId||r.competitionId===competitionId)&&(!status||r.status===status)&&(!cursor||r._id>cursor)).map(([,r])=>structuredClone(r)).sort((a,b)=>a._id.localeCompare(b._id)).slice(0,limit)
 }
 const read=async(collection,id)=>{if(memory.failures.read)throw new Error('read unavailable');return memory.read(collection,id)}
 const registrationStore={listFiles:async({cursor,limit})=>{if(memory.failures.read)throw new Error('read unavailable');return [...memory.records].filter(([k,r])=>k.startsWith('registrationFiles/')&&(!cursor||r._id>cursor)).map(([,r])=>structuredClone(r)).sort((a,b)=>a._id.localeCompare(b._id)).slice(0,limit)},transaction:memory.store.transaction,list,read:id=>read('registrations',id),competition:id=>read('competitions',id)}
 const competitionStore={
  read:id=>read('competitions',id),
  list:createCompetitionStore(queryDb).list,
  transaction:(id,fn)=>memory.store.transaction(async tx=>fn(await tx.get('competitions',id),record=>tx.set('competitions',id,record))),
 }
 registrationStore.listOverview=createOverviewQuery(queryDb)
 registrationStore.listBoundFiles=async({registrationId,cursor,limit})=>(await registrationStore.listFiles({cursor,limit:Number.MAX_SAFE_INTEGER})).filter(f=>f.registrationId===registrationId).slice(0,limit)
 return {...memory,registrationStore,competitionStore,queryDb}
}
