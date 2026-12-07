// 语义向量（可选）：装了 @xenova/transformers 且模型可用才启用；否则纯 BM25。
let pipe = null
let failed = false
let loading = null

export async function getPipe() {
  if (pipe) return pipe
  if (failed) return null
  if (loading) return loading
  loading = (async () => {
    try {
      const tf = await import('@xenova/transformers')
      tf.env.allowRemoteModels = process.env.CLAWD_EMBED_ALLOW_REMOTE === '1'
      if (process.env.CLAWD_EMBED_MODEL_DIR) {
        tf.env.localModelPath = process.env.CLAWD_EMBED_MODEL_DIR
        tf.env.allowLocalModels = true
      }
      pipe = await tf.pipeline(
        'feature-extraction',
        process.env.CLAWD_EMBED_MODEL || 'Xenova/bge-small-zh-v1.5',
        { dtype: 'q8' },
      )
      return pipe
    } catch {
      failed = true
      return null
    }
  })()
  return loading
}

export const isAvailable = async () => (await getPipe()) !== null

export async function embed(texts, { query = false } = {}) {
  const p = await getPipe()
  if (!p) return null
  const list = (Array.isArray(texts) ? texts : [texts]).map((t) => (query ? `为这个句子生成表示以用于检索相关文章：${t}` : String(t)))
  const out = await p(list, { pooling: 'cls', normalize: true })
  return out.tolist()
}

export function cosine(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]
  return s
}
