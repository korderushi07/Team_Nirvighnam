import { useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { formatTimestamp, toRecord } from '../lib/format'
import type { IncidentView, ProjectView, ServiceRow } from './model'
import { EmptyState, Panel, Pill } from './kit'
import { Icon } from './ui'
import type { Tone } from './incident'

export type MapNode = {
  id: string
  label: string
  sub: string
  x: number
  y: number
  tone: Tone
  kind: 'agent' | 'service' | 'data' | 'external' | 'probe'
}

export type MapEdge = {
  from: string
  to: string
  label?: string
  dashed?: boolean
}

type NodeState =
  | 'healthy'
  | 'degraded'
  | 'critical'
  | 'investigating'
  | 'affected'
  | 'recovered'
  | 'unknown'

type Dependency = { from: string; to: string; label: string }

type Assessment = {
  node: MapNode
  state: NodeState
  classification: string
  service: ServiceRow | undefined
}

const HEALTH_LABEL: Record<NodeState, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  critical: 'Critical',
  investigating: 'Investigating',
  affected: 'Affected',
  recovered: 'Recovered',
  unknown: 'Unknown',
}

function nodeTerms(node: MapNode): string[] {
  const terms = [node.label, node.id.replace(/^(svc|ep)-/, '')]
  if (node.id === 'db' || /postgres/i.test(node.label))
    terms.push('db', 'database', 'postgresql')
  if (node.id === 'redis') terms.push('queue', 'cache')
  if (node.id === 'canary') terms.push('canary buyer', 'customer journey')
  return [...new Set(terms.map((term) => term.trim()).filter(Boolean))]
}

function mentions(text: string, node: MapNode): boolean {
  return nodeTerms(node).some((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i').test(text)
  })
}

function serviceForNode(node: MapNode, services: ServiceRow[]) {
  const name = node.id.startsWith('svc-')
    ? node.id.slice(4)
    : node.id.startsWith('ep-')
      ? node.id.slice(3)
      : node.id
  return services.find(
    (service) =>
      service.name.toLowerCase() === name.toLowerCase() ||
      service.name.toLowerCase() === node.label.toLowerCase(),
  )
}

function dependencyLinks(
  kind: ProjectView['kind'],
  edges: MapEdge[],
  nodes: MapNode[],
): Dependency[] {
  if (kind !== 'legacy') return []
  const ids = new Set(nodes.map((node) => node.id))
  return edges
    .filter(
      (edge) =>
        !edge.dashed &&
        edge.label &&
        edge.label !== 'runs' &&
        edge.label !== 'read-only' &&
        ids.has(edge.from) &&
        ids.has(edge.to),
    )
    .map((edge) => ({
      from: edge.to,
      to: edge.from,
      label: edge.label!,
    }))
}

function reachableFrom(
  rootId: string | null,
  links: Dependency[],
): Set<string> {
  const reached = new Set<string>()
  if (!rootId) return reached
  const pending = [rootId]
  while (pending.length) {
    const current = pending.shift()!
    for (const link of links) {
      if (link.from === current && !reached.has(link.to)) {
        reached.add(link.to)
        pending.push(link.to)
      }
    }
  }
  return reached
}

function verifiedForNode(
  incident: IncidentView | undefined,
  node: MapNode,
  tone: Tone,
  observedAt: number | null,
): boolean {
  if (
    !incident ||
    incident.status !== 'recovered' ||
    incident.verification?.passed !== true ||
    tone !== 'ok' ||
    incident.verification.at == null ||
    observedAt == null ||
    observedAt < incident.verification.at
  )
    return false
  const checks = incident.verification.checks.filter((check) => check.ok)
  if (node.id === 'canary')
    return checks.some((check) => /customer journey|canary/i.test(check.label))
  if (node.id === 'redis')
    return checks.some((check) => /queue drained/i.test(check.label))
  const name = node.id.startsWith('svc-') ? node.id.slice(4) : node.label
  return checks.some(
    (check) => check.label.toLowerCase() === name.toLowerCase(),
  )
}

function assessNode(
  node: MapNode,
  view: ProjectView,
  active: IncidentView | undefined,
  latest: IncidentView | undefined,
  rootId: string | null,
  downstream: Set<string>,
): Assessment {
  const service = serviceForNode(node, view.services)
  const observedAt =
    view.kind === 'legacy'
      ? node.id === 'canary'
        ? (view.checks.at(-1)?.ts ?? null)
        : null
      : (service?.checkedAt ?? null)
  const state: NodeState = verifiedForNode(latest, node, node.tone, observedAt)
    ? 'recovered'
    : active && node.id === rootId
      ? node.tone === 'bad'
        ? 'critical'
        : node.tone === 'warn'
          ? 'degraded'
          : 'investigating'
      : downstream.has(node.id) && (node.tone === 'bad' || node.tone === 'warn')
        ? 'affected'
        : node.tone === 'bad'
          ? 'critical'
          : node.tone === 'warn'
            ? 'degraded'
            : node.tone === 'ok'
              ? 'healthy'
              : active
                ? 'unknown'
                : 'unknown'

  const classification =
    active && node.id === rootId
      ? 'Suspected root cause · not independently confirmed'
      : state === 'affected'
        ? 'Potential downstream · unhealthy live observation; causality unconfirmed'
        : state === 'recovered'
          ? 'Recovery confirmed by verifier and current observation'
          : downstream.has(node.id)
            ? 'Potential dependent · impact unconfirmed'
            : state === 'healthy'
              ? 'No failure observed in latest status'
              : state === 'critical' || state === 'degraded'
                ? 'Observed failure · causal link unknown'
                : active
                  ? 'Investigation · insufficient evidence'
                  : 'No current incident evidence'

  return { node, state, classification, service }
}

function findRoot(nodes: MapNode[], incident: IncidentView | undefined) {
  if (!incident?.rootCause) return null
  const candidates = nodes.filter(
    (node) =>
      node.kind !== 'agent' &&
      node.kind !== 'probe' &&
      mentions(incident.rootCause!, node),
  )
  return candidates.length === 1 ? candidates[0].id : null
}

function shortValue(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, 360)
  if (value == null) return ''
  try {
    return JSON.stringify(value).slice(0, 360)
  } catch {
    return ''
  }
}

function evidenceTimestamp(value: unknown): number | null {
  const record = toRecord(value)
  const data = toRecord(record.data)
  const health = toRecord(data.health)
  const candidates = [
    record.ts,
    record.timestamp,
    record.checked_at,
    data.ts,
    data.checked_at,
    health.checked_at,
  ]
  return (
    candidates.find(
      (candidate): candidate is number =>
        typeof candidate === 'number' && Number.isFinite(candidate),
    ) ?? null
  )
}

function statusTone(state: NodeState): Tone {
  if (state === 'healthy' || state === 'recovered') return 'ok'
  if (state === 'degraded' || state === 'affected') return 'warn'
  if (state === 'critical') return 'bad'
  return ''
}

function edgePath(a: MapNode, b: MapNode) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const sourceScale = 1 / Math.max(Math.abs(dx) / 78, Math.abs(dy) / 28, 1)
  const targetScale = 1 / Math.max(Math.abs(dx) / 78, Math.abs(dy) / 28, 1)
  const sx = a.x + dx * sourceScale
  const sy = a.y + dy * sourceScale
  const tx = b.x - dx * targetScale
  const ty = b.y - dy * targetScale
  const mx = (sx + tx) / 2
  return `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`
}

function graphPosition(node: MapNode): MapNode {
  return {
    ...node,
    x: 120 + ((node.x - 90) / 710) * 660,
  }
}

function ImpactSummary({
  view,
  active,
  root,
  assessments,
  links,
}: {
  view: ProjectView
  active: IncidentView | undefined
  root: MapNode | undefined
  assessments: Assessment[]
  links: Dependency[]
}) {
  const affected = assessments.filter(
    (item) =>
      item.state === 'affected' &&
      (item.node.kind === 'service' || item.node.kind === 'external'),
  )
  const candidates = root ? reachableFrom(root.id, links) : new Set<string>()
  const candidateNodes = assessments.filter((item) =>
    candidates.has(item.node.id),
  )
  const unknownCandidates = candidateNodes.some(
    (item) =>
      item.node.tone !== 'ok' &&
      item.node.tone !== 'bad' &&
      item.node.tone !== 'warn',
  )
  const healthyServices = view.services.filter(
    (service) => service.health === 'healthy',
  ).length
  const critical = assessments.filter(
    (item) =>
      item.node.tone === 'bad' &&
      item.node.kind !== 'probe' &&
      item.node.kind !== 'agent',
  ).length
  const latestCheck = view.checks.at(-1)
  const affectedValue = !active
    ? '—'
    : affected.length
      ? `${affected.length} observed`
      : root && candidateNodes.length && !unknownCandidates
        ? 'None observed'
        : 'Insufficient evidence'

  return (
    <div className="fp-impact" aria-label="Failure impact summary">
      <div>
        <span>Suspected root cause</span>
        <b>{active ? (root?.label ?? 'Unknown') : 'No active incident'}</b>
        {active && root ? <small>Diagnosis only · unconfirmed</small> : null}
      </div>
      <div>
        <span>Downstream services</span>
        <b>{affectedValue}</b>
        {active && affected.length ? (
          <small>{affected.map((item) => item.node.label).join(', ')}</small>
        ) : null}
      </div>
      <div>
        <span>Healthy services</span>
        <b>
          {view.services.length
            ? `${healthyServices} / ${view.services.length}`
            : 'Unavailable'}
        </b>
        <small>Latest live health observations</small>
      </div>
      <div>
        <span>Critical components</span>
        <b>{critical}</b>
        <small>Observed unhealthy nodes</small>
      </div>
      <div>
        <span>
          {view.kind === 'legacy' ? 'Customer journey' : 'Health checks'}
        </span>
        <b>
          {latestCheck
            ? latestCheck.ok
              ? 'Passing'
              : 'Failing'
            : 'Unavailable'}
        </b>
        <small>
          {latestCheck ? formatTimestamp(latestCheck.ts) : 'No check recorded'}
        </small>
      </div>
      <div>
        <span>Unhealthy nodes on candidate paths</span>
        <b>
          {active
            ? root
              ? affected.length
                ? affected.length
                : 'None observed'
              : 'Insufficient evidence'
            : '—'}
        </b>
        <small>Correlated status only · causation unconfirmed</small>
      </div>
    </div>
  )
}

function NodeDetails({
  assessment,
  view,
  incident,
  links,
  nodes,
  downstream,
}: {
  assessment: Assessment
  view: ProjectView
  incident: IncidentView | undefined
  links: Dependency[]
  nodes: MapNode[]
  downstream: Set<string>
}) {
  const { node, state, classification, service } = assessment
  const nameById = new Map(nodes.map((item) => [item.id, item.label]))
  const upstream = links
    .filter((link) => link.to === node.id)
    .map((link) => nameById.get(link.from) ?? link.from)
  const dependents = links
    .filter((link) => link.from === node.id)
    .map((link) => nameById.get(link.to) ?? link.to)
  const checks = view.checks.slice(-4).reverse()
  const events = incident
    ? view.activity
        .filter((event) => event.incident === incident.id)
        .slice(0, 5)
    : []
  const relevantTimeline = incident?.timeline.slice(-5).reverse() ?? []
  const serviceEvidence = service?.problems ?? []
  const rawEvidenceAt =
    incident?.rawEvidence == null
      ? null
      : evidenceTimestamp(incident.rawEvidence)

  return (
    <Panel title={node.label} icon={<Icon.Network size={15} />}>
      <div className="fp-detail-grid">
        <div>
          <span>Current status</span>
          <Pill tone={statusTone(state)}>{HEALTH_LABEL[state]}</Pill>
        </div>
        <div>
          <span>Classification</span>
          <b>{classification}</b>
        </div>
        <div>
          <span>Container state</span>
          <b>{service?.state ?? (node.sub || 'Not reported')}</b>
        </div>
        <div>
          <span>Restart count</span>
          <b>{service?.restarts == null ? 'Not reported' : service.restarts}</b>
        </div>
      </div>

      <h4>Dependency information</h4>
      <div className="fp-dependency-list">
        <p>
          <b>Upstream candidates:</b>{' '}
          {upstream.length
            ? upstream.join(', ')
            : 'Not available from this topology'}
        </p>
        <p>
          <b>Downstream candidates:</b>{' '}
          {dependents.length
            ? dependents.join(', ')
            : 'Not available from this topology'}
        </p>
        {downstream.size ? (
          <p>
            <b>Potentially affected:</b>{' '}
            {[...downstream].map((id) => nameById.get(id) ?? id).join(', ')}
          </p>
        ) : null}
        <p className="dim">
          Existing map links describe communication or discovery, not proof of
          cause.
        </p>
      </div>

      <h4>Incident evidence</h4>
      <div className="fp-evidence-list">
        {incident?.rootCause ? (
          <div className="fp-evidence">
            <b>Agent diagnosis · suspected</b>
            <span>{incident.rootCause}</span>
            {incident.confidence ? (
              <small>Reported confidence: {incident.confidence}</small>
            ) : null}
          </div>
        ) : null}
        {incident?.evidence.map((item, index) => (
          <div className="fp-evidence" key={`diagnosis-${index}`}>
            <b>Diagnostic evidence</b>
            <span>{item}</span>
          </div>
        ))}
        {incident?.rawEvidence != null ? (
          <div className="fp-evidence">
            <b>Recorded incident evidence</b>
            <span>{shortValue(incident.rawEvidence)}</span>
            <small>
              {rawEvidenceAt == null
                ? 'Timestamp unavailable'
                : formatTimestamp(rawEvidenceAt)}
            </small>
          </div>
        ) : null}
        {incident?.actions.map((action, index) => (
          <div className="fp-evidence" key={`action-${index}`}>
            <b>Action lifecycle · separate from recovery verification</b>
            <span>{action.label}</span>
            {action.outcome ? (
              <small>Action result: {action.outcome}</small>
            ) : null}
            {action.ts ? <small>{formatTimestamp(action.ts)}</small> : null}
          </div>
        ))}
        {relevantTimeline.map((item, index) => (
          <div className="fp-evidence" key={`timeline-${index}`}>
            <b>
              {item.kind}
              {item.status ? ` · ${item.status}` : ''}
            </b>
            <span>{item.title}</span>
            <small>{formatTimestamp(item.ts)}</small>
          </div>
        ))}
        {events.map((event) => (
          <div className="fp-evidence" key={event.id}>
            <b>{event.rawType}</b>
            <span>{event.title}</span>
            {shortValue(event.detail) ? (
              <small>{shortValue(event.detail)}</small>
            ) : null}
            {event.output ? (
              <small>
                {event.output.title}
                {shortValue(event.output.detail)
                  ? ` · ${shortValue(event.output.detail)}`
                  : ''}
              </small>
            ) : null}
            <small>{formatTimestamp(event.ts)}</small>
          </div>
        ))}
        {checks.map((check) => (
          <div className="fp-evidence" key={`check-${check.ts}`}>
            <b>{view.checkSource}</b>
            <span>
              {check.ok ? 'Passed' : 'Failed'}
              {check.note ? ` · ${check.note}` : ''}
            </span>
            {check.latencyMs != null ? (
              <small>{check.latencyMs} ms</small>
            ) : null}
            <small>{formatTimestamp(check.ts)}</small>
          </div>
        ))}
        {serviceEvidence.map((item, index) => (
          <div className="fp-evidence" key={`service-${index}`}>
            <b>Health observation</b>
            <span>{item}</span>
            {service?.checkedAt ? (
              <small>{formatTimestamp(service.checkedAt)}</small>
            ) : null}
          </div>
        ))}
        {service?.database ? (
          <div className="fp-evidence">
            <b>Database observation</b>
            <span>{service.database}</span>
            {service.checkedAt ? (
              <small>{formatTimestamp(service.checkedAt)}</small>
            ) : null}
          </div>
        ) : null}
        {service &&
        (service.httpStatus != null || service.latencyMs != null) ? (
          <div className="fp-evidence">
            <b>Health endpoint observation</b>
            <span>
              HTTP {service.httpStatus ?? 'unavailable'}
              {service.latencyMs != null ? ` · ${service.latencyMs} ms` : ''}
            </span>
            {service.checkedAt ? (
              <small>{formatTimestamp(service.checkedAt)}</small>
            ) : null}
          </div>
        ) : null}
        {view.queue ? (
          <div className="fp-evidence">
            <b>Queue snapshot · latest agent state</b>
            <span>
              {view.queue.depth} waiting · {view.queue.dead} dead-letter
            </span>
            <small>Observation timestamp unavailable</small>
          </div>
        ) : null}
        {view.orders != null ? (
          <div className="fp-evidence">
            <b>Database snapshot · latest agent state</b>
            <span>{view.orders} orders</span>
            <small>Observation timestamp unavailable</small>
          </div>
        ) : null}
        {incident?.verification ? (
          <div className="fp-evidence">
            <b>
              Independent verification ·{' '}
              {incident.verification.passed ? 'passed' : 'not passed'}
            </b>
            {incident.verification.at ? (
              <small>{formatTimestamp(incident.verification.at)}</small>
            ) : null}
            {incident.verification.checks.map((check, index) => (
              <span key={`verify-${index}`}>
                {check.ok ? '✓' : '×'} {check.label}
                {check.detail ? ` · ${check.detail}` : ''}
              </span>
            ))}
          </div>
        ) : null}
        {!incident ||
        (!incident.rootCause &&
          !incident.evidence.length &&
          !relevantTimeline.length &&
          !events.length &&
          !checks.length &&
          !serviceEvidence.length &&
          !service?.database &&
          !(
            service &&
            (service.httpStatus != null || service.latencyMs != null)
          ) &&
          !view.queue &&
          view.orders == null) ? (
          <p className="dim small">
            {incident
              ? 'Insufficient incident or monitoring evidence for this node.'
              : 'No incident or supporting observations are available.'}
          </p>
        ) : null}
      </div>
    </Panel>
  )
}

export function FailurePropagationView({
  view,
  nodes,
  edges,
}: {
  view: ProjectView
  nodes: MapNode[]
  edges: MapEdge[]
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [panning, setPanning] = useState(false)
  const panOrigin = useRef<{
    x: number
    y: number
    left: number
    top: number
  } | null>(null)
  const active = useMemo(
    () =>
      [...view.incidents]
        .filter((incident) => incident.status === 'investigating')
        .sort((a, b) => b.started - a.started)[0],
    [view.incidents],
  )
  const latest = useMemo(
    () => [...view.incidents].sort((a, b) => b.started - a.started)[0],
    [view.incidents],
  )
  const links = useMemo(
    () => dependencyLinks(view.kind, edges, nodes),
    [view.kind, edges, nodes],
  )
  const rootId = findRoot(nodes, active)
  const downstream = reachableFrom(rootId, links)
  const assessments = nodes.map((node) =>
    assessNode(node, view, active, latest, rootId, downstream),
  )
  const graphNodes = nodes.map(graphPosition)
  const graphNodeById = new Map(graphNodes.map((node) => [node.id, node]))
  const assessmentById = new Map(
    assessments.map((assessment) => [assessment.node.id, assessment]),
  )
  const root = nodes.find((node) => node.id === rootId)
  const selected =
    assessments.find((assessment) => assessment.node.id === selectedId) ??
    assessments.find((assessment) => assessment.node.id === rootId) ??
    assessments.find(
      (assessment) =>
        assessment.state === 'critical' || assessment.state === 'affected',
    ) ??
    assessments[0]
  const incident = active ?? latest
  const recoveryConfirmed =
    latest?.status === 'recovered' && latest.verification?.passed === true

  function startPan(event: PointerEvent<HTMLDivElement>) {
    if (
      event.button !== 0 ||
      (event.target instanceof Element && event.target.closest('button'))
    )
      return
    panOrigin.current = {
      x: event.clientX,
      y: event.clientY,
      left: event.currentTarget.scrollLeft,
      top: event.currentTarget.scrollTop,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setPanning(true)
  }

  function movePan(event: PointerEvent<HTMLDivElement>) {
    if (!panOrigin.current) return
    event.currentTarget.scrollLeft =
      panOrigin.current.left - (event.clientX - panOrigin.current.x)
    event.currentTarget.scrollTop =
      panOrigin.current.top - (event.clientY - panOrigin.current.y)
  }

  function stopPan(event: PointerEvent<HTMLDivElement>) {
    panOrigin.current = null
    setPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return (
    <div className="fp-view">
      {active ? (
        <ImpactSummary
          view={view}
          active={active}
          root={root}
          assessments={assessments}
          links={links}
        />
      ) : (
        <div className={`fp-empty ${recoveryConfirmed ? 'recovered' : ''}`}>
          <b>
            {recoveryConfirmed
              ? 'Latest incident recovery was independently verified'
              : 'No active incident to propagate'}
          </b>
          <span>
            {latest?.status === 'recovered' &&
            latest.verification?.passed === false
              ? 'The verifier did not confirm recovery. Current nodes remain based on live health observations.'
              : recoveryConfirmed
                ? 'Recovered styling is shown only for services with a passing verifier check and a current healthy observation.'
                : 'The graph will identify a suspected cause and observed downstream failures when incident evidence is available.'}
          </span>
        </div>
      )}

      {active && !root ? (
        <div className="fp-uncertain" role="status">
          Incident is active, but its diagnosis does not identify exactly one
          known infrastructure node. Root cause and propagation remain
          unassigned.
        </div>
      ) : null}

      {!links.length ? (
        <div className="fp-uncertain" role="status">
          No service dependency relationships are available for this project.
          Discovered containers and health endpoints are not treated as causal
          dependencies.
        </div>
      ) : null}

      <div className="fp-layout">
        <Panel flush>
          <div className="fp-map-toolbar">
            <span>Drag to pan · Zoom the graph</span>
            <button
              type="button"
              className="btn sm"
              aria-label="Zoom out"
              disabled={zoom <= 0.8}
              onClick={() =>
                setZoom((value) =>
                  Math.max(0.8, Number((value - 0.1).toFixed(1))),
                )
              }
            >
              −
            </button>
            <span className="fp-zoom-value">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="btn sm"
              aria-label="Zoom in"
              disabled={zoom >= 1.4}
              onClick={() =>
                setZoom((value) =>
                  Math.min(1.4, Number((value + 0.1).toFixed(1))),
                )
              }
            >
              +
            </button>
            <button type="button" className="btn sm" onClick={() => setZoom(1)}>
              Reset
            </button>
          </div>
          <div
            className={`fp-map-wrap ${panning ? 'panning' : ''}`}
            onPointerDown={startPan}
            onPointerMove={movePan}
            onPointerUp={stopPan}
            onPointerCancel={stopPan}
          >
            <div
              className="map fp-map"
              style={{ width: `${zoom * 100}%`, aspectRatio: '900 / 400' }}
            >
              <svg
                viewBox="0 0 900 400"
                className="map-edges fp-map-edges"
                aria-label="Failure propagation graph"
                role="img"
              >
                <defs>
                  <marker
                    id="fp-arrow-muted"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path
                      d="M 0 0 L 10 5 L 0 10 z"
                      className="fp-arrow-muted"
                    />
                  </marker>
                  <marker
                    id="fp-arrow-active"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="5"
                    markerHeight="5"
                    orient="auto-start-reverse"
                  >
                    <path
                      d="M 0 0 L 10 5 L 0 10 z"
                      className="fp-arrow-active"
                    />
                  </marker>
                </defs>
                {links.map((link, index) => {
                  const from = graphNodeById.get(link.from)
                  const to = graphNodeById.get(link.to)
                  if (!from || !to) return null
                  const activePath =
                    Boolean(
                      active &&
                      rootId &&
                      (link.from === rootId || downstream.has(link.from)),
                    ) &&
                    (assessmentById.get(link.to)?.state === 'affected' ||
                      assessmentById.get(link.to)?.state === 'critical' ||
                      assessmentById.get(link.to)?.state === 'degraded')
                  return (
                    <g
                      key={`${link.from}-${link.to}-${index}`}
                      className={
                        activePath ? 'fp-edge-active' : 'fp-edge-unknown'
                      }
                    >
                      <path
                        d={edgePath(from, to)}
                        markerEnd={`url(#${activePath ? 'fp-arrow-active' : 'fp-arrow-muted'})`}
                      />
                      <title>
                        {link.label}: configured communication path; causal
                        impact is unconfirmed
                      </title>
                      <text
                        x={(from.x + to.x) / 2}
                        y={(from.y + to.y) / 2 - 7}
                        textAnchor="middle"
                      >
                        {link.label}
                      </text>
                    </g>
                  )
                })}
              </svg>
              {assessments.map(({ node, state, classification }) => (
                <button
                  key={node.id}
                  type="button"
                  className={`map-node fp-node k-${node.kind} fp-${state} ${node.id === rootId ? 'fp-root' : ''} ${selected?.node.id === node.id ? 'on' : ''}`}
                  style={{
                    left: `${((graphNodeById.get(node.id)?.x ?? node.x) / 900) * 100}%`,
                    top: `${(node.y / 400) * 100}%`,
                  }}
                  onClick={() => setSelectedId(node.id)}
                  title={`${node.label}: ${HEALTH_LABEL[state]}. ${classification}. ${node.sub}`}
                  aria-pressed={selected?.node.id === node.id}
                >
                  <span className="map-node-h">
                    <i
                      className={`fp-state-dot fp-${state}`}
                      aria-hidden="true"
                    />
                    <b>{node.label}</b>
                    <span className={`fp-status fp-${state}`}>
                      {HEALTH_LABEL[state]}
                    </span>
                  </span>
                  <span className="map-node-s">{node.sub}</span>
                  <span className="fp-classification">{classification}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="fp-legend">
            {(
              [
                'healthy',
                'degraded',
                'critical',
                'investigating',
                'affected',
                'recovered',
                'unknown',
              ] as NodeState[]
            ).map((state) => (
              <span key={state}>
                <i className={`fp-state-dot fp-${state}`} aria-hidden="true" />
                {HEALTH_LABEL[state]}
              </span>
            ))}
            <small>
              Arrows show the direction of existing dependency-like
              interactions. They do not prove causation; colored paths require
              live downstream failure evidence.
            </small>
          </div>
        </Panel>

        {selected ? (
          <NodeDetails
            assessment={selected}
            view={view}
            incident={incident}
            links={links}
            nodes={nodes}
            downstream={downstream}
          />
        ) : (
          <Panel>
            <EmptyState
              compact
              icon={<Icon.Network size={18} />}
              title="No infrastructure nodes"
            >
              There are no nodes available to inspect.
            </EmptyState>
          </Panel>
        )}
      </div>
    </div>
  )
}
