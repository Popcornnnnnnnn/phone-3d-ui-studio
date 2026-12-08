import { Environment, Lightformer } from '@react-three/drei'
import { useAppearance } from '../appearance'

/** Glacial Mist / Cryo rim + softbox reflection rig tuned to light or dark studio themes. */
export function WorkspaceLighting({ daylight }: { daylight?: boolean } = {}) {
  const { colorScheme } = useAppearance()
  const isLight = daylight ?? colorScheme === 'light'

  return <>
    <ambientLight intensity={isLight ? 0.78 : 0.34} />
    <hemisphereLight
      args={[isLight ? '#f4f8ff' : '#dbe8ff', isLight ? '#8791a3' : '#0c111b', isLight ? 0.92 : 0.62]}
    />
    <directionalLight position={[1.8, 2.8, 1.5]} intensity={isLight ? 2.05 : 2.1} color="#f7fbff" />
    <directionalLight position={[-2.2, 0.55, -2.0]} intensity={isLight ? 0.68 : 0.86} color="#bdd7ff" />
    <Environment resolution={256}>
      <color attach="background" args={[isLight ? '#9da5b5' : '#0f141e']} />
      <Lightformer
        form="circle"
        intensity={isLight ? 2.2 : 1.9}
        color="#ffffff"
        position={isLight ? [0.6, 3.6, 1.2] : [1.1, 3.8, 0.9]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={isLight ? [7.0, 7.0, 1] : [6.5, 6.5, 1]}
      />
      <Lightformer
        form="circle"
        intensity={isLight ? 1.85 : 1.95}
        color="#dbe9ff"
        position={[-3.8, 1.4, 1.4]}
        rotation={[0, Math.PI / 2, 0]}
        scale={[4.8, 5.4, 1]}
      />
      <Lightformer
        form="circle"
        intensity={isLight ? 1.55 : 1.75}
        color="#eef5ff"
        position={[3.8, 1.1, -1.6]}
        rotation={[0, -Math.PI / 2, 0]}
        scale={[4.8, 5.0, 1]}
      />
      <Lightformer
        form="circle"
        intensity={isLight ? 1.75 : 2.0}
        color="#b8d5ff"
        position={[-1.6, 2.4, -3.8]}
        scale={[5.2, 5.4, 1]}
      />
      <Lightformer
        form="circle"
        intensity={isLight ? 1.05 : 0.72}
        color="#93a6c4"
        position={[0, -2.8, 1.4]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[6.4, 4.4, 1]}
      />
    </Environment>
  </>
}
