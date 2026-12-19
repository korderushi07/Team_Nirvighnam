import type { PropsWithChildren } from 'react'
import { Button, Card } from './Primitives'

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      <span className="skeleton skeleton-title" />
      <span className="skeleton skeleton-line" />
      <span className="skeleton skeleton-line short" />
      <span className="sr-only">{label}</span>
    </div>
  )
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
}: {
  title?: string
  message?: string
  onRetry?: () => void
}) {
  return (
    <Card className="feedback-state error-state">
      <span className="feedback-icon" aria-hidden="true">
        !
      </span>
      <div>
        <h2>{title}</h2>
        <p>{message ?? 'The backend request failed.'}</p>
        {onRetry ? <Button onClick={onRetry}>Retry</Button> : null}
      </div>
    </Card>
  )
}

export function EmptyState({
  title,
  children,
}: PropsWithChildren<{ title: string }>) {
  return (
    <Card className="feedback-state">
      <span className="feedback-icon" aria-hidden="true">
        —
      </span>
      <div>
        <h2>{title}</h2>
        {children ? <p>{children}</p> : null}
      </div>
    </Card>
  )
}
