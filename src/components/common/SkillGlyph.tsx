import { Box, CalendarDays, File, Presentation, WandSparkles } from 'lucide-react'
import type { SkillIcon } from '../../registry/types'

export function SkillGlyph({ icon, size = 20 }: { icon: SkillIcon; size?: number }) {
  if (icon === 'calendar') return <CalendarDays size={size} />
  if (icon === 'presentation') return <Presentation size={size} />
  if (icon === 'box') return <Box size={size} />
  if (icon === 'file') return <File size={size} />
  return <WandSparkles size={size} />
}
