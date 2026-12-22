import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { mountComponent } from './helpers/mount.js'

const mocks = vi.hoisted(() => ({ store: { getters: {}, commit: () => {} }, push: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('../../../../src/renderer/router/index.js', () => ({ default: {} }))
vi.mock('../../../../src/renderer/store/index.js', () => ({ default: mocks.store }))
vi.mock('../../../../src/renderer/components/FtListVideoNumbered/FtListVideoNumbered.vue', () => ({
  default: { props: ['data'], template: '<div />' },
}))
vi.mock('../../../../src/renderer/helpers/api/local.js', () => ({
  getLocalCachedFeedContinuation: vi.fn(),
  getLocalPlaylist: vi.fn(),
  parseLocalPlaylistVideos: (items) => items,
  untilEndOfLocalPlayList: async (playlist, callback) => callback(playlist),
}))
vi.mock('../../../../src/renderer/helpers/api/invidious.js', () => ({
  invidiousGetPlaylistInfo: vi.fn(),
  fetchAllInvidiousPlaylistVideos: async () => [],
}))

const { getLocalPlaylist } = await import('../../../../src/renderer/helpers/api/local.js')
const { default: WatchVideoPlaylist } = await import('../../../../src/renderer/components/WatchVideoPlaylist/WatchVideoPlaylist.vue')

const videos = (...ids) => ids.map((videoId) => ({ videoId, title: videoId }))

let playlists

beforeEach(() => {
  playlists = reactive({ local: { playlistName: 'Mine', videos: videos('a', 'b', 'c', 'd', 'e'), lastUpdatedAt: 1 } })
  mocks.store.getters = {
    getBackendPreference: 'local',
    getBackendFallback: false,
    getPlaylistsReady: true,
    getUserPlaylistSortOrder: 'custom',
    getPlaylist: (id) => playlists[id],
  }
  getLocalPlaylist.mockImplementation(async () => ({
    info: { title: 'Remote', author: { name: 'Author', id: 'UC1' }, total_items: '3' },
    items: videos('a', 'x', 'y'),
  }))
})

async function mountPlaylist(props = {}) {
  const wrapper = mountComponent(WatchVideoPlaylist, {
    props: { playlistId: 'local', playlistType: 'user', videoId: 'a', watchViewLoading: false, ...props },
  })
  await flushPromises()
  return wrapper
}

/** Follows the last navigation, returns the video it leads to */
async function followNavigation(wrapper) {
  const videoId = mocks.push.mock.lastCall[0].path.replace('/watch/', '')
  await wrapper.setProps({ videoId })
  return videoId
}

describe('WatchVideoPlaylist shuffle', () => {
  it('keeps the shuffled order when going back', async () => {
    // Always swaps with the first item: the order is a, c, d, e, b
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    const wrapper = await mountPlaylist()
    await wrapper.find('[aria-label="Video.Shuffle Playlist"]').trigger('click')
    random.mockClear()

    wrapper.vm.playNextVideo()
    const second = await followNavigation(wrapper)
    wrapper.vm.playNextVideo()
    await followNavigation(wrapper)
    wrapper.vm.playPreviousVideo()
    expect(await followNavigation(wrapper)).toBe(second)
    wrapper.vm.playPreviousVideo()
    expect(await followNavigation(wrapper)).toBe('a')

    // Wraps around to the last video
    wrapper.vm.playPreviousVideo()
    await followNavigation(wrapper)
    expect(wrapper.vm.shouldStopDueToPlaylistEnd).toBe(true)

    expect(random).not.toHaveBeenCalled()
  })

  it('shuffles again when a video further away is clicked', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    const wrapper = await mountPlaylist()
    await wrapper.find('[aria-label="Video.Shuffle Playlist"]').trigger('click')
    random.mockClear()

    // The last video of the shuffled order
    await wrapper.setProps({ videoId: 'b' })

    expect(random).toHaveBeenCalled()
    expect(wrapper.vm.shouldStopDueToPlaylistEnd).toBe(false)
  })
})

describe('WatchVideoPlaylist playlist changes', () => {
  it('loads a user playlist from the store instead of requesting its ID', async () => {
    const wrapper = await mountPlaylist({ playlistId: 'PL1', playlistType: '' })
    expect(getLocalPlaylist).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ playlistId: 'local', playlistType: 'user' })
    await flushPromises()

    expect(getLocalPlaylist).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.playlistTitle').text()).toBe('Mine')
  })

  it('requests a remote playlist after a user playlist', async () => {
    const onError = vi.fn()
    const wrapper = mountComponent(WatchVideoPlaylist, {
      props: { playlistId: 'local', playlistType: 'user', videoId: 'a', watchViewLoading: false },
      global: { config: { errorHandler: onError } },
    })
    await flushPromises()

    await wrapper.setProps({ playlistId: 'PL1', playlistType: '' })
    await flushPromises()

    expect(onError).not.toHaveBeenCalled()
    expect(wrapper.find('.playlistTitle').text()).toBe('Remote')
  })

  it('can be asked for the next video before the playlist has loaded', async () => {
    getLocalPlaylist.mockImplementation(() => new Promise(() => {}))
    const { vm } = await mountPlaylist({ playlistId: 'PL1', playlistType: '' })

    expect(vm.shouldStopDueToPlaylistEnd).toBe(false)
    expect(() => vm.playNextVideo()).not.toThrow()
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('never requests the ID of a deleted user playlist', async () => {
    await mountPlaylist({ playlistId: 'deleted' })
    expect(getLocalPlaylist).not.toHaveBeenCalled()
  })
})
