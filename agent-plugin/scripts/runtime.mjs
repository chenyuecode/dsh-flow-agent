// Build requirements from 丘山 1.4.0.
export const nodeRange = '^24.22.3 || >=26.13.1'
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export function supportsNode(version) {
  const parts = versionPattern.exec(version)
  if (!parts || parts[4]) return false
  const [, major, minor, patch] = parts.map(Number)
  return major === 24 && (minor > 22 || minor === 22 && patch >= 3)
    || major === 26 && (minor > 13 || minor === 13 && patch >= 1)
    || major > 26
}

export function checkNode() {
  if (!supportsNode(process.versions.node)) {
    throw new Error('当前 Node.js ' + process.versions.node + ' 不符合 DSH 0.3 的版本要求 ' + nodeRange + '。请使用新版 DSH 随附的 Node。')
  }
}
