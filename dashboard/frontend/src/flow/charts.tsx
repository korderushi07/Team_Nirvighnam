/**
 * Dependency-free SVG charts. Single-series charts carry no legend; status colors are
 * always paired with a text label; every chart has a hover layer and line charts offer
 * a table view.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Tone } from './incident'
import type { CheckPoint } from './model'
import { formatMs } from './model'

function useWidth<T extends HTMLElement>(): [
  React.RefObject<T | null>,
  number,
] {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.floor(entry.contentRect.width)),
    )
    observer.observe(node)
    setWidth(Math.floor(node.getBoundingClientRect().width))
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

function clockLabel(ts: number) {
  return new Date(ts * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function niceMax(value: number) {
  if (value <= 0) return 1
  const exp = 10 ** Math.floor(Math.log10(value))
  const n = value / exp
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * exp
}

/* ------------------------------------------------------------------ line / area */

export type LinePoint = { x: number; y: number | null; bad?: boolean }

export function LineChart({
  points,
  height = 168,
  format = (v: number) => String(v),
  label,
  emptyText = 'No data points yet',
}: {
  points: LinePoint[]
  height?: number
  format?: (value: number) => string
  label: string
  emptyText?: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const values = points.map((p) => p.y).filter((v): v is number => v != null)
  const padL = 44
  const padR = 8
  const padT = 10
  const padB = 22
  const w = Math.max(0, width - padL - padR)
  const h = height - padT - padB
  const max = niceMax(Math.max(...values, 0) * 1.1)
  const x0 = points[0]?.x ?? 0
  const x1 = points.at(-1)?.x ?? 1
  const sx = (x: number) =>
    padL + (x1 === x0 ? w / 2 : ((x - x0) / (x1 - x0)) * w)
  const sy = (y: number) => padT + h - (y / max) * h

  const segments: LinePoint[][] = []
  let current: LinePoint[] = []
  for (const p of points) {
    if (p.y == null) {
      if (current.length) segments.push(current)
      current = []
    } else current.push(p)
  }
  if (current.length) segments.push(current)

  const line = (seg: LinePoint[]) =>
    seg
      .map(
        (p, i) =>
          `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y ?? 0).toFixed(1)}`,
      )
      .join('')
  const area = (seg: LinePoint[]) =>
    `${line(seg)}L${sx(seg.at(-1)!.x).toFixed(1)},${padT + h}L${sx(seg[0].x).toFixed(1)},${padT + h}Z`

  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - rect.left + padL
    let best = 0
    let dist = Infinity
    points.forEach((p, i) => {
      const d = Math.abs(sx(p.x) - px)
      if (d < dist) {
        dist = d
        best = i
      }
    })
    setHover(best)
  }

  const hp = hover != null ? points[hover] : null
  const ticks = [0, max / 2, max]

  return (
    <div className="chart" ref={ref} style={{ height }}>
      {!values.length ? (
        <div className="chart-empty dim">{emptyText}</div>
      ) : width > 0 ? (
        <svg width={width} height={height} role="img" aria-label={label}>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={padL}
                x2={padL + w}
                y1={sy(t)}
                y2={sy(t)}
                className="grid"
              />
              <text
                x={padL - 8}
                y={sy(t) + 4}
                textAnchor="end"
                className="axis"
              >
                {format(t)}
              </text>
            </g>
          ))}
          <text x={padL} y={height - 6} className="axis">
            {clockLabel(x0)}
          </text>
          <text x={padL + w} y={height - 6} textAnchor="end" className="axis">
            {clockLabel(x1)}
          </text>
          {segments.map((seg, i) => (
            <g key={i}>
              <path d={area(seg)} fill="var(--brand)" fillOpacity="0.08" />
              <path d={line(seg)} className="series" />
            </g>
          ))}
          {points.map((p, i) =>
            p.bad ? (
              <line
                key={i}
                x1={sx(p.x)}
                x2={sx(p.x)}
                y1={padT + h - 6}
                y2={padT + h}
                className="fail-tick"
              />
            ) : null,
          )}
          {hp ? (
            <g>
              <line
                x1={sx(hp.x)}
                x2={sx(hp.x)}
                y1={padT}
                y2={padT + h}
                className="crosshair"
              />
              {hp.y != null ? (
                <circle cx={sx(hp.x)} cy={sy(hp.y)} r={4} className="marker" />
              ) : null}
            </g>
          ) : null}
          <rect
            x={padL}
            y={0}
            width={w}
            height={height}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          />
        </svg>
      ) : null}
      {hp && width > 0 ? (
        <div
          className="tip"
          style={{ left: Math.min(Math.max(sx(hp.x), 70), width - 70), top: 0 }}
          role="status"
        >
          <b>{hp.y == null ? 'No value' : format(hp.y)}</b>
          <span>{clockLabel(hp.x)}</span>
          {hp.bad ? <span className="tip-bad">Check failed</span> : null}
        </div>
      ) : null}
    </div>
  )
}

/** Response time over the health checks, with failed checks marked on the baseline. */
export function LatencyChart({
  checks,
  height,
}: {
  checks: CheckPoint[]
  height?: number
}) {
  return (
    <>
      <LineChart
        label="Response time per health check"
        height={height}
        points={checks.map((c) => ({ x: c.ts, y: c.latencyMs, bad: !c.ok }))}
        format={(v) => formatMs(Math.round(v))}
        emptyText="The health checks have not reported a response time yet"
      />
      <TableView
        rows={checks.slice(-30).reverse()}
        head={['Time', 'Result', 'Response time']}
        cells={(c) => [
          clockLabel(c.ts),
          c.ok ? 'Passed' : `Failed${c.note ? `: ${c.note}` : ''}`,
          formatMs(c.latencyMs),
        ]}
      />
    </>
  )
}

export function TableView<Row>({
  rows,
  head,
  cells,
}: {
  rows: Row[]
  head: string[]
  cells: (row: Row) => ReactNode[]
}) {
  if (!rows.length) return null
  return (
    <details className="chart-table">
      <summary>View as table</summary>
      <table className="table compact">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {cells(row).map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

/* ------------------------------------------------------------------ pass/fail strip */

export function CheckStrip({
  checks,
  slots = 40,
}: {
  checks: CheckPoint[]
  slots?: number
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const visibleSlots = width > 0 ? Math.max(1, Math.min(slots, Math.floor(width / 7))) : slots
  const recent = checks.slice(-visibleSlots)
  const padded: Array<CheckPoint | null> = [
    ...Array(Math.max(0, visibleSlots - recent.length)).fill(null),
    ...recent,
  ]
  const hp = hover != null ? padded[hover] : null
  return (
    <div className="strip-chart" ref={ref} onPointerLeave={() => setHover(null)}>
      <div
        className="check-strip"
        role="img"
        aria-label={`Last ${recent.length} health checks: ${recent.filter((c) => c.ok).length} passed`}
      >
        {padded.map((c, i) => (
          <span
            key={i}
            className={!c ? 'missing' : c.ok ? 'ok' : 'bad'}
            onPointerEnter={() => setHover(i)}
          />
        ))}
      </div>
      {hp ? (
        <div
          className="tip"
          style={{ left: `${((hover ?? 0) + 0.5) * (100 / visibleSlots)}%` }}
        >
          <b>{hp.ok ? 'Passed' : 'Failed'}</b>
          <span>{clockLabel(hp.ts)}</span>
          {hp.latencyMs != null ? <span>{formatMs(hp.latencyMs)}</span> : null}
          {hp.note ? (
            <span className="tip-bad">{hp.note.slice(0, 80)}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ vertical bars */

export type Bar = { label: string; value: number; tone?: Tone; title?: string }

export function BarChart({
  bars,
  height = 150,
  format = (v: number) => String(v),
  label,
}: {
  bars: Bar[]
  height?: number
  format?: (v: number) => string
  label: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const padB = 20
  const padT = 8
  const h = height - padB - padT
  const max = niceMax(Math.max(...bars.map((b) => b.value), 1))
  const gap = 2
  const bw = bars.length
    ? Math.max(2, (width - gap * (bars.length - 1)) / bars.length)
    : 0
  const every = Math.max(
    1,
    Math.ceil(bars.length / Math.max(1, Math.floor(width / 56))),
  )
  const hb = hover != null ? bars[hover] : null
  return (
    <div
      className="chart"
      ref={ref}
      style={{ height }}
      onPointerLeave={() => setHover(null)}
    >
      {width > 0 ? (
        <svg width={width} height={height} role="img" aria-label={label}>
          <line
            x1={0}
            x2={width}
            y1={padT + h}
            y2={padT + h}
            className="grid"
          />
          {bars.map((b, i) => {
            const bh = (b.value / max) * h
            const x = i * (bw + gap)
            const r = Math.min(4, bw / 2, bh)
            const y = padT + h - bh
            return (
              <g key={i} onPointerEnter={() => setHover(i)}>
                <rect x={x} y={padT} width={bw} height={h} fill="transparent" />
                {b.value > 0 ? (
                  <path
                    className={`bar ${b.tone ?? ''} ${hover === i ? 'hl' : ''}`}
                    d={`M${x},${padT + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + bw - r}Q${x + bw},${y} ${x + bw},${y + r}V${padT + h}Z`}
                  />
                ) : null}
                {i % every === 0 ? (
                  <text
                    x={x + bw / 2}
                    y={height - 5}
                    textAnchor="middle"
                    className="axis"
                  >
                    {b.label}
                  </text>
                ) : null}
              </g>
            )
          })}
        </svg>
      ) : null}
      {hb && width > 0 ? (
        <div
          className="tip"
          style={{
            left: Math.min(
              Math.max((hover ?? 0) * (bw + gap) + bw / 2, 60),
              width - 60,
            ),
            top: 0,
          }}
        >
          <b>{format(hb.value)}</b>
          <span>{hb.title ?? hb.label}</span>
        </div>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------------ 100% stacked bar */

export type Segment = { label: string; value: number; tone: Tone }

export function StackBar({
  segments,
  label,
}: {
  segments: Segment[]
  label: string
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0)
  return (
    <div className="stackbar-wrap">
      <div
        className="stackbar"
        role="img"
        aria-label={`${label}: ${segments.map((s) => `${s.label} ${s.value}`).join(', ')}`}
      >
        {total === 0 ? (
          <span className="seg-empty" />
        ) : (
          segments
            .filter((s) => s.value > 0)
            .map((s) => (
              <span
                key={s.label}
                className={`seg ${s.tone}`}
                style={{ flexGrow: s.value }}
                title={`${s.label}: ${s.value}`}
              />
            ))
        )}
      </div>
      <div className="legend">
        {segments.map((s) => (
          <span key={s.label}>
            <i className={`sw ${s.tone}`} aria-hidden="true" />
            {s.label} <b>{s.value}</b>
            {total ? (
              <span className="dim">
                {' '}
                · {Math.round((s.value / total) * 100)}%
              </span>
            ) : null}
          </span>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ sparkline (metric cards) */

export function Sparkline({
  values,
  tone = 'info',
}: {
  values: Array<number | null>
  tone?: Tone
}) {
  const nums = values.filter((v): v is number => v != null)
  if (nums.length < 2) return null
  const max = Math.max(...nums)
  const min = Math.min(...nums)
  const w = 100
  const h = 26
  const step = w / (values.length - 1)
  const d = values
    .map((v, i) =>
      v == null
        ? null
        : `${i * step},${h - 2 - ((v - min) / (max - min || 1)) * (h - 4)}`,
    )
    .filter(Boolean)
    .map((p, i) => `${i ? 'L' : 'M'}${p}`)
    .join('')
  return (
    <svg
      className={`spark ${tone}`}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}
