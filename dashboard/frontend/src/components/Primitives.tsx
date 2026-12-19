import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  PropsWithChildren,
  ReactNode,
} from 'react'
import { cn } from '../lib/cn'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'link'
}

export function Button({
  variant = 'primary',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn('ui-button', `ui-button-${variant}`, className)}
      {...props}
    />
  )
}

export function Tag({
  children,
  className,
}: PropsWithChildren<{ className?: string }>) {
  return <span className={cn('ui-tag', className)}>{children}</span>
}

export function Card({
  children,
  className,
  ...props
}: PropsWithChildren<HTMLAttributes<HTMLDivElement>>) {
  return (
    <div className={cn('ui-card', className)} {...props}>
      {children}
    </div>
  )
}

type StatusBadgeProps = {
  status: 'ok' | 'warn' | 'info' | 'neutral'
  children: ReactNode
}

export function StatusBadge({ status, children }: StatusBadgeProps) {
  const icon =
    status === 'ok'
      ? '✓'
      : status === 'warn'
        ? '!'
        : status === 'info'
          ? 'i'
          : '•'
  return (
    <span className={cn('ui-status', `ui-status-${status}`)}>
      <span aria-hidden="true">{icon}</span>
      {children}
    </span>
  )
}

export function Accordion({
  title,
  children,
}: PropsWithChildren<{ title: string }>) {
  return (
    <details className="ui-accordion">
      <summary>{title}</summary>
      <div>{children}</div>
    </details>
  )
}

export function Modal({
  open,
  title,
  children,
  onClose,
}: PropsWithChildren<{ open: boolean; title: string; onClose: () => void }>) {
  if (!open) return null
  return (
    <div
      className="ui-modal-backdrop"
      role="presentation"
      onMouseDown={onClose}
    >
      <div
        className="ui-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="ui-modal-header">
          <h2 id="modal-title">{title}</h2>
          <Button variant="ghost" aria-label="Close" onClick={onClose}>
            ×
          </Button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Toast({ children }: PropsWithChildren) {
  return (
    <div className="ui-toast" role="status">
      {children}
    </div>
  )
}

export function Tooltip({
  label,
  children,
}: PropsWithChildren<{ label: string }>) {
  return (
    <span className="ui-tooltip" data-tooltip={label}>
      {children}
    </span>
  )
}

export function CrosshairFrame({
  children,
  className,
}: PropsWithChildren<{ className?: string }>) {
  return <div className={cn('ui-crosshair', className)}>{children}</div>
}
