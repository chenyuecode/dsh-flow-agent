// The release builder replaces this token with the archive and file digests.
const release = __FLOW_RELEASE_METADATA__
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')

const hash = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex')

function install() {
  if (process.platform !== 'win32') throw new Error('请在 Windows DSH 所在电脑上运行。')
  const app = path.resolve(process.argv[2])
  const executable = path.join(app, 'DeepSeek Harness.exe')
  const cli = path.join(app, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
  // Same executable and entry point as the bundled dsh.cmd, with literal argv
  // so Chinese paths, percent signs and ampersands survive installation.
  function dsh(args, capture = false, cwd = app) {
    const result = spawnSync(executable, ['--expose-internals', cli, 'plugin', '--profile', 'desktop', ...args], {
      cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NO_COLOR: '1' },
      stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8', windowsHide: true,
    })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`DSH 安装工具返回 ${result.status ?? result.signal}，请核对上方提示。`)
    return result.stdout
  }

  const source = path.join(__dirname, release.archive)
  if (!fs.existsSync(source) || hash(source) !== release.sha256) throw new Error('插件包缺失或校验失败，请完整解压 ZIP 后重试。')
  const roots = dsh(['root'], true).trim().split(/\r?\n/).map(line => line.trim())
  const modules = roots.findLast(line => path.isAbsolute(line) && path.basename(line).toLowerCase() === 'node_modules')
  if (!modules) throw new Error('无法定位 DSH 桌面配置。请打开一次 DSH，退出后再安装。')
  const cache = path.join(path.dirname(modules), 'local-packages', 'scene-flow-agent', release.sha256)
  fs.mkdirSync(cache, { recursive: true })
  const archive = path.join(cache, release.archive)
  if (!fs.existsSync(archive) || hash(archive) !== release.sha256) {
    const partial = path.join(cache, randomUUID() + '.tmp')
    try {
      fs.copyFileSync(source, partial, fs.constants.COPYFILE_EXCL)
      if (hash(partial) !== release.sha256) throw new Error('本地插件副本校验失败。')
      fs.renameSync(partial, archive)
    } finally {
      fs.rmSync(partial, { force: true })
    }
  }
  console.log(`正在安装流程梳理智能体 ${release.version}…`)
  dsh(['add', '--offline', '--ignore-scripts', archive], false, path.dirname(modules))
  const installed = path.join(modules, ...release.name.split('/'))
  for (const [filename, expected] of Object.entries(release.files)) {
    if (hash(path.join(installed, filename)) !== expected) throw new Error('安装文件校验失败：' + filename)
  }
  console.log(`安装完成。重新打开 DSH，在左侧选择「流程梳理智能体」。`)
}

try {
  install()
} catch (error) {
  console.error('安装未完成。' + error.message)
  process.exitCode = 1
}
