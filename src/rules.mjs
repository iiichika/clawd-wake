// 显著度：闸门只看「他说的一条消息」，不看整段对话
export const RULES_VERSION = 1

export const GATE = {
  explicit: /(记住|记一下|记下来|别忘|务必记住)/,
  correct: /(不对|错了|不是这样|你说反|搞混|纠正|我是说)/,
  future: /(明天|后天|下周|下个月|截止|到期|之前要|答应|承诺|提醒我)/,
  decide: /(定稿|定了|就这么定|按方案|方案定|决定|以后就|从今天起|开始吧|动手吧)/,
  emotion: /(难受|生气|火大|害怕|崩了|委屈|后悔|开心|放心|心疼)/,
  first: /(第一次|第一次用|头一回|第一次那个)/,
}
export const HAS_DATE = /(\d{1,2}[月日号]|今天|今晚|明早|明天|本周|周[一二三四五六日]|上旬|中旬|下旬)/
export const INJECTED = /^(Current runtime context|Time sampled while preparing|【Clawd · 醒来】|【哈基米 · 醒来】|<system-reminder>|<SYSTEM_MESSAGE>|The following is a <SYSTEM_MESSAGE>|The following workspace instructions|This is an automatically generated|Caveat: The messages below)/

export const isInjected = (t) => INJECTED.test(String(t || '').trim())
export const ownWords = (t) => String(t || '').split('\n').filter((l) => !l.trim().startsWith('>')).join('\n').trim()

export function gateOf(rawText) {
  const own = ownWords(rawText)
  if (!own) return { gated: false, signals: [], importance: 0 }
  const signals = []
  if (GATE.explicit.test(own)) signals.push('explicit')
  if (GATE.correct.test(own)) signals.push('correct')
  if (GATE.future.test(own) && HAS_DATE.test(own)) signals.push('future')
  if (GATE.decide.test(own)) signals.push('decide')
  if (GATE.emotion.test(own)) signals.push('emotion')
  if (GATE.first.test(own)) signals.push('first')
  let importance = 0
  if (signals.includes('explicit')) importance += 6
  if (signals.includes('correct')) importance += 6
  if (signals.includes('future')) importance += 4
  if (signals.includes('decide')) importance += 3
  if (signals.includes('emotion')) importance += 3
  if (signals.includes('first')) importance += 3
  return { gated: signals.length > 0, signals, importance: Math.min(10, importance), own }
}
