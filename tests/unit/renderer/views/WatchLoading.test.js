import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { createStore } from 'vuex'

import { mountComponent } from '../components/helpers/mount.js'

vi.mock('../../../../src/renderer/router/index.js', () => ({ default: {} }))
vi.mock('../../../../src/renderer/store/index.js', () => ({ default: { getters: {} } }))
vi.mock('../../../../src/renderer/helpers/api/local.js', () => ({
  getLocalVideoInfo: vi.fn(),
  mapLocalLegacyFormat: vi.fn(),
  parseLocalSubscriberCount: vi.fn(() => NaN),
  parseLocalTextRuns: vi.fn(() => ''),
  parseLocalWatchNextVideo: (video) => video,
}))
vi.mock('../../../../src/renderer/helpers/api/invidious.js', () => ({
  convertInvidiousToLocalFormat: (format) => format,
  generateInvidiousDashManifestLocally: async () => '<MPD/>',
  getProxyUrl: (url) => url,
  invidiousGetVideoInformation: vi.fn(),
  mapInvidiousLegacyFormat: vi.fn(),
  youtubeImageUrlToInvidious: (url) => url,
}))

// The children aren't under test, and the player in particular can't load here
vi.mock('../../../../src/renderer/components/FtShakaVideoPlayer/FtShakaVideoPlayer.vue', () => ({ default: { name: 'FtShakaVideoPlayer' } }))
vi.mock('../../../../src/renderer/components/WatchVideoPlaylist/WatchVideoPlaylist.vue', () => ({ default: { name: 'WatchVideoPlaylist' } }))
vi.mock('../../../../src/renderer/components/WatchVideoInfo/WatchVideoInfo.vue', () => ({ default: { name: 'WatchVideoInfo' } }))
vi.mock('../../../../src/renderer/components/WatchVideoChapters/WatchVideoChapters.vue', () => ({ default: { name: 'WatchVideoChapters' } }))
vi.mock('../../../../src/renderer/components/WatchVideoDescription/WatchVideoDescription.vue', () => ({ default: { name: 'WatchVideoDescription' } }))
vi.mock('../../../../src/renderer/components/WatchVideoLiveChat/WatchVideoLiveChat.vue', () => ({ default: { name: 'WatchVideoLiveChat' } }))
vi.mock('../../../../src/renderer/components/WatchVideoRecommendations/WatchVideoRecommendations.vue', () => ({ default: { name: 'WatchVideoRecommendations' } }))
vi.mock('../../../../src/renderer/components/CommentSection/CommentSection.vue', () => ({ default: { name: 'CommentSection' } }))

const { getLocalVideoInfo } = await import('../../../../src/renderer/helpers/api/local.js')
const { invidiousGetVideoInformation } = await import('../../../../src/renderer/helpers/api/invidious.js')
const { default: Watch } = await import('../../../../src/renderer/views/Watch/Watch.vue')

const destroyPlayer = vi.fn()
const playNextVideo = vi.fn()
const playlistMounted = vi.fn()

const stub = (render = () => h('div')) => ({ render })
const stubs = {
  'ft-loader': stub(),
  'ft-age-restricted': stub(() => h('div', { class: 'age-restricted-stub' })),
  'ft-shaka-video-player': {
    setup(_, { expose }) {
      expose({ destroyPlayer, hasLoaded: false, isPaused: () => true, getCurrentTime: () => 0 })
      return () => h('div', { class: 'player-stub' })
    },
  },
  'watch-video-info': stub(),
  'watch-video-chapters': stub(),
  'watch-video-description': stub(),
  'watch-video-live-chat': stub(),
  'watch-video-recommendations': stub(() => h('div', { class: 'recommendations-stub' })),
  CommentSection: stub(),
  'watch-video-playlist': {
    setup(_, { expose }) {
      playlistMounted()
      expose({ playNextVideo, shouldStopDueToPlaylistEnd: false, getState: () => ({}) })
      return () => h('div', { class: 'playlist-stub' })
    },
  },
}

/**
 * @param {string} id
 * @param {{ familySafe?: boolean, streaming?: boolean }} [options]
 */
function localVideo(id, { familySafe = true, streaming = true } = {}) {
  return {
    info: {
      playability_status: { status: 'OK' },
      basic_info: {
        title: id,
        is_family_safe: familySafe,
        view_count: 1,
        like_count: 1,
        channel_id: 'UC1',
        author: 'Author',
        duration: 100,
        short_description: '',
        thumbnail: [{ url: 'thumbnail' }],
      },
      primary_info: { title: { text: id } },
      secondary_info: {
        metadata: { rows: [] },
        owner: { subscriber_count: { isEmpty: () => true } },
        description: {},
      },
      page: [{ microformat: { publish_date: '2023-08-12T08:59:59-07:00' } }],
      streaming_data: streaming ? { formats: [], adaptive_formats: [], expires: new Date() } : undefined,
    },
  }
}

/** @param {string} id */
function invidiousVideo(id) {
  return {
    title: id,
    authorThumbnails: [],
    recommendedVideos: [],
    captions: [],
    videoThumbnails: [{ url: 'thumbnail' }],
    isFamilyFriendly: true,
    isListed: true,
    description: '',
    lengthSeconds: 100,
    adaptiveFormats: [{ url: 'https://example.com/?expire=1', bitrate: '1' }],
    formatStreams: [],
  }
}

/** Lets each test decide when the response for a video arrives */
function deferResponses(mock) {
  const pending = {}
  mock.mockImplementation((id) => new Promise((resolve, reject) => {
    pending[id] = { resolve, reject }
  }))
  return pending
}

/**
 * @param {string} path
 * @param {Record<string, any>} [getters]
 */
async function mountWatch(path, getters = {}) {
  const setAppTitle = vi.fn()
  const values = {
    getBackendPreference: 'local',
    getBackendFallback: false,
    getCurrentInvidiousInstanceUrl: 'https://example.com',
    getDefaultVideoFormat: 'dash',
    getDefaultViewingMode: 'default',
    getDefaultInterval: 5,
    getDefaultPlayback: 1,
    getDefaultAutoplayInterruptionIntervalHours: 3,
    getForbiddenTitles: '[]',
    getChannelsHiddenIdSet: new Set(),
    getHistoryCacheById: {},
    getPlaylist: () => undefined,
    getPlaylistsReady: true,
    getPlayNextVideo: false,
    getAutoplayPlaylists: true,
    getHideChapters: true,
    getShowFamilyFriendlyOnly: false,
    getThumbnailPreference: '',
    ...getters,
  }
  const store = createStore({
    getters: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, () => value])),
    mutations: { setAppTitle: (_, title) => setAppTitle(title) },
    actions: { updateSubscriptionDetails: () => {} },
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/watch/:id', component: Watch },
      { path: '/other', component: stub() },
    ],
  })
  await router.push(path)

  const wrapper = mountComponent(RouterView, { store, global: { plugins: [router], stubs } })
  await flushPromises()
  return { router, setAppTitle, wrapper, watch: wrapper.findComponent(Watch) }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  destroyPlayer.mockImplementation(async () => ({
    startNextVideoInFullscreen: false,
    startNextVideoInFullwindow: false,
    startNextVideoInPip: false,
  }))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Watch loads', () => {
  it('loads the latest video when the route changes again during a reload', async () => {
    const responses = deferResponses(getLocalVideoInfo)
    const { router, watch } = await mountWatch('/watch/a')
    responses.a.resolve(localVideo('a'))
    await flushPromises()

    await router.push('/watch/b')
    await flushPromises()
    await router.push('/watch/c')
    await flushPromises()

    responses.b.resolve(localVideo('b'))
    await flushPromises()
    expect(watch.vm.videoTitle).toBe('')

    responses.c.resolve(localVideo('c'))
    await flushPromises()
    expect(watch.vm.videoId).toBe('c')
    expect(watch.vm.videoTitle).toBe('c')
    expect(watch.vm.isLoading).toBe(false)
  })

  it('loads only the latest video when the route changes while the player is destroyed', async () => {
    getLocalVideoInfo.mockImplementation(async (id) => localVideo(id))
    const { router, watch } = await mountWatch('/watch/a')

    let finishDestroying
    destroyPlayer.mockImplementation(() => new Promise((resolve) => { finishDestroying = resolve }))
    await router.push('/watch/b')
    await flushPromises()
    await router.push('/watch/c')
    await flushPromises()
    finishDestroying({ startNextVideoInFullscreen: true, startNextVideoInFullwindow: false, startNextVideoInPip: false })
    await flushPromises()

    expect(getLocalVideoInfo.mock.calls.map(([id]) => id)).toEqual(['a', 'c'])
    expect(destroyPlayer).toHaveBeenCalledTimes(1)
    expect(watch.vm.startNextVideoInFullscreen).toBe(true)
    expect(watch.vm.videoTitle).toBe('c')
  })

  it('does not load twice when the same route is reloaded during a reload', async () => {
    const responses = deferResponses(getLocalVideoInfo)
    const { router, watch } = await mountWatch('/watch/a')
    await router.push('/watch/b')
    await flushPromises()

    await watch.vm.reloadView()
    responses.b.resolve(localVideo('b'))
    await flushPromises()

    expect(getLocalVideoInfo.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
    expect(watch.vm.videoTitle).toBe('b')
  })

  it.each([
    ['local', getLocalVideoInfo, localVideo],
    ['invidious', invidiousGetVideoInformation, invidiousVideo],
  ])('ignores a late %s response for the previous video', async (backend, mock, video) => {
    const responses = deferResponses(mock)
    const { router, watch } = await mountWatch('/watch/a', { getBackendPreference: backend })
    await router.push('/watch/b')
    await flushPromises()

    responses.b.resolve(video('b'))
    await flushPromises()
    responses.a.resolve(video('a'))
    await flushPromises()

    expect(watch.vm.videoTitle).toBe('b')
    expect(watch.vm.errorMessage).toBeNull()
  })

  it.each([
    ['local', getLocalVideoInfo, invidiousGetVideoInformation],
    ['invidious', invidiousGetVideoInformation, getLocalVideoInfo],
  ])('does not fall back when a stale %s load fails', async (backend, mock, fallback) => {
    const responses = deferResponses(mock)
    const { router, watch } = await mountWatch('/watch/a', { getBackendPreference: backend, getBackendFallback: true })
    await router.push('/watch/b')
    await flushPromises()

    responses.a.reject(new Error('failed'))
    await flushPromises()

    expect(fallback).not.toHaveBeenCalled()
    expect(watch.vm.errorMessage).toBeNull()
    expect(watch.vm.isLoading).toBe(true)
  })

  it('does not change the title after the page was left', async () => {
    const responses = deferResponses(getLocalVideoInfo)
    const { router, setAppTitle } = await mountWatch('/watch/a')
    await router.push('/other')
    setAppTitle.mockClear()

    responses.a.resolve(localVideo('a'))
    await flushPromises()

    expect(setAppTitle).not.toHaveBeenCalled()
  })

  it('stops the autoplay interruption timer when the page is left', async () => {
    getLocalVideoInfo.mockImplementation(async (id) => localVideo(id))
    const { router, watch } = await mountWatch('/watch/a')
    const clear = vi.spyOn(globalThis, 'clearTimeout')
    const timer = watch.vm.autoplayInterruptionTimeout

    await router.push('/other')

    expect(clear).toHaveBeenCalledWith(timer)
  })
})

describe('Watch videos that cannot be played', () => {
  it('shows an error and continues with the playlist when there are no formats', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    getLocalVideoInfo.mockImplementation(async (id) => localVideo(id, { streaming: false }))
    const { watch } = await mountWatch('/watch/a?playlistId=PL1')

    expect(watch.vm.isLoading).toBe(false)
    expect(watch.vm.errorMessage).toContain('missing formats')

    vi.advanceTimersByTime(5_000)
    expect(playNextVideo).toHaveBeenCalledTimes(1)
  })

  it('skips a hidden video in a playlist without showing the sidebar', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    getLocalVideoInfo.mockImplementation(async (id) => localVideo(id, { familySafe: false }))
    const { wrapper } = await mountWatch('/watch/a?playlistId=PL1', { getShowFamilyFriendlyOnly: true })

    expect(wrapper.find('.age-restricted-stub').exists()).toBe(true)
    expect(wrapper.find('.player-stub').exists()).toBe(false)
    expect(wrapper.find('.recommendations-stub').exists()).toBe(false)
    expect(wrapper.find('.sidebarArea').element.style.display).toBe('none')

    vi.advanceTimersByTime(5_000)
    expect(playNextVideo).toHaveBeenCalledTimes(1)
  })

  it('keeps the playlist mounted between videos when only family friendly videos are shown', async () => {
    getLocalVideoInfo.mockImplementation(async (id) => localVideo(id))
    const { router } = await mountWatch('/watch/a?playlistId=PL1', { getShowFamilyFriendlyOnly: true })
    await router.push('/watch/b?playlistId=PL1')
    await flushPromises()

    expect(playlistMounted).toHaveBeenCalledTimes(1)
  })
})
