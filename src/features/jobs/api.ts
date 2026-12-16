import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../lib/supabase'

/**
 * Bulk-action agent jobs. PostGen stores the job, a connected agent
 * claims it and does the work through the draft APIs, then marks it
 * complete or failed. The owner creates and cancels jobs here.
 */
export type AgentJobType = 'expand_caption' | 'regenerate_image' | 'add_prompt' | 'archive_drafts'
export type AgentJobStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled'

export interface AgentJob {
  id: string
  type: AgentJobType
  status: AgentJobStatus
  project_id: string | null
  post_ids: string[]
  payload: Record<string, unknown>
  result: Record<string, unknown> | null
  error: string | null
  created_at: string
  updated_at: string
  claimed_at: string | null
  completed_at: string | null
}

export const JOB_TYPE_LABEL: Record<AgentJobType, string> = {
  expand_caption: 'Expand captions',
  regenerate_image: 'Regenerate images',
  add_prompt: 'Add prompt',
  archive_drafts: 'Archive drafts',
}

export function useAgentJobs(projectId?: string) {
  return useQuery({
    queryKey: ['agent-jobs', projectId ?? 'all'],
    enabled: !!supabase,
    refetchInterval: 15000,
    queryFn: async (): Promise<AgentJob[]> => {
      let q = supabase!
        .from('agent_jobs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20)
      if (projectId) q = q.eq('project_id', projectId)
      const { data, error } = await q
      // Table not there yet (migration pending): show nothing, do not crash.
      if (error) return []
      return (data ?? []) as AgentJob[]
    },
  })
}

export function useCreateAgentJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      type: AgentJobType
      projectId: string
      postIds: string[]
      payload?: Record<string, unknown>
    }): Promise<AgentJob> => {
      const { data: auth } = await supabase!.auth.getUser()
      if (!auth.user) throw new Error('You are signed out.')
      const { data, error } = await supabase!
        .from('agent_jobs')
        .insert({
          user_id: auth.user.id,
          type: input.type,
          project_id: input.projectId,
          post_ids: input.postIds,
          payload: input.payload ?? {},
        })
        .select('*')
        .single()
      if (error) throw error
      return data as AgentJob
    },
    onSuccess: (job) => {
      // Banner appears at once in every mounted jobs list.
      qc.setQueriesData<AgentJob[]>({ queryKey: ['agent-jobs'] }, (prev) =>
        prev && !prev.some((j) => j.id === job.id) ? [job, ...prev] : prev,
      )
      void qc.invalidateQueries({ queryKey: ['agent-jobs'] })
    },
  })
}

export function useCancelAgentJob() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (jobId: string): Promise<void> => {
      const { data, error } = await supabase!
        .from('agent_jobs')
        .update({ status: 'cancelled' })
        .eq('id', jobId)
        .eq('status', 'pending')
        .select('id')
      if (error) throw error
      // 0 rows = the agent already claimed it; say so instead of
      // leaving a "pending" banner that Cancel can never clear.
      if (!data?.length)
        throw new Error('That job already started, so it can no longer be cancelled.')
    },
    onMutate: async (jobId) => {
      await qc.cancelQueries({ queryKey: ['agent-jobs'] })
      const prev = qc.getQueriesData<AgentJob[]>({ queryKey: ['agent-jobs'] })
      qc.setQueriesData<AgentJob[]>({ queryKey: ['agent-jobs'] }, (cur) =>
        cur?.map((j) => (j.id === jobId ? { ...j, status: 'cancelled' as const } : j)),
      )
      return { prev }
    },
    onError: (_err, _jobId, ctx) => {
      for (const [key, data] of ctx?.prev ?? []) qc.setQueryData(key, data)
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['agent-jobs'] }),
  })
}
