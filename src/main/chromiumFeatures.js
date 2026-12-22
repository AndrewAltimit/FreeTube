/**
 * Chromium features that are turned off for the whole app.
 *
 * `PictureInPictureMuteControl`: Electron 42 to 45 never position the mute button of the native
 * picture-in-picture window, so it sits on top of the title in the top left corner and takes the
 * clicks that should start resizing the window from there (electron/electron#56006). The fix is only in
 * Electron 46 and later, so remove this entry when upgrading to it.
 */
export const DISABLED_CHROMIUM_FEATURES = ['PictureInPictureMuteControl']

/**
 * `appendSwitch` replaces an earlier value of the same switch, so features the user disabled on the
 * command line have to be carried over.
 * @param {string} existingValue the current value of the `disable-features` switch, empty if it isn't set
 * @returns {string}
 */
export function buildDisableFeaturesValue(existingValue) {
  const existing = existingValue.split(',').map(feature => feature.trim()).filter(Boolean)

  return [...new Set([...existing, ...DISABLED_CHROMIUM_FEATURES])].join(',')
}
