import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestStore } from './helpers/create-test-store.js'
import invidious from '../../../../src/renderer/store/modules/invidious.js'

vi.mock('../../../../src/renderer/i18n/index.js', async () =>
  (await import('./helpers/renderer-mocks.js')).createI18nMock())
vi.mock('../../../../src/renderer/router/index.js', async () =>
  (await import('./helpers/renderer-mocks.js')).createRouterMock())

let store

beforeEach(() => {
  store = createTestStore({ modules: { invidious } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function selectInstance(value) {
  store.commit('setCurrentInvidiousInstance', value)
  return {
    instance: store.getters.getCurrentInvidiousInstance,
    url: store.getters.getCurrentInvidiousInstanceUrl,
    authorization: store.getters.getCurrentInvidiousInstanceAuthorization,
  }
}

function decodeBasic(authorization) {
  expect(authorization).toMatch(/^Basic /)
  const bytes = Uint8Array.from(atob(authorization.slice('Basic '.length)), char => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

describe('setCurrentInvidiousInstance', () => {
  it('uses instances without credentials as they are', () => {
    expect(selectInstance('https://invidious.example')).toEqual({
      instance: 'https://invidious.example',
      url: 'https://invidious.example',
      authorization: null,
    })
  })

  it.each([
    ['https://user:pass@invidious.example', 'https://invidious.example', 'user:pass'],
    ['https://user:pass@invidious.example/', 'https://invidious.example', 'user:pass'],
    ['http://user:pass@localhost:3000/invidious', 'http://localhost:3000/invidious', 'user:pass'],
    ['https://user@invidious.example', 'https://invidious.example', 'user:'],
    ['https://:pass@invidious.example', 'https://invidious.example', ':pass'],
  ])('moves the credentials of %s into the authorization header', (value, url, credentials) => {
    const result = selectInstance(value)
    // the setting keeps the credentials, requests are made to the URL without them
    expect(result.instance).toBe(value)
    expect(result.url).toBe(url)
    expect(decodeBasic(result.authorization)).toBe(credentials)
  })

  it.each([
    ['https://user:p%40ss@invidious.example', 'user:p@ss'],
    ['https://user:pässword@invidious.example', 'user:pässword'],
    ['https://user:100%@invidious.example', 'user:100%'],
  ])('decodes percent-encoded credentials in %s', (value, credentials) => {
    expect(decodeBasic(selectInstance(value).authorization)).toBe(credentials)
  })

  it('drops the authorization when switching to an instance without credentials', () => {
    selectInstance('https://user:pass@invidious.example')
    expect(selectInstance('https://other.example').authorization).toBeNull()
  })

  it.each([[''], ['not a url']])('keeps the invalid value "%s" without throwing', (value) => {
    expect(selectInstance(value)).toEqual({ instance: value, url: value, authorization: null })
  })
})

describe('instance list', () => {
  const instance = (name, overrides = {}) => [name, { api: true, cors: true, uri: `https://${name}`, ...overrides }]

  function mockJson(json) {
    const fetchMock = vi.fn(async () => ({ json: async () => json }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('keeps clearnet instances with an API and strips trailing slashes', async () => {
    const fetchMock = mockJson([
      instance('a.example', { uri: 'https://a.example/' }),
      // the Local API build is not bound by CORS
      instance('nocors.example', { cors: false }),
      instance('noapi.example', { api: false }),
      instance('unknownapi.example', { api: null }),
      instance('hidden.onion'),
      instance('hidden.i2p'),
    ])

    await store.dispatch('fetchInvidiousInstances')
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.invidious.io/instances.json')
    expect(store.getters.getInvidiousInstancesList).toEqual(['https://a.example', 'https://nocors.example'])
  })

  it('keeps the current list when no instance is usable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    store.commit('setInvidiousInstancesList', ['https://static.example'])
    mockJson([instance('noapi.example', { api: false })])

    await store.dispatch('fetchInvidiousInstances')
    expect(store.getters.getInvidiousInstancesList).toEqual(['https://static.example'])
    expect(warn).toHaveBeenCalled()
  })

  it.each([
    [new TypeError('offline')],
    [new DOMException('timed out', 'TimeoutError')],
  ])('keeps the current list when the request fails with %s', async (error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    store.commit('setInvidiousInstancesList', ['https://static.example'])
    vi.stubGlobal('fetch', vi.fn(async () => { throw error }))

    await store.dispatch('fetchInvidiousInstances')
    expect(store.getters.getInvidiousInstancesList).toEqual(['https://static.example'])
    expect(log).toHaveBeenCalled()
  })

  it('reads the bundled list', async () => {
    const fetchMock = mockJson([{ url: 'https://a.example', cors: true }, { url: 'https://b.example', cors: false }])
    await store.dispatch('fetchInvidiousInstancesFromFile')
    expect(String(fetchMock.mock.calls[0][0])).toContain('/static/invidious-instances.json')
    expect(store.getters.getInvidiousInstancesList).toEqual(['https://a.example', 'https://b.example'])
  })

  it('picks a random instance from the list', async () => {
    store.commit('setInvidiousInstancesList', ['https://a.example', 'https://b.example'])
    vi.spyOn(Math, 'random').mockReturnValue(0.9)
    await store.dispatch('setRandomCurrentInvidiousInstance')
    expect(store.getters.getCurrentInvidiousInstanceUrl).toBe('https://b.example')
  })
})
