import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'

import { mountComponent } from '../components/helpers/mount.js'
import { getLocalSearchContinuation, getLocalSearchResults } from '../../../../src/renderer/helpers/api/local'
import { getInvidiousSearchResults } from '../../../../src/renderer/helpers/api/invidious'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createRouterMock())
vi.mock('../../../../src/renderer/helpers/api/local', () => ({
  extractLocalCacheableSearchContinuation: (continuation) => continuation,
  getLocalSearchContinuation: vi.fn(),
  getLocalSearchResults: vi.fn(),
}))
vi.mock('../../../../src/renderer/helpers/api/invidious', () => ({ getInvidiousSearchResults: vi.fn() }))

const mocks = vi.hoisted(() => ({ route: null, store: { getters: {}, commit: null, dispatch: null } }))
vi.mock('vue-router', async (importOriginal) => ({ ...await importOriginal(), useRoute: () => mocks.route }))
vi.mock('../../../../src/renderer/store', () => ({ default: mocks.store }))

const { default: SearchPage } = await import('../../../../src/renderer/views/SearchPage/SearchPage.vue')

const video = (videoId) => ({ type: 'video', videoId })
const page = (videoId, continuationData = null) => ({
  results: [video(videoId)],
  continuationData,
  validResultsCount: 1,
  rawResultsCount: 1,
})

let sessionHistory

async function mountSearch(query) {
  mocks.route = reactive({ params: { query }, query: {} })
  const wrapper = mountComponent(SearchPage, { shallow: true, global: { renderStubDefaultSlot: true } })
  await flushPromises()

  const nextPageWrapper = () => wrapper.findComponent({ name: 'FtAutoLoadNextPageWrapper' })
  return {
    search: async (newQuery) => {
      mocks.route.params.query = newQuery
      await flushPromises()
    },
    shown: () => wrapper.findComponent({ name: 'FtElementList' }).props('data').map(({ videoId }) => videoId),
    canLoadMore: () => nextPageWrapper().exists(),
    loadMore: () => nextPageWrapper().vm.$emit('load-next-page'),
  }
}

beforeEach(() => {
  sessionHistory = reactive([])
  mocks.store.dispatch = vi.fn()
  mocks.store.commit = vi.fn((name, payload) => {
    if (name === 'addToSessionSearchHistory') { sessionHistory.push(payload) }
  })
  mocks.store.getters = {
    getSessionSearchHistory: sessionHistory,
    getBackendPreference: 'local',
    getBackendFallback: false,
    getSubscribedChannelIdSet: new Set(),
  }
})

describe('SearchPage', () => {
  it('does not keep the continuation of another search when going back to one without more pages', async () => {
    getLocalSearchResults.mockImplementation(async (query) => page(query, query === 'b' ? 'b-next' : null))
    const { search, shown, canLoadMore } = await mountSearch('a')
    await search('b')
    expect(canLoadMore()).toBe(true)

    await search('a')

    expect(shown()).toEqual(['a'])
    expect(canLoadMore()).toBe(false)
  })

  it.each([
    ['local', getLocalSearchResults],
    ['invidious', getInvidiousSearchResults],
  ])('ignores a slow %s response for an earlier search', async (backend, getResults) => {
    mocks.store.getters.getBackendPreference = backend
    const slow = Promise.withResolvers()
    getResults.mockImplementation((query) => query === 'a' ? slow.promise : Promise.resolve(page(query)))
    const { search, shown } = await mountSearch('a')
    await search('b')

    slow.resolve(page('a'))
    await flushPromises()

    expect(shown()).toEqual(['b'])
    expect(sessionHistory.map(({ query }) => query)).toEqual(['b'])
  })

  it('ignores the next page of an earlier search', async () => {
    const slow = Promise.withResolvers()
    getLocalSearchResults.mockImplementation(async (query) => page(query, `${query}-next`))
    getLocalSearchContinuation.mockReturnValue(slow.promise)
    const { search, shown, canLoadMore, loadMore } = await mountSearch('a')
    loadMore()
    await search('b')

    slow.resolve(page('a2'))
    await flushPromises()

    expect(shown()).toEqual(['b'])
    expect(canLoadMore()).toBe(true)
  })

  it('does not fall back to the other API when an earlier search fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.store.getters.getBackendFallback = true
    const slow = Promise.withResolvers()
    getLocalSearchResults.mockImplementation((query) => query === 'a' ? slow.promise : Promise.resolve(page(query)))
    const { search, shown } = await mountSearch('a')
    await search('b')

    slow.reject(new Error('failed'))
    await flushPromises()

    expect(getInvidiousSearchResults).not.toHaveBeenCalled()
    expect(shown()).toEqual(['b'])
  })
})
