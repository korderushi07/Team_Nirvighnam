import { useEffect, useReducer } from 'react'
import { mergeEvents } from '../lib/events'
import type { AgentEvent } from '../types/api'
import { useAgentEvents } from './useAgent'

type StreamState = {
  events: AgentEvent[]
  lastId: number
}

type StreamAction = { type: 'append'; events: AgentEvent[] } | { type: 'reset' }

function reducer(state: StreamState, action: StreamAction): StreamState {
  if (action.type === 'reset') return { events: [], lastId: 0 }
  const events = mergeEvents(state.events, action.events)
  return {
    events,
    lastId: action.events.at(-1)?.id ?? state.lastId,
  }
}

export function useEventStream() {
  const [stream, dispatch] = useReducer(reducer, {
    events: [],
    lastId: 0,
  })
  const query = useAgentEvents(stream.lastId)

  useEffect(() => {
    if (query.data) dispatch({ type: 'append', events: query.data })
  }, [query.data])

  return {
    ...query,
    events: stream.events,
    lastId: stream.lastId,
    reset: () => dispatch({ type: 'reset' }),
  }
}
