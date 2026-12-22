import { beforeEach, describe, expect, it, vi } from 'vitest'

import { mountComponent } from '../components/helpers/mount.js'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createRouterMock())
vi.mock('vue-router', async (importOriginal) => ({
  ...await importOriginal(),
  useRoute: () => ({ query: { searchQueryText: 'cat' } }),
  useRouter: () => ({ replace: async () => {} }),
}))

const store = vi.hoisted(() => ({ getters: {} }))
vi.mock('../../../../src/renderer/store', () => ({ default: store }))

const { default: History } = await import('../../../../src/renderer/views/History/History.vue')

function mountHistory(matches) {
  store.getters.getHistoryCacheSorted = Array.from({ length: matches }, (_, i) => ({ videoId: `${i}`, title: `Cat ${i}` }))
  return mountComponent(History, { shallow: true, global: { renderStubDefaultSlot: true } })
}

beforeEach(() => {
  sessionStorage.clear()
  store.getters = { getUserHistorySortBy: 'latest_played_first' }
})

describe('History search', () => {
  it('offers to load more until every match is shown', async () => {
    const wrapper = mountHistory(150)
    const shown = () => wrapper.findComponent({ name: 'FtElementList' }).props('data').length
    expect(shown()).toBe(100)

    wrapper.findComponent({ name: 'FtAutoLoadNextPageWrapper' }).vm.$emit('load-next-page')
    await wrapper.vm.$nextTick()

    expect(shown()).toBe(150)
    expect(wrapper.findComponent({ name: 'FtAutoLoadNextPageWrapper' }).exists()).toBe(false)
  })

  it('does not offer to load more when exactly one page matches', () => {
    expect(mountHistory(100).findComponent({ name: 'FtAutoLoadNextPageWrapper' }).exists()).toBe(false)
  })
})
