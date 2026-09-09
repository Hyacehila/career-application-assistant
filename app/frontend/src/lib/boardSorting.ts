import type { ApplicationRecord } from '../api/client'
import { supportsCompletion } from './stagePresentation'

function urgencyOf(record: ApplicationRecord): string | null {
  const event = record.latest_event
  if (!event) return null

  // Dates and times are validated local ISO values in Asia/Shanghai.
  // A date without a time sorts before timed items that day, without inventing
  // a stored appointment time. Use the earlier of the plan and deadline.
  const scheduled = event.scheduled_date
    ? `${event.scheduled_date}T${event.scheduled_time ?? ''}` : null
  const deadline = event.deadline_date
    ? `${event.deadline_date}T${event.deadline_time ?? ''}` : null
  if (scheduled && deadline) return scheduled < deadline ? scheduled : deadline
  return scheduled ?? deadline
}

export function compareBoardRecords(a: ApplicationRecord, b: ApplicationRecord): number {
  if (supportsCompletion(a.current_status) && supportsCompletion(b.current_status)) {
    const aCompleted = Boolean(a.latest_event?.completed_date)
    const bCompleted = Boolean(b.latest_event?.completed_date)
    if (aCompleted !== bCompleted) return aCompleted ? 1 : -1

    if (!aCompleted) {
      const aTime = urgencyOf(a)
      const bTime = urgencyOf(b)
      if (aTime && bTime && aTime !== bTime) return aTime < bTime ? -1 : 1
      if (Boolean(aTime) !== Boolean(bTime)) return aTime ? -1 : 1
    }
  }
  return b.updated_at.localeCompare(a.updated_at) || a.id - b.id
}
