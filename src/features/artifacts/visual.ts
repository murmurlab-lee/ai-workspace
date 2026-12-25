export type DrawingKind = 'node' | 'railing' | 'stairs'
export type PreviewTone = 'orange' | 'copper' | 'yellow' | 'blue'

export function visualSeed(value: string | number) {
  if (typeof value === 'number') return Math.abs(Math.floor(value))
  let hash = 0
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  return hash
}

export function drawingKindFor(value: string | number): DrawingKind {
  return (['node', 'railing', 'stairs'] as const)[visualSeed(value) % 3]
}

export function visualToneFor(value: string | number): PreviewTone {
  const tones: PreviewTone[] = ['orange', 'copper', 'orange', 'blue', 'copper', 'blue']
  return tones[visualSeed(value) % tones.length]
}
