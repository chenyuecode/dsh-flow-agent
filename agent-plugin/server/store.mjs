import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { AgentError } from './model.mjs'

const FORMAT = 1
const LEASE_MS = 90_000
const HEARTBEAT_MS = 15_000

export function resolveDataDirectory(configured, env = process.env) {
  const path = configured ?? join(env.DSH_HOME?.trim() || join(homedir(), '.dsh'), 'plugin-data', 'scene-flow-agent')
  if (typeof path !== 'string' || path.includes('\0') || !isAbsolute(path)) {
    throw new AgentError('流程梳理智能体的数据目录需要使用绝对路径。', 503, 'INVALID_DATA_DIRECTORY')
  }
  return path
}

function openFailure() {
  return new AgentError('无法读取流程会话存档。请检查本机数据目录。', 503, 'SESSION_STORE_UNAVAILABLE')
}

function decodeState(body) {
  const state = JSON.parse(body)
  if (state?.format !== FORMAT || !state.sessions || typeof state.sessions !== 'object'
    || Array.isArray(state.sessions) || (state.currentId && !Object.hasOwn(state.sessions, state.currentId))) {
    throw openFailure()
  }
  return state
}

function runningProcess(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

export function failPendingTurn(turn, revision, finishedAt, code, message) {
  turn.status = 'error'
  turn.reply = message
  turn.errors = [message]
  turn.beforeRevision = revision
  turn.afterRevision = revision
  turn.model.finishedAt = finishedAt
  turn.model.durationMs = turn.model.startedAt === null ? null : Math.max(0, finishedAt - turn.model.startedAt)
  turn.model.errorCode = code
  delete turn.owner
}

export function isPending(turn) {
  return turn.status === 'running' || turn.status === 'queued'
}

export function touchSession(state, session, now = Date.now()) {
  session.updatedAt = Math.max(now, session.updatedAt + 1)
  if (session.rootId) {
    const root = state.sessions[session.rootId]
    root.updatedAt = Math.max(now, root.updatedAt + 1)
  }
}

export class SessionStore {
  #db
  #heartbeat
  #closed = false
  owner = randomUUID()

  constructor(directory) {
    this.ready = this.#open(directory)
    this.ready.catch(() => {})
  }

  async #open(directory) {
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const filename = join(directory, 'state.sqlite')
      try {
        const file = await open(filename, 'wx', 0o600)
        await file.close()
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      const { DatabaseSync } = await import('node:sqlite')
      this.#db = new DatabaseSync(filename)
      this.#db.exec(`
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS agent_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          body TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS host_leases (
          id TEXT PRIMARY KEY,
          pid INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        );
      `)
      if (!this.#db.prepare('SELECT id FROM agent_state WHERE id = 1').get()) {
        let body = JSON.stringify({ format: FORMAT, currentId: null, settings: null, sessions: {} })
        try {
          const previous = await readFile(join(directory, 'state.json'), 'utf8')
          decodeState(previous)
          body = previous
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
        }
        this.#db.prepare('INSERT OR IGNORE INTO agent_state (id, body) VALUES (1, ?)').run(body)
      }
      this.#db.prepare('DELETE FROM host_leases WHERE expires_at <= ?').run(Date.now())
      this.#renewLease()
      this.#heartbeat = setInterval(() => {
        try { this.#renewLease() } catch { /* A temporary busy store retries on the next tick. */ }
      }, HEARTBEAT_MS)
      this.#heartbeat.unref()
    } catch {
      this.#db?.close()
      this.#db = undefined
      throw openFailure()
    }
  }

  #renewLease() {
    this.#db.prepare(`
      INSERT INTO host_leases (id, pid, expires_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at
    `).run(this.owner, process.pid, Date.now() + LEASE_MS)
  }

  #recover(state, now) {
    let found = false
    const owners = new Map()
    const findOwner = this.#db.prepare('SELECT pid, expires_at FROM host_leases WHERE id = ?')
    for (const session of Object.values(state.sessions)) {
      for (const turn of session.turns) {
        if (!isPending(turn)) continue
        if (turn.owner && !owners.has(turn.owner)) {
          const lease = findOwner.get(turn.owner)
          owners.set(turn.owner, !!lease && lease.expires_at > now && runningProcess(lease.pid))
        }
        if (owners.get(turn.owner)) continue
        failPendingTurn(turn, session.revision, now, 'INTERRUPTED', '上次请求在完成前中断。可以重新发送这段内容。')
        touchSession(state, session, now)
        found = true
      }
    }
    return found
  }

  #transact(change) {
    if (this.#closed || !this.#db) throw openFailure()
    // Do not await within a transaction. Two Host instances can run in one process.
    let began = false
    try {
      this.#db.exec('BEGIN IMMEDIATE')
      began = true
      const { body } = this.#db.prepare('SELECT body FROM agent_state WHERE id = 1').get()
      const state = decodeState(body)
      const recovered = this.#recover(state, Date.now())
      const result = change(state)
      if (recovered || result?.changed !== false) {
        this.#db.prepare('UPDATE agent_state SET body = ? WHERE id = 1').run(JSON.stringify(state))
      }
      this.#db.exec('COMMIT')
      return result?.value
    } catch (error) {
      if (began) this.#db.exec('ROLLBACK')
      if (error instanceof AgentError) throw error
      throw new AgentError('无法读取或保存流程会话。请检查本机数据目录。', 503, 'SESSION_STORE_WRITE_FAILED')
    }
  }

  async read() {
    return this.update(state => ({ changed: false, value: state }))
  }

  async update(change) {
    await this.ready
    return this.#transact(change)
  }

  async close() {
    await this.ready.catch(() => {})
    if (this.#closed) return
    this.#closed = true
    clearInterval(this.#heartbeat)
    if (this.#db) {
      try {
        this.#db.prepare('DELETE FROM host_leases WHERE id = ?').run(this.owner)
      } finally {
        this.#db.close()
      }
    }
  }
}
