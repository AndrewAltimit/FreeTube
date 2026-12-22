import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { mountComponent } from './helpers/mount.js'
import { getLocalChannelCommunity, getLocalChannelLiveStreams, getLocalChannelVideos } from '../../../../src/renderer/helpers/api/local.js'
import { invidiousFetch, invidiousGetCommunityPosts } from '../../../../src/renderer/helpers/api/invidious.js'

import SubscriptionsLive from '../../../../src/renderer/components/SubscriptionsLive.vue'
import SubscriptionsPosts from '../../../../src/renderer/components/SubscriptionPosts/SubscriptionsPosts.vue'
import SubscriptionsShorts from '../../../../src/renderer/components/SubscriptionsShorts.vue'
import SubscriptionsVideos from '../../../../src/renderer/components/SubscriptionsVideos.vue'

const mocks = vi.hoisted(() => ({ store: {} }))

vi.mock('../../../../src/renderer/store/index.js', () => ({ default: mocks.store }))
vi.mock('../../../../src/renderer/helpers/utils.js', () => ({
  copyToClipboard: () => {},
  getChannelPlaylistId: (id) => id,
  getRelativeTimeFromDate: (date) => String(date),
  showToast: () => {},
}))
vi.mock('../../../../src/renderer/helpers/api/local.js', () => ({
  getLocalChannelVideos: vi.fn(),
  getLocalChannelLiveStreams: vi.fn(),
  getLocalChannelCommunity: vi.fn(),
}))
vi.mock('../../../../src/renderer/helpers/api/invidious.js', () => ({
  getInvidiousChannelVideos: vi.fn(),
  getInvidiousChannelLive: vi.fn(),
  invidiousFetch: vi.fn(),
  invidiousGetCommunityPosts: vi.fn(),
}))
vi.mock('../../../../src/renderer/components/SubscriptionsTabUi/SubscriptionsTabUi.vue', () => ({
  default: {
    name: 'SubscriptionsTabUi',
    props: ['isLoading', 'isRefreshing', 'videoList', 'errorChannels', 'attemptedFetch', 'lastRefreshTimestamp'],
    emits: ['refresh'],
    render: () => null,
  },
}))

const OLD = new Date(1000)

const item = (id, channelId) => ({ videoId: id, postId: id, author: channelId, authorId: channelId, published: 1, publishedTime: 1 })

const feed = (channelId, ids) => `<feed xmlns:yt="y" xmlns:media="m"><author><name>${channelId}</name></author>${ids.map((id) =>
  `<entry><yt:videoId>${id}</yt:videoId><title>${id}</title><published>2024-01-01T00:00:00Z</published></entry>`).join('')}</feed>`

const response = (status, body = '') => ({ status, ok: status >= 200 && status < 300, text: async () => body })

/** Shorts are only available through RSS, the other tabs run with the scraper here */
const tabs = [
  { name: 'Videos', component: SubscriptionsVideos, cache: 'getVideoCache', key: 'videos', action: 'updateSubscriptionVideosCacheByChannel', flag: 'getSubscriptionForVideosFirstAutoFetchRun', scraper: getLocalChannelVideos },
  { name: 'Live', component: SubscriptionsLive, cache: 'getLiveCache', key: 'videos', action: 'updateSubscriptionLiveCacheByChannel', flag: 'getSubscriptionForLiveStreamsFirstAutoFetchRun', scraper: getLocalChannelLiveStreams },
  { name: 'Shorts', component: SubscriptionsShorts, cache: 'getShortsCache', key: 'videos', action: 'updateSubscriptionShortsCacheByChannel', flag: 'getSubscriptionForShortsFirstAutoFetchRun' },
  { name: 'Posts', component: SubscriptionsPosts, cache: 'getPostsCache', key: 'posts', action: 'updateSubscriptionPostsCacheByChannel', flag: 'getSubscriptionForPostsFirstAutoFetchRun', scraper: getLocalChannelCommunity },
]

let getters
let progressBar
let fetchMock

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  progressBar = false
  getters = reactive({
    getBackendPreference: 'local',
    getBackendFallback: false,
    getCurrentInvidiousInstanceUrl: 'https://inv.example.com',
    getSubscriptionCacheReady: true,
    getUseRssFeeds: false,
    getFetchSubscriptionsAutomatically: true,
    getForbiddenTitles: '[]',
    getHideLiveStreams: false,
    getHideUpcomingPremieres: false,
    getActiveProfile: { subscriptions: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }] },
    getVideoCache: {},
    getLiveCache: {},
    getShortsCache: {},
    getPostsCache: {},
    ...Object.fromEntries(tabs.map(tab => [tab.flag, true])),
  })
  mocks.store.getters = getters
  mocks.store.commit = (name, value) => {
    if (name === 'setShowProgressBar') progressBar = value
  }
  mocks.store.dispatch = vi.fn(async (name, payload) => {
    // The cache only changes after the database write
    await Promise.resolve()
    const tab = tabs.find(({ action }) => action === name)
    if (tab) {
      getters[tab.cache][payload.channelId] = { [tab.key]: payload[tab.key], timestamp: new Date(5000) }
    }
  })
  fetchMock = vi.fn(async () => { throw new Error('offline') })
  vi.stubGlobal('fetch', fetchMock)
  invidiousFetch.mockImplementation(async () => { throw new Error('offline') })
  invidiousGetCommunityPosts.mockImplementation(async () => { throw new Error('offline') })
})

describe.each(tabs)('Subscriptions$name', ({ component, cache, key, action, flag, scraper }) => {
  /** @param {(channelId: string) => Promise<string[]>} load resolves to item IDs, or rejects */
  function mockRemote(load) {
    if (scraper) {
      scraper.mockImplementation(async (id) => {
        const items = (await load(id)).map(itemId => item(itemId, id))
        return key === 'posts' ? items : { name: id, videos: items }
      })
      return scraper
    }
    fetchMock.mockImplementation(async (url) => {
      const id = new URL(url).searchParams.get('playlist_id')
      return response(200, feed(id, await load(id)))
    })
    return fetchMock
  }

  const setCached = (channelId, ids) => {
    getters[cache][channelId] = { [key]: ids?.map(id => item(id, channelId)) ?? null, timestamp: OLD }
  }
  const setChannels = (...ids) => { getters.getActiveProfile = { subscriptions: ids.map(id => ({ id, name: id })) } }
  const cacheWrites = () => mocks.store.dispatch.mock.calls.filter(([name]) => name === action)

  async function mountTab() {
    const wrapper = mountComponent(component)
    await flushPromises()
    return wrapper.findComponent({ name: 'SubscriptionsTabUi' })
  }
  const shown = (ui) => ui.props('videoList').map(video => video.videoId).sort()

  /** A remote where every channel answers only when told to */
  function mockDeferredRemote() {
    const pending = {}
    const mock = mockRemote(id => new Promise((resolve, reject) => { (pending[id] ??= []).push({ resolve, reject }) }))
    return { pending, mock }
  }

  it.each([false, true])('keeps the cached feeds when every request fails (backend fallback: %s)', async (fallback) => {
    getters.getBackendFallback = fallback
    getters[flag] = false
    setCached('A', ['a1'])
    setCached('B', ['b1'])
    mockRemote(async () => { throw new Error('offline') })

    const ui = await mountTab()

    expect(cacheWrites()).toEqual([])
    expect(shown(ui)).toEqual(['a1', 'b1'])
    expect(ui.props('isLoading')).toBe(false)
    // the feed on screen is as old as its cache
    expect(ui.props('lastRefreshTimestamp')).toBe('1000')
  })

  it('shows the cache once it is ready when the first load failed before that', async () => {
    getters[flag] = false
    getters.getSubscriptionCacheReady = false
    mockRemote(async () => { throw new Error('offline') })
    const ui = await mountTab()

    setCached('A', ['a1'])
    getters.getSubscriptionCacheReady = true
    await flushPromises()

    expect(shown(ui)).toEqual(['a1'])
  })

  it('still caches an empty feed', async () => {
    setChannels('A')
    mockRemote(async () => [])

    await mountTab()

    expect(cacheWrites()).toEqual([[action, { channelId: 'A', [key]: [] }]])
  })

  it('shows a partial cache when automatic fetching is off', async () => {
    getters.getFetchSubscriptionsAutomatically = false
    setCached('A', ['a1'])
    setCached('B', null)
    const mock = mockRemote(async () => [])

    const ui = await mountTab()

    expect(shown(ui)).toEqual(['a1'])
    expect(ui.props('isLoading')).toBe(false)
    expect(mock).not.toHaveBeenCalled()
  })

  it('shows a partial cache at once and only fetches the missing channels', async () => {
    setCached('A', ['a1'])
    const { pending } = mockDeferredRemote()

    const ui = await mountTab()

    expect(shown(ui)).toEqual(['a1'])
    expect(ui.props('isLoading')).toBe(false)
    expect(ui.props('isRefreshing')).toBe(true)
    expect(Object.keys(pending)).toEqual(['B'])

    pending.B[0].resolve(['b1'])
    await flushPromises()

    expect(shown(ui)).toEqual(['a1', 'b1'])
    expect(ui.props('isRefreshing')).toBe(false)
    expect(progressBar).toBe(false)
  })

  it('fetches every channel on the first open per window', async () => {
    getters[flag] = false
    setCached('A', ['a1'])
    const { pending } = mockDeferredRemote()

    await mountTab()

    expect(Object.keys(pending)).toEqual(['A', 'B'])
  })

  it('does not automatically fetch a failing channel again', async () => {
    setCached('A', ['a1'])
    setCached('C', ['c1'])
    const mock = mockRemote(async () => { throw new Error('gone') })
    await mountTab()
    expect(mock).toHaveBeenCalled()
    mock.mockClear()

    setChannels('A', 'B', 'C')
    await flushPromises()

    expect(mock).not.toHaveBeenCalled()
  })

  it('does not reload when only channel details change', async () => {
    const mock = mockRemote(async (id) => [id])
    await mountTab()
    mock.mockClear()
    getters[cache] = {}

    getters.getActiveProfile = { subscriptions: [{ id: 'A', name: 'New name' }, { id: 'B', name: 'B' }] }
    await flushPromises()

    expect(mock).not.toHaveBeenCalled()
  })

  it.each([true, false])('does not show a load for the previous profile (automatic fetching: %s)', async (automatic) => {
    setCached('A', ['a1'])
    setCached('B', ['b1'])
    setCached('C', ['c1'])
    getters.getFetchSubscriptionsAutomatically = automatic
    const { pending } = mockDeferredRemote()
    const ui = await mountTab()
    ui.vm.$emit('refresh')
    await flushPromises()
    expect(ui.props('isRefreshing')).toBe(true)

    setChannels('C')
    await flushPromises()
    expect(shown(ui)).toEqual(['c1'])
    expect(ui.props('isRefreshing')).toBe(false)
    expect(progressBar).toBe(false)

    pending.A[0].resolve(['a2'])
    pending.B[0].resolve(['b2'])
    await flushPromises()

    expect(shown(ui)).toEqual(['c1'])
    expect(ui.props('lastRefreshTimestamp')).toBe('1000')
    expect(cacheWrites()).toHaveLength(2)
  })

  it('shows what an interrupted load fetched for channels that are still active', async () => {
    setCached('A', ['a1'])
    setCached('B', ['b1'])
    const { pending } = mockDeferredRemote()
    const ui = await mountTab()
    ui.vm.$emit('refresh')
    await flushPromises()

    setChannels('A')
    await flushPromises()
    expect(shown(ui)).toEqual(['a1'])

    pending.A[0].resolve(['a2'])
    pending.B[0].resolve(['b2'])
    await flushPromises()

    expect(shown(ui)).toEqual(['a2'])
  })

  it('leaves the loading state to the newest load', async () => {
    getters[flag] = false
    getters.getSubscriptionCacheReady = false
    const { pending } = mockDeferredRemote()
    const ui = await mountTab()

    setChannels('C')
    await flushPromises()
    pending.A[0].resolve(['a1'])
    pending.B[0].resolve(['b1'])
    await flushPromises()
    expect(ui.props('isLoading')).toBe(true)
    expect(progressBar).toBe(true)

    pending.C[0].resolve(['c1'])
    await flushPromises()
    expect(shown(ui)).toEqual(['c1'])
    expect(ui.props('isLoading')).toBe(false)
    expect(progressBar).toBe(false)
  })
})

describe('RSS responses', () => {
  const rssTabs = tabs.filter(({ key }) => key === 'videos')

  describe.each(rssTabs)('Subscriptions$name', ({ component, cache, action, flag }) => {
    async function load(backend, reply) {
      getters.getBackendPreference = backend
      getters.getUseRssFeeds = true
      getters[flag] = false
      getters.getActiveProfile = { subscriptions: [{ id: 'A', name: 'A' }] }
      getters[cache].A = { videos: [item('a1', 'A')], timestamp: OLD }
      fetchMock.mockImplementation(async () => reply)
      invidiousFetch.mockImplementation(async () => reply)
      const wrapper = mountComponent(component)
      await flushPromises()
      return wrapper.findComponent({ name: 'SubscriptionsTabUi' })
    }

    it.each([
      ['local', 403], ['local', 429], ['local', 500], ['invidious', 429], ['invidious', 502],
    ])('%s: HTTP %i keeps the cache, whatever the body is', async (backend, status) => {
      const ui = await load(backend, response(status, feed('A', [])))

      expect(ui.props('videoList').map(video => video.videoId)).toEqual(['a1'])
      expect(mocks.store.dispatch).not.toHaveBeenCalledWith(action, expect.anything())
    })

    it.each(['local', 'invidious'])('%s: a terminated channel is emptied and listed as an error', async (backend) => {
      const ui = await load(backend, response(404))

      expect(ui.props('videoList')).toEqual([])
      expect(ui.props('errorChannels').map(channel => channel.id)).toEqual(['A'])
      expect(mocks.store.dispatch).toHaveBeenCalledWith(action, { channelId: 'A', videos: [] })
    })
  })

  it('does not fetch posts in RSS mode when the profile changes or the cache becomes ready', async () => {
    getters.getUseRssFeeds = true
    getters.getSubscriptionCacheReady = false
    mountComponent(SubscriptionsPosts)

    getters.getSubscriptionCacheReady = true
    await flushPromises()
    getters.getActiveProfile = { subscriptions: [{ id: 'C', name: 'C' }] }
    await flushPromises()

    expect(getLocalChannelCommunity).not.toHaveBeenCalled()
  })
})
