/* DSH resolves the web client by package ID. Build its ESM sources into one factory. */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { styles } from '../client/style.mjs'
import { checkNode, nodeRange } from './runtime.mjs'

checkNode()

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

/** Modules inlined into the bundle, in dependency order. */
if (PACKAGE.engines.node !== nodeRange) throw new Error('请核对包清单和构建脚本中的 Node 版本范围。')
const MODULES = [
  { id: 'diagram-limits', path: 'shared/diagram-limits.mjs' },
  { id: 'metrics', path: 'client/diagram/vendor/metrics.mjs' },
  { id: 'layout', path: 'client/diagram/vendor/layout.mjs' },
  { id: 'svg', path: 'client/diagram/vendor/svg.mjs' },
  { id: 'router', path: 'client/diagram/router.mjs' },
  { id: 'flow-layout-limits', path: 'shared/flow-layout-limits.mjs' },
  { id: 'flow', path: 'client/diagram/flow.mjs' },
  { id: 'markmap-layout', path: 'client/diagram/vendor/markmap-layout.mjs' },
  { id: 'mind-tree', path: 'shared/mind-tree.mjs' },
  { id: 'mind-map', path: 'client/diagram/mind-map.mjs' },
  { id: 'render', path: 'client/diagram/render.mjs' },
  { id: 'drawio', path: 'client/drawio.mjs' },
  { id: 'diagram-export', path: 'client/diagram-export.mjs' },
  { id: 'node-controls', path: 'client/node-controls.mjs' },
  { id: 'api', path: 'client/api.mjs' },
  { id: 'audio', path: 'client/audio.mjs' },
  { id: 'display', path: 'client/display.mjs' },
  { id: 'magnetic', path: 'client/magnetic.mjs' },
  { id: 'graph-canvas', path: 'client/graph-canvas.mjs' },
  { id: 'mind-map-canvas', path: 'client/mind-map-canvas.mjs' },
  { id: 'session-history', path: 'client/session-history.mjs' },
  { id: 'change-history', path: 'client/change-history.mjs' },
  { id: 'diagram-editor', path: 'client/diagram-editor.mjs' },
  { id: 'inline-label', path: 'client/inline-label.mjs' },
  { id: 'ui', path: 'client/ui.mjs' },
]

const PLUGIN_ID = PACKAGE.name
const OUTPUT = 'client.js'

/** Map a relative import specifier to the id of the module that provides it. */
function moduleIdForSpecifier(fromFile, specifier) {
  const target = relative(ROOT, join(ROOT, dirname(fromFile), specifier)).replace(/\\/g, '/')
  const match = MODULES.find((module) => module.path === target)
  if (!match) throw new Error(`${fromFile}: cannot inline import "${specifier}" (resolved to ${target}); add it to MODULES`)
  return match.id
}

/**
 * Rewrite one ESM source into a factory-local IIFE body plus its export names.
 * @param {{ id: string, path: string }} module
 * @returns {{ id: string, body: string, exports: string[] }}
 */
function inlineModule(module) {
  const source = readFileSync(join(ROOT, module.path), 'utf8')
  const exports = []
  const lines = source.split('\n')

  const rewritten = lines.map((line, index) => {
    const where = `${module.path}:${index + 1}`

    let match = line.match(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)'\s*;?\s*$/)
    if (match) {
      const names = match[1].split(',').map((name) => name.trim()).filter(Boolean)
      const id = moduleIdForSpecifier(module.path, match[2])
      return `    const { ${names.join(', ')} } = __modules['${id}']`
    }

    if (line === "import packageInfo from '../package.json' with { type: 'json' }") {
      return `const packageInfo = ${JSON.stringify({ version: PACKAGE.version })}`
    }

    match = line.match(/^import\s+(\w+)\s+from\s*'([^']+)'\s*;?\s*$/)
    if (match) throw new Error(`${where}: default imports are not supported (${line.trim()})`)

    match = line.match(/^export\s+(?:async\s+)?function\s+(\w+)/)
    if (match) {
      exports.push(match[1])
      return line.replace(/^export\s+/, '')
    }

    match = line.match(/^export\s+(const|let|var|class)\s+(\w+)/)
    if (match) {
      exports.push(match[2])
      return line.replace(/^export\s+/, '')
    }

    match = line.match(/^export\s*\{([^}]*)\}\s*;?\s*$/)
    if (match) {
      for (const name of match[1].split(',').map((entry) => entry.trim()).filter(Boolean)) {
        exports.push(name)
      }
      return ''
    }

    if (/^export\s/.test(line)) throw new Error(`${where}: unsupported export form (${line.trim()})`)
    if (/^import\s/.test(line)) throw new Error(`${where}: unsupported import form (${line.trim()})`)
    return line
  })

  return { id: module.id, body: rewritten.join('\n'), exports }
}

/** Emit the bundle text. */
function build() {
  const inlined = MODULES.map(inlineModule)
  const sections = inlined.map((module) => {
    return [
      `    // ---- ${MODULES.find((entry) => entry.id === module.id).path} ----`,
      `    __modules['${module.id}'] = (function () {`,
      module.body,
      '',
      `      return { ${module.exports.join(', ')} }`,
      '    })()',
    ].join('\n')
  })

  const license = readFileSync(join(ROOT, 'client/diagram/vendor/LICENSE'), 'utf8').trimEnd()
  const banner = `/**
 * Generated by scripts/build-client.mjs. Edit the source modules and rebuild.
 * The vendored FlowChart code carries the following notice.
 *
${license.split('\n').map((line) => ` * ${line}`.trimEnd()).join('\n')}
 */`

  const wrapper = `${banner}

window.__ModuleLoader__.load({
  id: '${PLUGIN_ID}',
  meta: () => ({ stylesheets: { 'client/style.css': { text: () => ${JSON.stringify(styles)} } } }),
  factory(require) {
    const React = require('react')
    const __modules = {}

${sections.join('\n\n')}

    return __modules['ui'].createUi(React)
  },
})
`

  // Trailing newline hygiene keeps the freshness check byte-stable.
  return wrapper.replace(/\n+$/, '\n')
}

const check = process.argv.includes('--check')
const text = build()
const target = join(ROOT, OUTPUT)
new Script(text, { filename: OUTPUT })

if (check) {
  let current = ''
  try {
    current = readFileSync(target, 'utf8')
  } catch {
    current = ''
  }
  if (current !== text) {
    console.error(`${OUTPUT} is stale: run "node scripts/build-client.mjs" to regenerate it`)
    process.exit(1)
  }
  console.log(`${OUTPUT} is up to date (${text.length} bytes)`)
} else {
  writeFileSync(target, text)
  console.log(`wrote ${OUTPUT} (${text.length} bytes) from ${MODULES.map((module) => module.path).join(', ')}`)
}
