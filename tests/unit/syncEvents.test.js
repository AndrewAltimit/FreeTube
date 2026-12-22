// Main broadcasts these codes and settings.js switches on them, neither side runs in a unit test (one needs Electron,
// the other is behind IS_ELECTRON). A code missing from constants.js is `undefined` on both sides and the other windows
// silently go stale, so check the source text.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { SyncEvents } from '../../src/constants.js'

const source = (path) => readFileSync(path, 'utf-8')
const eventNames = (text) => [...text.matchAll(/\bSyncEvents\.(\w+\.\w+)/g)].map(match => match[1])

/** Pairs of channel and event, such as `PLAYLISTS GENERAL.DELETE_ALL` */
const sent = [...source('src/main/index.js').matchAll(/IpcChannels\.SYNC_(\w+),\s*event,\s*\{ event: SyncEvents\.(\w+\.\w+)/g)]
  .map(([, channel, event]) => `${channel} ${event}`)

const handled = source('src/renderer/store/modules/settings.js')
  .split(/ftElectron\.handleSync(?=\w+\(\(event, data\))/)
  .slice(1)
  .flatMap(section => {
    const channel = section.match(/^\w+/)[0].replaceAll(/(?<=[a-z])(?=[A-Z])/g, '_').toUpperCase()
    return eventNames(section).map(event => `${channel} ${event}`)
  })

describe('SyncEvents', () => {
  it('has a code for every event main sends or the store handles', () => {
    const missing = [...sent, ...handled].filter(pair => {
      const [group, name] = pair.split(' ')[1].split('.')
      return SyncEvents[group]?.[name] === undefined
    })

    expect(missing).toEqual([])
  })

  it('handles every event main sends', () => {
    expect(sent.filter(pair => !handled.includes(pair))).toEqual([])
  })

  it('sends the events that remove playlists or their videos', () => {
    expect(sent).toEqual(expect.arrayContaining([
      'PLAYLISTS PLAYLISTS.DELETE_ALL_VIDEOS',
      'PLAYLISTS GENERAL.DELETE_MULTIPLE',
      'PLAYLISTS GENERAL.DELETE_ALL',
    ]))
  })

  it('has no code used twice within a group or shared with GENERAL', () => {
    for (const [group, events] of Object.entries(SyncEvents)) {
      const codes = Object.values(group === 'GENERAL' ? events : { ...SyncEvents.GENERAL, ...events })
      expect(new Set(codes).size, group).toBe(codes.length)
    }
  })
})
