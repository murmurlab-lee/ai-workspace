export interface MentionNotification {
  id: string
  jobId: string
  jobTitle: string
  projectId: string | null
  projectName: string
  senderId: string
  senderName: string
  recipientId: string
  trigger: 'manual' | 'completion'
  createdAt: string
  readAt?: string
}
