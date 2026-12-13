export function parseFrontmatter(text) {
  const src = String(text || '')
  if (!src.startsWith('---')) return { data: {}, body: src }
  const end = src.indexOf('\n---', 3)
  if (end < 0) return { data: {}, body: src }
  const head = src.slice(3, end).trim()
  const body = src.slice(end + 4).replace(/^\n/, '')
  const data = {}
  for (const line of head.split('\n')) {
    const m = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
    if (m) data[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return { data, body }
}
