import type { Member } from '../../features/members/types'

export function Avatar({ member, small = false }: { member: Member; small?: boolean }) {
  return <span className={`avatar avatar-${member.name} ${small ? 'avatar-small' : ''}`}>{member.initials}</span>
}
