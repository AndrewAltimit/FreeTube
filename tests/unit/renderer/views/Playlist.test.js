import { expect, it, vi } from 'vitest'

import { mountComponent } from '../components/helpers/mount.js'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('../store/helpers/renderer-mocks.js')).createRouterMock())
vi.mock('vue-router', async (importOriginal) => ({
  ...await importOriginal(),
  onBeforeRouteLeave: () => {},
  useRoute: () => ({ params: { id: 'p' }, query: { playlistType: 'user' } }),
  useRouter: () => ({}),
}))
vi.mock('../../../../src/renderer/helpers/api/local', () => ({}))
vi.mock('../../../../src/renderer/store/index', () => {
  const playlist = {
    _id: 'p',
    playlistName: 'Playlist',
    lastUpdatedAt: 1,
    videos: [
      { videoId: 'long', playlistItemId: '1', title: 'Long', lengthSeconds: null },
      { videoId: 'short', playlistItemId: '2', title: 'Short', lengthSeconds: 10 },
    ],
  }
  return {
    default: {
      getters: {
        getPlaylist: () => playlist,
        getPlaylistsReady: true,
        getUserPlaylistSortOrder: 'video_duration_ascending',
        getHistoryCacheById: { long: { videoId: 'long', lengthSeconds: 500 } },
        getListType: 'grid',
      },
      commit: () => {},
      dispatch: () => {},
    },
  }
})

const { default: Playlist } = await import('../../../../src/renderer/views/Playlist/Playlist.vue')

it('sorts a user playlist by duration using the watch history for missing durations', async () => {
  const wrapper = mountComponent(Playlist, { shallow: true, global: { renderStubDefaultSlot: true } })
  // Loading the playlist is debounced
  const info = await vi.waitUntil(() => {
    const component = wrapper.findComponent({ name: 'PlaylistInfo' })
    return component.exists() && component
  })

  const sorted = info.props('sortedVideos')
  expect(sorted.map(({ videoId, lengthSeconds }) => [videoId, lengthSeconds])).toEqual([['short', 10], ['long', 500]])
})
