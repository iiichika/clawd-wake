export type WakeStatus = {
  ok: boolean
  events: number
  entries: number
  high: number
  anchors: number
  tombstones: number
  recent: { title: string; when: string | null }[]
  doing: string | null
  open: string[]
  semantic: boolean
  sync: string
}

declare module 'claude-code' {
  interface PluginState {
    'clawd-wake': { 'bar.status': WakeStatus | null; 'bar.open': boolean }
  }
}
