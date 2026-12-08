import fs from 'node:fs/promises'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cloudEnvironment, loadCloudEnvironment } from './cloud-environment.mjs'
import { root, loadConfig, validateBuildTarget, parseArguments, selectModules, assertCredentials, withLock, gitState, copyPayload,
  captureFiles, verifyRelease, makeCloudConfig, deployRelease, verifyOnline, readBytes, writeJson, releaseLocation } from './deployment.mjs'

function help() {
  console.log(`一键发布（不包含小程序）

  npm run deploy                              后台 + H5
  npm run deploy -- admin                     仅后台
  npm run deploy -- h5                        仅 H5
  npm run deploy -- adminAuth                 仅 adminAuth 云函数
  npm run deploy -- web --functions adminAuth 后台 + H5 + adminAuth
  npm run deploy -- all                       两个网页 + 全部已登记云函数

  --dry-run             只显示计划，不构建、不连接腾讯云
  --prepare             检查、构建并冻结发布包，不连接腾讯云
  --version <版本号>    给发布包命名，例如 1.0.2
  --release <目录>      使用已经冻结的发布包部署，不重新构建
  --verify <目录>       只核对已发布网页和主备 API，不上传

首次使用：npm ci，然后 npm run deploy:login。
说明：docs/一键部署使用说明.md`)
}

function npm(args) {
  const command = process.env.npm_execpath ? process.execPath : 'npm'
  const arguments_ = process.env.npm_execpath ? [process.env.npm_execpath, ...args] : args
  return new Promise((done, fail) => {
    const child = spawn(command, arguments_, { cwd: root, shell: false, stdio: 'inherit', env: { ...process.env, CHOKIDAR_USEPOLLING: 'true' } })
    child.on('error', fail)
    child.on('exit', (code, signal) => code === 0 ? done() : fail(new Error(`npm ${args.join(' ')} 未通过（${signal || code}），已停止。`)))
  })
}

async function prepare(modules, config, options) {
  console.log('检查代码和共享数据契约…')
  for (const command of ['test', 'typecheck', 'check:registration-contract', 'check:recovery-contract']) await npm(['run', command])
  if (modules.includes('admin')) await npm(['run', 'typecheck:admin'])
  if (modules.includes('admin')) await npm(['run', 'build:admin', '--', '--base=/admin/', '--outDir', '../dist/admin-hosted'])
  if (modules.includes('h5')) await npm(['run', 'build:h5'])
  const git = await gitState()
  const directory = releaseLocation(options.version, git)
  await fs.mkdir(directory, { recursive: true })
  for (const name of modules) {
    const web = ['admin', 'h5'].includes(name)
    const source = web ? resolve(root, name === 'admin' ? 'dist/admin-hosted' : 'dist/build/h5') : resolve(root, 'cloudfunctions', name)
    await copyPayload(source, resolve(directory, web ? `web/${name}` : `cloudfunctions/${name}`))
  }
  const manifest = {
    schemaVersion: 1, version: options.version || new Date().toISOString().replace(/[-:.]/g, ''), createdAt: new Date().toISOString(), git,
    environment: { ...config, functions: undefined, adminApiUrl: cloudEnvironment.adminApiUrl, publicFallbackApiUrl: cloudEnvironment.publicFallbackApiUrl },
    modules, files: await captureFiles(directory, modules, config),
  }
  await writeJson(resolve(directory, 'manifest.json'), manifest)
  await makeCloudConfig(directory, manifest)
  await writeJson(resolve(directory, 'status.json'), { status: 'prepared', attempts: [] })
  await verifyRelease(directory, config)
  console.log(`发布包已冻结：${directory}\n模块：${modules.join(', ')}\n代码：${git.commit.slice(0, 8)}${git.dirty ? '（包含本机尚未提交的修改）' : ''}`)
  return { directory, manifest }
}

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex') }

async function publish(directory, manifest, config) {
  assertCredentials(process.env)
  await makeCloudConfig(directory, manifest)
  const statusPath = resolve(directory, 'status.json')
  let status
  try { status = JSON.parse(await fs.readFile(statusPath, 'utf8')) } catch { status = { attempts: [] } }
  const attempt = { startedAt: new Date().toISOString(), status: 'running', steps: [] }
  status.attempts = [...(status.attempts || []), attempt]
  status.status = 'running'
  const record = async step => { attempt.steps.push({ at: new Date().toISOString(), ...step }); await writeJson(statusPath, status) }
  await writeJson(statusPath, status)
  try {
    const untouched = []
    // A single-site release must leave the other site's entry byte-for-byte unchanged.
    for (const [name, path] of [['admin', '/admin/'], ['h5', '/']]) {
      if (manifest.modules.some(module => ['admin', 'h5'].includes(module)) && !manifest.modules.includes(name)) {
        untouched.push({ path, hash: digest(await readBytes(new URL(path, config.siteOrigin))) })
      }
    }
    await deployRelease(directory, manifest, config, { record, verify: async () => {
      await verifyOnline(directory, manifest, config, { record })
      for (const entry of untouched) {
        if (digest(await readBytes(new URL(entry.path, config.siteOrigin))) !== entry.hash) throw new Error('另一站点入口在发布期间发生变化，请核对并发发布。')
        await record({ step: 'unchanged', path: entry.path, status: 'passed' })
      }
    } })
    status.status = attempt.status = 'deployed'
    console.log('部署与基础回查通过。云函数状态检查不代替各功能的业务验收。')
  } catch (error) {
    status.status = attempt.status = 'failed'
    attempt.error = error.message
    console.error('发布未完成；之前已成功的步骤可能已生效，具体见 status.json。')
    throw error
  } finally {
    attempt.finishedAt = new Date().toISOString()
    await writeJson(statusPath, status)
    console.log(`发布记录：${statusPath}`)
  }
}

async function main() {
  const options = parseArguments(process.argv.slice(2))
  if (options.help) { help(); return }
  if (Number(process.versions.node.split('.')[0]) !== 22) throw new Error('请使用 .nvmrc 指定的 Node.js 22：nvm use，然后 npm ci。')
  const config = await loadConfig()
  // These existing build guards reject accidentally overridden customer API targets.
  for (const mode of ['production', 'admin']) validateBuildTarget(loadCloudEnvironment(mode))
  const modules = options.release || options.verify ? null : selectModules(options, config)
  console.log(`客户环境：${config.envId}\n地域：${config.region}\n网页：${config.siteOrigin}`)
  if (options.dryRun) {
    if (modules) console.log('执行顺序：代码检查 → 冻结发布包 → ' + modules.join(' → ') + ' → HTTPS/API 回查')
    else console.log('发布包：' + (options.release || options.verify))
    console.log('仅显示计划，没有构建、登录或上传。')
    return
  }
  await withLock(async () => {
    let directory, manifest
    if (options.release || options.verify) {
      directory = resolve(root, options.release || options.verify)
      manifest = await verifyRelease(directory, config)
    } else {
      if (!options.prepare) assertCredentials(process.env)
      const prepared = await prepare(modules, config, options)
      directory = prepared.directory; manifest = prepared.manifest
    }
    if (process.env.GITHUB_OUTPUT) await fs.appendFile(process.env.GITHUB_OUTPUT, `release_directory=${directory}\n`)
    if (options.prepare) {
      console.log('本轮只完成本地打包，没有连接腾讯云。')
    } else if (options.verify) {
      const checks = []
      await verifyOnline(directory, manifest, config, { record: async step => { checks.push(step) } })
      await writeJson(resolve(directory, 'https-verification.json'), { verifiedAt: new Date().toISOString(), checks })
      console.log('网页资源与主备 API 回查通过；本命令未上传代码。')
    } else await publish(directory, manifest, config)
  })
}

main().catch(error => { console.error('一键部署：' + error.message); process.exitCode = 1 })
