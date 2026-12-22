import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { baseUrl, getLinkUrl } from '../../../src/main/utils.js'
import { THEME_BACKGROUNDS } from '../../../src/main/themeBackgrounds.js'
import { DARK_BASE_THEMES, LIGHT_BASE_THEMES } from '../../../src/constants.js'

describe('getLinkUrl', () => {
  it('returns the last argument without the freetube protocol', () => {
    expect(getLinkUrl(['FreeTube.exe', 'freetube://https://youtu.be/aaaaaaaaaaa'])).toBe('https://youtu.be/aaaaaaaaaaa')
    expect(getLinkUrl(['FreeTube.exe', '--new-window', 'https://youtu.be/aaaaaaaaaaa'])).toBe('https://youtu.be/aaaaaaaaaaa')
  })

  // Regression: a flag counted as a link, which skipped the startup update
  it('returns null without a link', () => {
    expect(getLinkUrl(['FreeTube.exe'])).toBeNull()
    expect(getLinkUrl(['FreeTube.exe', '--new-window'])).toBeNull()
  })

  it('baseUrl repairs Qt style URLs', () => {
    expect(baseUrl('freetube://https//www.youtube.com/watch?v=a')).toBe('https://www.youtube.com/watch?v=a')
  })
})

describe('THEME_BACKGROUNDS', () => {
  const css = readFileSync('src/renderer/themes.css', 'utf-8')

  /** @param {string} color */
  const expandHex = (color) => color.length === 4 ? color.replaceAll(/[\da-f]/gi, '$&$&') : color

  // Regression: the names were kebab-case, so most themes got the system colour
  it.each([...LIGHT_BASE_THEMES, ...DARK_BASE_THEMES])('%s matches --bg-color in themes.css', (theme) => {
    const block = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .find(([, selectors, body]) => selectors.split(',').some(s => s.trim().endsWith(`.${theme}`)) && /\s--bg-color:/.test(body))

    expect(THEME_BACKGROUNDS[theme]).toBe(expandHex(block[2].match(/\s--bg-color:\s*([^;]+);/)[1]))
  })
})
