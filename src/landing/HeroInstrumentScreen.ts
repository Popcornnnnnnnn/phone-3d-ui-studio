import { CanvasTexture, SRGBColorSpace } from 'three'
import type { TextureScreenMedia } from '../studio/screenMedia'

export interface SyncScreenTelemetry {
  rollDeg: number
  yawDeg: number
  pitchDeg: number
  snapPulse: number
}

export interface PoseScreenTelemetry {
  x: number
  y: number
  z: number
  yawDeg: number
}

function drawRoundedRectPath(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w * 0.5, h * 0.5)
  c.beginPath()
  c.moveTo(x + radius, y)
  c.lineTo(x + w - radius, y)
  c.quadraticCurveTo(x + w, y, x + w, y + radius)
  c.lineTo(x + w, y + h - radius)
  c.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  c.lineTo(x + radius, y + h)
  c.quadraticCurveTo(x, y + h, x, y + h - radius)
  c.lineTo(x, y + radius)
  c.quadraticCurveTo(x, y, x + radius, y)
  c.closePath()
}

function formatSigned(value: number, decimals = 1, suffix = ''): string {
  const abs = Math.abs(value) < 0.05 && decimals === 1 ? 0 : value
  const sign = abs >= 0 ? '+' : '-'
  return `${sign}${Math.abs(abs).toFixed(decimals)}${suffix}`
}

export class HeroInstrumentScreen {
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  readonly media: TextureScreenMedia

  constructor(width = 586, height = 1274) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    const ctx = this.canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas context unavailable')
    this.ctx = ctx

    const texture = new CanvasTexture(this.canvas)
    texture.colorSpace = SRGBColorSpace
    this.media = {
      kind: 'texture',
      name: 'Spatial Instrument HUD',
      width,
      height,
      texture,
    }
    this.drawSync({ rollDeg: 0, yawDeg: -8, pitchDeg: 2, snapPulse: 0 })
  }

  private drawStatusBar(c: CanvasRenderingContext2D, w: number) {
    c.fillStyle = 'rgba(241, 245, 255, 0.92)'
    c.font = '600 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
    c.textAlign = 'left'
    c.fillText('9:41', 46, 56)

    c.textAlign = 'right'
    c.font = '600 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
    c.fillStyle = 'rgba(226, 236, 255, 0.85)'
    c.fillText('5G   100%', w - 46, 55)
  }

  private drawPillBadge(
    c: CanvasRenderingContext2D,
    w: number,
    y: number,
    text: string,
    accentColor: string,
    glow = 0,
  ) {
    c.save()
    c.font = '600 17px ui-monospace, SFMono-Regular, Menlo, monospace'
    const textW = c.measureText(text).width
    const boxW = textW + 56
    const boxH = 38
    const bx = (w - boxW) * 0.5
    drawRoundedRectPath(c, bx, y, boxW, boxH, 19)
    c.fillStyle = `rgba(255, 255, 255, ${0.06 + glow * 0.06})`
    c.fill()
    c.strokeStyle = `rgba(148, 197, 255, ${0.24 + glow * 0.3})`
    c.lineWidth = 1.5
    c.stroke()

    c.beginPath()
    c.arc(bx + 22, y + boxH * 0.5, 4.5, 0, Math.PI * 2)
    c.fillStyle = accentColor
    c.fill()

    c.fillStyle = '#e2eeff'
    c.textAlign = 'left'
    c.textBaseline = 'middle'
    c.fillText(text, bx + 36, y + boxH * 0.5 + 0.5)
    c.restore()
  }

  drawSync(telemetry: SyncScreenTelemetry) {
    const c = this.ctx
    const w = this.canvas.width
    const h = this.canvas.height
    const { rollDeg, yawDeg, pitchDeg, snapPulse } = telemetry

    c.save()
    const bg = c.createLinearGradient(0, 0, w, h)
    bg.addColorStop(0, '#060911')
    bg.addColorStop(0.5, '#0b1220')
    bg.addColorStop(1, '#05080f')
    c.fillStyle = bg
    c.fillRect(0, 0, w, h)

    // Subtle atmospheric radial center glow
    const halo = c.createRadialGradient(w * 0.5, 530, 18, w * 0.5, 530, 290)
    halo.addColorStop(0, `rgba(56, 189, 248, ${0.16 + snapPulse * 0.14})`)
    halo.addColorStop(0.55, 'rgba(37, 99, 235, 0.06)')
    halo.addColorStop(1, 'rgba(6, 9, 17, 0)')
    c.fillStyle = halo
    c.fillRect(0, 180, w, 720)

    this.drawStatusBar(c, w)
    this.drawPillBadge(c, w, 136, 'GYRO TELEMETRY · 60 HZ LOCKED', '#38bdf8', snapPulse)

    const cx = w * 0.5
    const cy = 530
    const ringR = 196

    // Fixed outer lubber index at 12 o'clock so ring rotation jumps out immediately
    c.beginPath()
    c.moveTo(cx, cy - ringR - 22)
    c.lineTo(cx - 10, cy - ringR - 38)
    c.lineTo(cx + 10, cy - ringR - 38)
    c.closePath()
    c.fillStyle = snapPulse > 0.25 ? '#f59e0b' : '#38bdf8'
    c.fill()

    // Fixed subtle crosshair frame
    c.strokeStyle = 'rgba(148, 182, 224, 0.18)'
    c.lineWidth = 1.5
    c.beginPath()
    c.arc(cx, cy, ringR + 12, 0, Math.PI * 2)
    c.stroke()

    // Rotating precision compass dial strictly driven by -rollDeg
    c.save()
    c.translate(cx, cy)
    c.rotate((-rollDeg * Math.PI) / 180)

    c.beginPath()
    c.arc(0, 0, ringR, 0, Math.PI * 2)
    c.fillStyle = 'rgba(9, 15, 28, 0.72)'
    c.fill()
    c.strokeStyle = `rgba(125, 211, 252, ${0.38 + snapPulse * 0.35})`
    c.lineWidth = 2.2
    c.stroke()

    for (let deg = 0; deg < 360; deg += 5) {
      const rad = ((deg - 90) * Math.PI) / 180
      const isMajor = deg % 30 === 0
      const isMid = deg % 15 === 0
      const inner = isMajor ? ringR - 24 : isMid ? ringR - 15 : ringR - 8
      c.beginPath()
      c.moveTo(Math.cos(rad) * inner, Math.sin(rad) * inner)
      c.lineTo(Math.cos(rad) * ringR, Math.sin(rad) * ringR)
      c.strokeStyle =
        deg === 0
          ? '#fbbf24'
          : isMajor
            ? 'rgba(226, 238, 255, 0.86)'
            : isMid
              ? 'rgba(148, 197, 255, 0.45)'
              : 'rgba(148, 197, 255, 0.22)'
      c.lineWidth = deg === 0 ? 4 : isMajor ? 2.4 : 1.2
      c.stroke()
    }

    // Glowing 12-o'clock apex triangle marker rotating with the dial
    c.beginPath()
    c.moveTo(0, -ringR + 4)
    c.lineTo(-14, -ringR + 30)
    c.lineTo(14, -ringR + 30)
    c.closePath()
    c.fillStyle = '#38bdf8'
    c.fill()

    // Inner artificial horizon + pitch ladder
    const pitchShift = Math.max(-72, Math.min(72, pitchDeg * 2.1))
    const yawShift = Math.max(-54, Math.min(54, yawDeg * 0.9))

    c.save()
    c.beginPath()
    c.arc(0, 0, ringR - 36, 0, Math.PI * 2)
    c.clip()

    c.fillStyle = 'rgba(56, 189, 248, 0.08)'
    c.fillRect(-ringR, pitchShift, ringR * 2, ringR)

    c.strokeStyle = 'rgba(125, 211, 252, 0.72)'
    c.lineWidth = 2
    c.beginPath()
    c.moveTo(-110, pitchShift)
    c.lineTo(-24, pitchShift)
    c.moveTo(24, pitchShift)
    c.lineTo(110, pitchShift)
    c.stroke()

    for (const step of [-40, 40]) {
      c.strokeStyle = 'rgba(148, 197, 255, 0.28)'
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(-42, pitchShift + step)
      c.lineTo(42, pitchShift + step)
      c.stroke()
    }

    // Parallax tilt reticle bubble inside dial
    c.beginPath()
    c.arc(yawShift, pitchShift * 0.65, 26, 0, Math.PI * 2)
    c.strokeStyle = snapPulse > 0.25 ? '#fbbf24' : '#38bdf8'
    c.lineWidth = 2.5
    c.stroke()

    c.beginPath()
    c.arc(yawShift, pitchShift * 0.65, 5, 0, Math.PI * 2)
    c.fillStyle = '#ffffff'
    c.fill()
    c.restore()
    c.restore()

    // Large center digital attitude angle
    c.textAlign = 'center'
    c.fillStyle = '#f8fbff'
    c.font = '700 44px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif'
    c.fillText(`${formatSigned(rollDeg, 0, '°')}`, cx, 818)
    c.fillStyle = 'rgba(148, 197, 255, 0.74)'
    c.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace'
    c.fillText('QUATERNION COUPLING ACTIVE', cx, 848)

    // Bottom 3 metric pills
    const pills: Array<{ label: string; value: string }> = [
      { label: 'ROLL', value: formatSigned(rollDeg, 1, '°') },
      { label: 'YAW', value: formatSigned(yawDeg, 1, '°') },
      { label: 'PITCH', value: formatSigned(pitchDeg, 1, '°') },
    ]
    const padX = 40
    const gap = 12
    const pillW = (w - padX * 2 - gap * 2) / 3
    const pillY = 905
    pills.forEach((pill, i) => {
      const px = padX + i * (pillW + gap)
      drawRoundedRectPath(c, px, pillY, pillW, 108, 20)
      c.fillStyle = 'rgba(255, 255, 255, 0.06)'
      c.fill()
      c.strokeStyle = 'rgba(148, 197, 255, 0.2)'
      c.lineWidth = 1.5
      c.stroke()

      c.textAlign = 'left'
      c.fillStyle = 'rgba(186, 214, 248, 0.64)'
      c.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace'
      c.fillText(pill.label, px + 18, pillY + 34)

      c.fillStyle = '#f8fbff'
      c.font = '600 28px ui-monospace, SFMono-Regular, Menlo, monospace'
      c.fillText(pill.value, px + 18, pillY + 78)
    })

    // Sync lock status bar
    drawRoundedRectPath(c, padX, 1044, w - padX * 2, 72, 20)
    c.fillStyle = 'rgba(56, 189, 248, 0.1)'
    c.fill()
    c.strokeStyle = 'rgba(56, 189, 248, 0.34)'
    c.lineWidth = 1.5
    c.stroke()

    c.textAlign = 'left'
    c.fillStyle = '#7dd3fc'
    c.font = '600 17px ui-monospace, SFMono-Regular, Menlo, monospace'
    c.fillText('WEBRTC DATACHANNEL', padX + 20, 1076)
    c.fillStyle = 'rgba(226, 236, 255, 0.72)'
    c.font = '500 15px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
    c.fillText('Zero head-of-line queue · Direct rig slerp', padX + 20, 1100)

    c.textAlign = 'right'
    c.fillStyle = '#4ade80'
    c.font = '700 19px ui-monospace, SFMono-Regular, Menlo, monospace'
    c.fillText('LOCKED', w - padX - 20, 1088)

    // Home indicator
    drawRoundedRectPath(c, (w - 160) * 0.5, h - 34, 160, 6, 3)
    c.fillStyle = 'rgba(255, 255, 255, 0.34)'
    c.fill()

    c.restore()
    this.media.texture.needsUpdate = true
  }

  drawPose(telemetry: PoseScreenTelemetry) {
    const c = this.ctx
    const w = this.canvas.width
    const h = this.canvas.height
    const { x, y, z, yawDeg } = telemetry

    c.save()
    const bg = c.createLinearGradient(0, 0, w, h)
    bg.addColorStop(0, '#060a12')
    bg.addColorStop(1, '#0a101c')
    c.fillStyle = bg
    c.fillRect(0, 0, w, h)

    // Quiet orthographic architectural hairline grid
    c.strokeStyle = 'rgba(125, 211, 252, 0.055)'
    c.lineWidth = 1
    for (let gx = 48; gx < w; gx += 48) {
      c.beginPath()
      c.moveTo(gx, 0)
      c.lineTo(gx, h)
      c.stroke()
    }
    for (let gy = 48; gy < h; gy += 48) {
      c.beginPath()
      c.moveTo(0, gy)
      c.lineTo(w, gy)
      c.stroke()
    }

    this.drawStatusBar(c, w)
    this.drawPillBadge(c, w, 136, 'ARKIT 6DOF · SPATIAL STAGE', '#38bdf8', 0)

    // Top-down Mini Spatial Radar Box
    const rx = 44
    const ry = 224
    const rw = w - 88
    const rh = 468
    drawRoundedRectPath(c, rx, ry, rw, rh, 28)
    c.fillStyle = 'rgba(10, 16, 29, 0.88)'
    c.fill()
    c.strokeStyle = 'rgba(148, 197, 255, 0.22)'
    c.lineWidth = 1.6
    c.stroke()

    const rcx = rx + rw * 0.5
    const rcy = ry + rh * 0.5

    // Concentric range circles & crosshairs
    for (const rad of [64, 128, 186]) {
      c.beginPath()
      c.arc(rcx, rcy, rad, 0, Math.PI * 2)
      c.strokeStyle = rad === 128 ? 'rgba(56, 189, 248, 0.28)' : 'rgba(148, 197, 255, 0.14)'
      c.lineWidth = 1.4
      c.stroke()
    }
    c.strokeStyle = 'rgba(148, 197, 255, 0.16)'
    c.beginPath()
    c.moveTo(rcx - 196, rcy)
    c.lineTo(rcx + 196, rcy)
    c.moveTo(rcx, rcy - 196)
    c.lineTo(rcx, rcy + 196)
    c.stroke()

    // Origin z=0 gate bar indicator
    c.fillStyle = 'rgba(186, 230, 253, 0.55)'
    c.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace'
    c.textAlign = 'left'
    c.fillText('FAR  -Z', rx + 22, ry + 34)
    c.fillText('NEAR +Z (CAMERA)', rx + 22, ry + rh - 22)
    c.textAlign = 'right'
    c.fillText('Z = 0 GATE', rx + rw - 22, rcy - 10)

    // Live position dot tracking (x, z)
    const dotX = rcx + Math.max(-1.2, Math.min(1.2, x)) * 120
    const dotY = rcy + Math.max(-1.5, Math.min(1.5, z)) * 125

    const dotGlow = c.createRadialGradient(dotX, dotY, 4, dotX, dotY, 44)
    dotGlow.addColorStop(0, 'rgba(56, 189, 248, 0.55)')
    dotGlow.addColorStop(1, 'rgba(56, 189, 248, 0)')
    c.fillStyle = dotGlow
    c.beginPath()
    c.arc(dotX, dotY, 44, 0, Math.PI * 2)
    c.fill()

    // Vector from origin to current position
    c.beginPath()
    c.moveTo(rcx, rcy)
    c.lineTo(dotX, dotY)
    c.strokeStyle = 'rgba(125, 211, 252, 0.72)'
    c.lineWidth = 2.2
    c.stroke()

    // Oriented phone icon inside radar
    c.save()
    c.translate(dotX, dotY)
    c.rotate((yawDeg * Math.PI) / 180)
    drawRoundedRectPath(c, -13, -22, 26, 44, 6)
    c.fillStyle = '#38bdf8'
    c.fill()
    c.strokeStyle = '#ffffff'
    c.lineWidth = 2
    c.stroke()
    c.restore()

    // Horizontal Depth Bar (+Z / -Z travel gauge)
    const barX = 44
    const barY = 736
    const barW = w - 88
    drawRoundedRectPath(c, barX, barY, barW, 84, 20)
    c.fillStyle = 'rgba(255, 255, 255, 0.05)'
    c.fill()
    c.strokeStyle = 'rgba(148, 197, 255, 0.18)'
    c.lineWidth = 1.5
    c.stroke()

    c.textAlign = 'left'
    c.fillStyle = 'rgba(186, 214, 248, 0.7)'
    c.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace'
    c.fillText('DEPTH TRANSLATION (ΔZ)', barX + 20, barY + 30)

    const trackX = barX + 20
    const trackW = barW - 40
    const trackY = barY + 56
    drawRoundedRectPath(c, trackX, trackY - 4, trackW, 8, 4)
    c.fillStyle = 'rgba(255, 255, 255, 0.12)'
    c.fill()

    const normZ = Math.max(0, Math.min(1, (z + 1.2) / 2.6))
    const fillMid = trackX + trackW * (1.2 / 2.6)
    const thumbX = trackX + trackW * normZ
    c.fillStyle = '#38bdf8'
    c.fillRect(Math.min(fillMid, thumbX), trackY - 4, Math.abs(thumbX - fillMid), 8)
    c.beginPath()
    c.arc(thumbX, trackY, 10, 0, Math.PI * 2)
    c.fillStyle = '#ffffff'
    c.fill()

    // Large Z / X / Y coordinate readouts
    const metrics: Array<{ axis: string; val: string; highlight?: boolean }> = [
      { axis: 'DELTA Z', val: `${formatSigned(z, 2, 'm')}`, highlight: true },
      { axis: 'DELTA X', val: `${formatSigned(x, 2, 'm')}` },
      { axis: 'ELEV Y', val: `${formatSigned(y, 2, 'm')}` },
    ]
    const gap = 12
    const cardW = (w - 88 - gap * 2) / 3
    const cardY = 852
    metrics.forEach((m, i) => {
      const mx = 44 + i * (cardW + gap)
      drawRoundedRectPath(c, mx, cardY, cardW, 132, 22)
      c.fillStyle = m.highlight ? 'rgba(56, 189, 248, 0.12)' : 'rgba(255, 255, 255, 0.055)'
      c.fill()
      c.strokeStyle = m.highlight ? 'rgba(56, 189, 248, 0.48)' : 'rgba(148, 197, 255, 0.2)'
      c.lineWidth = 1.6
      c.stroke()

      c.textAlign = 'left'
      c.fillStyle = m.highlight ? '#7dd3fc' : 'rgba(186, 214, 248, 0.65)'
      c.font = '600 14px ui-monospace, SFMono-Regular, Menlo, monospace'
      c.fillText(m.axis, mx + 18, cardY + 36)

      c.fillStyle = '#f8fbff'
      c.font = '700 30px ui-monospace, SFMono-Regular, Menlo, monospace'
      c.fillText(m.val, mx + 16, cardY + 90)
    })

    // Footer caption
    drawRoundedRectPath(c, 44, 1020, w - 88, 72, 20)
    c.fillStyle = 'rgba(255, 255, 255, 0.04)'
    c.fill()
    c.strokeStyle = 'rgba(148, 197, 255, 0.16)'
    c.lineWidth = 1.5
    c.stroke()
    c.textAlign = 'center'
    c.fillStyle = 'rgba(226, 236, 255, 0.78)'
    c.font = '500 17px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
    c.fillText('6DoF Spatial Simulation · Real-Time Coordinate Lock', w * 0.5, 1062)

    drawRoundedRectPath(c, (w - 160) * 0.5, h - 34, 160, 6, 3)
    c.fillStyle = 'rgba(255, 255, 255, 0.34)'
    c.fill()

    c.restore()
    this.media.texture.needsUpdate = true
  }

  dispose() {
    this.media.texture.dispose()
  }
}
