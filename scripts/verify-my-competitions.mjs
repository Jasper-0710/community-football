import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:https'
import { execFileSync, spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

const require = createRequire(import.meta.url)
const { createDirectoryFixture } = require('../tests/helpers/directory-fixture.cjs')
const { createTeamMemory } = require('../tests/helpers/team-store.cjs')
const { createTeamService, APP_ID, userId } = require('../cloudfunctions/teamManagement/service')
const { createUserProfileHandler } = require('../cloudfunctions/userProfile/service')
const { createFavoritesHandler } = require('../cloudfunctions/userProfile/favorites')
const { createSettingsService } = require('../cloudfunctions/adminAuth/platform-settings')
const { createCompetitionService } = require('../cloudfunctions/adminAuth/competitions')
const f = await createDirectoryFixture(), memory = createTeamMemory(), logger = { error() {} }
const { cid, tid, mid, collections } = f
for (const [identity, n] of [['alice', 1], ['bob', 3], ['unpublished', 4], ['unbound', null]]) {
  const uid = userId(APP_ID, identity)
  memory.seed('users', uid, { appId: APP_ID, openId: identity, nickname: '测试账号' + identity, role: n ? 'leader' : 'user', avatarFileId: '', createdAt: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T00:00:00.000Z' })
  if (n) { memory.seed('leaderTeamBindings', uid, { teamId: tid(n) }); memory.seed('teams', tid(n), { ...collections.teams.get(tid(n)), leaderUserId: uid, schemaVersion: 1 }) }
}
const settings = createSettingsService({ store: f.store, authorize: async () => ({ ok: false }), logger })
const competitions = createCompetitionService({ store: { read: id => f.store.read('competitions', id), async list() { return [...collections.competitions.values()] } }, authorize: async () => ({ ok: false }), logger })
const origin = 'http://127.0.0.1:5227', out = 'artifacts/my-competitions'
await fs.mkdir(out, { recursive: true }); await fs.mkdir('.tools', { recursive: true })
const cert = await fs.mkdtemp('/tmp/community-football-my-events-')
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${cert}/key.pem`, '-out', `${cert}/cert.pem`, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' })
let failTeam = false
const requests = []
const server = createServer({ key: await fs.readFile(`${cert}/key.pem`), cert: await fs.readFile(`${cert}/cert.pem`) }, async (req, res) => {
  const headers = { 'content-type': 'application/json', 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' }
  if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return }
  try {
    let body = ''; for await (const chunk of req) body += chunk
    const input = JSON.parse(body), e = input.data || input
    requests.push({ action: e.action, functionName: input.functionName, identity: input.testIdentity, competitionId: e.competitionId, cursor: e.cursor })
    let result
    if (input.functionName) {
      const context = () => ({ OPENID: input.testIdentity, APPID: APP_ID })
      if (input.functionName === 'teamManagement') result = failTeam ? { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '测试连接中断，请重新读取。' } } : await createTeamService({ store: memory.store, context, logger })(e)
      else if (e.action.startsWith('favorites.')) result = await createFavoritesHandler({ store: { ...f.store, atomic: memory.store.transaction }, context, logger })(e)
      else result = await createUserProfileHandler({ cloud: { database: () => memory.database(), getWXContext: context }, logger })(e)
    } else result = await (e.action.startsWith('settings.') ? settings(e) : e.action.startsWith('competitions.') ? competitions(e) : e.action.startsWith('matches.') ? f.matches(e) : f.content(e))
    res.writeHead(200, headers); res.end(JSON.stringify(result))
  } catch { res.writeHead(500, headers); res.end(JSON.stringify({ ok: false, error: { code: 'TEST_FAILURE', message: 'Isolated bridge failed' } })) }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const endpoint = `https://127.0.0.1:${server.address().port}/api`
const bridge = `export class WechatCloudError extends Error { constructor(public code:string,message:string){super(message)} }
let guard=(name:string,data:any)=>{};export function setWechatRecoveryGuard(value:any){guard=value} export function initializeWechatCloud(){}
export async function callWechatCloudFunction(functionName:string,data:any){guard(functionName,data);const response=await fetch(${JSON.stringify(endpoint)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({functionName,data,testIdentity:localStorage.getItem('__test_wechat')||'alice'})});return response.json()}`
const config = resolve('.tools/my-competitions.vite.config.ts')
// Only this isolated runner can replace the SDK boundary. Production uses the
// trusted WeChat context, and no test identity or HTTP login bridge is shipped.
await fs.writeFile(config, `import base from '../vite.config';export default env=>{const c=base(env);return{...c,define:{...c.define,'import.meta.env.VITE_COMPETITION_API_URL':${JSON.stringify(JSON.stringify(endpoint))},'import.meta.env.VITE_PUBLIC_FALLBACK_API_URL':'""'},cacheDir:'.tools/my-competitions-vite-cache',plugins:[{name:'my-competitions-isolated-sdk',enforce:'pre',transform(source,id){if(id.endsWith('/src/services/user-profile.ts'))return source.replace(/export function supportsWechatProfile\\(\\): boolean \\{[\\s\\S]*?\\n\\}/,'export function supportsWechatProfile(): boolean { return true }');if(id.endsWith('/src/services/wechat-cloud.ts'))return ${JSON.stringify(bridge)};}},...c.plugins],server:{host:'127.0.0.1',port:5227,strictPort:true,hmr:false}}}\n`)
const vite = spawn('node', ['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js', '--config', config, '--host', '127.0.0.1', '--port', '5227'], { detached: true, env: { ...process.env, CHOKIDAR_USEPOLLING: 'true' }, stdio: ['ignore', 'pipe', 'pipe'] })
let log = '', browser, page
for (const stream of [vite.stdout, vite.stderr]) stream.on('data', value => { log += value })
const checks = [], errors = [], unexpected = []
const check = name => { checks.push(name); console.log('PASS ' + name) }
let visit = 0
const go = path => page.goto(`${origin}/?myEventsCase=${++visit}#${path}`)
const mine = async () => { await go('/pages/competition/mine'); await page.locator('.my-events-metrics').waitFor() }
const cards = () => page.locator('.my-events-match-grid .directory-match-card')
const count = expected => page.waitForFunction(n => document.querySelectorAll('.my-events-match-grid .directory-match-card').length === n, expected)
const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
try {
  const deadline = Date.now() + 30000
  for (;;) { try { if ((await fetch(origin)).ok) break } catch {} if (Date.now() > deadline || vite.exitCode !== null) throw Error(log.slice(-3000)); await new Promise(r => setTimeout(r, 200)) }
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', ignoreHTTPSErrors: true })
  await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.protocol.startsWith('http') && !['127.0.0.1', 'localhost'].includes(url.hostname)) { unexpected.push(url.origin); return route.abort() }; return route.continue() })
  page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', e => errors.push(e.message))
  await go('/pages/competition/mine'); await page.getByRole('button', { name: '微信登录', exact: true }).waitFor()
  assert.equal(requests.some(r => r.action === 'competitions.mineTeam'), false)
  await page.getByRole('button', { name: '微信登录', exact: true }).click(); await count(6)
  assert.equal(await page.locator('.my-events-metrics .my-events-number').first().innerText(), '2')
  assert.equal((await page.locator('.my-events-team-copy').innerText()).includes('社区球队1'), true)
  assert.equal((await page.locator('body').innerText()).includes('private-phone'), false)
  check('游客不读球队归属；登录后按真实处理器绑定显示两项公开赛事及六场本队比赛')

  await page.getByRole('button', { name: '返回个人中心', exact: true }).click(); await page.getByRole('button', { name: '查看我的赛事', exact: true }).click(); await count(6)
  await page.getByLabel('选择我的赛事', { exact: true }).selectOption(cid(2)); await count(1)
  assert.equal(await page.locator('.my-events-metrics .my-events-number').nth(1).innerText(), '1')
  await page.getByRole('button', { name: '查看本赛事详情', exact: true }).click(); await page.locator('.competition-info').first().waitFor()
  await mine(); await page.getByRole('tab', { name: '参赛赛事', exact: true }).click(); assert.equal(await page.locator('.my-events-competition').count(), 2)
  await page.locator('.my-events-competition').filter({ hasText: '社区杯2' }).getByRole('button', { name: '本队赛程', exact: true }).click(); await count(1)
  await cards().first().click(); await page.locator('.detail-score').waitFor(); assert.ok(page.url().includes(mid(2)))
  check('个人中心入口、赛事筛选、赛事详情、本队赛程与比赛详情跳转通过')

  await mine()
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 }); await noOverflow(); await page.screenshot({ path: `${out}/matches-${width}.png`, fullPage: true })
    await page.getByRole('tab', { name: '参赛赛事', exact: true }).click(); await noOverflow(); await page.screenshot({ path: `${out}/competitions-${width}.png`, fullPage: true }); await page.getByRole('tab', { name: '比赛安排', exact: true }).click()
  }
  check('1440／390／320px比赛和赛事布局无横向溢出')
  const writer = createSettingsService({ store: f.store, authorize: async () => ({ ok: true }), logger })
  const defaultForm = (await settings({ action: 'settings.getPublic' })).settings.form
  assert.equal((await writer({ action: 'settings.update', expectedVersion: 0, requestId: 'd'.repeat(32), form: { ...defaultForm, mode: 'dark' } })).ok, true)
  await mine(); await page.locator('.app-shell.theme-dark').waitFor(); await noOverflow(); await page.screenshot({ path: `${out}/dark-320.png`, fullPage: true })
  check('跟随平台深色设置，320px布局正常')

  for (let n = 8; n <= 29; n++) await f.create(n, { scheduledAt: `2026-12-${String(n - 7).padStart(2, '0')}T08:00:00.000Z` })
  await page.getByRole('button', { name: '刷新赛事', exact: true }).click(); await count(20)
  await page.getByRole('button', { name: '加载更多比赛', exact: true }).click(); await count(28)
  assert.equal(requests.filter(r => r.action === 'directory.teamProfilePublic' && r.cursor).length, 1)
  assert.equal(await page.getByRole('button', { name: '加载更多比赛', exact: true }).count(), 0)
  check('28场真实服务记录分两页加载，归属重查后追加且末页正确结束')

  await page.getByRole('button', { name: '刷新赛事', exact: true }).click(); await count(20)
  collections.matches.set(mid(3), { ...collections.matches.get(mid(3)), archivedAt: '2026-12-17T00:00:00.000Z' })
  await page.getByRole('button', { name: '加载更多比赛', exact: true }).click(); await page.getByRole('alert').filter({ hasText: '比赛记录已更新' }).waitFor()
  assert.equal(await cards().count(), 0)
  await page.getByRole('button', { name: '重新读取赛事', exact: true }).click(); await count(20)
  await page.getByRole('button', { name: '加载更多比赛', exact: true }).click(); await count(27)
  check('归档使旧分页失效并清空旧列表，刷新后恢复有效分页')

  await page.getByLabel('选择我的赛事', { exact: true }).selectOption(cid(2)); await count(1)
  collections.competitions.set(cid(2), { ...collections.competitions.get(cid(2)), archivedAt: '2026-12-17T00:00:00.000Z' })
  await page.getByRole('button', { name: '刷新赛事', exact: true }).click(); await page.getByText('所选赛事暂不可用，已切换到全部赛事。', { exact: true }).waitFor(); await count(20)
  assert.equal(await page.getByLabel('选择我的赛事', { exact: true }).inputValue(), '')
  check('选中赛事归档后切回全部，列表及比赛不显示归档项')

  failTeam = true; await page.getByRole('button', { name: '刷新赛事', exact: true }).click(); await page.getByRole('alert').filter({ hasText: '测试连接中断' }).waitFor()
  assert.equal(await page.getByText('暂无公开参赛赛事', { exact: true }).count(), 0)
  failTeam = false; await page.getByRole('button', { name: '重新读取赛事', exact: true }).click(); await count(20)
  check('球队读取错误明确可重试，不误报为空赛事')

  for (const [identity, empty] of [['unpublished', '暂无公开参赛赛事'], ['unbound', '暂未关联球队']]) {
    await page.getByRole('button', { name: '返回个人中心', exact: true }).click(); await page.locator('.sign-out-button').click()
    await page.evaluate(identity => localStorage.setItem('__test_wechat', identity), identity)
    await page.getByRole('button', { name: '查看我的赛事', exact: true }).click(); await page.getByRole('button', { name: '微信登录', exact: true }).click(); await page.getByText(empty, { exact: true }).waitFor()
    assert.equal(await cards().count(), 0)
  }
  check('退出换号清空旧赛程；未公开参赛与无绑定分别显示正确空态')
  assert.deepEqual(errors, []); assert.deepEqual(unexpected, [])
  await fs.writeFile(`${out}/report.json`, JSON.stringify({ generatedAt: new Date().toISOString(), checks, pageErrors: errors, externalRequests: unexpected, scope: 'Actual Vue pages and domain services with isolated cloud handlers and test-only WeChat SDK bridge. No customer cloud writes, mini-program simulator, physical phones or real second account.' }, null, 2))
  console.log(`Verified ${checks.length} my competitions browser flows.`)
} catch (error) {
  await fs.writeFile(`${out}/failure.txt`, `${error.stack}\n${await page?.locator('body').innerText().catch(() => '')}\n${JSON.stringify({ requests, errors, unexpected })}\n${log.slice(-6000)}`)
  await page?.screenshot({ path: `${out}/failure.png`, fullPage: true }).catch(() => {})
  throw error
} finally {
  await browser?.close(); try { process.kill(-vite.pid, 'SIGTERM') } catch {}
  server.closeAllConnections(); server.close(); await fs.rm(cert, { recursive: true, force: true })
}
