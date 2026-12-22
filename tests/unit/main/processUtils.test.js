// @vitest-environment node
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createQuitCleanup } from '../../../src/main/quitCleanup.js'
import { saveAndHash } from '../../../src/main/saveAndHash.js'
import { spawnDetached } from '../../../src/main/spawnDetached.js'

describe('spawnDetached', () => {
  it('resolves once the program has started', async () => {
    await expect(spawnDetached(process.execPath, ['--version'])).resolves.toBeUndefined()
  })

  it('rejects when the program is missing', async () => {
    await expect(spawnDetached('freetube-test-no-such-program', [])).rejects.toThrow('ENOENT')
  })
})

describe('saveAndHash', () => {
  let directory

  beforeEach(async () => { directory = await mkdtemp(path.join(tmpdir(), 'freetube-test-')) })
  afterEach(() => rm(directory, { recursive: true, force: true }))

  const chunks = [new Uint8Array(100_000).fill(1), new Uint8Array(100_000).fill(2)]

  const streamOf = (chunks, { close = true } = {}) => new ReadableStream({
    start(controller) {
      chunks.forEach(chunk => controller.enqueue(chunk))
      if (close) { controller.close() }
    }
  })

  it('writes the file, reports progress and returns its hash', async () => {
    const filePath = path.join(directory, 'file')
    const onProgress = vi.fn()

    const hash = await saveAndHash(streamOf(chunks), filePath, 200_000, onProgress)

    const expected = Buffer.concat(chunks)
    expect((await readFile(filePath)).equals(expected)).toBe(true)
    expect(hash).toBe(createHash('sha256').update(expected).digest('hex'))
    expect(onProgress.mock.calls).toEqual([[0.5], [1]])
  })

  // Regression: a write error had no listener, and waiting for 'drain' after one never ended
  it('rejects when the file cannot be written', async () => {
    await expect(saveAndHash(streamOf(chunks), path.join(directory, 'missing', 'file'), 0, () => {}))
      .rejects.toThrow('ENOENT')
  })

  it('rejects when aborted while the download is stalled', async () => {
    const abortController = new AbortController()
    const saving = saveAndHash(
      streamOf(chunks, { close: false }), path.join(directory, 'file'), 200_000,
      (fraction) => { if (fraction === 1) { abortController.abort() } },
      abortController.signal
    )

    await expect(saving).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('createQuitCleanup', () => {
  /** Behaves like Electron's: quitting emits will-quit, and goes ahead unless that is prevented */
  function setup(cleanUp) {
    let exited = false
    const quit = vi.fn(() => {
      let prevented = false
      quitCleanup.handleWillQuit({ preventDefault: () => { prevented = true } })
      exited = !prevented
    })
    const quitCleanup = createQuitCleanup(cleanUp, quit)
    return { quit, quitCleanup, hasExited: () => exited }
  }

  it('holds up quitting until the cleanup is done, then quits', async () => {
    const cleanUp = vi.fn(async () => {})
    const { quit, hasExited } = setup(cleanUp)

    quit()
    expect(hasExited()).toBe(false)

    await vi.waitFor(() => expect(hasExited()).toBe(true))
    expect(cleanUp).toHaveBeenCalledTimes(1)
    expect(quit).toHaveBeenCalledTimes(2)
  })

  it('cleans up once when the windows were already closed', async () => {
    const cleanUp = vi.fn(async () => {})
    const { quit, quitCleanup, hasExited } = setup(cleanUp)

    await Promise.all([quitCleanup.run(), quitCleanup.run()])
    quit()

    expect(hasExited()).toBe(true)
    expect(cleanUp).toHaveBeenCalledTimes(1)
  })

  it('still quits when the cleanup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { quit, hasExited } = setup(() => { throw new Error('nope') })

    quit()

    await vi.waitFor(() => expect(hasExited()).toBe(true))
  })

  it('cleans up again after a reset, even one during the previous cleanup', async () => {
    const cleanUp = vi.fn(async () => {})
    const { quit, quitCleanup, hasExited } = setup(cleanUp)

    const running = quitCleanup.run()
    quitCleanup.reset()
    await running
    quit()
    expect(hasExited()).toBe(false)

    await vi.waitFor(() => expect(hasExited()).toBe(true))
    expect(cleanUp).toHaveBeenCalledTimes(2)
  })
})
