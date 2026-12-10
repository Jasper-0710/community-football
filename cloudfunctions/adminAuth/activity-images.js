'use strict'
const { createImageModel } = require('./news-image-model')
const { createNewsImageService } = require('./news-images')
const model = createImageModel({
  imagePattern: /^ai_[a-f0-9]{32}$/, ownerPattern: /^a_[a-f0-9]{32}$/, ownerKey: 'activityId',
  collection: 'activityImages', pathPrefix: 'activities',
  ids: record => [...new Set([record?.coverImageId, record?.groupImageId, ...(record?.body || []).filter(b => b.type === 'image').map(b => b.imageId)].filter(Boolean))],
  referenceMessage: '图片不存在、已过期或不属于本活动，请重新上传。',
})
function createActivityImageService(options) {
  return createNewsImageService({ ...options, model, prefix: 'activities.images', imageCollection: 'activityImages', ownerCollection: 'activities', ownerKey: 'activityId', idPrefix: 'ai', pathPrefix: 'activities' })
}
module.exports = { model, createActivityImageService }
