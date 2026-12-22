import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { mountComponent } from './helpers/mount.js'
import { MAIN_PROFILE_ID } from '../../../../src/constants.js'
import { readFileWithPicker } from '../../../../src/renderer/helpers/utils'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createRouterMock())
vi.mock('../../../../src/renderer/helpers/utils', async (importOriginal) => ({
  ...await importOriginal(),
  readFileWithPicker: vi.fn(),
  showToast: vi.fn(),
}))
vi.mock('../../../../src/renderer/store/modules/settings', () => ({
  defaultUpdaterId: (id) => id,
  NON_TRANSFERABLE_SETTINGS: [],
}))
vi.mock('vue-router', async (importOriginal) => ({ ...await importOriginal(), useRouter: () => ({}) }))

const store = vi.hoisted(() => ({ getters: {}, dispatch: null, commit: null }))
vi.mock('../../../../src/renderer/store/index', () => ({ default: store }))

const { default: DataSettings } = await import('../../../../src/renderer/components/DataSettings/DataSettings.vue')

const profile = (_id, name, channelIds = []) => ({
  _id,
  name,
  bgColor: '#000000',
  textColor: '#FFFFFF',
  subscriptions: channelIds.map((id) => ({ id, name: id, thumbnail: null })),
})

const historyEntry = (overrides = {}) => ({
  _id: 'db-id',
  videoId: 'vid',
  title: 'Local title',
  author: 'Author',
  authorId: 'UCa',
  published: 5,
  description: '',
  lengthSeconds: 300,
  watchProgress: 120,
  timeWatched: 1000,
  isLive: false,
  type: 'video',
  lastViewedPlaylistId: 'playlist',
  ...overrides,
})

const youtubeEntry = (time, videoId = 'vid') => ({
  header: 'YouTube',
  title: `Watched ${videoId}`,
  titleUrl: `https://www.youtube.com/watch?v=${videoId}`,
  subtitles: [{ name: 'Author', url: 'https://www.youtube.com/channel/UCa' }],
  time: new Date(time).toISOString(),
  products: ['YouTube'],
})

const toDb = (...entries) => entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n'

/**
 * Presses an import button with the picker returning the given file
 * @param {string} label
 * @param {string} filename
 * @param {string} content
 */
async function importFile(label, filename, content) {
  const errorHandler = vi.fn()
  readFileWithPicker.mockResolvedValue({ filename, content })
  const wrapper = mountComponent(DataSettings, {
    shallow: true,
    global: { renderStubDefaultSlot: true, config: { errorHandler } },
  })

  wrapper.findAllComponents({ name: 'FtButton' })
    .find((button) => button.props('label') === `Settings.Data Settings.${label}`)
    .vm.$emit('click')
  await flushPromises()

  return { errorHandler }
}

function dispatched(action) {
  return store.dispatch.mock.calls.filter(([name]) => name === action).map(([, payload]) => payload)
}

beforeEach(() => {
  store.dispatch = vi.fn()
  store.commit = vi.fn()
  store.getters = {
    getProfileList: [profile(MAIN_PROFILE_ID, 'All Channels')],
    getHistoryCacheById: {},
    getHistoryCacheSorted: [],
  }
})

describe('DataSettings watch history import', () => {
  async function importHistory(filename, content) {
    await importFile('Import History', filename, content)
    return dispatched('overwriteHistory')[0]
  }

  it('keeps a local entry that is newer than the FreeTube export', async () => {
    const local = historyEntry()
    store.getters.getHistoryCacheById = { vid: local }

    const result = await importHistory('a.db', toDb(historyEntry({ timeWatched: 500, watchProgress: 1 })))

    expect(result.get('vid')).toEqual(local)
  })

  it('takes a newer entry from the FreeTube export, whatever the order in the file', async () => {
    store.getters.getHistoryCacheById = { vid: historyEntry() }
    const newest = historyEntry({ timeWatched: 3000, watchProgress: 200 })

    const result = await importHistory('a.db', toDb(newest, historyEntry({ timeWatched: 2000 })))

    expect(result.get('vid')).toEqual(newest)
  })

  it('keeps a local entry that is newer than the YouTube export', async () => {
    const local = historyEntry()
    store.getters.getHistoryCacheById = { vid: local }

    const result = await importHistory('a.json', JSON.stringify([youtubeEntry(500), youtubeEntry(500, 'other')]))

    expect(result.get('vid')).toEqual(local)
    expect(result.get('other')).toMatchObject({ timeWatched: 500, lengthSeconds: null, watchProgress: 1 })
  })

  it.each([
    ['FreeTube', 'a.db', toDb(historyEntry({ timeWatched: 500 }))],
    ['YouTube', 'a.json', JSON.stringify([youtubeEntry(500)])],
  ])('completes a local entry without a watched time from a %s export', async (_, filename, content) => {
    // Older versions could leave these behind when a video was removed from the history while it was playing
    store.getters.getHistoryCacheById = { vid: { videoId: 'vid', watchProgress: 60 } }

    const result = await importHistory(filename, content)

    expect(result.get('vid')).toMatchObject({ timeWatched: 500, author: 'Author' })
  })

  it('only moves the watched time forward for a newer YouTube entry', async () => {
    store.getters.getHistoryCacheById = { vid: historyEntry() }

    const result = await importHistory('a.json', JSON.stringify([youtubeEntry(3000), youtubeEntry(2000)]))

    expect(result.get('vid')).toEqual(historyEntry({ timeWatched: 3000 }))
  })
})

describe('DataSettings FreeTube subscriptions import', () => {
  async function importProfile(imported) {
    await importFile('Import Subscriptions', 'a.db', toDb(imported))
    return dispatched('updateProfile').filter(({ _id }) => _id !== MAIN_PROFILE_ID)
  }

  it('does not merge into a profile whose name only contains the imported one', async () => {
    store.getters.getProfileList.push(profile('videos', 'Music Videos', ['a']))
    const imported = profile('music', 'Music', ['b'])

    expect(await importProfile(imported)).toEqual([imported])
  })

  it('merges into the profile with the same id even when it was renamed', async () => {
    store.getters.getProfileList.push(profile('other', 'Old name', ['x']), profile('music', 'New name', ['a']))

    expect(await importProfile(profile('music', 'Old name', ['b']))).toEqual([profile('music', 'New name', ['a', 'b'])])
  })

  it('merges into the profile with the same name when the id is unknown', async () => {
    store.getters.getProfileList.push(profile('music', 'Music', ['a']))

    expect(await importProfile(profile('elsewhere', 'Music', ['b']))).toEqual([profile('music', 'Music', ['a', 'b'])])
  })
})

describe('DataSettings progress bar', () => {
  const lastProgressBarState = () => store.commit.mock.calls.filter(([name]) => name === 'setShowProgressBar').at(-1)

  it('is hidden after a NewPipe import', async () => {
    await importFile('Import Subscriptions', 'a.json', JSON.stringify({
      subscriptions: [{ url: 'https://www.youtube.com/channel/UCa', name: 'A' }],
    }))

    expect(lastProgressBarState()).toEqual(['setShowProgressBar', false])
  })

  it('is hidden after an invalid YouTube JSON import', async () => {
    const { errorHandler } = await importFile('Import Subscriptions', 'a.json', JSON.stringify([{}]))

    expect(errorHandler).toHaveBeenCalled()
    expect(lastProgressBarState()).toEqual(['setShowProgressBar', false])
  })
})
