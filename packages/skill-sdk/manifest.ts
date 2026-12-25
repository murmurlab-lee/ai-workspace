export type SkillStatus = 'draft' | 'published' | 'disabled'
export type SkillIcon = 'calendar' | 'presentation' | 'box' | 'file' | 'sparkles'
export type ArtifactType = 'excel' | 'html' | 'rhino' | 'ghx' | 'png' | 'pdf' | 'text' | 'file'
export type ArtifactPreview = 'sheet' | 'slides' | 'node' | 'image' | 'file'

export interface InputFieldSchema {
  type: 'string' | 'integer' | 'number' | 'boolean' | 'file'
  title: string
  description?: string
  default?: string | number | boolean
  format?: 'date' | 'textarea' | 'file'
  enum?: Array<string | number>
  enum_names?: string[]
  minimum?: number
  maximum?: number
  accept?: string[]
  sample?: string
  unit?: string
}

export interface InputSchema {
  type: 'object'
  required?: string[]
  properties: Record<string, InputFieldSchema>
}

export interface ConfirmationGate {
  type: 'template_review' | 'clarification_review' | 'generic'
  title: string
  description: string
  confirm_label: string
}

export interface WorkflowStep {
  id: string
  type: 'script' | 'agent' | 'confirmation'
  title: string
  progress: number
  duration_ms?: number
  gate?: ConfirmationGate
}

export interface OutputDefinition {
  name: string
  title: string
  type: ArtifactType
  extension: string
  name_template: string
  description: string
  size: string
  required: boolean
  preview?: ArtifactPreview
}

export interface AtlasExtension {
  enabled: boolean
  category_field: string
  parameter_fields: string[]
  name_field?: string
  parameter_source?: 'input' | 'confirmed_spec'
}

export interface SkillSourceMetadata {
  kind: 'github' | 'upload'
  label: string
  repositoryUrl?: string
  branch?: string
  commit?: string
  fileCount: number
  entryFile: string
  importedAt: string
  license?: string
}

export interface SkillAdaptationMetadata {
  status: 'tested'
  runtime: 'local-demo' | 'team-worker'
  testedAt: string
  changes: string[]
}

export interface SkillProviderRequirement {
  role: string
  title: string
  kind: 'vision' | 'image_generation'
  description: string
}

export interface SkillDemoExecution {
  label: string
  scope_label?: string
  description: string
  allow_new_tasks: boolean
}

export interface SkillExecutionExtension {
  adapter: string
  queueKey: string
  runtime: 'node' | 'python'
  providers: SkillProviderRequirement[]
  demo?: SkillDemoExecution
}

export interface SkillManifest {
  name: string
  display_name: string
  short_name: string
  version: string
  category: string
  description: string
  icon: SkillIcon
  status: SkillStatus
  job_title_template: string
  input_schema: InputSchema
  workflow: WorkflowStep[]
  outputs: OutputDefinition[]
  resources: {
    estimated_quota: number
  }
  extensions?: {
    atlas?: AtlasExtension
    execution?: SkillExecutionExtension
  }
  source?: SkillSourceMetadata
  adaptation?: SkillAdaptationMetadata
}
