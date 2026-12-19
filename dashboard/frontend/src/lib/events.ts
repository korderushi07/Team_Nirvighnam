import type { AgentEvent } from '../types/api'

export function mergeEvents(
  existing: AgentEvent[],
  incoming: AgentEvent[],
): AgentEvent[] {
  if (incoming.length === 0) return existing

  if (incoming[0].id <= (existing.at(-1)?.id ?? 0)) {
    return incoming
  }

  const ids = new Set(existing.map((event) => event.id))
  const additions = incoming.filter((event) => !ids.has(event.id))
  return [...existing, ...additions].sort((a, b) => a.id - b.id)
}
