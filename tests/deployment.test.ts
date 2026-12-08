import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import { resolve } from 'node:path'
import { cloudEnvironment } from '../scripts/cloud-environment.mjs'
import { validateConfig, validateBuildTarget, parseArguments, selectModules, assertCredentials, localAssets, captureFiles,
  verifyRelease, validateWebDirectory, copyPayload, withLock, cloudError, deployRelease, verifyOnline, makeCloudConfig } from '../scripts/deployment.mjs'

const config = JSON.parse(readFileSync(resolve('config/deployment.json'), 'utf8'))
const options = (target = '', functions = '') => ({ target, functions })
const temporary = async (run: (directory: string) => Promise<void>) => {
  const directory = await fs.mkdtemp(resolve(os.tmpdir(), 'football-deployment-'))
  try { await run(directory) } finally { await fs.rm(directory, { recursive: true, force: true }) }
}
async function write(directory: string, path: string, bytes: string) {
  const { dirname } = await import('node:path')
  await fs.mkdir(dirname(resolve(directory, path)), { recursive: true })
  await fs.writeFile(resolve(directory, path), bytes)
}
const detail = (name: string) => ({ FunctionName: name, Namespace: config.envId, Type: 'Event', Status: 'Active',
  Runtime: 'Nodejs16.13', Timeout: name === 'teamManagement' ? 60 : 20, MemorySize: 256, Handler: 'index.main',
  Environment: { Variables: [{ Key: 'PRIVATE_VALUE', Value: 'never-print-this-secret' }] }, Triggers: [], VpcConfig: {} })

test('部署按函数→后台→H5排序，默认只选网页，可精确组合函数', () => {
  assert.deepEqual(selectModules(options(), config), ['admin', 'h5'])
  assert.deepEqual(selectModules(options('web', 'adminAuth,publicRead'), config), ['adminAuth', 'publicRead', 'admin', 'h5'])
  assert.deepEqual(selectModules(options('h5,adminAuth,admin,adminAuth'), config), ['adminAuth', 'admin', 'h5'])
  assert.deepEqual(selectModules(options('', 'teamManagement'), config), ['teamManagement'])
  assert.deepEqual(selectModules(options('all'), config), [...config.functions, 'admin', 'h5'])
})

test('部署拒绝未登记函数、空列表和错误参数，版本号不能注入路径或命令', () => {
  for (const target of ['functions', '../adminAuth', 'admin,,h5', 'unknown']) assert.throws(() => selectModules(options(target), config))
  assert.throws(() => selectModules(options('web', 'notRegistered'), config))
  for (const args of [['--version', '../release'], ['--version', 'x;exit'], ['--functions'], ['--release', 'old', 'web'], ['--verify', 'old', '--prepare'], ['--target', 'admin', '--target', 'h5'], ['--skip-checks']]) assert.throws(() => parseArguments(args))
  assert.equal(parseArguments(['web', '--prepare', '--version', '1.2.3']).prepare, true)
})

test('环境配置和凭据检查阻止错环境，CI不退回交互登录', () => {
  assert.throws(() => validateConfig({ ...config, envId: 'other-environment' }))
  assert.throws(() => validateConfig({ ...config, siteOrigin: 'http://example.test' }))
  assert.throws(() => assertCredentials({ TENCENTCLOUD_SECRETID: 'id' }))
  assert.throws(() => assertCredentials({ GITHUB_ACTIONS: 'true' }))
  assert.doesNotThrow(() => assertCredentials({}))
  assert.doesNotThrow(() => assertCredentials({ GITHUB_ACTIONS: 'true', TENCENTCLOUD_SECRETID: 'id', TENCENTCLOUD_SECRETKEY: 'key' }))
})

test('发布构建拒绝开发测试用localhost接口，正式域名与托管默认域名可分别配置', () => {
  const target = { ...cloudEnvironment, competitionApiUrl: cloudEnvironment.adminApiUrl }
  assert.doesNotThrow(() => validateBuildTarget(target))
  assert.throws(() => validateBuildTarget({ ...target, competitionApiUrl: 'http://127.0.0.1:5178/api' }), /隔离测试接口/)
  assert.throws(() => validateConfig({ ...config, hostingDomain: 'another-environment.tcloudbaseapp.com' }))
  assert.doesNotThrow(() => validateConfig({ ...config, siteOrigin: 'https://football.example.test' }))
})

test('后台入口必须使用/admin/资源，不接受外部或越界脚本', () => {
  assert.deepEqual(localAssets('<script src="/admin/assets/main.js"></script><link href="/admin/assets/main.css" rel="stylesheet">', 'admin'), ['assets/main.js', 'assets/main.css'])
  for (const source of ['/assets/main.js', 'https://external.test/main.js', '/admin/%2e%2e/secret.js']) assert.throws(() => localAssets(`<script src="${source}"></script>`, 'admin'))
})

test('H5发布包不能携带admin目录，入口引用的资源必须存在', async () => {
  await temporary(async directory => {
    await write(directory, 'index.html', '<script src="/assets/main.js"></script>')
    await assert.rejects(validateWebDirectory(directory, 'h5'), /不存在/)
    await write(directory, 'assets/main.js', 'console.log(1)')
    await write(directory, 'admin/index.html', 'do not overwrite')
    await assert.rejects(validateWebDirectory(directory, 'h5'), /保留的 admin/)
  })
})

test('发布包SHA-256检查阻止文件被改写、插入额外文件或部署到另一环境', async () => {
  await temporary(async directory => {
    await write(directory, 'web/h5/index.html', '<script src="/assets/main.js"></script>')
    await write(directory, 'web/h5/assets/main.js', 'console.log(1)')
    const manifest = { schemaVersion: 1, version: 'test', environment: { ...config, adminApiUrl: cloudEnvironment.adminApiUrl, publicFallbackApiUrl: cloudEnvironment.publicFallbackApiUrl }, modules: ['h5'], files: await captureFiles(directory, ['h5'], config) }
    await write(directory, 'manifest.json', JSON.stringify(manifest))
    await verifyRelease(directory, config)
    await write(directory, 'web/h5/assets/main.js', 'console.log(2)')
    await assert.rejects(verifyRelease(directory, config), /SHA-256/)
    await write(directory, 'web/h5/assets/main.js', 'console.log(1)')
    await write(directory, 'web/h5/extra.js', 'unexpected')
    await assert.rejects(verifyRelease(directory, config), /SHA-256/)
    await assert.rejects(verifyRelease(directory, { ...config, envId: 'other' }), /目标/)
  })
})

test('冻结源码排除本地凭据与依赖，不跟随符号链接读取其他目录', async () => {
  await temporary(async directory => {
    await write(directory, 'source/index.js', 'exports.main = () => {}')
    await write(directory, 'source/package.json', '{}')
    await write(directory, 'source/.env', 'SECRET=value')
    await write(directory, 'source/private.key', 'SECRET')
    await write(directory, 'source/node_modules/dependency/index.js', 'dependency')
    await copyPayload(resolve(directory, 'source'), resolve(directory, 'stage'))
    assert.deepEqual((await fs.readdir(resolve(directory, 'stage'))).sort(), ['index.js', 'package.json'])
    await fs.symlink(resolve(directory, 'stage/index.js'), resolve(directory, 'source/linked.js'))
    await assert.rejects(copyPayload(resolve(directory, 'source'), resolve(directory, 'other')), /符号链接/)
  })
})

test('本机发布锁阻止并行覆盖，失败时释放锁', async () => {
  await temporary(async directory => {
    await assert.rejects(withLock(async () => {
      await assert.rejects(withLock(async () => {}, directory), /另一个本机发布任务/)
      throw new Error('intentional test failure')
    }, directory), /intentional/)
    await withLock(async () => {}, directory)
  })
})

test('云端错误不泄漏原始响应、环境变量值或凭据', () => {
  const error = cloudError(JSON.stringify({ code: 'CAM_DENIED', message: 'never-print-this-secret', Environment: detail('adminAuth').Environment }), 2)
  assert.match(error.message, /CAM_DENIED/)
  assert.equal(error.message.includes('never-print-this-secret'), false)
  assert.equal(cloudError('secret plaintext', 1).message.includes('secret plaintext'), false)
})

test('代码更新配置不含环境变量、运行时、超时或触发器', async () => {
  await temporary(async directory => {
    await makeCloudConfig(directory, { environment: config, modules: ['adminAuth', 'admin'] })
    const staged = JSON.parse(await fs.readFile(resolve(directory, 'cloudbaserc.json'), 'utf8'))
    assert.deepEqual(staged.functions, [{ name: 'adminAuth', installDependency: true }])
    assert.equal(JSON.stringify(staged).includes('never-print-this-secret'), false)
  })
})

test('先读取全部资源再写入，函数完成并保留配置后才发布网页，不清理根目录', async () => {
  const calls: string[][] = [], records: any[] = []
  await deployRelease('/isolated-release', { modules: ['adminAuth', 'admin', 'h5'] }, config, {
    log() {}, record: async item => { records.push(item) },
    cloud: async args => {
      calls.push(args)
      if (args[0] === 'env') return { EnvId: config.envId }
      if (args[0] === 'hosting' && args[1] === 'detail') return { status: 'online', cdnDomain: new URL(config.siteOrigin).hostname }
      if (args[1] === 'detail') return detail(args[2])
      return { message: 'updated' }
    },
  })
  assert.deepEqual(calls.slice(0, 3).map(args => args.slice(0, 2)), [['env', 'detail'], ['hosting', 'detail'], ['fn', 'detail']])
  const uploads = calls.filter(args => args[1] !== 'detail')
  assert.deepEqual(uploads.map(args => args.slice(0, 2)), [['fn', 'code'], ['hosting', 'deploy'], ['hosting', 'deploy']])
  assert.ok(uploads[1].includes('admin'))
  assert.equal(uploads[2].includes('admin'), false)
  for (const args of uploads) assert.equal(args.includes('--prune') || args.includes('delete') || args.includes('config'), false)
  assert.equal(JSON.stringify(records).includes('never-print-this-secret'), false)
})

test('任一选定函数无权限时，在首个远程写入前停止', async () => {
  let writes = 0
  await assert.rejects(deployRelease('/isolated', { modules: ['adminAuth', 'teamManagement'] }, config, { log() {}, cloud: async args => {
    if (args[0] === 'env') return { EnvId: config.envId }
    if (args[1] === 'detail') {
      if (args[2] === 'teamManagement') throw new Error('no permission')
      return detail(args[2])
    }
    writes++; return {}
  } }), /no permission/)
  assert.equal(writes, 0)
})

test('函数更新失败或配置被并发修改，后续网页不会发布', async () => {
  for (const failure of ['upload', 'configuration']) {
    let reads = 0, webWrites = 0
    await assert.rejects(deployRelease('/isolated', { modules: ['adminAuth', 'admin'] }, config, { log() {}, cloud: async args => {
      if (args[0] === 'env') return { EnvId: config.envId }
      if (args[0] === 'hosting') {
        if (args[1] === 'detail') return { status: 'online', cdnDomain: new URL(config.siteOrigin).hostname }
        webWrites++; return {}
      }
      if (args[1] === 'detail') return { ...detail(args[2]), Timeout: ++reads > 1 && failure === 'configuration' ? 90 : 20 }
      if (failure === 'upload') throw new Error('upload failed')
      return {}
    } }))
    assert.equal(webWrites, 0)
  }
})

test('HTTPS回查验证文件哈希与主备CORS，拒绝CDN旧资源和错误跨域', async () => {
  await temporary(async directory => {
    await write(directory, 'web/h5/index.html', '<script src="/assets/main.js"></script>')
    await write(directory, 'web/h5/assets/main.js', 'const current = true')
    const manifest = { version: 'test', modules: ['h5'], files: await captureFiles(directory, ['h5'], config) }
    let oldFile = false, wrongCors = false
    const checks: any[] = []
    const fetcher = async (url: any, init: any) => {
      if (init?.method === 'POST') return new Response(JSON.stringify({ ok: true, settings: {} }), { headers: { 'access-control-allow-origin': wrongCors ? 'https://wrong.test' : config.siteOrigin } })
      const path = new URL(url).pathname
      return new Response(oldFile ? 'outdated' : await fs.readFile(resolve(directory, 'web/h5' + path)))
    }
    await verifyOnline(directory, manifest, config, { fetcher, record: async item => { checks.push(item) } })
    assert.equal(checks.filter(item => item.step === 'https').length, 2)
    assert.equal(checks.filter(item => item.step === 'api').length, 2)
    oldFile = true
    await assert.rejects(verifyOnline(directory, manifest, config, { fetcher }), /不一致/)
    oldFile = false; wrongCors = true
    await assert.rejects(verifyOnline(directory, manifest, config, { fetcher }), /跨域/)
  })
})
