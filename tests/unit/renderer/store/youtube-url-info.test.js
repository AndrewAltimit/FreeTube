// getYoutubeUrlInfo decides where every pasted or opened URL goes.

import { describe, expect, it, vi } from 'vitest'

import { createTestStore } from './helpers/create-test-store.js'
import utils from '../../../../src/renderer/store/modules/utils.js'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('./helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('./helpers/renderer-mocks.js')).createRouterMock())

const YT = 'https://www.youtube.com'
const VIDEO_ID = 'dQw4w9WgXcQ'
const CHANNEL_ID = 'UCfMJ2MchTSW2kWaT0kK94Yw'

function getInfo(url, settings = { backendPreference: 'local', hideChannelHome: false }) {
  const store = createTestStore({ modules: { utils }, stubs: { settings: { state: settings } } })
  return store.dispatch('getYoutubeUrlInfo', url)
}

describe('getYoutubeUrlInfo', () => {
  describe('videos', () => {
    it.each([
      [`${YT}/watch?v=${VIDEO_ID}`, null, null],
      [`https://m.youtube.com/watch?v=${VIDEO_ID}&t=42`, '42', null],
      [`${YT}/watch?v=${VIDEO_ID}&t=1h2m3s&list=PL1`, 3723, 'PL1'],
      [`${YT}/watch?list=PL1&v=${VIDEO_ID}`, null, 'PL1'],
      [`https://youtu.be/${VIDEO_ID}?si=abc&t=90s`, 90, null],
      [`https://youtu.be/${VIDEO_ID}?list=PL1`, null, 'PL1'],
      [`${YT}/embed/${VIDEO_ID}`, null, null],
      [`${YT}/shorts/${VIDEO_ID}`, null, null],
      [`${YT}/live/${VIDEO_ID}?t=5`, '5', null],
      [`https://invidious.example/watch?v=${VIDEO_ID}`, null, null],
      [`https://cadence.moe/cloudtube/video/${VIDEO_ID}`, null, null],
    ])('%s', async (url, timestamp, playlistId) => {
      expect(await getInfo(url)).toEqual({ urlType: 'video', videoId: VIDEO_ID, timestamp, playlistId })
    })
  })

  describe('playlists', () => {
    it.each([
      [`${YT}/playlist?list=PL1`, 'PL1', {}],
      [`${YT}/playlist/?list=PL1&si=abc`, 'PL1', { si: 'abc' }],
      [`${YT}/embed/videoseries?list=PL1`, 'PL1', {}],
      [`${YT}/embed?list=PL1`, 'PL1', {}],
    ])('%s', async (url, playlistId, query) => {
      expect(await getInfo(url)).toEqual({ urlType: 'playlist', playlistId, query })
    })

    it('treats shows as playlists', async () => {
      expect(await getInfo(`${YT}/show/VLPL1`)).toEqual({ urlType: 'playlist', playlistId: 'PL1' })
    })
  })

  describe('searches', () => {
    const defaults = { prioritize: 'relevance', time: '', type: 'all', duration: '', features: [] }

    it.each([
      [`${YT}/results?search_query=cats+and%20dogs`, 'cats and dogs', {}],
      [`${YT}/results/?search_query=cats&sp=abc`, 'cats', { sp: 'abc' }],
      ['https://redirect.invidious.io/search?q=cats&type=video', 'cats', { type: 'video' }],
      ['https://redirect.invidious.io/search/?q=cats', 'cats', {}],
    ])('%s', async (url, searchQuery, query) => {
      expect(await getInfo(url)).toEqual({ urlType: 'search', searchQuery, query: { ...defaults, ...query } })
    })
  })

  describe('hashtags, clips and posts', () => {
    it.each([
      [`${YT}/hashtag/cats`, { urlType: 'hashtag', hashtag: 'cats' }],
      [`${YT}/hashtag/cats/`, { urlType: 'hashtag', hashtag: 'cats' }],
      [`${YT}/clip/UgkxClip_-1`, { urlType: 'clip', clipId: 'UgkxClip_-1' }],
      [`${YT}/post/UgkxPost`, { urlType: 'post', postId: 'UgkxPost', query: { authorId: null } }],
      [`${YT}/post/UgkxPost?ucid=${CHANNEL_ID}`, { urlType: 'post', postId: 'UgkxPost', query: { authorId: CHANNEL_ID } }],
      [`${YT}/channel/${CHANNEL_ID}/community?lb=UgkxPost`, { urlType: 'post', postId: 'UgkxPost', query: { authorId: CHANNEL_ID } }],
      [`${YT}/channel/${CHANNEL_ID}/posts?lb=UgkxPost`, { urlType: 'post', postId: 'UgkxPost', query: { authorId: CHANNEL_ID } }],
    ])('%s', async (url, expected) => {
      expect(await getInfo(url)).toEqual(expected)
    })
  })

  describe('channels', () => {
    it.each([
      [`/channel/${CHANNEL_ID}`, CHANNEL_ID],
      ['/c/YouTubeCreators', 'YouTubeCreators'],
      ['/user/ufoludek', 'ufoludek'],
      ['/@handle', '@handle'],
      ['/@handle/', '@handle'],
      ['/LegacyName', 'LegacyName'],
      // names that contain the search paths
      ['/@research', '@research'],
      ['/c/jobsearch', 'jobsearch'],
      ['/resultsdaily', 'resultsdaily'],
    ])('%s', async (path, channelId) => {
      expect(await getInfo(YT + path)).toEqual({ urlType: 'channel', channelId, subPath: 'home', url: YT + path })
    })

    it('accepts a bare handle', async () => {
      expect(await getInfo('@some.handle-1')).toEqual({
        urlType: 'channel', channelId: '@some.handle-1', subPath: 'home', url: `${YT}/@some.handle-1`,
      })
    })

    it.each([
      ['videos', 'videos'],
      ['shorts', 'shorts'],
      ['live', 'live'],
      ['streams', 'live'],
      ['playlists', 'playlists'],
      ['podcasts', 'podcasts'],
      ['courses', 'courses'],
      ['shows', 'shows'],
      ['releases', 'releases'],
      ['about', 'about'],
      ['channels', 'about'],
      ['community', 'community'],
      ['posts', 'community'],
      ['featured', 'home'],
      ['join', 'home'],
    ])('maps the %s tab to %s', async (tab, subPath) => {
      expect(await getInfo(`${YT}/@handle/${tab}`)).toMatchObject({ urlType: 'channel', channelId: '@handle', subPath })
    })

    it.each([
      [{ backendPreference: 'invidious', hideChannelHome: false }],
      [{ backendPreference: 'local', hideChannelHome: true }],
    ])('defaults to the videos tab with %o', async (settings) => {
      expect((await getInfo(`${YT}/@handle`, settings)).subPath).toBe('videos')
    })

    it('points Invidious channel URLs at youtube.com', async () => {
      expect((await getInfo(`https://invidious.example/channel/${CHANNEL_ID}`)).url).toBe(`${YT}/channel/${CHANNEL_ID}`)
    })
  })

  describe('feeds', () => {
    it.each([
      ['trending', 'trending'],
      ['subscriptions', 'subscriptions'],
      ['history', 'history'],
      ['playlists', 'userplaylists'],
      ['you', 'userplaylists'],
      ['library', 'userplaylists'],
    ])('/feed/%s -> %s', async (feed, urlType) => {
      expect(await getInfo(`${YT}/feed/${feed}`)).toEqual({ urlType })
    })
  })

  it.each([
    [YT],
    [`${YT}/playlist`],
    [`${YT}/results`],
    [`${YT}/@handle/unknowntab`],
    [`${YT}/feed/explore`],
    // YouTube's list of subscribed channels, not a channel called "feed"
    [`${YT}/feed/channels`],
  ])('%s is unknown', async (url) => {
    expect(await getInfo(url)).toEqual({ urlType: 'unknown' })
  })

  it.each([
    ['cats and dogs'],
    [''],
    ['@ab'],
    ['www.youtube.com/@handle'],
  ])('"%s" is not a URL', async (text) => {
    expect(await getInfo(text)).toEqual({ urlType: 'invalid_url' })
  })
})
