import { spawn } from 'node:child_process'

/**
 * Starts a program that keeps running after FreeTube quits. Without an `error` listener, a missing program would be
 * an uncaught exception.
 * @param {string} command
 * @param {string[]} args
 * @returns {Promise<void>} resolves once it has started, rejects when it can't be
 */
export function spawnDetached(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' })
    child.once('spawn', resolve)
    child.on('error', reject)
    child.unref()
  })
}
