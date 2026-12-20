import Schema from '@deepseek-ai/schemastery'

export const Config = Schema.object({
  showButton: Schema.boolean().default(true).volatile(),
  autoJump: Schema.boolean().default(true).volatile(),
  showSwitchCue: Schema.boolean().default(true).volatile(),
  pauseControlEnabled: Schema.boolean().default(true).volatile(),
  switchSpeed: Schema.union(['fast', 'slow']).default('slow').volatile(),
  targetOrder: Schema.union(['recent', 'oldest']).default('recent').volatile(),
})

export function apply() {}
