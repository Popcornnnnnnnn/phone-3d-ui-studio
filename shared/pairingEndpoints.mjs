import { networkInterfaces } from 'node:os'

export function pairingEndpoints(port, interfaces = networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter(
        (item) =>
          !item.internal &&
          item.family === 'IPv4' &&
          !/^(utun|awdl|llw|bridge)/.test(name),
      )
      .map((item) => {
        const url = `ws://${item.address}:${port}/`
        const link = new URL('phone3dstudio://pair')
        link.searchParams.set('bridge', url)
        return { name, url, pairingURL: link.href }
      }),
  )
}
