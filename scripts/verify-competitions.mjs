import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:https'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtemp, readFile, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createServer as createViteServer } from 'vite'
import { chromium } from 'playwright'
const require = createRequire(import.meta.url)
const { createAdminService, createAccount } = require('../cloudfunctions/adminAuth/service.js')
const { createCompetitionService, createApplicationRouter, PUBLIC_ACTIONS } = require('../cloudfunctions/adminAuth/competitions.js')
const { createHttpHandler } = require('../cloudfunctions/adminAuth/http.js')
const { createMemoryStore } = require('../tests/helpers/admin-store.cjs')
const { createCompetitionMemoryStore } = require('../tests/helpers/competition-store.cjs')
const out = 'artifacts/competitions'
await mkdir(out, { recursive: true })
const certDir = await mkdtemp(join(tmpdir(), 'football-d03-'))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(certDir, 'key.pem'), '-out', join(certDir, 'cert.pem'), '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' })
const password = randomBytes(24).toString('base64url')
let clock = Date.parse('2026-11-05T00:00:00Z')
const authMemory = createMemoryStore(await createAccount('admin', password, clock))
const auth = createAdminService({ store: authMemory.store, now: () => clock, logger: { error() {} } })
let references = []
const memory = createCompetitionMemoryStore(async () => references)
const competitions = createCompetitionService({ store: memory.store, authorize: token => auth({ action: 'session', token }), now: () => clock, logger: { error() {} } })
const router = createApplicationRouter(auth, competitions)
const adminBase = 'http://127.0.0.1:5176', publicBase = 'http://127.0.0.1:5178'
const http = createHttpHandler(router, [adminBase, publicBase], PUBLIC_ACTIONS)
const server = createServer({ key: await readFile(join(certDir, 'key.pem')), cert: await readFile(join(certDir, 'cert.pem')) }, async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const result = await http({ httpMethod: req.method, headers: req.headers, body })
  res.writeHead(result.statusCode, result.headers); res.end(result.body)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const apiUrl = `https://127.0.0.1:${server.address().port}/api`
process.env.VITE_ADMIN_API_URL = apiUrl
await mkdir('.tools', { recursive: true })
const publicConfig = resolve('.tools/competitions-public.vite.config.ts')
await writeFile(publicConfig, `import base from '../vite.config';export default env=>{const c=base(env);return{...c,define:{...c.define,'import.meta.env.VITE_COMPETITION_API_URL':${JSON.stringify(JSON.stringify(apiUrl))},'import.meta.env.VITE_PUBLIC_FALLBACK_API_URL':'""'},cacheDir:'.tools/competitions-public-cache',server:{host:'127.0.0.1',port:5178,strictPort:true,hmr:false}}}\n`)
const vite = await createViteServer({ configFile: 'admin/vite.config.ts', mode: 'test', cacheDir: resolve('.tools/competitions-admin-cache'), define: { 'import.meta.env.VITE_ADMIN_API_URL': JSON.stringify(apiUrl) }, server: { host: '127.0.0.1', port: 5176, strictPort: true, watch: { usePolling: true, interval: 250 }, hmr: false } })
await vite.listen()
const publicServer = spawn('node', ['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js', '--config', publicConfig, '--host', '127.0.0.1', '--port', '5178'], { detached: true, env: { ...process.env, CHOKIDAR_USEPOLLING: 'true', VITE_COMPETITION_API_URL: apiUrl }, stdio: ['ignore', 'pipe', 'pipe'] })
let publicLog = ''
publicServer.stdout.on('data', d => { publicLog += d }); publicServer.stderr.on('data', d => { publicLog += d })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', ignoreHTTPSErrors: true })
const unexpected = []
await context.route('**/*', route => {
  const url = new URL(route.request().url())
  if (url.protocol.startsWith('http') && !['127.0.0.1', 'localhost'].includes(url.hostname)) { unexpected.push(url.origin); return route.abort() }
  return route.continue()
})
const admin = await context.newPage(), user = await context.newPage()
context.setDefaultTimeout(10_000)
const errors = [], checks = [], resourceFailures = []
for (const p of [admin, user]) {
  p.on('pageerror', e => errors.push(e.message))
  p.on('response', response => { if (response.status() >= 400 && !response.url().includes('/api')) resourceFailures.push({ url: response.url(), status: response.status() }) })
}
const check = name => { checks.push(name); console.log('PASS ' + name) }
const noOverflow = async p => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
const refresh = async () => { await user.getByText('刷新赛事', { exact: true }).click(); await user.getByText('正在加载赛事…', { exact: true }).waitFor({ state: 'hidden' }) }
const card = () => admin.locator('.competition-admin-card').first()
const visibility = () => card().getByRole('switch', { name: /小程序展示/ })
const registration = () => card().getByRole('switch', { name: /赛事报名/ })
async function save() { await admin.getByRole('button', { name: '保存赛事', exact: true }).click(); await admin.locator('.competition-form').waitFor({ state: 'detached' }); await card().waitFor() }
try {
  const deadline = Date.now() + 30_000
  while (true) {
    if (publicServer.exitCode !== null) throw new Error('Public preview exited: ' + publicLog.slice(-3000))
    try { if ((await fetch(publicBase, { signal: AbortSignal.timeout(1000) })).ok) break } catch {}
    if (Date.now() > deadline) throw new Error('Public preview did not start: ' + publicLog.slice(-2000))
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  await admin.goto(adminBase, { waitUntil: 'networkidle' })
  await admin.getByLabel('管理员账号', { exact: true }).fill('admin'); await admin.getByLabel('登录密码', { exact: true }).fill(password)
  await admin.getByRole('button', { name: '登录管理后台' }).click(); await admin.locator('.workspace').waitFor()
  await admin.getByRole('button', { name: '赛事管理', exact: true }).click()
  await admin.getByRole('button', { name: '新建赛事', exact: true }).click()
  for (const [selector, value] of Object.entries({ '#competition-name': '联调测试·社区足球赛', '#competition-description': '真实服务联调\n第二行介绍', '#competition-venue': '上海社区球场', '#competition-rules': '循环赛，每队依次交手。', '#competition-start': '2026-11-20', '#competition-end': '2026-12-01', '#competition-requirements': '领队提交完整名单。' })) await admin.locator(selector).fill(value)
  await admin.locator('#competition-format').selectOption('round_robin'); await save()
  assert.equal(memory.records.size, 1)
  const id = [...memory.records.keys()][0]
  await user.goto(publicBase + '/#/pages/index/index?tab=tournament', { waitUntil: 'networkidle' })
  await user.getByText('暂无公开赛事', { exact: true }).waitFor()
  await user.goto(publicBase + '/#/pages/competition/detail?id=' + id, { waitUntil: 'networkidle' })
  await user.getByText('赛事不存在或暂未公开。', { exact: true }).waitFor()
  check('new admin competition is hidden from both public list and direct detail')

  await registration().click(); await admin.getByRole('alert').filter({ hasText: '开启报名前' }).waitFor()
  assert.equal(await registration().getAttribute('aria-checked'), 'false')
  await card().getByRole('button', { name: '编辑赛事' }).click()
  await admin.locator('#registration-start').fill('2026-11-01T08:00'); await admin.locator('#registration-end').fill('2026-11-15T08:00'); await admin.getByLabel('配置球队报名项目与名额').check(); await admin.locator('#registration-projects').fill('男子组'); await admin.locator('#registration-min-players').fill('1'); await admin.locator('#registration-max-players').fill('18'); await save()
  assert.equal(memory.records.get(id).registrationStartAt, '2026-11-01T00:00:00.000Z')
  await visibility().click(); await visibility().filter({ hasText: '已展示' }).waitFor()
  await user.goto(publicBase + '/#/pages/index/index?tab=tournament', { waitUntil: 'networkidle' })
  await user.locator('.public-competition-card').waitFor()
  assert.match(await user.locator('.public-competitions').innerText(), /报名未开放/)
  await user.locator('.public-competition-card').click(); await user.locator('.competition-intro').waitFor()
  assert.match(await user.locator('.competition-intro').innerText(), /联调测试·社区足球赛/)
  assert.match(await user.locator('.competition-detail').innerText(), /2026-11-01 08:00/)
  assert.match(await user.locator('.competition-detail').innerText(), /循环赛，每队依次交手/)
  check('publish exposes actual form fields and Beijing registration times without opening registration')

  await registration().click(); await registration().filter({ hasText: '已开启' }).waitFor(); await refresh()
  assert.match(await user.locator('.competition-detail').innerText(), /报名开放中/)
  await registration().click(); await registration().filter({ hasText: '已关闭' }).waitFor(); await refresh()
  assert.match(await user.locator('.competition-detail').innerText(), /报名未开放/)
  assert.equal(await visibility().getAttribute('aria-checked'), 'true')
  check('registration changes independently and detail refresh reflects real server state')

  await card().getByRole('button', { name: '编辑赛事' }).click()
  await admin.locator('#competition-name').fill('联调测试·更新后的赛事'); await save(); await refresh()
  await user.getByText('联调测试·更新后的赛事', { exact: true }).waitFor()
  await admin.getByRole('button', { name: '刷新列表' }).click(); await card().waitFor()
  memory.records.get(id).version++
  await visibility().click(); await admin.getByRole('alert').filter({ hasText: '其他页面更新' }).waitFor()
  assert.equal(memory.records.get(id).displayEnabled, true)
  await admin.getByRole('button', { name: '刷新列表' }).click(); await admin.getByRole('button', { name: '刷新列表' }).waitFor({ state: 'visible' })
  await admin.waitForFunction(() => !document.querySelector('.competition-actions button').disabled)
  check('edits reach the public detail and stale versions fail with a conflict')

  for (const width of [390, 320]) {
    await admin.setViewportSize({ width, height: 844 }); await user.setViewportSize({ width, height: 844 })
    await noOverflow(admin); await noOverflow(user)
    await admin.bringToFront()
    await admin.screenshot({ path: `${out}/admin-${width}.png`, animations: 'disabled', timeout: 10_000 })
    await user.bringToFront()
    await user.screenshot({ path: `${out}/detail-${width}.png`, fullPage: true, animations: 'disabled', timeout: 10_000 })
    await card().getByRole('button', { name: '编辑赛事' }).click(); await noOverflow(admin)
    await admin.getByRole('button', { name: '取消', exact: true }).click()
    await admin.getByRole('button', { name: '账号与访问', exact: true }).click()
    await admin.getByRole('button', { name: '退出登录', exact: true }).waitFor()
    await admin.getByRole('button', { name: '赛事管理', exact: true }).click(); await card().waitFor()
    await user.goto(publicBase + '/#/pages/index/index?tab=tournament', { waitUntil: 'networkidle' })
    await user.locator('.public-competition-card').waitFor(); await noOverflow(user)
    await user.locator('.public-competition-card').click(); await user.locator('.competition-intro').waitFor()
    check(`${width}px competition form, switches and public detail avoid page overflow`)
  }
  memory.failures.read = true
  // A cold entry with no saved snapshot exercises the current recovery contract.
  await user.evaluate(() => localStorage.clear())
  await user.goto(publicBase + '/?competitionCase=read-failure#/pages/competition/detail?id=' + id)
  await user.getByText('赛事服务暂不可用，请稍后重试。', { exact: true }).waitFor()
  assert.equal(await user.locator('.competition-intro').count(), 0)
  memory.failures.read = false; await refresh(); await user.locator('.competition-intro').waitFor()
  check('failed detail refresh clears old content and recovery reads the real service')

  await visibility().click(); await visibility().filter({ hasText: '已隐藏' }).waitFor(); await refresh()
  await user.getByText('赛事不存在或暂未公开。', { exact: true }).waitFor()
  assert.equal(await user.locator('.competition-intro').count(), 0)
  await user.goto(publicBase + '/#/pages/index/index?tab=tournament', { waitUntil: 'networkidle' })
  await user.getByText('暂无公开赛事', { exact: true }).waitFor()
  check('hiding removes published competition from list and direct detail on refresh')

  // Deliberately make IDs disagree with creation times and put a timestamp tie
  // across the 20-row boundary. These are isolated fixtures, never cloud writes.
  const seedTime = clock, seedLogin = await auth({ action: 'login', username: 'admin', password })
  const seedForm = { name: '', description: '隔离排序验收', format: 'round_robin', formatDescription: '单循环', startDate: '2026-11-20', endDate: '2026-12-01', venue: '模拟球场', registrationRequirements: '模拟完整名单', registrationStartAt: null, registrationEndAt: null }
  for (let n = 44; n >= 1; n--) {
    clock = seedTime + (n <= 24 ? 2000 : 1000)
    const result = await competitions({ action: 'competitions.create', token: seedLogin.token, requestId: n.toString(16).padStart(32, '0'), form: { ...seedForm, name: `排序验收·赛事${n}` } })
    assert.equal(result.ok, true)
  }
  const expected = [...Array.from({ length: 24 }, (_, i) => 24 - i), ...Array.from({ length: 20 }, (_, i) => 44 - i)].map(n => 'c_' + n.toString(16).padStart(32, '0')).concat(id)
  const cardIds = () => admin.locator('.competition-admin-card').evaluateAll(cards => cards.map(card => card.getAttribute('data-competition-id')))
  const waitForCount = count => admin.waitForFunction(count => document.querySelectorAll('.competition-admin-card').length === count && !document.querySelector('.competition-actions button').disabled, count)
  const more = count => admin.getByRole('button', { name: '加载更多赛事', exact: true }).click().then(() => waitForCount(count))
  await admin.getByRole('button', { name: '刷新列表', exact: true }).click(); await waitForCount(20)
  assert.deepEqual(await cardIds(), expected.slice(0, 20))
  await more(40); assert.deepEqual(await cardIds(), expected.slice(0, 40))
  clock = seedTime + 3000
  const concurrent = await competitions({ action: 'competitions.create', token: seedLogin.token, requestId: '0'.repeat(32), form: { ...seedForm, name: '排序验收·另一管理员新建' } })
  assert.equal(concurrent.ok, true)
  await more(45); assert.deepEqual(await cardIds(), expected)
  assert.equal(await admin.getByRole('button', { name: '加载更多赛事', exact: true }).count(), 0)
  check('创建时间倒序及同刻ID排序跨三页保持一致，翻页期间新增赛事不造成重复或漏项')
  await admin.getByRole('button', { name: '刷新列表', exact: true }).click(); await waitForCount(20)
  assert.equal((await cardIds())[0], concurrent.competition.id)

  clock = seedTime + 4000
  await admin.getByRole('button', { name: '新建赛事', exact: true }).click()
  for (const [selector, value] of Object.entries({ '#competition-name': '排序验收·页面新建最新赛事', '#competition-description': '排序验收模拟赛事', '#competition-venue': '模拟球场', '#competition-rules': '单循环', '#competition-start': '2026-11-20', '#competition-end': '2026-12-01', '#competition-requirements': '模拟完整名单' })) await admin.locator(selector).fill(value)
  await save(); await waitForCount(20)
  const newestId = (await cardIds())[0]
  assert.equal(await card().locator('h2').innerText(), '排序验收·页面新建最新赛事')
  assert.equal(memory.records.get(newestId).createdAt, clock)
  await more(40); await more(47)
  const oldCard = admin.locator(`[data-competition-id="${id}"]`)
  await oldCard.getByRole('button', { name: '编辑赛事', exact: true }).click()
  clock = seedTime + 5000
  await admin.locator('#competition-name').fill('排序验收·旧赛事编辑后仍在末尾'); await save(); await waitForCount(20)
  assert.equal((await cardIds())[0], newestId)
  await more(40); await more(47)
  assert.equal((await cardIds()).at(-1), id)
  assert.equal(memory.records.get(id).createdAt, seedTime)
  assert.equal(new Set(await cardIds()).size, 47)
  await refresh(); await user.getByText('暂无公开赛事', { exact: true }).waitFor()
  check('刷新及页面新建后最新赛事置顶，编辑旧赛事不改变位置，隐藏赛事继续不出现在客户端')
  await admin.setViewportSize({ width: 390, height: 844 }); await noOverflow(admin)
  await admin.bringToFront()
  await admin.screenshot({ path: `${out}/admin-newest-first-390.png`, animations: 'disabled', timeout: 10_000 })
  await auth({ action: 'logout', token: seedLogin.token })
  const lifecycleCard = admin.locator(`[data-competition-id="${newestId}"]`)
  await lifecycleCard.getByRole('switch', { name: /小程序展示/ }).click()
  await lifecycleCard.getByRole('switch', { name: /小程序展示/ }).filter({ hasText: '已展示' }).waitFor()
  await refresh()
  await user.locator('.public-competition-card').waitFor()
  references = [{ type: 'registrations', count: 2 }]
  await lifecycleCard.getByRole('button', { name: '归档或删除' }).click()
  const dialog = admin.getByRole('dialog')
  await dialog.getByText('球队报名（2）', { exact: true }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: '软删除', exact: true }).count(), 0)
  await dialog.getByRole('button', { name: '归档', exact: true }).click()
  await dialog.getByRole('button', { name: '确认归档', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(memory.records.get(newestId).archivedAt, clock)
  await refresh()
  await user.getByText('暂无公开赛事', { exact: true }).waitFor()
  await admin.locator('#list-competition-lifecycle').selectOption('archived')
  await admin.getByRole('button', { name: '查询', exact: true }).click()
  await lifecycleCard.getByRole('button', { name: '管理归档' }).click()
  await dialog.getByRole('button', { name: '恢复归档', exact: true }).click()
  await dialog.getByRole('button', { name: '确认恢复归档', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await refresh()
  await user.locator('.public-competition-card').waitFor()
  await admin.getByRole('button', { name: '清除', exact: true }).click()
  await lifecycleCard.waitFor()
  references = []
  await lifecycleCard.getByRole('button', { name: '归档或删除' }).click()
  await dialog.getByRole('button', { name: '软删除', exact: true }).click()
  await dialog.getByRole('button', { name: '确认软删除', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await admin.locator('#list-competition-lifecycle').selectOption('deleted')
  await admin.getByRole('button', { name: '查询', exact: true }).click()
  await lifecycleCard.getByText('已软删', { exact: true }).waitFor()
  assert.equal(memory.records.size, 47)
  assert.equal(memory.records.get(newestId).deletedAt, clock)
  check('赛事引用明细、归档与恢复、无引用软删和状态筛选')
  assert.deepEqual(errors, [])
  assert.deepEqual(unexpected, [])
  await writeFile(`${out}/report.json`, JSON.stringify({ checks, errors, unexpected, validation: 'Real Vue admin/H5 pages and HTTPS auth/competition handlers with isolated transactional memory stores; not cloud deployment evidence.', generatedAt: new Date().toISOString() }, null, 2))
  console.log(`Verified ${checks.length} competition browser flows.`)
} catch (e) {
  await admin.locator('#password').fill('', { timeout: 500 }).catch(() => {})
  await admin.screenshot({ path: `${out}/failure-admin.png`, fullPage: true }).catch(() => {})
  await user.screenshot({ path: `${out}/failure-public.png`, fullPage: true }).catch(() => {})
  await writeFile(`${out}/failure.txt`, JSON.stringify({ errors, resourceFailures, unexpected, publicLog }, null, 2) + '\nADMIN\n' + (await admin.locator('body').innerText()) + '\nPUBLIC\n' + (await user.locator('body').innerText()))
  throw e
} finally {
  await browser.close(); await vite.close()
  try { process.kill(-publicServer.pid, 'SIGTERM') } catch {}
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(certDir, { recursive: true, force: true })
}
