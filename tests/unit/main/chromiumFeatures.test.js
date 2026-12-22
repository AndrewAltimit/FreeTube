import { describe, expect, it } from 'vitest'

import { buildDisableFeaturesValue } from '../../../src/main/chromiumFeatures.js'

describe('buildDisableFeaturesValue', () => {
  it('disables the mute button that blocks resizing the picture-in-picture window from its top left corner', () => {
    expect(buildDisableFeaturesValue('')).toBe('PictureInPictureMuteControl')
  })

  it('keeps the features disabled on the command line', () => {
    expect(buildDisableFeaturesValue('Foo, Bar<Trial,')).toBe('Foo,Bar<Trial,PictureInPictureMuteControl')
  })

  it('does not list a feature twice', () => {
    expect(buildDisableFeaturesValue('PictureInPictureMuteControl,Foo')).toBe('PictureInPictureMuteControl,Foo')
  })
})
