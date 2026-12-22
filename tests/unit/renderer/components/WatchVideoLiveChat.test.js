import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { YTNodes } from 'youtubei.js'

import { mountComponent } from './helpers/mount.js'

const getters = vi.hoisted(() => ({}))
vi.mock('../../../../src/renderer/router/index.js', () => ({ default: {} }))
vi.mock('../../../../src/renderer/store/index.js', () => ({ default: { getters } }))
vi.mock('../../../../src/renderer/helpers/api/local.js', () => ({
  getLocalVideoInfo: vi.fn(),
  // Same contract as the real one, which throws without runs
  parseLocalTextRuns: (runs) => runs.map((run) => run.text).join(''),
}))

const { getLocalVideoInfo } = await import('../../../../src/renderer/helpers/api/local.js')
const { default: WatchVideoLiveChat } = await import('../../../../src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue')

function createLiveChat() {
  const handlers = {}
  return {
    handlers,
    once: (name, handler) => { handlers[name] = handler },
    on: (name, handler) => { handlers[name] = handler },
    off: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  }
}

/** @param {object} message */
function paidMessageAction(message) {
  const item = {
    id: 'paid',
    message,
    author: { name: { text: 'Paying viewer' }, thumbnails: [{ url: 'thumbnail' }] },
    purchase_amount: '$5.00',
    is: (type) => type === YTNodes.LiveChatPaidMessage,
  }
  return { item, is: (type) => type === YTNodes.AddChatItemAction }
}

function mountChat(liveChat = null) {
  return mountComponent(WatchVideoLiveChat, { props: { liveChat, videoId: 'abc', channelId: 'UC1' } })
}

beforeEach(() => {
  Object.assign(getters, { getBackendPreference: 'invidious', getBackendFallback: true })
})

describe('WatchVideoLiveChat', () => {
  it('shows paid messages without text', async () => {
    getters.getBackendPreference = 'local'
    const liveChat = createLiveChat()
    const wrapper = mountChat(liveChat)
    liveChat.handlers.start({ actions: { filterType: () => [paidMessageAction({ text: undefined })] } })
    await flushPromises()

    expect(wrapper.find('.liveChatComments').text()).toContain('$5.00')
  })

  it('starts the local live chat for Invidious users', async () => {
    const liveChat = createLiveChat()
    getLocalVideoInfo.mockResolvedValue({ info: { livechat: {}, getLiveChat: () => liveChat } })
    mountChat()
    await flushPromises()

    expect(liveChat.start).toHaveBeenCalledTimes(1)
  })

  it('does not start after it was unmounted', async () => {
    const liveChat = createLiveChat()
    let resolve
    getLocalVideoInfo.mockReturnValue(new Promise((_resolve) => { resolve = _resolve }))
    mountChat().unmount()
    resolve({ info: { livechat: {}, getLiveChat: () => liveChat } })
    await flushPromises()

    expect(liveChat.start).not.toHaveBeenCalled()
  })

  it('shows an error when the video information fails to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getLocalVideoInfo.mockRejectedValue(new Error('request failed'))
    const wrapper = mountChat()
    await flushPromises()

    expect(wrapper.text()).toContain('[Error] request failed')
  })
})
