import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const rootDir = path.resolve(path.dirname(__filename), '..')

const children = [
  spawn(process.execPath, ['server/index.js'], {
    cwd: rootDir,
    stdio: 'inherit',
  }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], {
    cwd: rootDir,
    stdio: 'inherit',
  }),
]

let shuttingDown = false

function stopAll(exitCode = 0) {
  if (shuttingDown) {
    return
  }

  shuttingDown = true
  children.forEach((child) => {
    if (!child.killed) {
      child.kill()
    }
  })
  process.exit(exitCode)
}

children.forEach((child) => {
  child.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      stopAll(code)
    }
  })
})

process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))
