#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const SHOWREEL_DIR = path.join(ROOT_DIR, 'public', 'showreel')
const MANIFEST_PATH = path.join(SHOWREEL_DIR, 'manifest.json')
const VALID_CHAPTERS = new Set(['sync', 'screen', 'pose'])

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    if (key === 'mirror') {
      args.mirror = true
      continue
    }
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      args[key] = next
      i += 1
    } else {
      args[key] = 'true'
    }
  }
  return args
}

function transcodeWebMp4(inputPath, outputPath, options = {}) {
  const vfFilters = [
    "scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease",
    'pad=ceil(iw/2)*2:ceil(ih/2)*2',
  ]
  if (options.mirror) {
    vfFilters.unshift('hflip')
  }
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      inputPath,
      '-an',
      '-vf',
      vfFilters.join(','),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'medium',
      '-crf',
      '23',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { stdio: 'inherit' },
  )
}

function transcodeScreenMp4(inputPath, outputPath, options = {}) {
  const fps = options.fps && Number.isFinite(Number(options.fps)) ? Number(options.fps) : 60
  const padBg = options.padBg || '#070b13'
  const vfFilters = [
    `fps=${fps}`,
    'scale=586:1274:force_original_aspect_ratio=decrease',
    `pad=586:1274:(ow-iw)/2:0:${padBg}`,
  ]
  if (options.crop) {
    vfFilters.unshift(`crop=${options.crop}`)
  }
  const ffArgs = ['-y', '-i', inputPath]
  if (options.start !== undefined && Number.isFinite(Number(options.start))) {
    ffArgs.push('-ss', String(options.start))
  }
  if (options.duration !== undefined && Number.isFinite(Number(options.duration))) {
    ffArgs.push('-t', String(options.duration))
  }
  ffArgs.push(
    '-an',
    '-fps_mode',
    'cfr',
    '-vf',
    vfFilters.join(','),
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level',
    '4.2',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'slow',
    '-crf',
    '20',
    '-maxrate',
    '2400k',
    '-bufsize',
    '4800k',
    '-g',
    String(fps),
    '-keyint_min',
    String(fps),
    '-sc_threshold',
    '0',
    '-movflags',
    '+faststart',
    outputPath,
  )
  execFileSync('ffmpeg', ffArgs, { stdio: 'inherit' })
}

function extractPosterJpg(videoPath, posterPath, seekSec = '0.5') {
  execFileSync(
    'ffmpeg',
    ['-y', '-ss', seekSec, '-i', videoPath, '-frames:v', '1', '-q:v', '3', posterPath],
    { stdio: 'inherit' },
  )
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const chapter = args.chapter
  const isScreenMode = args.mode === 'screen'
  const videoPath = args.video ? path.resolve(args.video) : null
  const screenPath = args.screen ? path.resolve(args.screen) : null

  if (!VALID_CHAPTERS.has(chapter)) {
    console.error(
      'Usage: node scripts/install-showreel-clip.mjs --chapter <sync|screen|pose> [--mode <video|composite|screen>] --video <path> [--screen <path>] [--track <path>] [--offset <ms>] [--mirror] [--crop <w:h:x:y>] [--start <sec>] [--duration <sec>] [--fps <num>]',
    )
    process.exit(1)
  }

  mkdirSync(SHOWREEL_DIR, { recursive: true })

  let entry
  if (isScreenMode) {
    if (!screenPath || !existsSync(screenPath)) {
      console.error('Usage (--mode screen): --chapter <sync|screen|pose> --mode screen --screen <path> [--crop <w:h:x:y>] [--start <sec>] [--duration <sec>] [--fps <num>]')
      process.exit(1)
    }
    const outScreenMp4 = path.join(SHOWREEL_DIR, `${chapter}-screen.mp4`)
    const outPoster = path.join(SHOWREEL_DIR, `${chapter}-poster.jpg`)
    transcodeScreenMp4(screenPath, outScreenMp4, {
      crop: args.crop,
      padBg: args['pad-bg'],
      start: args.start,
      duration: args.duration,
      fps: args.fps,
    })
    extractPosterJpg(outScreenMp4, outPoster, args['poster-at'] ?? '1.1')
    entry = {
      mode: 'screen',
      screenVideoUrl: `./showreel/${chapter}-screen.mp4`,
      posterUrl: `./showreel/${chapter}-poster.jpg`,
    }
  } else {
    if (!videoPath || !existsSync(videoPath)) {
      console.error(
        'Usage: node scripts/install-showreel-clip.mjs --chapter <sync|screen|pose> --video <path> [--track <path>] [--screen <path>] [--mode <composite|video>] [--offset <ms>] [--mirror]',
      )
      process.exit(1)
    }

    const outMp4 = path.join(SHOWREEL_DIR, `${chapter}.mp4`)
    const outPoster = path.join(SHOWREEL_DIR, `${chapter}-poster.jpg`)
    transcodeWebMp4(videoPath, outMp4, { mirror: Boolean(args.mirror) })
    extractPosterJpg(outMp4, outPoster)

    entry = {
      mode: args.mode === 'video' ? 'video' : args.track ? 'composite' : 'video',
      videoUrl: `./showreel/${chapter}.mp4`,
      posterUrl: `./showreel/${chapter}-poster.jpg`,
    }

    if (args.screen) {
      if (!existsSync(screenPath)) {
        throw new Error(`Screen video file not found: ${screenPath}`)
      }
      const outScreenMp4 = path.join(SHOWREEL_DIR, `${chapter}-screen.mp4`)
      transcodeWebMp4(screenPath, outScreenMp4, { mirror: false })
      entry.screenVideoUrl = `./showreel/${chapter}-screen.mp4`
    }

    if (args.track) {
      const trackSrc = path.resolve(args.track)
      if (!existsSync(trackSrc)) {
        throw new Error(`Track JSON file not found: ${trackSrc}`)
      }
      const outTrackJson = path.join(SHOWREEL_DIR, `${chapter}-track.json`)
      copyFileSync(trackSrc, outTrackJson)
      entry.trackUrl = `./showreel/${chapter}-track.json`
      entry.mode = args.mode === 'video' ? 'video' : 'composite'
    }
  }

  if (args.offset !== undefined && Number.isFinite(Number(args.offset))) {
    entry.offsetMs = Number(args.offset)
  }

  const manifest = existsSync(MANIFEST_PATH)
    ? JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
    : { version: 1, chapters: {} }
  manifest.version = 1
  manifest.chapters = manifest.chapters || {}
  manifest.chapters[chapter] = entry

  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(`Installed ${chapter} showreel assets -> ${MANIFEST_PATH}`)
  console.log(JSON.stringify(entry, null, 2))
}

main()
