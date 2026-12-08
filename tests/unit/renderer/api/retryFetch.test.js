import { describe, expect, it, vi } from 'vitest'

import { withInnertubeRetry } from '../../../../src/renderer/helpers/api/retryFetch.js'

const BROWSE_URL = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false&alt=json'
const NO_DELAYS = [0, 0]

function mockFetch(...statuses) {
  const fetchFunc = vi.fn()
  for (const status of statuses) {
    fetchFunc.mockResolvedValueOnce(new Response('{}', { status }))
  }
  return fetchFunc
}

describe('withInnertubeRetry', () => {
  it('retries an InnerTube request that YouTube answers with a transient 500', async () => {
    const fetchFunc = mockFetch(500, 200)
    const init = { method: 'POST', body: '{"browseId":"UC123"}' }

    const response = await withInnertubeRetry(fetchFunc, NO_DELAYS)(new Request(BROWSE_URL, { method: 'POST' }), init)

    expect(response.status).toBe(200)
    expect(fetchFunc).toHaveBeenCalledTimes(2)
    expect(fetchFunc.mock.calls[1][1]).toBe(init)
  })

  it('accepts string and URL inputs', async () => {
    const fetchFunc = mockFetch(503, 502, 200, 504, 200)
    const wrapped = withInnertubeRetry(fetchFunc, NO_DELAYS)

    expect((await wrapped(BROWSE_URL)).status).toBe(200)
    expect((await wrapped(new URL(BROWSE_URL))).status).toBe(200)
    expect(fetchFunc).toHaveBeenCalledTimes(5)
  })

  it('gives up after the configured retries and returns the last response', async () => {
    const fetchFunc = mockFetch(500, 500, 500)

    const response = await withInnertubeRetry(fetchFunc, NO_DELAYS)(BROWSE_URL)

    expect(response.status).toBe(500)
    expect(fetchFunc).toHaveBeenCalledTimes(3)
  })

  it('does not retry client errors', async () => {
    const fetchFunc = mockFetch(400)

    const response = await withInnertubeRetry(fetchFunc, NO_DELAYS)(BROWSE_URL)

    expect(response.status).toBe(400)
    expect(fetchFunc).toHaveBeenCalledTimes(1)
  })

  it('does not retry requests outside the InnerTube API', async () => {
    const fetchFunc = mockFetch(500)

    const response = await withInnertubeRetry(fetchFunc, NO_DELAYS)('https://www.youtube.com/watch?v=abc')

    expect(response.status).toBe(500)
    expect(fetchFunc).toHaveBeenCalledTimes(1)
  })

  it('does not resend a request whose body is a stream', async () => {
    const fetchFunc = mockFetch(500)
    const request = new Request(BROWSE_URL, { method: 'POST', body: '{}' })

    const response = await withInnertubeRetry(fetchFunc, NO_DELAYS)(request)

    expect(response.status).toBe(500)
    expect(fetchFunc).toHaveBeenCalledTimes(1)
  })
})
