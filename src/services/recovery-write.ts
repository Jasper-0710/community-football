let check: () => void = () => {}
export function setRecoveryWriteCheck(value: () => void) { check = value }
export function assertRecoveryWritable(name: string, data: Record<string,unknown>) {
 const action=String(data.action||'')
 if(name==='publicRead')return
 if(name==='adminAuth'&&(/\.(getPublic|listPublic)$/.test(action)||['search.public','search.suggestions','directory.teamPublic','directory.playerPublic','directory.homePublic','directory.teamProfilePublic','directory.playerProfilePublic'].includes(action)))return
 if(name==='teamManagement'&&['mine','competitions.mineTeam','checkDissolution','registrations.prepare','registrations.listMine','registrations.getMine','registrations.fileLink','registrations.historyFiles','badges.config','badges.get'].includes(action))return
 if(name==='userProfile'&&['favorites.get','activityRegistrations.getMine','activityRegistrations.listMine','activityRegistrations.verifierStatus','activityRegistrations.inspect','points.listMine','rewards.catalog','rewards.ordersMine'].includes(action))return
 check()
}
