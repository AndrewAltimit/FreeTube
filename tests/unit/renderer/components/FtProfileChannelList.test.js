import { beforeEach, describe, expect, it, vi } from 'vitest'

import { mountComponent } from './helpers/mount.js'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createRouterMock())

const store = vi.hoisted(() => ({ getters: {}, dispatch: null, commit: null }))
vi.mock('../../../../src/renderer/store/index', () => ({ default: store }))

const { default: FtProfileChannelList } = await import(
  '../../../../src/renderer/components/FtProfileChannelList/FtProfileChannelList.vue'
)

const channel = (id) => ({ id, name: id, thumbnail: `https://yt3.googleusercontent.com/${id}` })

beforeEach(() => {
  store.dispatch = vi.fn()
  store.commit = vi.fn()
  store.getters = {
    getBackendPreference: 'invidious',
    getCurrentInvidiousInstanceUrl: 'https://invidious.example',
    getHideUnsubscribeButton: false,
    getProfileList: [],
  }
})

describe('FtProfileChannelList', () => {
  it('keeps the original thumbnails when removing a channel from a secondary profile', async () => {
    const profile = {
      _id: 'p',
      name: 'Music',
      bgColor: '#000000',
      textColor: '#FFFFFF',
      subscriptions: [channel('a'), channel('b')],
    }
    const wrapper = mountComponent(FtProfileChannelList, {
      props: { profile, isMainProfile: false },
      shallow: true,
      global: { renderStubDefaultSlot: true },
    })

    const bubbles = wrapper.findAllComponents({ name: 'FtChannelBubble' })
    expect(bubbles[0].props('channelThumbnail')).toBe('https://invidious.example/ggpht/a')

    bubbles[0].vm.$emit('change')
    wrapper.findAllComponents({ name: 'FtButton' })[2].vm.$emit('click')
    await wrapper.vm.$nextTick()
    wrapper.findComponent({ name: 'FtPrompt' }).vm.$emit('click', 'delete')

    expect(store.dispatch).toHaveBeenCalledExactlyOnceWith('updateProfile', {
      ...profile,
      subscriptions: [channel('b')],
    })
  })
})
