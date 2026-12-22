/**
 * Removes the freetube:// protocol if present
 * @param {string} arg
 */
export function baseUrl(arg) {
  let newArg = arg.replace('freetube://', '')
  // add support for authority free url
    .replace('freetube:', '')

  // fix for Qt URL, like `freetube://https//www.youtube.com/watch?v=...`
  // For details see https://github.com/FreeTubeApp/FreeTube/pull/3119
  if (newArg.startsWith('https') && newArg.charAt(5) !== ':') {
    newArg = 'https:' + newArg.substring(5)
  }
  return newArg
}

/**
 * @param {string[]} argv
 * @returns {string | null} the link FreeTube was opened with, which comes last
 */
export function getLinkUrl(argv) {
  // The first argument is the executable, and without a link the last one can be a flag
  if (argv.length > 1 && !argv[argv.length - 1].startsWith('-')) {
    return baseUrl(argv[argv.length - 1])
  } else {
    return null
  }
}

/**
 * @param {string | URL} url
 */
export function isFreeTubeUrl(url) {
  let url_

  if (url instanceof URL) {
    url_ = url
  } else {
    url_ = URL.parse(url)
  }

  if (process.env.NODE_ENV === 'development') {
    return url_ !== null && url_.protocol === 'http:' && url_.host === 'localhost:9080' && (url_.pathname === '/' || url_.pathname === '/index.html')
  } else {
    return url_ !== null && url_.protocol === 'app:' && url_.host === 'bundle' && (url_.pathname === '/' || url_.pathname === '/index.html')
  }
}
