import type { AdminApi } from './api'
import { uploadPreparedImage, type NewsImageDraft } from './news-images'
export function uploadActivityImage(draft: NewsImageDraft, activityId: string, authorized: <T>(fn: (api: AdminApi, token: string) => Promise<T>) => Promise<T>, current: () => boolean = () => true) {
  return uploadPreparedImage(draft, {
    prefix:'ai',
    start: fields => authorized((api,token) => api.startActivityImage(token,{...fields,activityId})),
    chunk: (id,index,data) => authorized((api,token) => api.activityImageChunk(token,id,index,data)),
    finish: id => authorized((api,token) => api.finishActivityImage(token,id)),
    matches: image => image.activityId === activityId,
  },current)
}
