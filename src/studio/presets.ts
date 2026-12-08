export interface StudioPreset {
  id: string
  name: string
  daylight: boolean
  backgroundTop: string
  backgroundBottom: string
  backgroundAccent: string
  shadow: string
  keyColor: string
  fillColor: string
  rimColor: string
  keyLight: number
  fillLight: number
}

export const studioPresets: readonly StudioPreset[] = [
  {
    id: 'studio',
    name: 'Studio',
    daylight: true,
    backgroundTop: '#b7bdc8',
    backgroundBottom: '#858e9e',
    backgroundAccent: '#edf4ff',
    shadow: '#273144',
    keyColor: '#f8fbff',
    fillColor: '#d7e5f8',
    rimColor: '#e4f0ff',
    keyLight: 3.15,
    fillLight: 1.55,
  },
  {
    id: 'pearl',
    name: 'Daylight',
    daylight: true,
    backgroundTop: '#9fc8e2',
    backgroundBottom: '#d9e8ec',
    backgroundAccent: '#7fa9c3',
    shadow: '#516779',
    keyColor: '#fff3dc',
    fillColor: '#a9d8f5',
    rimColor: '#e8f6ff',
    keyLight: 3.35,
    fillLight: 1.35,
  },
  {
    id: 'warm',
    name: 'Night',
    daylight: false,
    backgroundTop: '#243247',
    backgroundBottom: '#0d121c',
    backgroundAccent: '#7f99bd',
    shadow: '#07101a',
    keyColor: '#fff7ed',
    fillColor: '#b7d7f1',
    rimColor: '#9bcaf0',
    keyLight: 3.45,
    fillLight: 1.55,
  },
] as const

export function findStudioPreset(id: string): StudioPreset {
  return studioPresets.find((preset) => preset.id === id) ?? studioPresets[0]
}
