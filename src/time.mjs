const p2 = (n) => String(n).padStart(2, '0')

export const dayOf = (ts) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}

export const hm = (ts) => {
  const d = new Date(ts)
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`
}

export const mdhm = (ts) => {
  const d = new Date(ts)
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
}

export const stampOf = (date = new Date()) =>
  `${date.toISOString().slice(0, 10)}T${p2(date.getHours())}-${p2(date.getMinutes())}-${p2(date.getSeconds())}`
