import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

import { mountComponent } from '../components/helpers/mount.js'
import * as invidious from '../../../../src/renderer/helpers/api/invidious'
import { getLocalChannel } from '../../../../src/renderer/helpers/api/local'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createRouterMock())
vi.mock('../../../../src/renderer/helpers/api/local')
vi.mock('../../../../src/renderer/helpers/api/invidious')

const mocks = vi.hoisted(() => ({ route: null, store: { getters: {}, commit: null, dispatch: null } }))
vi.mock('vue-router', async (importOriginal) => ({
  ...await importOriginal(),
  useRoute: () => mocks.route,
  useRouter: () => ({}),
}))
vi.mock('../../../../src/renderer/store/index', () => ({ default: mocks.store }))

const { default: Channel } = await import('../../../../src/renderer/views/Channel/Channel.vue')

const channelInfo = (id, tabs) => ({
  author: `Name ${id}`,
  authorId: id,
  isFamilyFriendly: true,
  subCount: 1,
  authorThumbnails: Array.from({ length: 4 }, () => ({ url: '' })),
  description: '',
  totalViews: 1,
  joined: 1,
  relatedChannels: [],
  tabs,
})

async function mountChannel(id, currentTab) {
  mocks.route = reactive({ params: { id, currentTab }, query: {} })
  const wrapper = mountComponent(Channel, { shallow: true, global: { renderStubDefaultSlot: true } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.store.commit = vi.fn()
  mocks.store.dispatch = vi.fn()
  mocks.store.getters = {
    getBackendPreference: 'invidious',
    getBackendFallback: true,
    getActiveProfile: { subscriptions: [] },
    getSubscribedChannelIdSet: new Set(['A', 'B']),
    getHistoryCacheById: {},
  }
})

describe('Channel with Invidious', () => {
  const videoTabs = [
    ['videos', 'getInvidiousChannelVideos', 'videos'],
    ['shorts', 'getInvidiousChannelShorts', 'videos'],
    ['live', 'getInvidiousChannelLive', 'videos'],
  ]
  const playlistTabs = [
    ['releases', 'getInvidiousChannelReleases', 'playlists'],
    ['podcasts', 'getInvidiousChannelPodcasts', 'playlists'],
    ['courses', 'getInvidiousChannelCourses', 'playlists'],
    ['shows', 'getInvidiousChannelShows', 'playlists'],
    ['playlists', 'getInvidiousChannelPlaylists', 'playlists'],
    ['community', 'invidiousGetCommunityPosts', 'posts'],
  ]

  /**
   * Opens channel A, switches to B while the tab of A is still loading, then settles the request for A
   */
  async function switchWhileLoading(tab, loader, settle) {
    const slow = Promise.withResolvers()
    const itemsOf = (id) => ({ videos: [{ id }], playlists: [{ id }], posts: [{ id }] })
    invidious.invidiousGetChannelInfo.mockImplementation(async (id) => channelInfo(id, [tab]))
    invidious[loader].mockImplementation((id) => id === 'A' ? slow.promise : Promise.resolve(itemsOf(id)))

    const wrapper = await mountChannel('A', tab)
    mocks.route.params.id = 'B'
    await flushPromises()
    mocks.store.dispatch.mockClear()

    settle(slow, itemsOf('A'))
    await flushPromises()

    return wrapper.findAllComponents({ name: 'FtElementList' }).map((list) => list.props('data')).filter((data) => data.length > 0)
  }

  it.each([...videoTabs, ...playlistTabs])('ignores the %s of the previous channel', async (tab, loader) => {
    const shown = await switchWhileLoading(tab, loader, (slow, items) => slow.resolve(items))

    expect(shown).toEqual([[{ id: 'B' }]])
    // Nothing from A may be written to the subscription cache of B
    expect(mocks.store.dispatch).not.toHaveBeenCalled()
  })

  it.each(playlistTabs)('does not fall back when the %s of the previous channel fail', async (tab, loader) => {
    const shown = await switchWhileLoading(tab, loader, (slow) => slow.reject(new Error('failed')))

    expect(shown).toEqual([[{ id: 'B' }]])
    expect(getLocalChannel).not.toHaveBeenCalled()
  })

  it('does not show an error of the previous channel', async () => {
    const slow = Promise.withResolvers()
    invidious.invidiousGetChannelInfo.mockImplementation((id) => id === 'A' ? slow.promise : Promise.resolve(channelInfo(id, [])))
    const wrapper = await mountChannel('A')
    mocks.route.params.id = 'B'
    await flushPromises()

    slow.reject(new Error('failed'))
    await flushPromises()

    expect(wrapper.findComponent({ name: 'ChannelDetails' }).props()).toMatchObject({ name: 'Name B', hasErrorMessage: false })
    expect(getLocalChannel).not.toHaveBeenCalled()
  })

  it('does not leave the posts tab loading when the previous channel was still loading another tab', async () => {
    invidious.invidiousGetChannelInfo.mockImplementation(async (id) => channelInfo(id, [id === 'A' ? 'videos' : 'community']))
    invidious.getInvidiousChannelVideos.mockReturnValue(new Promise(() => {}))
    invidious.invidiousGetCommunityPosts.mockResolvedValue({ posts: [{ id: 'B' }] })
    const wrapper = await mountChannel('A', 'videos')

    mocks.route.params = { id: 'B', currentTab: 'community' }
    await flushPromises()

    expect(wrapper.findComponent({ name: 'FtLoader' }).exists()).toBe(false)
  })
})

describe('Channel with the Local API', () => {
  it('shows the name of an age restricted channel', async () => {
    mocks.store.getters.getBackendPreference = 'local'
    getLocalChannel.mockResolvedValue({
      memo: new Map([['ChannelAgeGate', [{ channel_title: 'Restricted', avatar: [{ url: 'avatar' }] }]]]),
    })

    const wrapper = await mountChannel('A')

    expect(wrapper.findComponent({ name: 'ChannelDetails' }).props('name')).toBe('Restricted')
  })
})
