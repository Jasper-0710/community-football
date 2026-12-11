<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { activityStatuses, activityStatusLabels, activityDate, activityLocalTime, activityIsoTime, type ActivityForm, type ActivityFilters, type ManagedActivity } from '../../src/domain/activity'
import type { NewsBlock } from '../../src/domain/content'
import type { NewsImageCleanup } from '../../src/domain/news-image'
import type { createAdminAuth } from './auth'
import NewsImageInput from './NewsImageInput.vue'
import ActivityRoster from './ActivityRoster.vue'
const props = defineProps<{ auth: ReturnType<typeof createAdminAuth> }>()
const rows = ref<ManagedActivity[]>([]), selected = ref<ManagedActivity | null>(null), editor = ref(false), busy = ref(false), error = ref(''), notice = ref(''), cursor = ref<string | null>(null), total = ref(0)
const roster = ref<ManagedActivity | null>(null)
const filters = reactive({ query:'',dateFrom:'',dateTo:'',status:'',display:'' }), applied = ref<ActivityFilters>({})
const empty = (): ActivityForm => ({title:'',category:'',summary:'',organizer:'',contact:'',remark:'',coverUrl:'',coverImageId:null,groupUrl:'',groupImageId:null,registrationStartAt:null,registrationEndAt:null,startAt:'',endAt:'',location:'',body:[{type:'text',text:''}],status:'draft',displayEnabled:true,sortOrder:0})
const form = reactive<ActivityForm>(empty()), timing = reactive({ start:'',end:'',registrationStart:'',registrationEnd:'' })
const creationRequest = ref(''), imageOwner = computed(() => selected.value?.id || `a_${creationRequest.value}`)
const uploadsEnabled = ref(false), uploadNotice = ref('正在读取图片配置…'), pendingImages = reactive(new Set<string>()), imagePending = computed(() => pendingImages.size > 0)
const cleanup = ref<NewsImageCleanup | null>(null), cleaning = ref(false), cleanupCursor = ref<string | undefined>(), cleanupError = ref('')
const blockKeys = new WeakMap<NewsBlock,string>(); let sequence = 0, generation = 0
const newRequest = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('')
const explain = (e: unknown) => e instanceof Error ? e.message : '活动服务暂不可用。'
const locked = ref(false), uncertain = ref(false)
type Mutation = { id:string|null; version:number; requestId:string; form:ActivityForm }
let mutation: Mutation | null = null
function blockKey(b: NewsBlock) { if (!blockKeys.has(b)) blockKeys.set(b,`block-${++sequence}`);return blockKeys.get(b)! }
function pending(key:string,value:boolean) { if(value)pendingImages.add(key);else pendingImages.delete(key) }
function changeImage(b:NewsBlock,value:{id:string|null;url:string}) { if(b.type==='image'){b.imageId=value.id;b.url=value.url} }
function resetMutation() { mutation=null;uncertain.value=false;locked.value=false }
async function load(more=false) {
  if (busy.value || imagePending.value || uncertain.value || cleaning.value) return
  const serial=++generation;busy.value=true;error.value='';editor.value=false;selected.value=null;roster.value=null;resetMutation()
  if(!more){rows.value=[];cursor.value=null;total.value=0}
  try {
    const page=await props.auth.authorized((api,token)=>api.activities(token,applied.value,more?cursor.value||undefined:undefined))
    if(serial!==generation)return
    rows.value=more?[...rows.value,...page.activities]:page.activities;cursor.value=page.nextCursor;total.value=page.total
  } catch(e){if(serial===generation){error.value=explain(e);cursor.value=null}}
  finally{if(serial===generation)busy.value=false}
}
async function search() {
  if(busy.value||cleaning.value)return
  if(filters.dateFrom&&filters.dateTo&&filters.dateFrom>filters.dateTo){error.value='开始日期不能晚于结束日期。';return}
  applied.value={...(filters.query.trim()?{query:filters.query.trim()}:{}),...(filters.dateFrom?{dateFrom:filters.dateFrom}:{}),...(filters.dateTo?{dateTo:filters.dateTo}:{}),...(filters.status?{status:filters.status as ActivityForm['status']}:{}),...(filters.display?{displayEnabled:filters.display==='yes'}:{})}
  notice.value='';await load()
}
function assign(a:ManagedActivity) {
  Object.assign(form,Object.fromEntries(Object.keys(empty()).map(key=>[key,a[key as keyof ManagedActivity]])),{body:a.body!.map(b=>({...b}))})
  // Only form fields are submitted; record metadata remains outside the payload.
  Object.assign(timing,{start:activityLocalTime(a.startAt),end:activityLocalTime(a.endAt),registrationStart:activityLocalTime(a.registrationStartAt),registrationEnd:activityLocalTime(a.registrationEndAt)})
  selected.value=a;editor.value=true
}
async function open(id:string) {
  if(busy.value||imagePending.value||cleaning.value)return
  const serial=++generation;busy.value=true;error.value='';editor.value=false;resetMutation()
  try{const a=await props.auth.authorized((api,token)=>api.activity(token,id));if(serial===generation)assign(a)}
  catch(e){if(serial===generation)error.value=explain(e)}finally{if(serial===generation)busy.value=false}
}
function create() {
  if(busy.value||imagePending.value||cleaning.value)return
  generation++;resetMutation();selected.value=null;roster.value=null;creationRequest.value=newRequest();Object.assign(form,empty());Object.assign(timing,{start:'',end:'',registrationStart:'',registrationEnd:''});editor.value=true;error.value='';notice.value=''
}
function payload():ActivityForm {
  const out=Object.fromEntries(Object.keys(empty()).map(key=>[key,form[key as keyof ActivityForm]])) as unknown as ActivityForm
  const copy=JSON.parse(JSON.stringify(out)) as ActivityForm
  copy.startAt=activityIsoTime(timing.start)||'';copy.endAt=activityIsoTime(timing.end)||'';copy.registrationStartAt=activityIsoTime(timing.registrationStart);copy.registrationEndAt=activityIsoTime(timing.registrationEnd)
  if(copy.coverImageId)copy.coverUrl='';if(copy.groupImageId)copy.groupUrl=''
  copy.body.forEach(b=>{if(b.type==='image'&&b.imageId)b.url=''})
  return copy
}
async function save(retry=false) {
  if(busy.value||imagePending.value||locked.value||cleaning.value)return
  error.value='';notice.value=''
  if(!retry){try{mutation={id:selected.value?.id||null,version:selected.value?.version||0,requestId:selected.value?newRequest():creationRequest.value,form:payload()}}catch(e){error.value=explain(e);return}}
  if(!mutation)return
  const submitted=mutation;busy.value=true
  try {
    const ack=await props.auth.authorized((api,token)=>submitted.id?api.updateActivity(token,submitted.id,submitted.version,submitted.requestId,submitted.form):api.createActivity(token,submitted.requestId,submitted.form))
    if(ack.id!==(submitted.id||`a_${submitted.requestId}`)||ack.version!==submitted.version+1)throw new Error('保存回执与本次活动不匹配，请重新读取确认。')
    resetMutation();notice.value=submitted.form.status==='published'?(submitted.form.displayEnabled?'活动已发布，可从客户端首页进入查看。':'活动已发布，展示开关已关闭，客户端暂不可见。'):submitted.form.status==='draft'?'活动草稿已保存，仅后台可见。':`活动${activityStatusLabels[submitted.form.status]}，公开列表和详情已隐藏。`
    busy.value=false;await load()
  } catch(e) {
    error.value=explain(e)
    const code=e&&typeof e==='object'&&'code'in e?String(e.code):'INVALID_RESPONSE'
    uncertain.value=['TIMEOUT','NETWORK_ERROR','INVALID_RESPONSE','SERVICE_UNAVAILABLE'].includes(code)
    locked.value=code==='CONFLICT'
    if(!uncertain.value)mutation=null
  } finally{busy.value=false}
}
function move(i:number,delta:number){const target=i+delta;if(target<0||target>=form.body.length)return;const[b]=form.body.splice(i,1);form.body.splice(target,0,b)}
async function clean(dryRun=true,next=false) {
  if(cleaning.value||busy.value||imagePending.value||editor.value)return
  cleaning.value=true;cleanupError.value=''
  if(next)cleanupCursor.value=cleanup.value?.nextCursor||undefined
  try{cleanup.value=await props.auth.authorized((api,token)=>api.cleanupActivityImages(token,dryRun,cleanupCursor.value))}
  catch(e){cleanup.value=null;cleanupError.value=explain(e)}finally{cleaning.value=false}
}
onMounted(()=>{
  void load()
  void props.auth.authorized((api,token)=>api.activityImageConfig(token)).then(config=>{uploadsEnabled.value=config.enabled;uploadNotice.value=config.enabled?'图片上传后，保存活动才会关联；未引用图片24小时后可清理。':'当前环境尚未开放活动图片上传，可先填写已有HTTPS图片地址。'}).catch(()=>{uploadNotice.value='图片配置暂不可用，可先填写已有HTTPS图片地址。'})
})
onUnmounted(()=>{generation++})
</script>
<template>
  <section class="activities-admin">
    <div class="workspace-heading"><div><span class="eyebrow">社区活动</span><h1>活动管理</h1><p class="muted">发布训练营、亲子活动、嘉年华等不同活动，独立维护图文与展示状态。</p></div><div class="content-actions"><button class="secondary-button" :disabled="busy||imagePending||uncertain||cleaning" @click="load()">刷新活动</button><button class="primary-button" :disabled="busy||imagePending||uncertain||cleaning" @click="create">新建活动</button></div></div>
    <p v-if="error" class="notice" role="alert">{{error}}</p><p v-if="notice" class="notice success" role="status">{{notice}}</p>
    <div v-if="uncertain" class="notice" role="status">保存结果暂未确认，请重试相同请求，避免重复创建。<button class="secondary-button" :disabled="busy" @click="save(true)">重试相同保存</button></div>
    <div v-if="locked" class="notice">活动版本已变化，重新读取后再编辑。<button class="secondary-button" :disabled="busy" @click="open(selected?.id||imageOwner)">重新读取活动</button></div>
    <form v-if="editor" class="account-card competition-form activity-editor" @submit.prevent="save()">
      <div class="card-heading"><h2>{{selected?'编辑活动':'新建活动'}}</h2><button type="button" class="secondary-button" :disabled="busy||imagePending||uncertain" @click="load()">返回活动列表</button></div>
      <fieldset :disabled="busy||uncertain||locked"><div class="form-grid">
        <label>活动名称<input v-model="form.title" required maxlength="80" /></label><label>活动类别<input v-model="form.category" maxlength="40" placeholder="如训练营、亲子活动（选填）" /></label>
        <label>主理人／主办方<input v-model="form.organizer" maxlength="80" :required="form.status==='published'" /></label><label>联系方式（仅后台）<input v-model="form.contact" maxlength="100" /></label>
        <label>活动开始时间（北京时间）<input v-model="timing.start" type="datetime-local" min="2000-01-01T00:00" max="2099-12-31T23:59" required /></label><label>活动结束时间（北京时间）<input v-model="timing.end" type="datetime-local" :min="timing.start||'2000-01-01T00:00'" max="2099-12-31T23:59" required /></label>
        <label>报名开始时间（选填）<input v-model="timing.registrationStart" type="datetime-local" min="2000-01-01T00:00" max="2099-12-31T23:59" :required="!!timing.registrationEnd" /></label><label>报名结束时间（选填）<input v-model="timing.registrationEnd" type="datetime-local" :min="timing.registrationStart||'2000-01-01T00:00'" :max="timing.end||'2099-12-31T23:59'" :required="!!timing.registrationStart" /></label>
        <label>活动地点<input v-model="form.location" maxlength="200" :required="form.status==='published'" /></label><label>排序值<input v-model.number="form.sortOrder" aria-label="排序值" type="number" min="-9999" max="9999" step="1" required /><small class="muted">数值越大越靠前，同值按创建时间倒序。</small></label>
        <label>活动状态<select v-model="form.status" aria-label="活动状态"><option v-for="s in activityStatuses" :key="s" :value="s">{{activityStatusLabels[s]}}</option></select></label><label>客户端展示<select v-model="form.displayEnabled" aria-label="客户端展示"><option :value="true">展示</option><option :value="false">隐藏</option></select></label>
      </div><label>活动简介<textarea v-model="form.summary" rows="2" maxlength="200" /></label>
      <p class="muted">只有“已发布＋展示”的活动对外可见。填写报名起止时间后，小程序可在时间范围内报名；留空则不开放线上报名。</p>
      <p class="muted section-guide">{{uploadNotice}}</p>
      <NewsImageInput :key="`${imageOwner}-cover`" scope="activity" :auth="auth" :article-id="imageOwner" label="封面" :url="form.coverUrl" :image-id="form.coverImageId" :enabled="uploadsEnabled" :disabled="busy||uncertain||locked" :required="form.status==='published'" @change="form.coverImageId=$event.id;form.coverUrl=$event.url" @pending="pending('cover',$event)" />
      <div class="card-heading"><h3>活动图文详情</h3><span class="muted">{{form.body.length}} / 30段</span></div>
      <div v-for="(b,i) in form.body" :key="blockKey(b)" class="news-block"><div class="content-actions"><strong>第{{i+1}}段 · {{b.type==='text'?'文字':'图片'}}</strong><button type="button" class="secondary-button" :disabled="i===0" @click="move(i,-1)">上移</button><button type="button" class="secondary-button" :disabled="i===form.body.length-1" @click="move(i,1)">下移</button><button type="button" class="secondary-button" :disabled="form.body.length===1||pendingImages.has(blockKey(b))" @click="form.body.splice(i,1)">移除段落</button></div>
        <label v-if="b.type==='text'">活动详情文字<textarea v-model="b.text" rows="5" maxlength="2000" required /></label>
        <template v-else><NewsImageInput scope="activity" :auth="auth" :article-id="imageOwner" label="活动正文" :url="b.url" :image-id="b.imageId" :enabled="uploadsEnabled" :disabled="busy||uncertain||locked" required @change="changeImage(b,$event)" @pending="pending(blockKey(b),$event)" /><label>图片说明<input v-model="b.caption" maxlength="100" /></label></template>
      </div>
      <div class="content-actions"><button type="button" class="secondary-button" :disabled="form.body.length>=30" @click="form.body.push({type:'text',text:''})">添加文字段落</button><button type="button" class="secondary-button" :disabled="form.body.length>=30" @click="form.body.push({type:'image',url:'',caption:'',imageId:null})">添加图片段落</button></div>
      <details class="activity-private"><summary>非公开资料</summary><p class="muted">群二维码仅对有效报名用户和后台管理员显示。</p><NewsImageInput :key="`${imageOwner}-group`" scope="activity" :auth="auth" :article-id="imageOwner" label="群二维码" :url="form.groupUrl" :image-id="form.groupImageId" :enabled="uploadsEnabled" :disabled="busy||uncertain||locked" @change="form.groupImageId=$event.id;form.groupUrl=$event.url" @pending="pending('group',$event)" /><label>内部备注<textarea v-model="form.remark" rows="3" maxlength="1000" /></label></details>
      <p v-if="imagePending" class="muted" role="status">请等待图片完成上传，或取消未完成的选择后保存。</p><button type="submit" class="primary-button" :disabled="imagePending">{{busy?'正在保存…':'保存活动'}}</button></fieldset>
    </form>
    <ActivityRoster v-else-if="roster" :key="roster.id" :auth="auth" :activity="roster" @close="roster=null" />
    <template v-else>
      <form class="account-card competition-form activity-filters" @submit.prevent="search"><fieldset :disabled="busy||cleaning"><div class="form-grid"><label>活动名称查询<input v-model="filters.query" maxlength="80" placeholder="输入活动名称" /></label><label>活动状态筛选<select v-model="filters.status"><option value="">全部状态</option><option v-for="s in activityStatuses" :key="s" :value="s">{{activityStatusLabels[s]}}</option></select></label><label>日期范围开始<input v-model="filters.dateFrom" type="date" /></label><label>日期范围结束<input v-model="filters.dateTo" type="date" :min="filters.dateFrom" /></label><label>展示状态筛选<select v-model="filters.display"><option value="">全部</option><option value="yes">展示</option><option value="no">隐藏</option></select></label></div><button type="submit" class="secondary-button">查询活动</button></fieldset></form>
      <p v-if="busy" role="status">正在读取活动…</p><p v-else class="muted">共{{total}}个活动，已显示{{rows.length}}个</p><p v-if="!busy&&!rows.length&&!error" class="account-card">暂无符合条件的活动，点击“新建活动”开始。</p>
      <article v-for="a in rows" :key="a.id" class="account-card content-row activity-admin-row"><div><div class="record-tags"><span class="status-badge">{{activityStatusLabels[a.status]}}</span><span class="status-badge neutral">{{a.displayEnabled?'展示':'隐藏'}}</span><span v-if="a.category" class="status-badge neutral">{{a.category}}</span></div><h2>{{a.title}}</h2><p class="muted">{{activityDate(a.startAt)}} 至 {{activityDate(a.endAt)}} · {{a.location||'地点待补充'}}</p><p class="muted">{{a.summary}}</p><small>排序值 {{a.sortOrder}} · 更新于 {{activityDate(a.updatedAt)}}</small></div><div class="content-actions"><button class="secondary-button" :disabled="busy||cleaning" @click="roster=a">报名名单</button><button class="secondary-button" :disabled="busy||cleaning" @click="open(a.id)">编辑活动</button></div></article>
      <button v-if="cursor" class="secondary-button" :disabled="busy||cleaning" @click="load(true)">加载更多活动</button>
      <details class="account-card activity-maintenance"><summary>活动图片存储维护</summary><p class="muted">保留所有活动引用的封面、正文和群二维码，包括草稿与归档活动。仅清理过期未引用图片及上传临时分片，每批20条。</p><div class="content-actions"><button class="secondary-button" :disabled="cleaning||busy" @click="cleanupCursor=undefined;clean()">检查待清理活动图片</button><button v-if="cleanup?.dryRun&&cleanup.eligibleObjects" class="secondary-button" :disabled="cleaning||busy" @click="clean(false)">清理本批活动图片</button><button v-if="cleanup?.nextCursor" class="secondary-button" :disabled="cleaning||busy" @click="clean(true,true)">检查下一批活动图片</button></div><p v-if="cleaning" role="status">正在检查图片…</p><p v-if="cleanupError" class="notice" role="alert">{{cleanupError}}</p><p v-if="cleanup" role="status">检查{{cleanup.scanned}}张，保留{{cleanup.protectedImages}}张引用图片，可清理{{cleanup.eligibleObjects}}个对象，已清理{{cleanup.removedObjects}}个，暂缓{{cleanup.deferredImages}}张。</p></details>
    </template>
  </section>
</template>
<style scoped>
.activity-private { margin:24px 0; padding:18px; border:1px solid #dce2d7; border-radius:10px; }
.activity-private summary,.activity-maintenance summary { cursor:pointer; font-weight:600; }
.activity-filters { margin-bottom:22px; }
.activity-filters fieldset { margin:0; padding:0; border:0; min-width:0; }
.activity-admin-row > div { min-width:0; overflow-wrap:anywhere; }
.activity-maintenance { margin-top:24px; }
.activity-editor small { line-height:1.6; }
</style>
