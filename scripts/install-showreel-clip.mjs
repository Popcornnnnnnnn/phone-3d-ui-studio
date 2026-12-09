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

function extractPosterJpg(videoPath, posterPath) {
  execFileSync(
    'ffmpeg',
    ['-y', '-ss', '0.5', '-i', videoPath, '-frames:v', '1', '-q:v', '3', posterPath],
    { stdio: 'inherit' },
  )
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const chapter = args.chapter
  const videoPath = args.video ? path.resolve(args.video) : null
  if (!VALID_CHAPTERS.has(chapter) || !videoPath || !existsSync(videoPath)) {
    console.error(
      'Usage: node scripts/install-showreel-clip.mjs --chapter <sync|screen|pose> --video <path> [--track <path>] [--screen <path>] [--mode <composite|video>] [--offset <ms>] [--mirror]',
    )
    process.exit(1)
  }

  mkdirSync(SHOWREEL_DIR, { recursive: true })

  const outMp4 = path.join(SHOWREEL_DIR, `${chapter}.mp4`)
  const outPoster = path.join(SHOWREEL_DIR, `${chapter}-poster.jpg`)
  transcodeWebMp4(videoPath, outMp4, { mirror: Boolean(args.mirror) })
  extractPosterJpg(outMp4, outPoster)

  const entry = {
    mode: args.mode === 'video' ? 'video' : args.track ? 'composite' : 'video',
    videoUrl: `./showreel/${chapter}.mp4`,
    posterUrl: `./showreel/${chapter}-poster.jpg`,
  }

  if (args.screen) {
    const screenSrc = path.resolve(args.screen)
    if (!existsSync(screenSrc)) {
      throw new Error(`Screen video file not found: ${screenSrc}`)
    }
    const outScreenMp4 = path.join(SHOWREEL_DIR, `${chapter}-screen.mp4`)
    transcodeWebMp4(screenSrc, outScreenMp4, { mirror: false })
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
