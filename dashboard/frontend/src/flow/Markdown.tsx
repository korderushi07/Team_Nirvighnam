import type { ReactNode } from 'react'

/** Tiny markdown renderer for incident reports. Builds React nodes, never raw HTML. */
function inline(text: string, keyBase: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, index) => {
    const key = `${keyBase}-${index}`
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
      return <code key={key}>{part.slice(1, -1)}</code>
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 3) {
      return <strong key={key}>{part.slice(2, -2)}</strong>
    }
    return part
  })
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

export function Markdown({ source }: { source: string }) {
  const lines = source.split(/\r?\n/)
  const out: ReactNode[] = []
  let i = 0
  let key = 0
  const nextKey = () => `md-${key++}`

  while (i < lines.length) {
    const line = lines[i]

    if (/^```/.test(line)) {
      const buffer: string[] = []
      i += 1
      while (i < lines.length && !/^```/.test(lines[i])) buffer.push(lines[i++])
      i += 1
      out.push(<pre key={nextKey()}>{buffer.join('\n')}</pre>)
      continue
    }

    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++])
      const body = rows.filter((row) => !/^\s*\|[\s:|-]+\|\s*$/.test(row))
      const k = nextKey()
      out.push(
        <div className="md-table" key={k}>
          {body.map((row, r) => (
            <div className={r === 0 ? 'md-tr head' : 'md-tr'} key={`${k}-${r}`}>
              {cells(row).map((cell, c) => (
                <span key={`${k}-${r}-${c}`}>{inline(cell, `${k}-${r}-${c}`)}</span>
              ))}
            </div>
          ))}
        </div>,
      )
      continue
    }

    const heading = line.match(/^(#{1,4})\s+(.*)/)
    if (heading) {
      const k = nextKey()
      out.push(
        <div className={`md-h md-h${heading[1].length}`} key={k}>
          {inline(heading[2], k)}
        </div>,
      )
      i += 1
      continue
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push(<hr key={nextKey()} />)
      i += 1
      continue
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)/)
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)/)
    if (bullet || numbered) {
      const ordered = Boolean(numbered)
      const items: string[] = []
      while (i < lines.length) {
        const m = ordered
          ? lines[i].match(/^\s*\d+[.)]\s+(.*)/)
          : lines[i].match(/^\s*[-*]\s+(.*)/)
        if (!m) break
        items.push(m[1])
        i += 1
      }
      const k = nextKey()
      const children = items.map((item, n) => <li key={`${k}-${n}`}>{inline(item, `${k}-${n}`)}</li>)
      out.push(ordered ? <ol key={k}>{children}</ol> : <ul key={k}>{children}</ul>)
      continue
    }

    if (line.trim()) {
      const k = nextKey()
      out.push(<p key={k}>{inline(line, k)}</p>)
    }
    i += 1
  }

  return <div className="md">{out}</div>
}
