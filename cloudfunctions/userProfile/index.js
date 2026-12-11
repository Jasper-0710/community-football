'use strict'

const cloud = require('wx-server-sdk')
const { createUserProfileHandler, DEFAULT_APP_ID } = require('./service')
const { createFavoritesHandler } = require('./favorites')
const { createFavoritesStore } = require('./favorites-store')
const { createActivityRegistrationService, READ_ACTIONS } = require('./activity-registrations')
const { createActivityRegistrationStore } = require('./activity-registration-store')
const { createMyPointsService } = require('./points-read')
const { createPointsStore } = require('./points-store')
const { createRewardsService, READ_ACTIONS: REWARD_READ } = require('./rewards')

const {createRecoveryControl,createRecoveryGuard}=require('./recovery-guard')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const database = cloud.database({ throwOnNotFound: false })

const profile = createUserProfileHandler({
  cloud,
  expectedAppId: process.env.WECHAT_APP_ID || DEFAULT_APP_ID,
  avatarUploadEnabled: process.env.USER_PROFILE_AVATAR_ENABLED === 'true',
})
const favorites = createFavoritesHandler({
  store: createFavoritesStore(cloud.database({ throwOnNotFound: false })),
  context: () => cloud.getWXContext(),
  expectedAppId: process.env.WECHAT_APP_ID || DEFAULT_APP_ID,
})
const activityStore = createActivityRegistrationStore(database)
const registrations = createActivityRegistrationService({
  store: activityStore, context: () => cloud.getWXContext(), expectedAppId: process.env.WECHAT_APP_ID || DEFAULT_APP_ID,
  async groupLink(activityId, imageId) {
    if (!/^ai_[a-f0-9]{32}$/.test(imageId)) return ''
    const file = await activityStore.read('activityImages', imageId)
    if (file?.activityId !== activityId || file.status !== 'ready' || file.referenced !== true) return ''
    const env = process.env.TCB_ENV || cloud.getWXContext().ENV || process.env.SCF_NAMESPACE
    const match = typeof file.fileID === 'string' && /^cloud:\/\/([^/]+)\/(.+)$/.exec(file.fileID)
    if (!env || !match || !(match[1] === env || match[1].startsWith(env + '.')) || !new RegExp(`^activities/files/${imageId}/[a-f0-9]{48}\\.(png|jpg)$`).test(match[2])) return ''
    const result = await cloud.getTempFileURL({ fileList: [{ fileID: file.fileID, maxAge: 300 }] })
    const object = result.fileList?.[0]
    return object?.status === 0 && object.fileID === file.fileID ? object.tempFileURL : ''
  },
})
const control = createRecoveryControl(database)
const points = createMyPointsService({ store: createPointsStore(database), readControl: control.read,
  context: () => cloud.getWXContext(), expectedAppId: process.env.WECHAT_APP_ID || DEFAULT_APP_ID })
const rewards = createRewardsService({ store: createPointsStore(database), readControl: control.read,
  context: () => cloud.getWXContext(), expectedAppId: process.env.WECHAT_APP_ID || DEFAULT_APP_ID })
const router = event => typeof event?.action === 'string' && event.action.startsWith('points.') ? points(event)
  : typeof event?.action === 'string' && event.action.startsWith('rewards.') ? rewards(event)
  : typeof event?.action === 'string' && event.action.startsWith('activityRegistrations.') ? registrations(event)
  : typeof event?.action === 'string' && event.action.startsWith('favorites.') ? favorites(event) : profile(event)

const recoveryGuard=createRecoveryGuard({control})
exports.main=event=>recoveryGuard(event,router,event?.action==='favorites.get'||event?.action==='points.listMine'||READ_ACTIONS.includes(event?.action)||REWARD_READ.includes(event?.action))
