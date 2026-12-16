<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  edgeHealthLabel,
  edgeHealthTone,
  errText,
  fmtDateTime,
  isCode,
  num,
  isoWithOffset,
  opsApi,
  opsTelemetryApi,
  seriesValue,
  seriesPoints,
  DEFAULT_SERIES,
} from '@hoopshake/core'
import { toast } from '../../toast.js'
import Modal from '../../components/Modal.vue'
import OpsTabs from '../../components/OpsTabs.vue'

const router = useRouter()
const loading = ref(true)
const summary = ref(null)
const devices = ref([])
const filter = ref('ALL')
const updatedAt = ref('')

const detailOpen = ref(false)
const detailLoading = ref(false)
const detail = ref(null)

let timer = null

const filtered = computed(() =>
  filter.value === 'ALL' ? devices.value : devices.value.filter((d) => d.health === filter.value)
)

async function load(silent = false) {
  if (!silent) loading.value = true
  try {
    // 一次拉全，筛选在前端做——summary 是全量口径，按 health 查询会让计数跟着变
    const res = await opsApi.devices()
    summary.value = res?.summary || null
    devices.value = res?.devices || []
    updatedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  } catch (err) {
    if (!silent) toast.err(errText(err, '加载设备列表失败'))
  } finally {
    loading.value = false
  }
}

async function openDetail(d) {
  detailOpen.value = true
  detailLoading.value = true
  detail.value = d
  seriesName.value = ''
  series.value = []
  loadLatest(d.deviceId)
  try {
    detail.value = await opsApi.device(d.deviceId)
  } catch (err) {
    if (isCode(err, 40400)) {
      toast.err('该设备已不存在，可能刚被移除')
      detailOpen.value = false
      load(true)
    } else {
      toast.err(errText(err, '加载设备详情失败'))
    }
  } finally {
    detailLoading.value = false
  }
}

/* ---------- 心跳指标（增量包 E：场边现在会发心跳） ---------- */

const GB = 1024 ** 3
const fmtBytes = (b) => (b === null || b === undefined ? '—' : `${(Number(b) / GB).toFixed(1)} GB`)
const list = (v) => (Array.isArray(v) ? (v.length ? v.join('、') : '无') : v ?? '—')
const REC_STATUS = { IDLE: '空闲', READY: '已选课待开始', RECORDING: '录制中', PAUSED: '已暂停', ENDED: '已下课' }

/**
 * 认识的字段按含义分组显示；不认识的放到最后原样列出（固件新加的字段也看得到）。
 */
const KNOWN = {
  课堂: [
    ['lessonTitle', '当前课程', (v, m) => v || m.lessonId || '未选课'],
    ['sessionId', '当前录制', (v) => (v ? String(v).slice(0, 8) : '无')],
    ['sessionStartedAt', '开始于', (v) => (v ? fmtDateTime(v) : '—')],
  ],
  机位: [
    ['camerasOnline', '在线', (v, m) => `${v ?? '—'} / ${m.camerasTotal ?? '—'}`],
    ['camerasOffline', '离线机位', list],
    ['camerasNoSignal', '在线但黑屏', list],
    ['mediamtx', '推流服务', (v) => v ?? '—'],
    ['captureRecording', '正在录', (v) => (v === true ? '是' : v === false ? '否' : '—')],
  ],
  磁盘: [
    ['diskFreeBytes', '剩余', (v, m) => `${fmtBytes(v)} / ${fmtBytes(m.diskTotalBytes)}`],
    ['diskFreePercent', '剩余比例', (v) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(1)}%`)],
    ['recordableMinutes', '还能录', (v) => (v === null || v === undefined ? '—' : `${Math.round(v)} 分钟`)],
  ],
  算法: [
    ['cvState', '进程状态', (v) => v ?? '—'],
    ['cvSession', '会话', (v) => (v ? String(v).slice(0, 12) : '—')],
    ['cvRestartCount', '重启次数', (v) => v ?? '—'],
    ['cvWsConnected', '推流连接', (v) => (v === true ? '已连' : v === false ? '断开' : '—')],
  ],
  场边程序: [
    ['cpuPercent', 'CPU', (v) => (v === null || v === undefined ? '—' : `${Number(v).toFixed(0)}%`)],
    ['heapUsedBytes', '内存', (v, m) => `${fmtBytes(v)} / ${fmtBytes(m.heapMaxBytes)}`],
    ['uptimeSeconds', '已运行', (v) => (v === null || v === undefined ? '—' : `${(v / 3600).toFixed(1)} 小时`)],
    ['telemetryPending', '遥测积压', (v) => v ?? '—'],
    ['telemetryDropped', '遥测丢弃', (v) => v ?? '—'],
  ],
}
const SIDE_KEYS = new Set(['camerasTotal', 'diskTotalBytes', 'heapMaxBytes', 'lessonId', 'sessionLessonId', 'captureSource', 'simulatedFiles'])

/** 用本地视频代替摄像头时心跳里 captureSource = FILE */
const simFiles = computed(() => {
  const m = detail.value?.metrics
  if (!m || String(m.captureSource || '').toUpperCase() !== 'FILE') return null
  const f = m.simulatedFiles
  const list = Array.isArray(f) ? f : f && typeof f === 'object' ? Object.entries(f).map(([k, v]) => `${k} ${v}`) : f ? [String(f)] : []
  return list.map((x) => (typeof x === 'string' ? x : `${x.camId || ''} ${x.file || x.path || ''}`.trim()))
})

/** 指标当前值按名称第一段分组（disk.free.ratio → disk） */
const latestGroups = computed(() => {
  const g = new Map()
  for (const m of latest.value) {
    const key = String(m.metricName || '').split('.')[0] || '其他'
    if (!g.has(key)) g.set(key, [])
    g.get(key).push(m)
  }
  return [...g.entries()].map(([name, rows]) => ({ name, rows }))
})
const fmtMetric = (m) => {
  const v = m.value ?? m.last
  if (v === null || v === undefined) return '—'
  const n = Number(v)
  if (/ratio$/.test(m.metricName)) return `${(n * 100).toFixed(1)}%`
  if (/bytes$/.test(m.metricName)) return fmtBytes(n)
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

const metricGroups = computed(() => {
  const m = detail.value?.metrics
  if (!m || typeof m !== 'object') return []
  const used = new Set(SIDE_KEYS)
  const groups = []
  for (const [name, fields] of Object.entries(KNOWN)) {
    const rows = fields
      .filter(([k]) => k in m)
      .map(([k, label, f]) => {
        used.add(k)
        return { k, label, v: f(m[k], m) }
      })
    if (rows.length) groups.push({ name, rows })
  }
  const rest = Object.entries(m)
    .filter(([k]) => !used.has(k))
    .map(([k, v]) => ({ k, label: k, v: typeof v === 'object' ? JSON.stringify(v) : String(v) }))
  if (rest.length) groups.push({ name: '其他', rows: rest, raw: true })
  return groups
})

/** 心跳里的录制状态 */
const recStatus = computed(() => {
  const r = detail.value?.reportedStatus
  return r ? REC_STATUS[r] || r : ''
})

/* 指标当前值与趋势 */
const latest = ref([])
const seriesName = ref('')
const series = ref([])
const seriesLoading = ref(false)

async function loadLatest(deviceId) {
  latest.value = []
  try {
    const res = await opsTelemetryApi.metricsLatest(deviceId, 30)
    latest.value = Array.isArray(res) ? res : res?.items || res?.metrics || []
  } catch {
    latest.value = []
  }
  if (!seriesName.value) pickSeries(DEFAULT_SERIES[0].name)
}

async function pickSeries(name) {
  seriesName.value = name
  if (!name || !detail.value?.deviceId) return
  seriesLoading.value = true
  try {
    const to = new Date()
    const from = new Date(to.getTime() - 6 * 3600 * 1000)
    const res = await opsTelemetryApi.metricsSeries({
      edgeId: detail.value.deviceId,
      metricName: name,
      from: isoWithOffset(from),
      to: isoWithOffset(to),
      bucketSeconds: 300,
    })
    const pts = seriesPoints(res, detail.value.deviceId)
    // .total / .count 结尾的是累计值，取 last，不要取 avg
    series.value = pts.map((p) => seriesValue(name, p)).filter((v) => v !== null)
  } catch {
    series.value = []
  } finally {
    seriesLoading.value = false
  }
}

const sparkPath = computed(() => {
  const v = series.value
  if (v.length < 2) return ''
  const min = Math.min(...v)
  const max = Math.max(...v)
  const span = max - min || 1
  return v
    .map((y, i) => `${i ? 'L' : 'M'}${((i / (v.length - 1)) * 300).toFixed(1)},${(56 - ((y - min) / span) * 50).toFixed(1)}`)
    .join(' ')
})
const seriesRange = computed(() => {
  const v = series.value
  return v.length ? { min: Math.min(...v), max: Math.max(...v), last: v[v.length - 1] } : null
})

onMounted(() => {
  load()
  // 健康是后端读时按 lastSeenAt 派生的，不是存字段，所以必须定时重拉
  timer = setInterval(() => load(true), 20000)
})
onBeforeUnmount(() => clearInterval(timer))
</script>

<template>
  <div class="main">
    <div class="main-head">
      <div>
        <h2 class="page-title">边缘设备</h2>
        <p class="page-sub">
          健康状态按最近一次心跳实时推算 · 每 20 秒刷新
          <template v-if="updatedAt"> · 更新于 {{ updatedAt }}</template>
        </p>
      </div>
      <button class="btn" :disabled="loading" @click="load()">{{ loading ? '刷新中…' : '刷新' }}</button>
    </div>

    <OpsTabs />

    <div class="filter-bar">
      <div class="chips">
        <button class="chip" :class="{ on: filter === 'ALL' }" @click="filter = 'ALL'">
          全部 {{ num(summary?.total) }}
        </button>
        <button class="chip" :class="{ on: filter === 'ONLINE' }" @click="filter = 'ONLINE'">
          在线 {{ num(summary?.online) }}
        </button>
        <button class="chip" :class="{ on: filter === 'STALE' }" @click="filter = 'STALE'">
          失联中 {{ num(summary?.stale) }}
        </button>
        <button class="chip" :class="{ on: filter === 'OFFLINE' }" @click="filter = 'OFFLINE'">
          离线 {{ num(summary?.offline) }}
        </button>
      </div>
    </div>

    <div class="content" style="padding: 0 32px 24px; overflow: hidden; display: flex; flex-direction: column">
      <div class="gtable" style="flex: 1; overflow: hidden; --cols: 1.8fr 1.2fr 1fr 1fr 1.3fr 1.4fr">
        <div class="thead">
          <span>设备</span>
          <span>场地</span>
          <span>健康</span>
          <span>版本</span>
          <span>IP</span>
          <span>最近心跳</span>
        </div>
        <div style="flex: 1; overflow-y: auto">
          <div v-if="loading" style="padding: 22px 24px">
            <div v-for="i in 5" :key="i" class="skeleton" style="height: 38px; margin-bottom: 12px"></div>
          </div>
          <div v-else-if="!filtered.length" class="empty-hint">
            {{ devices.length ? '没有该状态的设备' : '还没有设备上报心跳' }}
          </div>
          <div
            v-else
            v-for="d in filtered"
            :key="d.deviceId"
            class="trow"
            :class="{ hl: d.health === 'OFFLINE' }"
            @click="openDetail(d)"
          >
            <span class="dev">
              <b>{{ d.name || d.deviceId }}</b>
              <i>{{ d.deviceId }}</i>
            </span>
            <span>{{ d.courtId || '—' }}</span>
            <span>
              <span class="pill" :class="edgeHealthTone(d.health)">
                <span class="dot"></span>{{ edgeHealthLabel(d.health) }}
              </span>
            </span>
            <span class="mono sm">{{ d.appVersion || '—' }}</span>
            <span class="mono sm">{{ d.ipAddress || '—' }}</span>
            <span class="mono sm">{{ d.lastSeenAt ? fmtDateTime(d.lastSeenAt) : '从未上报' }}</span>
          </div>
        </div>
      </div>

      <div class="legend">
        在线 = 90 秒内有心跳 · 失联中 = 10 分钟内 · 超过即离线。阈值由后端
        <code>hoopshake.ops.edge.online-within / offline-after</code> 决定。
      </div>
    </div>

    <Modal :open="detailOpen" :title="detail?.name || detail?.deviceId || '设备详情'" @close="detailOpen = false">
      <div v-if="detailLoading" class="skeleton" style="height: 200px"></div>
      <template v-else-if="detail">
        <div class="d-top">
          <span class="pill" :class="edgeHealthTone(detail.health)">
            <span class="dot"></span>{{ edgeHealthLabel(detail.health) }}
          </span>
          <span v-if="detail.reportedStatus" class="pill muted">上报状态 {{ detail.reportedStatus }}</span>
        </div>

        <div class="kv">
          <span>设备 ID</span><b class="mono">{{ detail.deviceId }}</b>
          <span>场地</span><b>{{ detail.courtId || '—' }}</b>
          <span>应用版本</span><b class="mono">{{ detail.appVersion || '—' }}</b>
          <span>固件</span><b class="mono">{{ detail.firmware || '—' }}</b>
          <span>IP</span><b class="mono">{{ detail.ipAddress || '—' }}</b>
          <span>最近心跳</span><b class="mono">{{ detail.lastSeenAt ? fmtDateTime(detail.lastSeenAt) : '从未上报' }}</b>
        </div>

        <div class="d-act">
          <button class="btn sm" @click="router.push({ path: '/ops/telemetry', query: { edgeId: detail.deviceId } })">
            查看这台的遥测
          </button>
        </div>

        <!-- lastError 只在录制中机位离线、磁盘低于 5%、算法停了重启时有值，正常为空 -->
        <div v-if="detail.lastError" class="err-box">
          <div class="eb-t">当前告警</div>
          <div class="eb-s">{{ detail.lastError }}</div>
        </div>

        <div v-if="recStatus || simFiles" class="rec-line">
          <template v-if="recStatus">录制状态：<b>{{ recStatus }}</b></template>
          <span v-if="simFiles" class="pill warn" style="margin-left: 10px">模拟</span>
          <span v-if="simFiles" class="mono sim-files">{{ simFiles.join('　') }}</span>
        </div>

        <div class="sec-label" style="margin-top: 20px">心跳指标</div>
        <div v-if="!metricGroups.length" class="empty-hint" style="padding: 18px">本次心跳未携带指标</div>
        <div v-for="g in metricGroups" :key="g.name" class="mgroup">
          <div class="mg-name">{{ g.name }}</div>
          <div class="kv">
            <template v-for="m in g.rows" :key="m.k">
              <span :class="{ mono: g.raw }">{{ m.label }}</span><b class="mono">{{ m.v }}</b>
            </template>
          </div>
        </div>

        <template v-if="latestGroups.length">
          <div class="sec-label" style="margin-top: 20px">指标当前值</div>
          <div v-for="g in latestGroups" :key="g.name" class="mgroup">
            <div class="mg-name mono">{{ g.name }}</div>
            <div class="kv">
              <template v-for="m in g.rows" :key="m.metricName">
                <span class="mono m-link" :class="{ on: seriesName === m.metricName }" @click="pickSeries(m.metricName)">{{ m.metricName }}</span>
                <b class="mono">{{ fmtMetric(m) }}</b>
              </template>
            </div>
          </div>
        </template>
        <template v-if="detail.deviceId">
          <div class="sec-label" style="margin-top: 20px">趋势（近 6 小时）</div>
          <div class="chips" style="margin-bottom: 10px">
            <button v-for="d in DEFAULT_SERIES" :key="d.name" class="chip" :class="{ on: seriesName === d.name }" @click="pickSeries(d.name)">
              {{ d.label }}
            </button>
            <span v-if="seriesName && !DEFAULT_SERIES.some((d) => d.name === seriesName)" class="chip on mono">{{ seriesName }}</span>
          </div>
          <div class="spark">
            <div v-if="seriesLoading" class="skeleton" style="height: 60px"></div>
            <div v-else-if="!sparkPath" class="empty-hint" style="padding: 14px">这段时间没有数据点</div>
            <template v-else>
              <svg viewBox="0 0 300 60" preserveAspectRatio="none" class="spark-svg">
                <path :d="sparkPath" fill="none" stroke="var(--brand)" stroke-width="2" vector-effect="non-scaling-stroke" />
              </svg>
              <div class="spark-meta mono">
                最低 {{ seriesRange.min }} · 最高 {{ seriesRange.max }} · 最新 {{ seriesRange.last }}
              </div>
            </template>
          </div>
        </template>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.sim-files {
  margin-left: 8px;
  font-size: 12px;
  color: var(--ink-4);
}
.m-link {
  cursor: pointer;
}
.m-link:hover,
.m-link.on {
  color: var(--brand-deep);
}
.rec-line {
  margin-top: 14px;
  font-size: 13px;
  color: var(--gray);
}
.mgroup {
  margin-bottom: 14px;
}
.mg-name {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-2);
  margin-bottom: 6px;
}
.spark {
  background: var(--fill-2);
  border-radius: 12px;
  padding: 12px 14px;
}
.spark-svg {
  width: 100%;
  height: 60px;
  display: block;
}
.spark-meta {
  margin-top: 6px;
  font-size: 11px;
  color: var(--gray);
}
.dev {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.dev b {
  font-size: 14px;
  font-weight: 600;
}
.dev i {
  font: 500 11px/1 var(--mono);
  font-style: normal;
  color: var(--gray-2);
}
.mono {
  font-family: var(--mono);
}
.sm {
  font-size: 12px;
  color: var(--gray);
}
.legend {
  flex: none;
  margin-top: 14px;
  font-size: 12px;
  color: var(--gray-2);
  line-height: 1.6;
}
.legend code {
  font: 500 11px/1 var(--mono);
  background: var(--fill-2);
  border-radius: 5px;
  padding: 2px 6px;
}
.d-top {
  display: flex;
  gap: 8px;
  margin-bottom: 18px;
}
.kv {
  display: grid;
  grid-template-columns: 130px 1fr;
  gap: 10px 16px;
  font-size: 13px;
  color: var(--gray);
  align-items: baseline;
}
.kv b {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
  word-break: break-all;
}
.d-act {
  margin-top: 18px;
}
.err-box {
  margin-top: 18px;
  background: var(--danger-bg);
  border-radius: 14px;
  padding: 14px 16px;
}
.eb-t {
  font-size: 13px;
  font-weight: 700;
  color: var(--danger);
  margin-bottom: 6px;
}
.eb-s {
  font: 500 12px/1.6 var(--mono);
  color: var(--ink-2);
  word-break: break-all;
}
</style>
