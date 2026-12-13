// 线索 schema：写入与检索共用同一份定义（编码特异性：存什么才查得到什么）
export const DIMENSIONS = {
  when: { weight: 4, label: '时间' },
  topic: { weight: 3, label: '主题' },
  entity: { weight: 2, label: '实体' },
  scene: { weight: 3, label: '情境' },
  question: { weight: 3, label: '问题' },
  text: { weight: 1.5, label: '原话' },
  title: { weight: 2.2, label: '标题' },
  note: { weight: 1.2, label: '我说的' },
}

/** 中文按二元组切，拉丁按整词小写；FTS5 与查询共用 */
export function terms(text) {
  const out = []
  for (const run of String(text ?? '').match(/[一-龥A-Za-z0-9]+/g) || []) {
    if (/^[A-Za-z0-9]+$/.test(run)) { out.push(run.toLowerCase()); continue }
    if (run.length === 1) out.push(run)
    for (let i = 0; i + 1 < run.length; i += 1) out.push(run.slice(i, i + 2))
  }
  return out
}

export function ftsTerms(text) {
  return [...new Set(terms(text).filter((t) => !/^\d+$/.test(t)))].join(' ')
}

export function ftsQuery(text) {
  const list = [...new Set(terms(text).filter((t) => !/^\d+$/.test(t)))]
  if (!list.length) return ''
  return list.map((t) => `"${t.replaceAll('"', '""')}"`).join(' OR ')
}

export function cuesOf(item) {
  return {
    when: [String(item.from_ts || item.from || '').slice(0, 10)].filter(Boolean),
    topic: item.topics || [],
    entity: item.entities || [],
    scene: item.scene ? [item.scene] : [],
    question: item.question ? [item.question] : [],
    text: [item.gist, item.index_text || item.text, item.title].filter(Boolean),
    note: item.note_text ? [item.note_text] : [],
    title: item.title ? [item.title] : [],
  }
}
