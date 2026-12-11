'use strict'

// Evaluate the production adapter's filter, sorting and limit against isolated fixtures.
exports.createListQueryDb = rows => {
 const compare = (a,b) => a === b ? 0 : a < b ? -1 : 1
 const condition = test => ({test,and: other=>condition(value=>test(value)&&other.test(value))})
 const command = {
  lt: x=>condition(v=>v<x), lte: x=>condition(v=>v<=x),
  gt: x=>condition(v=>v>x), gte: x=>condition(v=>v>=x),
 }
 function query(name, filter={}, order=[], count=Infinity) {
  return {
   where: value=>query(name,value,order,count),
   orderBy: (field,direction)=>query(name,filter,[...order,[field,direction]],count),
   limit: value=>query(name,filter,order,value),
   async get() {
    const data=rows(name).filter(row=>Object.entries(filter).every(([key,expected])=>{
     const value=key.split('.').reduce((item,part)=>item?.[part],row)
     return typeof expected?.test==='function'?expected.test(value):value===expected
    })).sort((a,b)=>{
     for(const [field,direction] of order){const c=compare(a[field],b[field]);if(c)return direction==='desc'?-c:c}
     return 0
    }).slice(0,count)
    return {data:structuredClone(data)}
   },
  }
 }
 return {command,collection:query,RegExp:({regexp,options})=>new RegExp(regexp,options)}
}
