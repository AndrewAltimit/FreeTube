/**
 * Runs the cleanup once before the app quits, whichever way it quits. No Electron imports, so it can be unit tested.
 * @param {() => Promise<unknown>} cleanUp
 * @param {() => void} quit
 */
export function createQuitCleanup(cleanUp, quit) {
  /** @type {{ done: boolean, promise: Promise<void> } | null} */
  let current = null

  /**
   * @returns {Promise<void>} never rejects, a failed cleanup must not keep the app from quitting
   */
  function run() {
    if (current === null) {
      const started = { done: false, promise: null }
      started.promise = (async () => {
        try {
          await cleanUp()
        } catch (error) {
          console.error('cleanup before quitting failed', error)
        }
        started.done = true
      })()
      current = started
    }

    return current.promise
  }

  return {
    run,

    /** Call when a window opens, as there will be something to clean up again */
    reset() {
      current = null
    },

    /**
     * Holds up quitting until the cleanup is done, then quits again.
     * @param {{ preventDefault: () => void }} event
     */
    handleWillQuit(event) {
      if (current?.done) { return }

      event.preventDefault()
      run().then(quit)
    }
  }
}
