import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { settings } from '../../../src/datastores/handlers/base.js'
import { handleOpenInExternalPlayer } from '../../../src/main/externalPlayer.js'
import { IpcChannels } from '../../../src/constants.js'

vi.mock('node:child_process', () => ({ spawn: vi.fn(), default: {} }))
vi.mock('node:fs/promises', () => ({ readFile: vi.fn(), default: {} }))

const PLAYER_MAP = [{
  value: 'player',
  cmdArguments: { defaultExecutable: 'player', videoUrl: '', playlistUrl: '', playlistIndex: null },
}]

const VIDEO_ID = 'aaaaaaaaaaa'

let child
let reply

const open = (payload) => handleOpenInExternalPlayer({
  senderFrame: { url: 'app://bundle/index.html' },
  sender: { isFocused: () => true },
  reply,
}, payload)

beforeEach(async () => {
  reply = vi.fn()
  child = Object.assign(new EventEmitter(), { unref: vi.fn() })
  readFile.mockResolvedValue(JSON.stringify(PLAYER_MAP))
  spawn.mockReturnValue(child)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await settings.upsert('externalPlayer', 'player')
})

describe('handleOpenInExternalPlayer', () => {
  it('reports success only once the player has started', async () => {
    const opened = open({ videoId: VIDEO_ID })
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled())
    expect(reply).not.toHaveBeenCalled()

    child.emit('spawn')
    await opened

    expect(reply.mock.calls).toEqual([[IpcChannels.OPEN_IN_EXTERNAL_PLAYER_RESULT, 'player', [], false]])
  })

  // Regression: nothing listened for the error, so Electron showed its uncaught exception dialog
  it('reports a player that cannot be started as an error', async () => {
    const opened = open({ videoId: VIDEO_ID })
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled())

    child.emit('error', new Error('spawn player ENOENT'))
    await opened

    expect(reply.mock.calls).toEqual([[IpcChannels.OPEN_IN_EXTERNAL_PLAYER_ERROR, 'player']])
  })

  it('opens the playlist when an index comes without a usable video ID', async () => {
    const opened = open({ playlistId: 'PL123', playlistIndex: 2 })
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled())
    child.emit('spawn')
    await opened

    expect(spawn.mock.calls[0][1]).toEqual(['https://youtube.com/playlist?list=PL123'])
  })
})
