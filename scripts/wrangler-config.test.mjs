import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps root previews and explicit Worker deployments on the same configuration', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
  const worker = read('../worker/wrangler.toml')
    .replace('main = "src/index.ts"', 'main = "worker/src/index.ts"')
    .replace('directory = "../dist"', 'directory = "./dist"')
  expect(read('../wrangler.toml')).toBe(worker)
})

it('binds RoomRelay to an isolated Durable Object in Worker Previews', () => {
  const config = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8')
  const binding = config.split('[[previews.durable_objects.bindings]]')[1]?.split('[')[0]
  expect(binding?.trim()).toBe('name = "ROOM_RELAY"\nclass_name = "RoomRelay"')
})
