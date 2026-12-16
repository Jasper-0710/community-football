export type LifecycleFilter = 'active' | 'archived' | 'deleted' | 'all'
export type LifecycleOperation = 'archive' | 'restore' | 'softDelete'
export interface RecordLifecycle { archivedAt?: number | null; deletedAt?: number | null }
export interface RecordReference { type: string; count: number }

export function lifecycleFields(value: RecordLifecycle) {
  return { archivedAt: value.archivedAt ?? null, deletedAt: value.deletedAt ?? null }
}

export function validLifecycle({ archivedAt, deletedAt }: RecordLifecycle) {
  return !(archivedAt != null && deletedAt != null) && [archivedAt, deletedAt].every(value => value == null || Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000)
}

export function parseReferences(value: unknown): RecordReference[] | undefined {
  if (!Array.isArray(value) || value.some(row => !row || typeof row.type !== 'string' || !Number.isSafeInteger(row.count) || row.count < 1)) return
  return value.map(({ type, count }) => ({ type, count }))
}
