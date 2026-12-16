<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  ApiError,
  CANCEL_REASON,
  OCCURRENCE_ORIGIN,
  SEVERITY,
  avatarColor,
  errText,
  fmtDate,
  fmtTime,
  fmtWeekday,
  isCode,
  isWeekly,
  lessonApi,
  lessonStatusLabel,
  nameInitial,
  normalizePage,
  occurrenceStatusLabel,
  occurrenceStatusTone,
  plainDate,
  plainDateCn,
  resolveActionName,
  resolveCheckpointName,
  fmtSchedule,
  fmtOccurrence,
  sessionStatusLabel,
  todayPlain,
} from '@hoopshake/core'
import { toast } from '../toast.js'
import Modal from '../components/Modal.vue'

const props = defineProps({ lessonId: { type: String, required: true } })
const router = useRouter()

const lesson = ref(null)
const enrollments = ref([])
const live = ref(null)
const liveOn = ref(false)
const statusBusy = ref(false)

let controller = null
let reconnectTimer = null
let closed = false

const guideCount = computed(() => (live.value?.recentFeedback || []).length)

const clipBars = computed(() => {
  const m = live.value?.clipCountByAction || {}
  const entries = Object.entries(m)
  if (!entries.length) return []
  const max = Math.max(...entries.map(([, v]) => v), 1)
  return entries
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => ({ action: k, count: v, pct: Math.max(6, Math.round((v / max) * 100)) }))
})

async function loadLesson() {
  try {
    lesson.value = await lessonApi.detail(props.lessonId)
  } catch (err) {
    toast.err(errText(err, '加载课程失败'))
  }
}

async function loadEnrollments() {
  try {
    enrollments.value = (await lessonApi.enrollments(props.lessonId)) || []
  } catch {
    enrollments.value = []
  }
}

/* ---------- 课堂实况 ---------- */

function applyEvent(event, data) {
  if (event === 'snapshot') {
    live.value = data
  } else if (event === 'feedback') {
    if (!live.value) return
    live.value.recentFeedback = [data, ...(live.value.recentFeedback || [])].slice(0, 30)
  } else if (event === 'safety_alert') {
    if (!live.value) return
    live.value.safetyAlerts = [data, ...(live.value.safetyAlerts || [])].slice(0, 20)
  } else if (event === 'session_status') {
    if (live.value?.activeSession && data?.sessionId === live.value.activeSession.sessionId) {
      live.value.activeSession.status = data.status
    } else if (live.value && data?.sessionId) {
      live.value.activeSession = { sessionId: data.sessionId, status: data.status }
    }
  }
}

async function connectLive() {
  if (closed) return
  controller = new AbortController()
  liveOn.value = true
  try {
    await lessonApi.liveStream(props.lessonId, {
      signal: controller.signal,
      onEvent: applyEvent,
    })
  } catch {
    /* 断线走重连 */
  }
  liveOn.value = false
  if (!closed) {
    reconnectTimer = setTimeout(connectLive, 4000)
  }
}

async function startLive() {
  try {
    live.value = await lessonApi.live(props.lessonId)
    connectLive()
  } catch (err) {
    toast.err(errText(err, '加载课堂实况失败'))
  }
}

function stopLive() {
  closed = true
  clearTimeout(reconnectTimer)
  controller?.abort()
}

/* ---------- 周期课（增量包 B） ---------- */

/** 后端没上线 scheduleType 时字段不存在，按单次课处理，页面保持原样 */
const weekly = computed(() => isWeekly(lesson.value))
const occurrences = ref([])
const occLoaded = ref(false)
const occError = ref('')
const today = todayPlain()

/**
 * 这些场景（补课冲突、取消已录制的课次、修改已结课的课程…）后端回 40910/40000，
 * 文档要求显示后端给的具体原因。errText 会把 40910 统一翻成「当前状态不允许此操作」，
 * 信息全丢，所以这里优先用后端 message。
 */
function backendMsg(err, fallback) {
  if (err instanceof ApiError && err.message && !/^请求失败/.test(err.message)) return err.message
  return errText(err, fallback)
}

async function loadOccurrences() {
  if (!weekly.value) return
  occError.value = ''
  try {
    const res = await lessonApi.occurrences(props.lessonId)
    occurrences.value = normalizePage(res).content.sort((a, b) =>
      String(a.date).localeCompare(String(b.date)),
    )
  } catch (err) {
    occError.value = errText(err, '加载课次失败')
  } finally {
    occLoaded.value = true
  }
}

/** 结课会取消的课次：今天及以后、还没上的 */
const toCancel = computed(() =>
  occurrences.value.filter((o) => o.status === 'SCHEDULED' && String(o.date) >= today),
)

const occStats = computed(() => {
  const all = occurrences.value
  return {
    total: all.length,
    done: all.filter((o) => o.status === 'FINISHED').length,
    cancelled: all.filter((o) => o.status === 'CANCELLED').length,
    left: toCancel.value.length,
  }
})

/** 只看未来/全部 */
const occFilter = ref('upcoming')
const occShown = computed(() =>
  occFilter.value === 'all'
    ? occurrences.value
    : occurrences.value.filter((o) => String(o.date) >= today),
)

const isPast = (o) => String(o.date) < today
/** 已有录制的课次不提供操作（字段名后端未定死，几个都认） */
const hasRecording = (o) =>
  !!(o.hasRecording || o.recorded || o.sessionId || (o.sessionCount || 0) > 0 || (o.recordingCount || 0) > 0)
const occReadonly = computed(() => lesson.value?.status === 'FINISHED')
const canCancel = (o) => !occReadonly.value && o.status === 'SCHEDULED' && !isPast(o) && !hasRecording(o)
const canRestore = (o) => !occReadonly.value && o.status === 'CANCELLED' && !isPast(o) && !hasRecording(o)
/** 取消原因：放假显示节日名（后端放在 note），教师取消显示说明 */
function cancelText(o) {
  if (o.status !== 'CANCELLED') return ''
  if (o.cancelReason === 'HOLIDAY') return `${o.note || '节假日'}停课`
  if (o.cancelReason === 'TEACHER') return o.note ? `已取消：${o.note}` : '教师取消'
  return o.note || CANCEL_REASON[o.cancelReason] || ''
}

/** 详情页标签：周期课分「概况」「课次」 */
const tab = ref('overview')

/** 今天的课：课堂实况的 occurrence 优先，没有就从课次列表里找今天的 */
const todayOcc = computed(() => {
  if (!weekly.value) return null
  const o = live.value?.occurrence
  if (o && o.date === today) return o
  return occurrences.value.find((x) => x.date === today && x.status !== 'CANCELLED') || null
})
const todayText = computed(() => {
  const o = todayOcc.value
  if (!o) return '今天没有这门课'
  if (o.origin === 'AD_HOC') return '临时课次'
  const t = fmtTime(o.startsAt)
  return `第 ${o.seqNo} 次课${t && t !== '—' ? ` · ${t}` : ''}`
})

/* 取消课次 */
const cancelTarget = ref(null)
const cancelNote = ref('')
const occBusy = ref(false)

function askCancel(o) {
  cancelTarget.value = o
  cancelNote.value = ''
}

async function doCancel() {
  const o = cancelTarget.value
  if (!o) return
  occBusy.value = true
  try {
    await lessonApi.cancelOccurrence(props.lessonId, o.occurrenceId, cancelNote.value.trim().slice(0, 128))
    toast.ok(`已取消 ${plainDateCn(o.date)} 的课`)
    cancelTarget.value = null
    await loadOccurrences()
  } catch (err) {
    if (isCode(err, 40400)) {
      toast.err('这个课次已不存在，列表已刷新')
      cancelTarget.value = null
      loadOccurrences()
    } else {
      toast.err(backendMsg(err, '取消失败'))
    }
  } finally {
    occBusy.value = false
  }
}

async function doRestore(o) {
  if (o.cancelReason === 'HOLIDAY' && !window.confirm('该日为法定假日，恢复后按补课处理')) return
  occBusy.value = true
  try {
    await lessonApi.restoreOccurrence(props.lessonId, o.occurrenceId)
    toast.ok(`已恢复 ${plainDateCn(o.date)} 的课`)
    await loadOccurrences()
  } catch (err) {
    if (isCode(err, 40400)) loadOccurrences()
    toast.err(backendMsg(err, '恢复失败'))
  } finally {
    occBusy.value = false
  }
}

/* 补课 */
const makeupOpen = ref(false)
const makeup = ref({ date: '', startTime: '', note: '' })

function openMakeup() {
  makeup.value = { date: today, startTime: lesson.value?.startTime || '', note: '' }
  makeupOpen.value = true
}

async function doMakeup() {
  const m = makeup.value
  if (!m.date || !m.startTime) {
    toast.err('请填写补课日期和开始时间')
    return
  }
  if (m.date < today) {
    toast.err('补课日期不能早于今天')
    return
  }
  occBusy.value = true
  try {
    await lessonApi.addOccurrence(props.lessonId, {
      date: m.date,
      startTime: m.startTime,
      note: m.note.trim() || undefined,
    })
    toast.ok(`已添加 ${plainDateCn(m.date)} 的补课`)
    makeupOpen.value = false
    await loadOccurrences()
  } catch (err) {
    // 补课的 40910 只有一种含义：那天已经有这门课
    toast.err(isCode(err, 40910) ? '这一天已经有这门课' : backendMsg(err, '添加补课失败'))
  } finally {
    occBusy.value = false
  }
}

/* 结课（周期课）：会把剩下的课次全部取消，所以要二次确认并说清取消几次 */
const moreOpen = ref(false)
const finishOpen = ref(false)

async function openFinish() {
  moreOpen.value = false
  // 打开前重拉一次，确认框里的数字要是现在的
  await loadOccurrences()
  finishOpen.value = true
}

async function doFinish() {
  statusBusy.value = true
  try {
    lesson.value = await lessonApi.setStatus(props.lessonId, 'FINISHED')
    toast.ok('已结课')
    finishOpen.value = false
    stopLive()
    loadOccurrences()
  } catch (err) {
    toast.err(backendMsg(err, '结课失败'))
  } finally {
    statusBusy.value = false
  }
}

/* ---------- 状态流转 ---------- */

async function setStatus(status) {
  const label = status === 'ONGOING' ? '开始上课' : '结束课程'
  if (!confirm(`确认${label}？`)) return
  statusBusy.value = true
  try {
    lesson.value = await lessonApi.setStatus(props.lessonId, status)
    toast.ok(`已${label}`)
    if (status === 'ONGOING') startLive()
    if (status === 'FINISHED') stopLive()
  } catch (err) {
    toast.err(errText(err, `${label}失败`))
  } finally {
    statusBusy.value = false
  }
}

onMounted(async () => {
  await loadLesson()
  loadEnrollments()
  loadOccurrences()
  if (lesson.value?.status === 'ONGOING') startLive()
})

onBeforeUnmount(stopLive)
</script>

<template>
  <div class="main">
    <div class="main-head">
      <div class="head-title-row">
        <button class="btn-back-sq" @click="router.push('/lessons')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path d="M15 5l-7 7 7 7" stroke="#3A3A3C" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <div>
          <div style="display: flex; align-items: center; gap: 10px">
            <span class="code">{{ lesson?.classCode || '未设班级' }}</span>
            <span class="pill" :class="lesson?.status === 'ONGOING' ? 'ok' : 'muted'">{{ lessonStatusLabel(lesson?.status) }}</span>
          </div>
          <h2 class="page-title" style="margin-top: 6px">{{ lesson?.title || '加载中…' }}</h2>
        </div>
      </div>
      <div style="display: flex; gap: 12px">
        <button class="btn" @click="router.push(`/lessons/${lessonId}/config`)">课程设置</button>
        <!-- 周期课：不显示「开始上课」（场边开录时自动对应今天的课次）；
             「结束课程」改名「结课」收进「更多」—— 点一次整个学期剩下的课次都会取消 -->
        <div v-if="weekly && lesson?.status !== 'FINISHED'" class="more-wrap">
          <button class="btn" @click="moreOpen = !moreOpen">更多 ▾</button>
          <div v-if="moreOpen" class="more-menu">
            <button class="more-item danger" :disabled="statusBusy" @click="openFinish">结课…</button>
          </div>
          <div v-if="moreOpen" class="more-mask" @click="moreOpen = false"></div>
        </div>
        <button v-else-if="!weekly && lesson?.status === 'PLANNED'" class="btn primary" :disabled="statusBusy" @click="setStatus('ONGOING')">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
            <path d="M5 3v18l7-5 7 5V3z" stroke="#fff" stroke-width="1.9" stroke-linejoin="round" />
          </svg>
          开始上课
        </button>
        <button v-else-if="!weekly && lesson?.status === 'ONGOING'" class="btn dark" :disabled="statusBusy" @click="setStatus('FINISHED')">
          结束课程
        </button>
      </div>
    </div>

    <div v-if="weekly" class="tabs">
      <button :class="{ on: tab === 'overview' }" @click="tab = 'overview'">概况</button>
      <button :class="{ on: tab === 'occ' }" @click="tab = 'occ'">课次日历</button>
    </div>

    <div class="content" style="display: flex; flex-direction: column; gap: 20px">
      <!-- 概况条 -->
      <div v-show="!weekly || tab === 'overview'">
        <div class="row-between">
          <div class="sec-label" style="margin: 0 0 12px 2px">课程概况</div>
          <span class="sched" v-if="weekly">
            {{ fmtSchedule(lesson) }}
            · {{ lesson.nextOccurrence ? `下次 ${fmtOccurrence(lesson.nextOccurrence, today)}` : '本学期已没有待上的课' }}
          </span>
          <span class="sched" v-else-if="lesson?.scheduledAt">
            {{ fmtDate(lesson.scheduledAt) }} {{ fmtWeekday(lesson.scheduledAt) }} {{ fmtTime(lesson.scheduledAt) }}
            <template v-if="lesson.durationMinutes"> · {{ lesson.durationMinutes }} 分钟</template>
          </span>
        </div>
        <div class="panel stat-strip">
          <template v-if="weekly">
            <div class="cell today-cell">
              <div class="n" :class="{ none: !todayOcc }">{{ todayText }}</div>
              <div class="t">今天的课</div>
            </div>
            <div class="vline"></div>
          </template>
          <div class="cell">
            <div class="n">{{ lesson?.enrolledCount ?? enrollments.length }}</div>
            <div class="t">参课学生</div>
          </div>
          <div class="vline"></div>
          <div class="cell">
            <div class="n">{{ (lesson?.actionTypes || []).length }}</div>
            <div class="t">训练动作</div>
          </div>
          <div class="vline"></div>
          <div class="cell">
            <div class="n">{{ (lesson?.enabledCheckpoints || []).length }}</div>
            <div class="t">检查点</div>
          </div>
          <div class="vline"></div>
          <div class="cell">
            <div class="n" :class="{ hot: live?.presentStudentCount }">
              {{ lesson?.status === 'ONGOING' ? live?.presentStudentCount ?? '—' : '—' }}
            </div>
            <div class="t">课堂在场</div>
          </div>
        </div>
      </div>

      <!-- 课次日历（周期课） -->
      <div v-if="weekly" v-show="tab === 'occ'">
        <div class="row-between" style="margin-bottom: 12px">
          <div class="sec-label" style="margin: 0 0 0 2px">
            课次
            <span class="occ-sum">
              共 {{ occStats.total }} 次 · 已上 {{ occStats.done }} · 待上 {{ occStats.left }}
              <template v-if="occStats.cancelled"> · 取消 {{ occStats.cancelled }}</template>
            </span>
          </div>
          <div style="display: flex; gap: 10px; align-items: center">
            <div class="chips">
              <button class="chip" :class="{ on: occFilter === 'upcoming' }" @click="occFilter = 'upcoming'">今天起</button>
              <button class="chip" :class="{ on: occFilter === 'all' }" @click="occFilter = 'all'">全部</button>
            </div>
            <button v-if="!occReadonly" class="btn sm" @click="openMakeup">＋ 补课</button>
          </div>
        </div>
        <div class="panel occ-panel">
          <div v-if="!occLoaded" style="padding: 18px 22px">
            <div v-for="i in 3" :key="i" class="skeleton" style="height: 34px; margin-bottom: 10px"></div>
          </div>
          <div v-else-if="occError" class="empty-hint">
            {{ occError }} <button class="btn sm" style="margin-left: 10px" @click="loadOccurrences">重试</button>
          </div>
          <div v-else-if="!occShown.length" class="empty-hint">
            {{ occFilter === 'upcoming' ? '今天以后没有课次了' : '还没有课次' }}
          </div>
          <div
            v-for="o in occShown"
            v-else
            :key="o.occurrenceId"
            class="occ-row"
            :class="{ past: isPast(o), cancelled: o.status === 'CANCELLED', today: o.date === today }"
          >
            <span class="occ-seq mono">{{ o.seqNo ? `#${o.seqNo}` : '—' }}</span>
            <span class="occ-date">
              <b>{{ o.date === today ? '今天' : plainDateCn(o.date) }}</b>
              <!-- startsAt/endsAt 带偏移，转本地时间；date 是纯日期，不换算 -->
              <i>{{ fmtTime(o.startsAt) }}<template v-if="o.endsAt">–{{ fmtTime(o.endsAt) }}</template></i>
            </span>
            <span class="occ-tags">
              <span class="pill" :class="occurrenceStatusTone(o.status)">{{ occurrenceStatusLabel(o.status) }}</span>
              <span v-if="o.origin && o.origin !== 'RULE'" class="pill muted">{{ OCCURRENCE_ORIGIN[o.origin] || o.origin }}</span>
            </span>
            <span class="occ-note" :class="{ why: o.status === 'CANCELLED' }">{{ o.status === 'CANCELLED' ? cancelText(o) : o.note || '' }}</span>
            <span class="occ-act">
              <button v-if="canCancel(o)" class="btn sm" :disabled="occBusy" @click="askCancel(o)">取消</button>
              <button v-else-if="canRestore(o)" class="btn sm" :disabled="occBusy" @click="doRestore(o)">恢复</button>
            </span>
          </div>
        </div>
      </div>

      <!-- 课堂实况（进行中） -->
      <div v-if="lesson?.status === 'ONGOING'" v-show="!weekly || tab === 'overview'">
        <div class="row-between" style="margin-bottom: 12px">
          <div class="sec-label" style="margin: 0 0 0 2px">
            课堂实况
            <span class="pill brand" style="margin-left: 8px">
              <span class="dot" style="animation: recpulse 1.6s infinite"></span>
              {{ liveOn ? 'LIVE' : '重连中…' }}
            </span>
            <span v-if="live?.occurrence" class="pill muted" style="margin-left: 6px">
              {{ live.occurrence.date === today ? '今天' : plainDateCn(live.occurrence.date) }}
              · 第 {{ live.occurrence.seqNo }} 次课
            </span>
          </div>
          <button
            v-if="live?.activeSession"
            class="btn sm"
            @click="router.push(`/summary/${live.activeSession.sessionId}`)"
          >
            查看课末汇总 ›
          </button>
        </div>
        <div class="live-grid">
          <!-- 左：动作统计 + 采集会话 -->
          <div class="panel live-left">
            <div class="lp-title">动作事件统计</div>
            <div v-if="live?.activeSession" class="sess-line">
              <span class="dot-live"></span>
              采集会话 · {{ sessionStatusLabel(live.activeSession.status) }}
              <span class="mono-id">{{ (live.activeSession.sessionId || '').slice(0, 8) }}</span>
            </div>
            <div v-else class="sess-line muted">尚未检测到采集会话</div>
            <div v-if="!clipBars.length" class="empty-hint" style="padding: 22px 0">暂无动作事件</div>
            <div class="bars">
              <div v-for="b in clipBars" :key="b.action" class="bar-row">
                <span class="bl">{{ resolveActionName(null, b.action) }}</span>
                <div class="track"><div class="fill" :style="{ width: b.pct + '%' }"></div></div>
                <span class="bv">{{ b.count }}</span>
              </div>
            </div>
          </div>

          <!-- 中：实时反馈流 -->
          <div class="panel live-mid">
            <div class="lp-title">实时反馈</div>
            <div v-if="!(live?.recentFeedback || []).length" class="empty-hint" style="padding: 22px 0">
              等待课堂反馈…
            </div>
            <div class="feed">
              <div v-for="f in live?.recentFeedback || []" :key="f.feedbackId" class="feed-row">
                <span class="avatar" :style="{ width: '30px', height: '30px', fontSize: '12px', background: avatarColor(f.studentId) }">
                  {{ nameInitial(f.displayName, '生') }}
                </span>
                <div class="feed-mid">
                  <div class="feed-name">
                    {{ f.displayName || '未识别学生' }}
                    <span class="sev" :class="f.severity">{{ SEVERITY[f.severity]?.label || f.severity }}</span>
                  </div>
                  <div class="feed-cue">{{ f.cueText || resolveCheckpointName(null, f.checkpointId) || resolveActionName(null, f.actionType) }}</div>
                </div>
                <span class="feed-time">{{ fmtTime(f.occurredAt) }}</span>
              </div>
            </div>
          </div>

          <!-- 右：安全提醒 -->
          <div class="panel live-right" :class="{ alert: (live?.safetyAlerts || []).length }">
            <div class="lp-title">
              安全提醒
              <span v-if="(live?.safetyAlerts || []).length" class="pill danger">{{ live.safetyAlerts.length }}</span>
            </div>
            <div v-if="!(live?.safetyAlerts || []).length" class="safe-ok">
              <span class="dot-ok"></span>课堂安全状态正常
            </div>
            <div class="alerts">
              <div v-for="a in live?.safetyAlerts || []" :key="a.feedbackId" class="alert-row">
                <span class="ad"></span>
                <div>
                  <div class="at">{{ a.message || resolveCheckpointName(null, a.checkpointId) }}</div>
                  <div class="as">{{ a.displayName || '未识别学生' }} · {{ fmtTime(a.occurredAt) }}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 功能入口 -->
      <div v-show="!weekly || tab === 'overview'">
        <div class="sec-label">课程功能</div>
        <div class="fn-grid">
          <div class="panel fn-card" @click="router.push(`/lessons/${lessonId}/config`)">
            <div class="fn-head">
              <span class="fn-icon hot">
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                  <rect x="3.5" y="5" width="17" height="15" rx="2.5" stroke="#E8551A" stroke-width="1.9" />
                  <line x1="3.5" y1="9.5" x2="20.5" y2="9.5" stroke="#E8551A" stroke-width="1.9" />
                  <line x1="8" y1="3" x2="8" y2="6.5" stroke="#E8551A" stroke-width="1.9" stroke-linecap="round" />
                  <line x1="16" y1="3" x2="16" y2="6.5" stroke="#E8551A" stroke-width="1.9" stroke-linecap="round" />
                </svg>
              </span>
              <span class="chev">›</span>
            </div>
            <div>
              <div class="fn-title">课程配置</div>
              <div class="fn-desc">配置本节课的训练动作与检查点，下发至场边算法</div>
            </div>
            <div class="fn-foot hot">已配置 {{ (lesson?.actionTypes || []).length }} 个动作</div>
          </div>

          <div class="panel fn-card" @click="router.push(`/lessons/${lessonId}/roster`)">
            <div class="fn-head">
              <span class="fn-icon hot">
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                  <circle cx="8" cy="8" r="3" stroke="#E8551A" stroke-width="1.9" />
                  <circle cx="16" cy="9" r="2.5" stroke="#E8551A" stroke-width="1.9" />
                  <path d="M3 19c0-2.8 2.2-5 5-5s5 2.2 5 5M14.5 19c0-2 1-3.8 2.5-4.6" stroke="#E8551A" stroke-width="1.9" stroke-linecap="round" />
                </svg>
              </span>
              <span class="chev">›</span>
            </div>
            <div>
              <div class="fn-title">学生名单</div>
              <div class="fn-desc">查看班级学生、训练概览与账号状态，管理参课名单</div>
            </div>
            <div class="fn-foot hot">{{ enrollments.length }} 人在班</div>
          </div>

          <div class="panel fn-card" @click="router.push(`/lessons/${lessonId}/import`)">
            <div class="fn-head">
              <span class="fn-icon">
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                  <path d="M12 15V4M12 4L8 8M12 4l4 4" stroke="#3A3A3C" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                  <path d="M5 14v4a2 2 0 002 2h10a2 2 0 002-2v-4" stroke="#3A3A3C" stroke-width="1.9" stroke-linecap="round" />
                </svg>
              </span>
              <span class="chev">›</span>
            </div>
            <div>
              <div class="fn-title">批量导入</div>
              <div class="fn-desc">粘贴或上传名单（CSV），预检后一键建号入班</div>
            </div>
            <div class="fn-foot">支持自动创建学生账号</div>
          </div>

          <div class="panel fn-card" @click="live?.activeSession ? router.push(`/summary/${live.activeSession.sessionId}`) : router.push('/summary')">
            <div class="fn-head">
              <span class="fn-icon">
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                  <path d="M4 17l4-5 3.5 3L18 8l2 2.5" stroke="#3A3A3C" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
                  <line x1="4" y1="20.5" x2="20" y2="20.5" stroke="#3A3A3C" stroke-width="1.9" stroke-linecap="round" />
                </svg>
              </span>
              <span class="chev">›</span>
            </div>
            <div>
              <div class="fn-title">课末汇总</div>
              <div class="fn-desc">课堂结束后查看班级统计、安全提醒与学生要点</div>
            </div>
            <div class="fn-foot">{{ live?.activeSession ? '本节课会话已就绪' : '需选择训练会话' }}</div>
          </div>

          <div class="panel fn-card" @click="router.push('/plan')">
            <div class="fn-head">
              <span class="fn-icon">
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                  <path d="M4 20l1-4L16 5l3 3L8 19l-4 1z" stroke="#3A3A3C" stroke-width="1.9" stroke-linejoin="round" />
                </svg>
              </span>
              <span class="wip">未开放</span>
            </div>
            <div>
              <div class="fn-title">备课</div>
              <div class="fn-desc">AI 生成教案大纲、纠正练习与讲解稿</div>
            </div>
            <div class="fn-foot">接口开放后自动启用</div>
          </div>

          <div class="panel fn-card" @click="router.push('/assistant')">
            <div class="fn-head">
              <span class="fn-icon">
                <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
                  <path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z" stroke="#3A3A3C" stroke-width="1.9" stroke-linejoin="round" />
                </svg>
              </span>
              <span class="wip">未开放</span>
            </div>
            <div>
              <div class="fn-title">教学对话</div>
              <div class="fn-desc">向教学助手提问、检索知识库并做多人分析</div>
            </div>
            <div class="fn-foot">接口开放后自动启用</div>
          </div>
        </div>
      </div>
    </div>

  <!-- 结课确认（周期课） -->
  <Modal :open="finishOpen" title="结课" @close="finishOpen = false">
    <div class="fin-t">结课后，今天及以后还没有上的 {{ toCancel.length }} 次课将被取消，此操作不可撤销</div>
    <div v-if="toCancel.length" class="fin-list">
      <span v-for="o in toCancel.slice(0, 8)" :key="o.occurrenceId">{{ plainDateCn(o.date) }}</span>
      <span v-if="toCancel.length > 8">… 等 {{ toCancel.length }} 次</span>
    </div>
    <div v-if="occError" class="fin-warn">课次没加载出来，无法确认会取消几次：{{ occError }}</div>
    <template #foot>
      <button class="btn" @click="finishOpen = false">先不结课</button>
      <button class="btn dark" :disabled="statusBusy" @click="doFinish">
        {{ statusBusy ? '处理中…' : '确认结课' }}
      </button>
    </template>
  </Modal>

  <!-- 取消某一次课 -->
  <Modal :open="!!cancelTarget" :title="`取消 ${cancelTarget ? plainDateCn(cancelTarget.date) : ''} 的课`" @close="cancelTarget = null">
    <div class="fld">
      <label>说明（选填，学生端可见）</label>
      <input v-model="cancelNote" class="txt" maxlength="128" placeholder="如：场地检修，顺延至下周" />
    </div>
    <div class="fin-s" style="margin-top: 10px">{{ cancelNote.length }}/128</div>
    <template #foot>
      <button class="btn" @click="cancelTarget = null">不取消</button>
      <button class="btn dark" :disabled="occBusy" @click="doCancel">{{ occBusy ? '处理中…' : '确认取消' }}</button>
    </template>
  </Modal>

  <!-- 补课 -->
  <Modal :open="makeupOpen" title="添加补课" @close="makeupOpen = false">
    <div class="mk-grid">
      <div class="fld">
        <label>日期 <span class="req">*</span></label>
        <input v-model="makeup.date" class="txt" type="date" :min="today" />
      </div>
      <div class="fld">
        <label>开始时间 <span class="req">*</span></label>
        <input v-model="makeup.startTime" class="txt" type="time" />
      </div>
    </div>
    <div class="fld" style="margin-top: 14px">
      <label>说明（选填）</label>
      <input v-model="makeup.note" class="txt" maxlength="128" placeholder="如：补 12 月 2 日" />
    </div>
    <template #foot>
      <button class="btn" @click="makeupOpen = false">取消</button>
      <button class="btn primary" :disabled="occBusy" @click="doMakeup">{{ occBusy ? '添加中…' : '添加补课' }}</button>
    </template>
  </Modal>
  </div>
</template>

<style scoped>
.more-wrap {
  position: relative;
}
.more-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 30;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.12);
  padding: 6px;
  min-width: 140px;
}
.more-mask {
  position: fixed;
  inset: 0;
  z-index: 20;
}
.more-item {
  width: 100%;
  text-align: left;
  font-size: 14px;
  padding: 9px 12px;
  border-radius: 8px;
}
.more-item:hover {
  background: var(--panel-soft);
}
.more-item.danger {
  color: var(--danger);
  font-weight: 600;
}
.occ-sum {
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--gray-2);
  margin-left: 10px;
}
.occ-panel {
  overflow: hidden;
}
.occ-row {
  display: grid;
  grid-template-columns: 56px 170px 220px 1fr auto;
  gap: 14px;
  align-items: center;
  padding: 12px 22px;
  border-bottom: 1px solid var(--divider);
}
.occ-row:last-child {
  border-bottom: none;
}
.occ-row.today {
  background: #fffaf6;
}
.occ-row.past {
  opacity: 0.6;
}
.occ-row.cancelled .occ-date b {
  text-decoration: line-through;
  color: var(--gray);
}
.occ-seq {
  font-size: 12px;
  color: var(--gray-2);
}
.occ-date {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.occ-date b {
  font-size: 14px;
  font-weight: 600;
}
.occ-date i {
  font: 500 12px/1 var(--mono);
  font-style: normal;
  color: var(--gray);
}
.occ-tags {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.occ-reason {
  font-size: 12px;
  color: var(--danger);
}
.occ-note {
  font-size: 13px;
  color: var(--gray);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fin-t {
  font-size: 15px;
  line-height: 1.7;
  margin-bottom: 12px;
}
.fin-t b {
  color: var(--danger);
}
.fin-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 14px;
}
.fin-list span {
  font-size: 12px;
  background: var(--fill-2);
  border-radius: 8px;
  padding: 4px 9px;
  color: var(--ink-2);
}
.fin-warn {
  font-size: 13px;
  color: var(--warn);
  background: var(--warn-bg);
  border-radius: 10px;
  padding: 9px 12px;
  margin-bottom: 12px;
}
.fin-s {
  font-size: 12px;
  color: var(--gray-2);
  line-height: 1.6;
}
.mk-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.code {
  font: 600 12px/1 var(--mono);
  color: var(--gray-2);
}
.row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.tabs {
  flex: none;
  display: flex;
  gap: 4px;
  padding: 0 32px;
  background: #fff;
  border-bottom: 1px solid var(--line);
}
.tabs button {
  font-size: 15px;
  font-weight: 500;
  color: var(--ink-4);
  padding: 8px 14px;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
}
.tabs button.on {
  color: var(--ink);
  font-weight: 700;
  border-bottom-color: var(--brand);
}
.today-cell .n {
  font-size: 20px;
}
.today-cell .n.none {
  color: var(--ink-5);
  font-weight: 600;
}
.occ-note.why {
  color: var(--ink-4);
  font-weight: 600;
}
.sched {
  font-size: 13px;
  color: var(--gray);
}
.stat-strip {
  display: flex;
  padding: 20px 22px;
  gap: 8px;
  border-radius: 18px;
}
.cell {
  flex: 1;
  padding: 0 4px;
}
.cell .n {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.cell .n.hot {
  color: var(--brand-deep);
}
.cell .t {
  font-size: 13px;
  color: var(--gray);
  margin-top: 4px;
}
.vline {
  width: 1px;
  background: var(--line);
}
.live-grid {
  display: grid;
  grid-template-columns: 1fr 1.3fr 1fr;
  gap: 16px;
}
@media (max-width: 1100px) {
  .live-grid {
    grid-template-columns: 1fr;
  }
}
.live-left,
.live-mid,
.live-right {
  padding: 20px 22px;
  min-height: 220px;
}
.lp-title {
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 14px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.sess-line {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--ink-2);
  margin-bottom: 16px;
}
.sess-line.muted {
  color: var(--gray-2);
}
.dot-live {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--brand);
  animation: recpulse 1.6s infinite;
}
.mono-id {
  font: 500 11px/1 var(--mono);
  color: var(--gray-2);
  background: var(--fill-2);
  border-radius: 6px;
  padding: 3px 7px;
}
.bars {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bar-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.bl {
  width: 64px;
  flex: none;
  font-size: 13px;
  color: var(--ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.track {
  flex: 1;
  height: 10px;
  border-radius: 99px;
  background: var(--fill-2);
  overflow: hidden;
}
.fill {
  height: 100%;
  border-radius: 99px;
  background: var(--brand);
  transition: width 0.4s ease;
}
.bv {
  width: 30px;
  flex: none;
  text-align: right;
  font: 600 13px/1 var(--mono);
  color: var(--ink-3);
}
.feed {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 300px;
  overflow-y: auto;
}
.feed-row {
  display: flex;
  align-items: center;
  gap: 11px;
}
.feed-mid {
  flex: 1;
  min-width: 0;
}
.feed-name {
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
}
.sev {
  font-size: 11px;
  font-weight: 600;
  border-radius: 6px;
  padding: 2px 7px;
}
.sev.MAJOR {
  color: #c0472c;
  background: #fbe0d8;
}
.sev.MINOR {
  color: #b5771a;
  background: var(--warn-bg);
}
.sev.POSITIVE {
  color: var(--ok);
  background: var(--ok-bg);
}
.feed-cue {
  font-size: 13px;
  color: var(--ink-3);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.feed-time {
  font: 500 12px/1 var(--mono);
  color: var(--gray-2);
  flex: none;
}
.live-right.alert {
  background: var(--safety-bg);
  border-color: var(--safety-line);
}
.safe-ok {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 14px;
  color: var(--ok);
  font-weight: 600;
  padding: 10px 0;
}
.dot-ok {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--ok);
}
.alerts {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-height: 280px;
  overflow-y: auto;
}
.alert-row {
  display: flex;
  gap: 13px;
  padding: 13px 14px;
  background: var(--danger-bg);
  border-radius: 14px;
}
.ad {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--danger);
  margin-top: 5px;
  flex: none;
}
.at {
  font-size: 14px;
  font-weight: 600;
}
.as {
  font-size: 13px;
  color: var(--gray);
  margin-top: 3px;
}
.fn-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}
.fn-card {
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  transition: box-shadow 0.15s, transform 0.15s;
}
.fn-card:hover {
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.07);
  transform: translateY(-1px);
}
.fn-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fn-icon {
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: var(--fill);
  display: flex;
  align-items: center;
  justify-content: center;
}
.fn-icon.hot {
  background: var(--brand-soft);
}
.chev {
  font-size: 22px;
  color: var(--gray-4);
}
.wip {
  font-size: 11px;
  font-weight: 600;
  color: var(--warn);
  background: var(--warn-bg);
  border-radius: 99px;
  padding: 4px 10px;
}
.fn-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.fn-desc {
  font-size: 13px;
  color: var(--gray);
  line-height: 1.5;
  margin-top: 6px;
}
.fn-foot {
  font: 600 12px/1 var(--mono);
  color: var(--gray);
  border-top: 1px solid var(--divider);
  padding-top: 12px;
}
.fn-foot.hot {
  color: var(--brand-deep);
}
</style>
