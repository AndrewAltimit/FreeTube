// Checks that the native picture-in-picture window resizes from all four corners, by dragging each one with the
// real mouse pointer. Synthetic window messages don't reproduce the problem this guards against: Electron 42 to 45
// leave a mute button over the top left corner (see src/main/chromiumFeatures.js).
//
// It plays a clip it records itself, so it needs neither the app nor YouTube. Windows only. It takes over the
// pointer for a few seconds, and waits for the machine to be idle first.
//
// Usage: pnpm run e2e:pip [-- --stock]
//   --stock leaves Chromium's features alone, to see whether an Electron upgrade made the workaround unnecessary
//
// Exit code 0 means every corner resized the window, 1 that one didn't, 2 that the check couldn't run.

import { app, BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { buildDisableFeaturesValue } from '../../src/main/chromiumFeatures.js'

if (process.platform !== 'win32') {
  console.error('This check drives the pointer through Win32 and only runs on Windows')
  process.exit(2)
}

const directory = mkdtempSync(path.join(tmpdir(), 'freetube-pip-'))
app.setPath('userData', directory)

const PAGE = `<title>PiP corner check</title>
<canvas width="640" height="360"></canvas><video loop></video>
<script>
async function prepare() {
  const canvas = document.querySelector('canvas')
  const video = document.querySelector('video')
  const context = canvas.getContext('2d')
  let hue = 0
  const timer = setInterval(() => {
    context.fillStyle = 'hsl(' + (hue++ % 360) + ', 80%, 50%)'
    context.fillRect(0, 0, 640, 360)
  }, 40)

  const audio = new AudioContext()
  const destination = audio.createMediaStreamDestination()
  audio.createOscillator().connect(destination)
  const stream = canvas.captureStream(25)
  stream.addTrack(destination.stream.getAudioTracks()[0])

  const chunks = []
  const recorder = new MediaRecorder(stream)
  recorder.ondataavailable = event => chunks.push(event.data)
  recorder.start()
  await new Promise(resolve => setTimeout(resolve, 2500))
  await new Promise(resolve => { recorder.onstop = resolve; recorder.stop() })
  clearInterval(timer)

  video.src = URL.createObjectURL(new Blob(chunks))
  await video.play()
}
</script>`

async function run() {
  if (!process.argv.includes('--stock')) {
    app.commandLine.appendSwitch('disable-features', buildDisableFeaturesValue(''))
  }

  await app.whenReady()

  const page = path.join(directory, 'page.html')
  writeFileSync(page, PAGE)
  const window = new BrowserWindow({ width: 700, height: 500 })
  await window.loadFile(page)
  await window.webContents.executeJavaScript('prepare()', true)
  // A separate call, because recording the clip outlasts the user activation the first one grants
  await window.webContents.executeJavaScript('document.querySelector("video").requestPictureInPicture().then(() => true)', true)
  await new Promise(resolve => setTimeout(resolve, 1000))

  return await new Promise((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'pip-corners.ps1'), '-AppPid', String(process.pid)],
      (error, stdout, stderr) => {
        console.log(stdout.trim())
        if (stderr) { console.error(stderr.trim()) }
        resolve(error ? (error.code === 1 ? 1 : 2) : 0)
      }
    )
  })
}

run()
  .catch((error) => {
    console.error(error)
    return 2
  })
  .then((code) => {
    app.once('quit', () => {
      try {
        rmSync(directory, { recursive: true, force: true })
      } catch {
        // Chromium may still hold a file in it; it is in the temp directory either way
      }
    })
    process.exitCode = code
    app.exit(code)
  })
