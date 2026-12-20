import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { agentApi, chaosApi } from '../lib/api'
import type { AgentMode } from '../types/api'

export const agentKeys = {
  state: ['agent', 'state'] as const,
  events: (after: number) => ['agent', 'events', after] as const,
  incidents: ['agent', 'incidents'] as const,
  incident: (id: string) => ['agent', 'incident', id] as const,
}

export function useAgentState() {
  return useQuery({
    queryKey: agentKeys.state,
    queryFn: agentApi.state,
    refetchInterval: 2_000,
  })
}

export function useAgentEvents(after: number) {
  return useQuery({
    queryKey: agentKeys.events(after),
    queryFn: () => agentApi.events(after),
    refetchInterval: 1_500,
  })
}

export function useAgentIncidents() {
  return useQuery({
    queryKey: agentKeys.incidents,
    queryFn: agentApi.incidents,
    refetchInterval: 2_000,
  })
}

export function useAgentIncident(id: string, enabled = true) {
  return useQuery({
    queryKey: agentKeys.incident(id),
    queryFn: () => agentApi.incident(id),
    refetchInterval: 2_000,
    enabled,
  })
}

function useInvalidateState() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      queryKey: agentKeys.state,
    })
}

export function useAgentModeMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: (mode: AgentMode) => agentApi.mode(mode),
    onSuccess: invalidate,
  })
}

export function useApprovalMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string
      decision: 'approve' | 'deny'
    }) => agentApi.approval(id, decision),
    onSuccess: invalidate,
  })
}

export function useStepModeMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: (on: boolean) => agentApi.stepMode(on),
    onSuccess: invalidate,
  })
}

export function useGuardrailsMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: agentApi.guardrails,
    onSuccess: invalidate,
  })
}

export function useContinueStepMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: agentApi.continueStep,
    onSuccess: invalidate,
  })
}

export function useReplayMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: ({
      incidentId,
      jobId,
      decision,
    }: {
      incidentId: string
      jobId: string
      decision: 'approve' | 'deny'
    }) => agentApi.replay(incidentId, jobId, decision),
    onSuccess: invalidate,
  })
}

export function useInvestigateMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: agentApi.investigate,
    onSuccess: invalidate,
  })
}

export function useResetMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: agentApi.reset,
    onSuccess: invalidate,
  })
}

export function useChaosResetMutation() {
  const invalidate = useInvalidateState()
  return useMutation({
    mutationFn: chaosApi.reset,
    onSuccess: invalidate,
  })
}
