import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, relative, dirname, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { cloudEnvironment, validateCloudEnvironment } from './cloud-environment.mjs'

export const root = fileURLToPath(new URL('../', import.meta.url))
const execute = promisify(execFile)
export const cliPath = resolve(root, 'node_modules/@cloudbase/cli/dist/standalone/cli.js')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const webModules = ['admin', 'h5']
const allFunctions = ['adminAuth', 'teamManagement', 'userProfile', 'publicRead', 'healthCheck']

export function validateConfig(config) {
  const origin = new URL(config.siteOrigin)
  const hosting = new URL('https://' + config.hostingDomain)
  if (config.envId !== cloudEnvironment.envId || config.region !== 'ap-shanghai'
    || origin.protocol !== 'https:' || origin.origin !== config.siteOrigin
    || hosting.host !== config.hostingDomain || !hosting.hostname.startsWith(config.envId + '-')
    || !Array.isArray(config.functions) || !config.functions.length
    || new Set(config.functions).size !== config.functions.length
    || config.functions.some(name => !allFunctions.includes(name))) throw new Error('部署配置无效或与客户环境不一致。')
  validateCloudEnvironment({})
  return config
}

export function validateBuildTarget(target) {
  if (target.envId !== cloudEnvironment.envId || target.adminApiUrl !== cloudEnvironment.adminApiUrl
    || target.competitionApiUrl !== cloudEnvironment.adminApiUrl || target.publicFallbackApiUrl !== cloudEnvironment.publicFallbackApiUrl) {
    throw new Error('部署构建必须使用已登记的客户主备 API，不能使用 localhost 等隔离测试接口；请检查 .env 文件及 VITE_* 环境变量。')
  }
}

export async function loadConfig() {
  return validateConfig(JSON.parse(await fs.readFile(resolve(root, 'config/deployment.json'), 'utf8')))
}

export function parseArguments(args) {
  const options = { target: '', functions: '', version: '', release: '', verify: '', prepare: false, dryRun: false, help: false }
  const values = { '--target': 'target', '--functions': 'functions', '--version': 'version', '--release': 'release', '--verify': 'verify' }
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]
    if (['--prepare', '--dry-run', '--help', '-h'].includes(argument)) {
      options[argument === '--prepare' ? 'prepare' : argument === '--dry-run' ? 'dryRun' : 'help'] = true
    } else if (values[argument]) {
      const value = args[++index]
      if (!value || value.startsWith('-') || options[values[argument]]) throw new Error(`参数 ${argument} 需要且只能提供一个值。`)
      options[values[argument]] = value
    } else if (!argument.startsWith('-') && !options.target) {
      options.target = argument
    } else throw new Error(`无法识别的参数：${argument}`)
  }
  if (options.version && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(options.version)) throw new Error('版本号只允许字母、数字、点、横线和下划线，最长 64 个字符。')
  if (options.release && options.verify || (options.release || options.verify) && (options.target || options.functions || options.version || options.prepare)) throw new Error('--release/--verify 使用已有发布包，不能与目标、版本号或 --prepare 混用。')
  return options
}

export function selectModules(options, config) {
  const names = value => {
    const list = value.split(',').map(name => name.trim())
    if (list.some(name => !name)) throw new Error('部署模块之间使用英文逗号分隔，不能留空。')
    return list
  }
  const requestedFunctions = options.functions ? names(options.functions) : []
  if (requestedFunctions.some(name => !config.functions.includes(name))) throw new Error('包含未登记的云函数；可选：' + config.functions.join(', '))
  const requested = names(options.target || (requestedFunctions.length ? 'functions' : 'web'))
  const selected = new Set(requestedFunctions)
  for (const name of requested) {
    if (name === 'web') webModules.forEach(value => selected.add(value))
    else if (name === 'all') [...config.functions, ...webModules].forEach(value => selected.add(value))
    else if (name === 'functions') {
      if (!requestedFunctions.length) throw new Error('请用 --functions 指定云函数，例如 --functions adminAuth。')
    } else if ([...webModules, ...config.functions].includes(name)) selected.add(name)
    else throw new Error(`未知部署模块：${name}`)
  }
  // API changes are deployed before clients that depend on them.
  return [...config.functions, ...webModules].filter(name => selected.has(name))
}

export function assertCredentials(environment) {
  const id = environment.TENCENTCLOUD_SECRETID, key = environment.TENCENTCLOUD_SECRETKEY
  if (Boolean(id) !== Boolean(key) || environment.TENCENTCLOUD_SESSIONTOKEN && !id) throw new Error('部署凭据不完整：SecretID 和 SecretKey 必须同时配置。')
  if (environment.GITHUB_ACTIONS === 'true' && (!id || !key)) throw new Error('GitHub 尚未配置 TENCENTCLOUD_SECRETID / TENCENTCLOUD_SECRETKEY。请在 production 环境的 Secrets 中添加。')
}

export async function filesIn(directory) {
  const stat = await fs.lstat(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('发布目录必须是真实目录，不能使用符号链接。')
  const files = []
  async function walk(current) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('发布包不允许符号链接：' + relative(directory, resolve(current, entry.name)))
      if (entry.isDirectory()) await walk(resolve(current, entry.name))
      else if (entry.isFile()) files.push(relative(directory, resolve(current, entry.name)).split(sep).join('/'))
      else throw new Error('发布包包含不支持的文件类型。')
    }
  }
  await walk(directory)
  return files.sort()
}

export function localAssets(html, module) {
  const prefix = module === 'admin' ? '/admin/' : '/'
  const found = new Set()
  for (const match of html.matchAll(/(?:src|href)=["']([^"']+)["']/g)) {
    const value = match[1]
    if (!/\.(?:m?js|css)(?:[?#]|$)/.test(value)) continue
    if (/^(?:[a-z]+:|\/\/)/i.test(value)) throw new Error('构建入口引用了外部脚本或样式，无法校验。')
    if (value.startsWith('/') && !value.startsWith(prefix)) throw new Error('后台资源 base 应为 /admin/，请使用托管构建命令。')
    const path = value.startsWith('/') ? value.slice(prefix.length) : value.replace(/^\.\//, '')
    const clean = decodeURIComponent(path.split(/[?#]/)[0])
    if (!clean || clean.split('/').some(part => part === '..' || part === '.') || clean.includes('\\')) throw new Error('构建入口包含无效资源路径。')
    found.add(clean)
  }
  if (!found.size) throw new Error('构建入口未发现脚本或样式，拒绝上传空页面。')
  return [...found]
}

export async function validateWebDirectory(directory, module) {
  const files = await filesIn(directory)
  if (module === 'h5' && files.some(path => path.split('/')[0].toLowerCase() === 'admin')) throw new Error('H5 发布包包含保留的 admin 目录，拒绝覆盖后台。')
  const assets = localAssets(await fs.readFile(resolve(directory, 'index.html'), 'utf8'), module)
  for (const asset of assets) if (!files.includes(asset)) throw new Error('构建入口资源不存在：' + asset)
  return files
}

export async function captureFiles(directory, modules, config) {
  const captured = []
  for (const name of modules) {
    const folder = webModules.includes(name) ? `web/${name}` : `cloudfunctions/${name}`
    const location = resolve(directory, folder)
    const paths = webModules.includes(name) ? await validateWebDirectory(location, name) : await filesIn(location)
    if (config.functions.includes(name) && (!paths.includes('index.js') || !paths.includes('package.json'))) throw new Error(`云函数 ${name} 缺少 index.js 或 package.json。`)
    for (const path of paths) {
      if (path.split('/').some(part => part.startsWith('.') || part === 'node_modules') || /\.(?:pem|key|log)$/i.test(path)) throw new Error('发布包包含隐藏文件、密钥或 node_modules，已停止。')
      const bytes = await fs.readFile(resolve(location, path))
      captured.push({ path: `${folder}/${path}`, size: bytes.length, sha256: hash(bytes) })
    }
  }
  return captured.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}

export async function verifyRelease(directory, config) {
  const manifest = JSON.parse(await fs.readFile(resolve(directory, 'manifest.json'), 'utf8'))
  if (manifest.schemaVersion !== 1 || manifest.environment?.envId !== config.envId || manifest.environment.region !== config.region
    || manifest.environment.siteOrigin !== config.siteOrigin || manifest.environment.hostingDomain !== config.hostingDomain || manifest.environment.adminApiUrl !== cloudEnvironment.adminApiUrl
    || manifest.environment.publicFallbackApiUrl !== cloudEnvironment.publicFallbackApiUrl
    || !Array.isArray(manifest.modules) || !manifest.modules.length || new Set(manifest.modules).size !== manifest.modules.length
    || manifest.modules.some(name => ![...config.functions, ...webModules].includes(name))) throw new Error('发布包目标或格式与当前配置不一致。')
  for (const folder of ['web', 'cloudfunctions']) {
    if (manifest.modules.some(name => folder === 'web' ? webModules.includes(name) : config.functions.includes(name))) {
      const stat = await fs.lstat(resolve(directory, folder))
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('发布包不能使用符号链接作为代码目录。')
    }
  }
  const actual = await captureFiles(directory, manifest.modules, config)
  if (JSON.stringify(actual) !== JSON.stringify(manifest.files)) throw new Error('发布包文件、大小或 SHA-256 已变化，请重新打包。')
  return manifest
}

export async function withLock(operation, projectRoot = root) {
  const directory = resolve(projectRoot, '.tools')
  await fs.mkdir(directory, { recursive: true })
  const lockPath = resolve(directory, 'deploy.lock')
  let lock
  try { lock = await fs.open(lockPath, 'wx', 0o600) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error('另一个本机发布任务正在执行，或上次任务被强制结束；确认没有发布任务后再删除 .tools/deploy.lock。')
  }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }))
    return await operation()
  } finally {
    await lock.close()
    await fs.unlink(lockPath)
  }
}

export async function gitState() {
  const [{ stdout: commit }, { stdout: branch }, { stdout: status }] = await Promise.all([
    execute('git', ['rev-parse', 'HEAD'], { cwd: root }),
    execute('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root }),
    execute('git', ['status', '--porcelain'], { cwd: root }),
  ])
  return { commit: commit.trim(), branch: branch.trim(), dirty: Boolean(status.trim()) }
}

export async function makeCloudConfig(directory, manifest) {
  const config = { version: '2.1', envId: manifest.environment.envId, region: manifest.environment.region, functionRoot: './cloudfunctions',
    functions: manifest.modules.filter(name => allFunctions.includes(name)).map(name => ({ name, installDependency: true })) }
  await fs.writeFile(resolve(directory, 'cloudbaserc.json'), JSON.stringify(config, null, 2) + '\n')
}

export function cloudError(stdout, exitCode) {
  let code = 'EXIT_' + exitCode
  try {
    const parsed = JSON.parse(stdout)
    const candidate = parsed.code || parsed.error?.code
    if (typeof candidate === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(candidate)) code = candidate
  } catch {}
  // Never echo raw CLI output: function detail/error responses can contain environment secrets.
  return new Error(`腾讯云命令失败（${code}）。请检查 deploy:login 登录状态、账号权限和网络；本次结果见 status.json，后续步骤已停止。`)
}

export async function runCloud(args, { directory, config, environment = process.env } = {}) {
  assertCredentials(environment)
  const command = [cliPath, ...args, '--env-id', config.envId, '--region', config.region, '--cwd', directory,
    '--config-file', resolve(directory, 'cloudbaserc.json'), '--json', '--yes']
  try {
    const { stdout } = await execute(process.execPath, command, { cwd: directory, env: { ...environment, CI: 'true', NO_COLOR: '1' }, timeout: 20 * 60_000, maxBuffer: 20 * 1024 * 1024 })
    let parsed
    try { parsed = JSON.parse(stdout) } catch { throw cloudError('', 'INVALID_JSON') }
    if (parsed.error || parsed.success === false) throw cloudError(stdout, 'REJECTED')
    return parsed.data
  } catch (error) {
    if (error.stdout !== undefined || error.code !== undefined) throw cloudError(error.stdout || '', error.code || 'FAILED')
    throw error
  }
}

function configurationOf(detail) {
  const fields = ['Runtime', 'Timeout', 'MemorySize', 'Handler', 'Environment', 'VpcConfig', 'Triggers', 'Role', 'Layers']
  const stable = value => Array.isArray(value) ? value.map(stable).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value
  return JSON.stringify(stable(Object.fromEntries(fields.map(key => [key, detail[key] ?? null]))))
}

export function checkFunction(detail, name, config) {
  if (!detail || detail.FunctionName !== name || detail.Namespace !== config.envId) throw new Error(`云函数 ${name} 回读的名称或环境不一致。`)
  if (!['Event', undefined].includes(detail.Type)) throw new Error(`云函数 ${name} 类型不是既有事件函数，已停止。`)
  if (detail.Status !== 'Active') throw new Error(`云函数 ${name} 当前状态 ${detail.Status || '未知'}，请等待恢复 Active 后重试。`)
}

export async function deployRelease(directory, manifest, config, { cloud = args => runCloud(args, { directory, config }), record = async () => {}, log = console.log, pause = ms => new Promise(done => setTimeout(done, ms)), verify = async () => {} } = {}) {
  // Read ALL selected resources before making the first remote change.
  log('核验客户环境和所选资源权限…')
  const environment = await cloud(['env', 'detail'])
  if (environment?.EnvId !== config.envId) throw new Error('腾讯云回读的环境与客户环境不一致。')
  const selectedFunctions = manifest.modules.filter(name => config.functions.includes(name))
  const selectedWeb = webModules.filter(name => manifest.modules.includes(name))
  if (selectedWeb.length) {
    const hosting = await cloud(['hosting', 'detail'])
    if (hosting?.status !== 'online' || hosting.cdnDomain !== config.hostingDomain) throw new Error('静态托管尚未在线或域名与 config/deployment.json 不符，已停止。')
  }
  const before = new Map()
  for (const name of selectedFunctions) {
    const detail = await cloud(['fn', 'detail', name])
    checkFunction(detail, name, config)
    before.set(name, configurationOf(detail))
  }
  await record({ step: 'preflight', status: 'passed' })
  for (const name of selectedFunctions) {
    log(`更新云函数 ${name}（仅代码）…`)
    await cloud(['fn', 'code', 'update', name, '--dir', resolve(directory, 'cloudfunctions', name)])
    await record({ step: name, status: 'uploaded' })
    let after
    for (let attempt = 0; attempt < 60; attempt++) {
      after = await cloud(['fn', 'detail', name])
      if (after?.Status === 'Active') break
      if (['UpdateFailed', 'CreateFailed', 'Failed'].includes(after?.Status)) throw new Error(`云函数 ${name} 更新失败，请查看云端日志。`)
      await pause(3000)
    }
    checkFunction(after, name, config)
    if (configurationOf(after) !== before.get(name)) throw new Error(`云函数 ${name} 运行配置发生变化，后续发布已停止，请核对云端配置。`)
    await record({ step: name, status: 'verified', configurationPreserved: true, runtime: after.Runtime, timeout: after.Timeout })
  }
  for (const name of selectedWeb) {
    log(`更新 ${name === 'admin' ? '后台 /admin/' : 'H5 /'}…`)
    const args = ['hosting', 'deploy', resolve(directory, 'web', name)]
    if (name === 'admin') args.push('admin')
    // No --prune / delete: H5 and admin share the same hosting bucket.
    args.push('--verify', '--entry', 'index.html', '--concurrency', '5')
    await cloud(args)
    await record({ step: name, status: 'uploaded' })
  }
  await verify()
  await record({ step: 'verification', status: 'passed' })
}

export async function readBytes(url, fetcher = fetch) {
  const result = await fetcher(url, { redirect: 'error', headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20_000) })
  if (!result.ok) throw new Error(`线上资源读取失败（HTTP ${result.status}）：${new URL(url).pathname}`)
  return Buffer.from(await result.arrayBuffer())
}

export async function verifyOnline(directory, manifest, config, { fetcher = fetch, record = async () => {} } = {}) {
  for (const name of webModules.filter(name => manifest.modules.includes(name))) {
    const folder = `web/${name}`
    const html = await fs.readFile(resolve(directory, folder, 'index.html'), 'utf8')
    const assets = ['index.html', ...localAssets(html, name)]
    for (const asset of assets) {
      const file = manifest.files.find(item => item.path === `${folder}/${asset}`)
      if (!file) throw new Error('入口引用未登记的发布文件。')
      const path = (name === 'admin' ? '/admin/' : '/') + asset.split('/').map(encodeURIComponent).join('/')
      const url = new URL(path, config.siteOrigin)
      url.searchParams.set('_release', manifest.version)
      const bytes = await readBytes(url, fetcher)
      if (bytes.length !== file.size || hash(bytes) !== file.sha256) throw new Error(`线上资源与发布包不一致：${path}。请核对 CDN 缓存后重试验证。`)
      await record({ step: 'https', path, status: 'passed' })
    }
  }
  for (const [label, endpoint] of [['primary', cloudEnvironment.adminApiUrl], ['fallback', cloudEnvironment.publicFallbackApiUrl]]) {
    if (!endpoint) continue
    const response = await fetcher(endpoint, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', origin: config.siteOrigin }, body: JSON.stringify({ action: 'settings.getPublic' }), signal: AbortSignal.timeout(20_000) })
    const payload = await response.json()
    if (!response.ok || payload?.ok !== true || response.headers.get('access-control-allow-origin') !== config.siteOrigin) throw new Error(`${label === 'primary' ? '主' : '备用'} API 或网站跨域检查未通过。`)
    await record({ step: 'api', endpoint: label, status: 'passed' })
  }
}

export async function writeJson(path, value) {
  await fs.mkdir(dirname(path), { recursive: true })
  const temporary = path + '.tmp'
  await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n')
  await fs.rename(temporary, path)
}

export async function copyPayload(from, to) {
  const stat = await fs.lstat(from)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('源码或构建产物目录不能使用符号链接。')
  // Do not package local credentials, workspace dependency links or editor files.
  const names = (await fs.readdir(from, { withFileTypes: true })).filter(entry => !entry.name.startsWith('.') && entry.name !== 'node_modules' && !/\.(?:pem|key|log)$/i.test(entry.name))
  await fs.mkdir(to, { recursive: true })
  for (const entry of names) {
    if (entry.isSymbolicLink()) throw new Error('源码或构建产物包含符号链接，无法冻结发布包。')
    const source = resolve(from, entry.name), destination = resolve(to, entry.name)
    if (entry.isDirectory()) await copyPayload(source, destination)
    else if (entry.isFile()) await fs.copyFile(source, destination)
    else throw new Error('源码或构建产物包含不支持的文件类型。')
  }
}

export function releaseLocation(version, git, now = new Date()) {
  const timestamp = now.toISOString().replace(/[-:.]/g, '')
  return resolve(root, '.tools/releases', `${version || timestamp}_${timestamp}_${git.commit.slice(0, 8)}`)
}
