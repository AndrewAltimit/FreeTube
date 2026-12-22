import { flushPromises, shallowMount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestI18n } from './components/helpers/mount.js'
import App from '../../../src/renderer/App.vue'

const mocks = vi.hoisted(() => ({ store: { getters: {} } }))

vi.mock('../../../src/renderer/store/index.js', () => ({ default: mocks.store }))
vi.mock('../../../src/renderer/i18n/index.js', () => ({ loadLocale: () => {} }))
vi.mock('../../../src/renderer/helpers/utils.js', () => ({}))
vi.mock('../../../src/renderer/helpers/api/local.js', () => ({}))
vi.mock('../../../src/renderer/helpers/api/invidious.js', () => ({}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/subscriptions', meta: {} }),
  useRouter: () => ({}),
}))
// Only their presence matters here, and loading them pulls in most of the app
vi.mock('../../../src/renderer/components/TopNav/TopNav.vue', () => ({ default: { name: 'TopNav', render: () => null } }))
vi.mock('../../../src/renderer/components/SideNav/SideNav.vue', () => ({ default: { name: 'SideNav', render: () => null } }))
vi.mock('../../../src/renderer/components/FtPlaylistAddVideoPrompt/FtPlaylistAddVideoPrompt.vue', () => ({ default: {} }))
vi.mock('../../../src/renderer/components/FtCreatePlaylistPrompt/FtCreatePlaylistPrompt.vue', () => ({ default: {} }))
vi.mock('../../../src/renderer/components/FtKeyboardShortcutPrompt/FtKeyboardShortcutPrompt.vue', () => ({ default: {} }))
vi.mock('../../../src/renderer/components/FtSearchFilters/FtSearchFilters.vue', () => ({ default: {} }))

/** @param {boolean} profilesLoaded */
async function mountApp(profilesLoaded) {
  mocks.store.dispatch.mockImplementation(async (action) => action === 'grabAllProfiles' ? profilesLoaded : undefined)
  const wrapper = shallowMount(App, {
    global: {
      plugins: [createTestI18n()],
      stubs: { RouterView: true, FtFlexBox: { template: '<div><slot /></div>' } },
    },
  })
  await flushPromises()
  return wrapper
}

describe('App startup', () => {
  beforeEach(() => {
    mocks.store.dispatch = vi.fn()
    mocks.store.commit = vi.fn()
  })

  it('shows the UI and loads the other data once the profiles are loaded', async () => {
    const wrapper = await mountApp(true)

    expect(wrapper.findComponent({ name: 'TopNav' }).exists()).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(mocks.store.dispatch).toHaveBeenCalledWith('grabAllSubscriptions')
  })

  it('shows an error instead of the UI when the profiles could not be loaded', async () => {
    const wrapper = await mountApp(false)

    expect(wrapper.findComponent({ name: 'TopNav' }).exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').text()).toContain('Profile.Profiles could not be loaded')
    expect(mocks.store.dispatch).not.toHaveBeenCalledWith('grabAllSubscriptions')
  })
})
