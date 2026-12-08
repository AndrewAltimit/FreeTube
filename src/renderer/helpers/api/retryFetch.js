// YouTube's InnerTube API intermittently answers a valid request with a 5xx ("Internal error encountered.",
// reason "backendError"), most often when several requests go out at once, such as a subscriptions refresh.
// The same request succeeds when sent again, so retry those before YouTube.js turns the response into an error.

const RETRYABLE_STATUS_CODES = new Set([500, 502, 503, 504])
const INNERTUBE_API_PREFIX = 'https://www.youtube.com/youtubei/v1/'

export const RETRY_DELAYS_MS = [500, 1500]

function getUrl(input) {
  if (typeof input === 'string') {
    return input
  }

  return input instanceof URL ? input.href : input?.url
}

/**
 * A request can only be sent again if its body is not a stream that the first attempt consumed.
 * YouTube.js passes the body as a string in `init`, which is safe to resend.
 * @param {RequestInfo | URL} input
 * @param {RequestInit | undefined} init
 */
function canResend(input, init) {
  const body = init?.body

  if (body != null) {
    return typeof body === 'string' || body instanceof URLSearchParams || body instanceof ArrayBuffer || ArrayBuffer.isView(body)
  }

  return !(input instanceof Request) || input.body === null
}

/**
 * Wraps a fetch function so that InnerTube API requests answered with a transient 5xx are retried with a short backoff.
 * Other requests, and the last attempt's response, are returned unchanged.
 * @param {(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>} fetchFunc
 * @param {number[]} [delays] milliseconds to wait before each retry
 * @returns {(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>}
 */
export function withInnertubeRetry(fetchFunc, delays = RETRY_DELAYS_MS) {
  return async (input, init) => {
    const url = getUrl(input)

    if (!url?.startsWith(INNERTUBE_API_PREFIX) || !canResend(input, init)) {
      return fetchFunc(input, init)
    }

    let response = await fetchFunc(input, init)

    for (const delay of delays) {
      if (!RETRYABLE_STATUS_CODES.has(response.status)) {
        break
      }

      await new Promise(resolve => setTimeout(resolve, delay))
      response = await fetchFunc(input, init)
    }

    return response
  }
}
