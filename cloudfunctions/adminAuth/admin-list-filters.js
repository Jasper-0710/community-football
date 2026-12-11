'use strict'

function keyword(value, label, max, fail) {
  if (value === undefined) return ''
  if (typeof value !== 'string' || Array.from(value.trim()).length > max || /[\u0000-\u001f\u007f]/u.test(value)) {
    fail('INVALID_ARGUMENT', `请填写有效的${label}（最多${max}字）。`)
  }
  return value.trim()
}

function dayRange(from, to, fail) {
  for (const value of [from, to]) {
    if (value === undefined) continue
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2020-01-01' || value > '2100-12-31') {
      fail('INVALID_ARGUMENT', '请选择有效的日期（2020–2100年）。')
    }
    const date = new Date(value + 'T00:00:00Z')
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) fail('INVALID_ARGUMENT', '请选择有效的日期。')
  }
  if (from && to && from > to) fail('INVALID_ARGUMENT', '起始日期不能晚于结束日期。')
  return { from, to }
}

function literalPattern(db, value) {
  return db.RegExp({ regexp: value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), options: 'i' })
}

module.exports = { keyword, dayRange, literalPattern }
