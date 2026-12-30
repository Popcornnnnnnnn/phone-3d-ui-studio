import { WorkspaceConnection, WorkspaceInspector, WorkspaceStatus } from '../workspace/WorkspaceUI'
import { WorkspaceLighting } from '../workspace/WorkspaceLighting'
import { useI18n } from '../i18n'
import { Canvas, useFrame } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BufferAttribute, BufferGeometry, CanvasTexture, Line, LineBasicMaterial, SRGBColorSpace, type Group } from 'three'
import { SpatialPhoneModel } from './SpatialPhoneModel'
import { phoneProfileNotice } from '../../shared/phoneGeometry.mjs'
import type { TextureScreenMedia } from '../studio/screenMedia'
import { SPATIAL_START, type SpatialTracker } from './spatialTracking'
import { useSpatialTracking } from './useSpatialTracking'
import { SpatialViewport } from './SpatialViewport'
import { WorkspaceGrid } from './WorkspaceGrid'
import './spatial.css'

function SpatialPhone({ tracker }: { tracker: SpatialTracker }) {
  const group = useRef<Group>(null)
  const profile = tracker.profile
  const media = useMemo<TextureScreenMedia>(() => {
    const canvas = document.createElement('canvas')
    canvas.width = profile.displayPixels.width / 3; canvas.height = profile.displayPixels.height / 3
    const context = canvas.getContext('2d')!
    context.scale(canvas.width / 402, canvas.height / 874)
    const background = context.createLinearGradient(0, 0, 402, 874)
    background.addColorStop(0, '#252a34'); background.addColorStop(0.55, '#181d26'); background.addColorStop(1, '#11151c')
    context.fillStyle = background; context.fillRect(0, 0, 402, 874)
    context.textAlign = 'center'
    context.fillStyle = '#a4aebc'; context.font = '600 18px system-ui'; context.fillText('TOP', 201, 130)
    context.fillStyle = '#eef1f5'; context.font = '500 34px system-ui'; context.fillText('Tracking', 201, 432)
    context.fillStyle = '#9ea8b7'; context.font = '17px system-ui'; context.fillText('Position & orientation', 201, 466)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    return { kind: 'texture', name: 'Spatial direction reference', width: canvas.width, height: canvas.height, texture }
  }, [profile])
  useEffect(() => () => media.texture.dispose(), [media])
  useFrame(() => {
    const pose = tracker.render()
    group.current?.position.set(...pose.position)
    group.current?.quaternion.set(...pose.quaternion)
  }, -1)
  return <group ref={group} position={SPATIAL_START}>
    <SpatialPhoneModel profile={profile} media={media} />
  </group>
}

const TRAIL_HOLD_MS = 2_500

function PositionTrail({ tracker }: { tracker: SpatialTracker }) {
  const trail = useRef<{ points: number[][]; sequence: number; revision: number; lastTrackingAtMs: number }>({
    points: [], sequence: -1, revision: -1, lastTrackingAtMs: 0,
  })
  const geometry = useMemo(() => {
    const value = new BufferGeometry()
    value.setAttribute('position', new BufferAttribute(new Float32Array(600 * 3), 3))
    value.setDrawRange(0, 0)
    return value
  }, [])
  const line = useMemo(() => {
    const value = new Line(geometry, new LineBasicMaterial({ color: '#218878', transparent: true, opacity: 0.6 }))
    value.frustumCulled = false
    return value
  }, [geometry])
  useEffect(() => () => { geometry.dispose(); line.material.dispose() }, [geometry, line])
  useFrame(() => {
    const t = trail.current
    const now = performance.now()
    if (tracker.phase !== 'tracking') {
      if (t.points.length > 0 && now - t.lastTrackingAtMs >= TRAIL_HOLD_MS) {
        t.points = []; t.sequence = -1
        geometry.setDrawRange(0, 0)
      }
      return
    }
    if (t.revision !== tracker.revision) {
      t.points = []; t.revision = tracker.revision; t.sequence = -1
      geometry.setDrawRange(0, 0)
    }
    t.lastTrackingAtMs = now
    if (t.sequence === tracker.sequence) return
    t.sequence = tracker.sequence
    t.points.push([...tracker.rendered.position])
    if (t.points.length > 600) t.points.shift()
    const attribute = geometry.getAttribute('position') as BufferAttribute
    t.points.forEach((p, i) => attribute.setXYZ(i, p[0], p[1], p[2]))
    attribute.needsUpdate = true
    geometry.setDrawRange(0, t.points.length)
  })
  return <primitive object={line} />
}

const labelsEn = {
  connecting: 'Connecting', disconnected: 'Waiting for iPhone', initializing: 'Starting tracking',
  calibrate: 'Ready to set origin', tracking: 'Tracking live', limited: 'Tracking limited',
  stale: 'Tracking paused', error: 'Needs attention',
}
const labelsZh = {
  connecting: '正在连接', disconnected: '等待 iPhone 连接', initializing: '正在初始化追踪',
  calibrate: '就绪，可设置原点', tracking: '实时空间追踪中', limited: '追踪精度受限',
  stale: '追踪已暂停', error: '需要处理',
}
const vector = (values: readonly number[]) => values.map((v) => v.toFixed(3)).join(', ')

export function SpatialWorkspace({ active = true }: { active?: boolean }) {
  const { locale, t } = useI18n()
  const zh = locale === 'zh'
  const labels = zh ? labelsZh : labelsEn
  const tracker = useSpatialTracking(active)
  const [cameraRevision, resetCamera] = useState(0)
  const live = tracker.phase === 'tracking'
  const preview = !tracker.sessionId
  const nextStep = tracker.phase === 'connecting'
    ? (zh ? '请等待本地桥接会话建立连接。' : 'Wait for the local session to connect.')
    : preview
      ? (zh ? '请在 iPhone 伴侣 App 中打开 Tracking 并点击 Start tracking。' : 'On iPhone, open Tracking and tap Start tracking.')
      : tracker.phase === 'initializing'
        ? (zh ? '保持 iPhone 屏幕常亮，在有纹理的桌面缓慢移动。' : 'Keep the iPhone open and move slowly above a textured surface.')
        : tracker.phase === 'calibrate'
          ? (zh ? '将 iPhone 平放，然后在 Mac 端点击“设置原点”。' : 'Hold the iPhone flat, then choose Set origin on this Mac.')
          : tracker.phase === 'tracking'
            ? (zh ? '自由移动并倾斜 iPhone，实时观察 6DoF 位姿变化。' : 'Move the iPhone to explore its position and orientation.')
            : (zh ? '恢复正常追踪后，请重新设置原点。' : 'Restore normal tracking, then choose Set origin again.')
  const relative = tracker.rendered.position.map((value, axis) => value - SPATIAL_START[axis])
  function downloadRecording() {
    const report = tracker.report()
    const url = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = 'phone3d-spatial-telemetry.json'; anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  return <main className="workspace-shell tracking-workspace">
    <div className="workspace-content">
      <SpatialViewport label={zh ? '6DoF 空间追踪视口' : 'Spatial phone workspace'} onReset={() => resetCamera((v) => v + 1)} controls={<>
        <span className="spatial-fullscreen-status" role="status">{labels[tracker.phase]}</span>
        <button disabled={!tracker.isFresh()} onClick={() => tracker.setOrigin()}>{zh ? '设置原点' : 'Set origin'}</button>
      </>}>
        <Canvas frameloop={active ? 'always' : 'never'} key={cameraRevision} dpr={[1, 2]} camera={{ position: [0.135, 0.425, 0.225], fov: 36, near: 0.01, far: 2000 }}
          gl={{ antialias: true, alpha: true }}>
          <WorkspaceLighting />
          {!preview && <><WorkspaceGrid /><axesHelper args={[0.1]} position={SPATIAL_START} /></>}
          <SpatialPhone tracker={tracker} />
          <PositionTrail tracker={tracker} />
          <OrbitControls makeDefault target={[0, 0.18, 0]} minDistance={0.08} />
        </Canvas>
        <WorkspaceStatus live={live}>{preview ? t.statusPreview : labels[tracker.phase]}</WorkspaceStatus>
        {!preview && !live && <div className="spatial-paused-label">{nextStep}</div>}
      </SpatialViewport>
      <WorkspaceInspector
        title={zh ? 'ARKit 6DoF 追踪' : 'ARKit 6DoF Tracking'}
        description={zh ? '通过本地 Mac 桥接实时探索 6DoF 空间位移与姿态。' : 'Explore real-time 6DoF phone position and orientation via local Mac bridge.'}
      >
        {preview ? <WorkspaceConnection
          description={zh ? '连接本地 iPhone 伴侣 App 的 ARKit 追踪模块，实时同步 6DoF 空间位移与姿态。' : 'Connect the iPhone companion app ARKit module to stream live 6DoF position and orientation to this Mac.'}
          status={labels[tracker.phase]}
          nextStep={nextStep}
        /> : <section className="workspace-section workspace-session">
          <h2>{labels[tracker.phase]}</h2>
          {tracker.source === 'fixture' && <p className="workspace-notice">{zh ? '合成测试输入 · 非真实设备' : 'Synthetic test input · no physical device'}</p>}
          <p className="spatial-guidance">{tracker.reason}</p>
          <p className="spatial-hint" role="status">{zh ? '下一步：' : 'Next: '}{nextStep}</p>
          <button className="workspace-primary" disabled={!tracker.isFresh()} onClick={() => tracker.setOrigin()}>{zh ? '设置原点' : 'Set origin'}</button>
        </section>}
        <section className="workspace-section"><h2>{zh ? '/// 空间位移' : 'Position'}</h2>
        <div className="spatial-position" aria-label="Relative phone position" data-rendered-position={vector(tracker.rendered.position)}>
          {['X', 'Y', 'Z'].map((axis, i) => <div key={axis}><span>{axis}</span><strong>{preview ? '—' : relative[i].toFixed(3)}</strong><small>m</small></div>)}
        </div>
        <p className="spatial-hint">{zh ? '相对于你设定的基准原点。' : 'Relative to the origin you set.'}</p></section>
        <details className="workspace-disclosure"><summary>{zh ? '/// 校准引导' : 'Setup guide'}</summary><p>{zh ? '将手机屏幕朝上、顶部朝向 Mac，使后置摄像头位于有纹理的桌面之上，然后点击“设置原点”。' : 'Hold your phone screen up, top toward your Mac. Keep the rear camera above a textured surface, then set the origin.'}</p><p>{zh ? '初始 20 cm 高度仅为视觉展示基准，并非真实测量高度。' : 'The initial 20 cm height is a display reference, not a measured tabletop.'}</p></details>
        <details className="workspace-disclosure spatial-details">
          <summary>{zh ? '/// 设备与追踪详情' : 'Device & tracking details'}</summary>
          {tracker.sessionId && <p>{phoneProfileNotice(tracker.deviceProfile)} {zh ? '摄像头偏移与外观模型为近似值。' : 'Camera offset and visual shell are approximate.'}</p>}
          <dl>
            <dt>{zh ? '帧序号' : 'Sequence'}</dt><dd>{tracker.sequence < 0 ? '—' : tracker.sequence}</dd>
            <dt>{zh ? '原始摄像头 XYZ / m' : 'Raw camera XYZ / m'}</dt><dd>{tracker.latest ? vector(tracker.latest.positionMeters) : '—'}</dd>
            <dt>{zh ? '渲染机身 XYZ / m' : 'Rendered body XYZ / m'}</dt><dd>{vector(tracker.rendered.position)}</dd>
            <dt>{zh ? '渲染四元数' : 'Rendered quaternion'}</dt><dd>{vector(tracker.rendered.quaternion)}</dd>
            <dt>{zh ? '样本延迟' : 'Sample age'}</dt><dd>{tracker.sampleAge() === null ? (zh ? '暂不可用（时钟未校准）' : 'Unavailable — clock not verified') : tracker.sampleAge()!.toFixed(1) + ' ms'}</dd>
            <dt>{zh ? '渲染提交时间' : 'Render submission'}</dt><dd>{tracker.renderedAtMs === null ? '—' : tracker.renderedAtMs.toFixed(0) + ' ms'}</dd>
          </dl>
          <p>{zh ? '机身偏移使用近似硬件几何；计时表示软件渲染提交耗时，非光学延迟。' : 'Body offset uses approximate model geometry. Timing describes software submission, not visible latency.'}</p>
          <button onClick={() => tracker.recording ? downloadRecording() : tracker.startRecording()}>
            {tracker.recording
              ? (zh ? '停止并下载遥测数据' : 'Stop & download telemetry')
              : (zh ? '录制数值遥测' : 'Record numeric telemetry')}
          </button>
          {tracker.droppedRecords > 0 && <p role="status">{zh ? `录制缓冲已满，请停止并下载；后续 ${tracker.droppedRecords.toLocaleString()} 条记录未保存。` : `Recording full. Stop and download; ${tracker.droppedRecords.toLocaleString()} later records were not saved.`}</p>}
          <p>{zh ? '不会录制任何摄像头画面或手机屏幕内容。' : 'No camera images or phone screens are recorded.'}</p>
        </details>
        <p className="workspace-footnote">{t.prototypeFootnote}</p>
      </WorkspaceInspector>
    </div>
  </main>
}
