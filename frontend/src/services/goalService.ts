import { api, unwrap } from '@/lib/axios';
import type { ApiEnvelope, Goal, GoalPayload } from '@/types';

export const goalService = {
  list: () => unwrap<Goal[]>(api.get<ApiEnvelope<Goal[]>>('/goals')),

  create: (payload: GoalPayload) =>
    unwrap<Goal>(api.post<ApiEnvelope<Goal>>('/goals', payload)),

  update: (id: string, payload: GoalPayload) =>
    unwrap<Goal>(api.put<ApiEnvelope<Goal>>(`/goals/${id}`, payload)),

  /** Adds `amount` cents to the goal on the server; negative withdraws. */
  contribute: (id: string, amount: number) =>
    unwrap<Goal>(api.post<ApiEnvelope<Goal>>(`/goals/${id}/contributions`, { amount })),

  remove: (id: string) => api.delete(`/goals/${id}`),
};
