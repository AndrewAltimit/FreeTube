import { beforeEach, describe, expect, it, vi } from 'vitest'

import { generatePoToken } from '../../../src/main/poTokenGenerator.js'

const { potokenSession } = vi.hoisted(() => ({ potokenSession: { setProxy: null } }))

vi.mock('fs/promises', () => {
  const readFile = async () => 'export{a as default};'
  return { readFile, default: { readFile } }
})

vi.mock('../../../src/botGuardIntegrityToken.js', () => ({ runBotGuardUntilUsable: (run) => run() }))

vi.mock('electron', () => {
  const noop = () => {}

  Object.assign(potokenSession, {
    setPermissionCheckHandler: noop,
    setPermissionRequestHandler: noop,
    setUserAgent: noop,
    webRequest: { onBeforeSendHeaders: noop, onHeadersReceived: noop, onBeforeRequest: noop },
    closeAllConnections: async () => {},
    clearData: async () => {},
  })

  class WebContentsView {
    setBounds() {}
    webContents = {
      setWindowOpenHandler: noop,
      setAudioMuted: noop,
      debugger: { attach: noop, sendCommand: async () => {} },
      loadURL: async () => {},
      executeJavaScript: async () => 'token',
      close: noop,
    }
  }

  return {
    session: { fromPartition: () => potokenSession, defaultSession: { getUserAgent: () => 'UA' } },
    WebContentsView,
  }
})

beforeEach(() => {
  potokenSession.setProxy = vi.fn(async () => {})
})

describe('generatePoToken', () => {
  // Regression: the session outlives each run and was only ever given a proxy, never told to stop using it
  it('drops the proxy of an earlier run once the proxy is disabled', async () => {
    await generatePoToken('id', '{}', '{}', '{}', 'socks5://127.0.0.1:9050')
    await generatePoToken('id', '{}', '{}', '{}', undefined)

    expect(potokenSession.setProxy.mock.calls).toEqual([
      [{ proxyRules: 'socks5://127.0.0.1:9050' }],
      [{ mode: 'system' }],
    ])
  })
})
