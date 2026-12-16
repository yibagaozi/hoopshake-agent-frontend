/** 枚举 → 中文标签与语义色 */

export const ROLE_LABEL = {
  STUDENT: '学生',
  TEACHER: '教师',
  ADMIN: '管理员',
}

export const ACCOUNT_STATUS = {
  PENDING_ACTIVATION: { label: '待激活', tone: 'warn' },
  ACTIVE: { label: '已激活', tone: 'ok' },
  DISABLED: { label: '已停用', tone: 'muted' },
}

export const LESSON_STATUS = {
  PLANNED: { label: '未开课', tone: 'muted' },
  ONGOING: { label: '进行中', tone: 'ok' },
  FINISHED: { label: '已结课', tone: 'muted' },
}

export const SESSION_STATUS = {
  CREATED: { label: '已创建', done: false },
  RECORDED: { label: '已录制', done: false },
  PERCEPTION_DONE: { label: '感知完成', done: false },
  SYNC_DONE: { label: '同步完成', done: false },
  POSE3D_DONE: { label: '3D 姿态完成', done: false },
  ACTION_DONE: { label: '动作识别完成', done: false },
  SHOT_OUTCOME_DONE: { label: '命中判定完成', done: false },
  SCORED: { label: '已评分', done: true },
  REPORT_READY: { label: '报告就绪', done: true },
}

export const SEVERITY = {
  MINOR: { label: '轻微', tone: 'warn' },
  MAJOR: { label: '重点', tone: 'danger' },
  POSITIVE: { label: '表扬', tone: 'ok' },
}

export const DOMINANT_HAND = {
  LEFT: '左手',
  RIGHT: '右手',
}

export const KNOWLEDGE_STATUS = {
  PROCESSING: { label: '处理中', tone: 'warn' },
  DONE: { label: '已完成', tone: 'ok' },
  FAILED: { label: '失败', tone: 'danger' },
}

export function sessionStatusLabel(s) {
  return SESSION_STATUS[s]?.label || s || '—'
}

export function lessonStatusLabel(s) {
  return LESSON_STATUS[s]?.label || s || '—'
}

/** 训练动作 id → 展示名（词表接口未开放前的常用映射，未命中原样展示） */
/**
 * 动作 id → 中文名的**兜底**表，口径对齐 /api/meta/vocabulary。
 * 下面前五条是词表里真实存在的；其余是历史数据里可能出现的旧值，
 * 只为让老数据不显示成裸 id，不要用它们去配课程。
 */
export const ACTION_LABELS = {
  free_throw: '罚篮',
  jump_shot: '跳投',
  layup: '上篮',
  triple_threat: '突破',
  pass: '传球',
  // ↓ 历史遗留，词表里没有
  shooting: '投篮',
  shot: '投篮',
  dribble: '运球',
  dribbling: '运球',
  passing: '传球',
  rebound: '篮板',
  defense_slide: '防守滑步',
  crossover: '变向突破',
  three_point: '三分',
}

/** 英文名，场边大屏中英并排时用 */
export const ACTION_LABELS_EN = {
  free_throw: 'Free Throw',
  jump_shot: 'Jump Shot',
  layup: 'Layup',
  triple_threat: 'Triple Threat',
  pass: 'Pass',
  dribble: 'Dribble',
  rebound: 'Rebound',
  defense_slide: 'Defense Slide',
}

export function actionLabelEn(id) {
  if (!id) return ''
  return ACTION_LABELS_EN[id] || ACTION_LABELS_EN[String(id).toLowerCase()] || ''
}

export function actionLabel(id) {
  if (!id) return '—'
  return ACTION_LABELS[id] || ACTION_LABELS[String(id).toLowerCase()] || id
}

/** 检查点 id → 展示名（同上，词表接口开放后应改为动态拉取） */
/**
 * 检查点 id → 中文名的**兜底**表。
 *
 * 权威来源是 GET /api/meta/vocabulary（见 vocabulary.js）；渲染时应优先用
 * 事件/接口随数据带回的 label，其次查词表，最后才落到这里。
 * 这里只保留词表里真实存在的 id —— 早期那批 elbow_alignment / release_timing /
 * release_elbow_extension 之类是没有词表时编的占位，配了云端会 40000 拒掉、
 * 场边也不会触发，已全部删除。
 */
export const CHECKPOINT_LABELS = {
  'ft.load.knee': '蓄力屈膝',
  'ft.set.elbow': '设定点肘位',
  'ft.release.elbow': '出手肘伸展',
  'ft.release.wrist': '出手压腕',
  'ft.follow.elbow': '跟随伸展',
  'js.load.knee': '起跳蓄力',
  'js.release.elbow': '跳投出手肘',
  'js.release.wrist': '跳投压腕',
  'js.follow.elbow': '跳投跟随',
  'lu.takeoff.knee': '上篮起跳蹬伸',
  'lu.finish.elbow': '上篮终结伸展',
  'tt.load.knee': '三威胁重心',
  'safety.layup_landing_knee': '落地屈膝缓冲',
}

export function checkpointLabel(id) {
  if (!id) return '—'
  return CHECKPOINT_LABELS[id] || CHECKPOINT_LABELS[String(id).toLowerCase()] || id
}

/** 本地兜底表里有没有登记这个 id */
export function hasCheckpointLabel(id) {
  if (!id) return false
  return !!(CHECKPOINT_LABELS[id] || CHECKPOINT_LABELS[String(id).toLowerCase()])
}

/** 安全类检查点（触发时按安全提醒处理） */
/**
 * 是不是安全项的**兜底**判断：词表里带 safety 字段，能拿到词表就用那个
 * （vocabIsSafety）。这里只认 safety. 前缀，不按关键词模糊匹配 ——
 * 那会把 ft.load.knee（蓄力屈膝，普通检查点）也当成安全告警。
 */
export function isSafetyCheckpoint(id) {
  if (!id) return false
  return String(id).toLowerCase().startsWith('safety.')
}

/* ---------------- 周期课（增量包 B） ---------------- */

export const SCHEDULE_TYPE = {
  ONCE: '单次课',
  WEEKLY: '每周',
}

/** 后端未上线 scheduleType 时字段不存在，一律按单次课处理 */
export function isWeekly(lesson) {
  return lesson?.scheduleType === 'WEEKLY'
}

export const WEEKDAY_CN = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

export function weekdayLabel(n) {
  return WEEKDAY_CN[Number(n)] || '—'
}

export const OCCURRENCE_STATUS = {
  SCHEDULED: { label: '待上课', tone: 'brand' },
  ONGOING: { label: '上课中', tone: 'ok' },
  FINISHED: { label: '已上', tone: 'muted' },
  CANCELLED: { label: '已取消', tone: 'danger' },
}

export const OCCURRENCE_ORIGIN = {
  RULE: '常规',
  SINGLE: '单次',
  MAKEUP: '补课',
  AD_HOC: '临时',
}

export const CANCEL_REASON = {
  HOLIDAY: '放假',
  TEACHER: '教师取消',
}

export function occurrenceStatusLabel(s) {
  return OCCURRENCE_STATUS[s]?.label || s || '—'
}

export function occurrenceStatusTone(s) {
  return OCCURRENCE_STATUS[s]?.tone || 'muted'
}

/** 周期课的排课说明：「每周三 18:30」 */
export function scheduleText(lesson) {
  if (!isWeekly(lesson)) return ''
  return `每${weekdayLabel(lesson.weekday)} ${lesson.startTime || ''}`.trim()
}

function addMinutes(hm, mins) {
  const m = /^(\d{1,2}):(\d{2})/.exec(hm || '')
  if (!m || !mins) return ''
  const t = Number(m[1]) * 60 + Number(m[2]) + Number(mins)
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

function mdCn(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '')
  return m ? `${Number(m[2])}月${Number(m[3])}日` : ''
}

/** 周期课描述：每周三 16:00–17:30，9月1日至1月15日 */
export function fmtSchedule(lesson) {
  if (!isWeekly(lesson)) return ''
  const start = (lesson.startTime || '').slice(0, 5)
  const end = addMinutes(start, lesson.durationMinutes)
  let s = `每${weekdayLabel(lesson.weekday)} ${start}${end ? `–${end}` : ''}`.trim()
  const a = mdCn(lesson.startDate || lesson.term?.startDate)
  const b = mdCn(lesson.endDate || lesson.term?.endDate)
  if (a && b) s += `，${a}至${b}`
  return s
}

/** 课次描述：10月14日 周三 第6次课；今天的写「今天」 */
export function fmtOccurrence(o, today) {
  if (!o) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(o.date || '')
  let when = ''
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    when = o.date === today ? '今天' : `${Number(m[2])}月${Number(m[3])}日 周${'日一二三四五六'[d.getDay()]}`
  }
  return `${when}${o.seqNo ? ` 第${o.seqNo}次课` : ''}`.trim()
}

/**
 * 排课结果预告：共 16 次课，国庆节、元旦各停课一次。
 * 停课原因以后端给的为准（note 里是节日名），前端不推算节假日。
 */
export function occurrenceSummary(list) {
  const items = Array.isArray(list) ? list : []
  const upper = (x) => String(x || '').toUpperCase()
  const n = items.filter((o) => upper(o.status) !== 'CANCELLED').length
  const byName = new Map()
  for (const o of items) {
    if (upper(o.status) !== 'CANCELLED' || upper(o.cancelReason) !== 'HOLIDAY') continue
    const name = o.note || o.holidayName || '节假日'
    byName.set(name, (byName.get(name) || 0) + 1)
  }
  let s = `共 ${n} 次课`
  if (byName.size) {
    const names = [...byName.keys()]
    const counts = [...byName.values()]
    if (counts.every((c) => c === 1)) s += `，${names.join('、')}${names.length > 1 ? '各' : ''}停课一次`
    else s += '，' + names.map((k) => `${k}停课 ${byName.get(k)} 次`).join('、')
  }
  return s
}

export const HOLIDAY_KIND = {
  HOLIDAY: '放假',
  WORKDAY: '调休上班',
}
