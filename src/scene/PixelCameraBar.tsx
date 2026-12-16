import { useMemo, useEffect } from 'react'
import { ExtrudeGeometry } from 'three'
import { millimetersToScene as mm } from '../../shared/phoneGeometry.mjs'
import { createRoundedRectangleShape } from '../model/roundedRectangle'

// A pill with a shallow metal lip. Coordinates are in mm as seen from the back.
function Capsule({ width, height, depth, color }: {
  width: number; height: number; depth: number; color: string
}) {
  const geometry = useMemo(() => {
    const bevel = Math.min(0.5, depth / 3)
    const shape = createRoundedRectangleShape(width - 2 * bevel, height - 2 * bevel, height / 2 - bevel)
    const geo = new ExtrudeGeometry(shape, {
      depth: depth - 2 * bevel, bevelThickness: bevel, bevelSize: bevel,
      bevelSegments: 4, curveSegments: 24,
    })
    geo.translate(0, 0, bevel)
    return geo
  }, [depth, height, width])
  useEffect(() => () => geometry.dispose(), [geometry])
  return (
    <mesh geometry={geometry} castShadow>
      <meshPhysicalMaterial color={color} roughness={0.26} metalness={0.74} clearcoat={0.5} />
    </mesh>
  )
}

function Lens({ x, tele = false }: { x: number; tele?: boolean }) {
  return (
    <group position={[x, 0, 3.45]}>
      <mesh>
        <circleGeometry args={[5.45, 48]} />
        <meshStandardMaterial color="#151921" metalness={0.7} roughness={0.32} />
      </mesh>
      <mesh position={[0, 0, 0.04]}>
        <ringGeometry args={[4.75, 4.94, 48]} />
        <meshStandardMaterial color="#485063" metalness={0.8} />
      </mesh>
      <mesh position={[0, 0, 0.09]}>
        {tele ? <planeGeometry args={[6.8, 5.8]} /> : <circleGeometry args={[3.85, 48]} />}
        <meshPhysicalMaterial color="#05091b" clearcoat={1} roughness={0.12} />
      </mesh>
      <mesh position={[-1, 1, 0.13]}>
        <circleGeometry args={[0.74, 20]} />
        <meshBasicMaterial color="#434e70" />
      </mesh>
    </group>
  )
}

export function PixelCameraBar({ pro, height, depth, frameColor }: {
  pro: boolean; height: number; depth: number; frameColor: string
}) {
  return (
    <group name="pixel-camera-bar" scale={mm(1)} rotation={[0, Math.PI, 0]}
      position={[0, height / 2 - mm(26), -depth / 2 - 0.0006]}>
      <Capsule width={63} height={21} depth={3} color={frameColor} />
      <group position={[pro ? -7 : -12.5, 0, 2.96]}>
        <Capsule width={pro ? 44 : 32} height={15.4} depth={0.45} color="#07090e" />
      </group>
      <Lens x={-20.6} />
      <Lens x={-6.8} />
      {pro && <Lens x={7} tele />}
      <mesh position={[22, pro ? 3.9 : 0, 3.08]}>
        <circleGeometry args={[2.6, 32]} />
        <meshStandardMaterial color="#fff1cf" emissive="#504936" />
      </mesh>
      {pro && <mesh position={[22, -3.9, 3.08]}>
        <circleGeometry args={[2.65, 32]} />
        <meshStandardMaterial color="#292831" metalness={0.35} />
      </mesh>}
      <mesh position={[pro ? 17.6 : 10, 0, 3.09]}>
        <circleGeometry args={[0.6, 16]} />
        <meshBasicMaterial color="#0b0b0c" />
      </mesh>
    </group>
  )
}
