<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  actionLabel,
  errText,
  fmtDate,
  fmtTime,
  fmtWeekday,
  fromLocalInput,
  lessonApi,
  lessonStatusLabel,
  pageItems,
  resolveActionName,
  resolveCheckpointName,
  helpIsOpen,
  isWeekly,
  plainDate,
  plainDateCn,
  fmtSchedule,
  fmtOccurrence,
  occurrenceSummary,
  teacherHelpApi,
  todayPlain,
  weekdayLabel,
} from '@hoopshake/core'
import { useAuthStore } from '../stores/auth.js'
import { toast } from '../toast.js'
import Modal from '../components/Modal.vue'

console.log('resolveActionName:', resolveActionName)
console.log('typeof:', typeof resolveActionName)

onMounted(() => {
  console.log(
    'test resolveActionName:',
    resolveActionName(null, 'free_throw')
  )
})

const router = useRouter()
const auth = useAuthStore()

const loading = ref(true)
const lessons = ref([])
const filter = ref('ALL')
const keyword = ref('')

/** 学生求助收件箱（/api/teacher/help-requests，只返回本教师名下学生的工单） */
const helpRequests = ref([])
const handling = ref(null)

/*
 * 状态枚举后端已给死：PENDING / VIEWED / RESOLVED / DISMISSED，就这四个。
 * 之前前端猜的 HANDLED / CLOSED / DONE / REPLIED 都不存在，那套兼容分支删了。
 * 待处理 = PENDING 或 VIEWED，由 core 的 helpIsOpen 判。
 */
const replyTarget = ref(null)
const replyText = ref('')

/** 工单 id：学生视角字段叫 id，教师视角历史上叫 requestId，两个都认 */
const rid = (r) => r?.requestId || r?.id

async function loadHelpRequests() {
  try {
    // 仍不传 status（= 全部）在前端筛：后端若以后扩了枚举，这里不会因为
    // 传了一个过时的值而静默返回空列表
    const list = pageItems(await teacherHelpApi.list({ size: 20 }))
    helpRequests.value = list.filter((r) => !r.status || helpIsOpen(String(r.status).toUpperCase()))
  } catch (err) {
    toast.err(errText(err, '加载学生求助失败'))
  }
}

function askReply(r) {
  replyTarget.value = r
  replyText.value = '下次课重点帮你纠正'
}

/**
 * handle 的 status 是**必填**的（后端已给字段表），只发 reply 会被 400 打回。
 * @param {'RESOLVED'|'DISMISSED'} status
 */
async function submitHelp(status) {
  const r = replyTarget.value
  if (!r) return
  const id = rid(r)
  handling.value = id
  replyTarget.value = null
  try {
    await teacherHelpApi.handle(id, {
      status,
      reply: status === 'RESOLVED' ? replyText.value.trim() : '',
    })
    helpRequests.value = helpRequests.value.filter((x) => rid(x) !== id)
    toast.ok(status === 'RESOLVED' ? '已回复学生' : '已忽略')
  } catch (err) {
    toast.err(errText(err, '处理失败'))
  } finally {
    handling.value = null
  }
}

const createOpen = ref(false)
const creating = ref(false)
const form = ref({
  title: '',
  classCode: '',
  gradeBand: '',
  // 周期课（增量包 B）：ONCE 单次 / WEEKLY 每周
  scheduleType: 'ONCE',
  termId: '',
  weekday: 1,
  startTime: '',
  startDate: '',
  endDate: '',
  scheduledAt: '',
  durationMinutes: 45,
  actionTypes: [],
  enabledCheckpoints: [],
  customAction: '',
  customCheckpoint: '',
})

/** 词表接口未开放（50100），提供常用候选，可自定义补充 */
const ACTION_PRESETS = ['jump_shot', 'layup', 'free_throw', 'dribble', 'pass']
const CHECKPOINT_PRESETS = [
  'ft.load.knee',
  'ft.set.elbow',
  'ft.release.elbow',
  'ft.release.wrist',
  'ft.follow.elbow',
  'js.load.knee',
  'js.release.elbow',
  'js.release.wrist',
  'js.follow.elbow',
  'lu.takeoff.knee',
  'lu.finish.elbow',
  'tt.load.knee',
  'safety.layup_landing_knee',
]

const counts = computed(() => {
  const c = { ALL: lessons.value.length, PLANNED: 0, ONGOING: 0, FINISHED: 0, TODAY: 0 }
  for (const l of lessons.value) {
    c[l.status] = (c[l.status] || 0) + 1
    if (hasToday(l)) c.TODAY++
  }
  return c
})

/** 周期课今天有课：nextOccurrence.date 等于今天 */
const hasToday = (l) => isWeekly(l) && !!l.nextOccurrence && l.nextOccurrence.date === todayPlain()

const filtered = computed(() => {
  let list = lessons.value
  if (filter.value === 'TODAY') list = list.filter(hasToday)
  else if (filter.value !== 'ALL') list = list.filter((l) => l.status === filter.value)
  const kw = keyword.value.trim().toLowerCase()
  if (kw) {
    list = list.filter(
      (l) => (l.title || '').toLowerCase().includes(kw) || (l.classCode || '').toLowerCase().includes(kw)
    )
  }
  return list
})

const totalStudents = computed(() => lessons.value.reduce((s, l) => s + (l.enrolledCount || 0), 0))

async function load() {
  loading.value = true
  try {
    lessons.value = pageItems(await lessonApi.list({ size: 100 })).sort(
      (a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)
    )
  } catch (err) {
    toast.err(errText(err, '加载课程失败'))
  } finally {
    loading.value = false
  }
}

function toggleIn(arr, v) {
  const i = arr.indexOf(v)
  if (i >= 0) arr.splice(i, 1)
  else arr.push(v)
}

function addCustom(field, listField) {
  const v = form.value[field].trim()
  if (!v) return
  if (!form.value[listField].includes(v)) form.value[listField].push(v)
  form.value[field] = ''
}

/* ---------- 学期（周期课用） ---------- */
const terms = ref([])
const termsLoaded = ref(false)

async function loadTerms() {
  if (termsLoaded.value) return
  try {
    terms.value = pageItems(await lessonApi.terms())
  } catch {
    terms.value = []
  } finally {
    termsLoaded.value = true
  }
}

const pickedTerm = computed(() => terms.value.find((t) => t.termId === form.value.termId) || null)

function setScheduleType(t) {
  form.value.scheduleType = t
  if (t === 'WEEKLY') {
    loadTerms().then(() => {
      // 默认选今天所在、或最近一个还没结束的学期
      if (!form.value.termId && terms.value.length) {
        const today = todayPlain()
        const cur =
          terms.value.find((x) => x.startDate <= today && x.endDate >= today) ||
          terms.value.find((x) => x.endDate >= today) ||
          terms.value[0]
        form.value.termId = cur.termId
      }
    })
  }
}

async function create() {
  const f = form.value
  if (!f.title.trim()) {
    toast('请填写课程名称')
    return
  }
  const weekly = f.scheduleType === 'WEEKLY'
  if (weekly) {
    if (!f.termId) {
      toast(terms.value.length ? '请选择学期' : '请先由管理员创建学期')
      return
    }
    if (!f.startTime) {
      toast('请填写每周上课的开始时间')
      return
    }
    if (f.startDate && f.endDate && f.startDate > f.endDate) {
      toast('开始日期不能晚于结束日期')
      return
    }
  }
  if (!f.actionTypes.length) {
    toast('请至少选择一个训练动作')
    return
  }
  creating.value = true
  try {
    const lesson = await lessonApi.create({
      title: f.title.trim(),
      classCode: f.classCode.trim() || undefined,
      actionTypes: f.actionTypes,
      enabledCheckpoints: f.enabledCheckpoints.length ? f.enabledCheckpoints : undefined,
      gradeBand: f.gradeBand.trim() || undefined,
      durationMinutes: f.durationMinutes ? Number(f.durationMinutes) : undefined,
      // 周期课不传 scheduledAt；起止日期不传则随学期
      ...(weekly
        ? {
            scheduleType: 'WEEKLY',
            termId: f.termId,
            weekday: Number(f.weekday),
            startTime: f.startTime,
            startDate: f.startDate || undefined,
            endDate: f.endDate || undefined,
          }
        : { scheduledAt: fromLocalInput(f.scheduledAt) || undefined }),
    })
    toast.ok('课程已创建')
    createOpen.value = false
    if (weekly && lesson?.lessonId) await showPreview(lesson)
    else router.push(`/lessons/${lesson.lessonId}`)
  } catch (err) {
    // 40000 时后端会说清是哪个排课字段不对，用它的原话
    toast.err(err?.code === 40000 && err.message ? err.message : errText(err, '创建失败'))
  } finally {
    creating.value = false
  }
}

/* ---------- 保存后预告排课结果（节假日由后端算） ---------- */
const preview = ref(null)
async function showPreview(lesson) {
  preview.value = { lesson, list: null, text: '' }
  try {
    const list = pageItems(await lessonApi.occurrences(lesson.lessonId))
    preview.value = { lesson, list, text: occurrenceSummary(list) }
  } catch {
    router.push(`/lessons/${lesson.lessonId}`)
    preview.value = null
  }
}
function closePreview() {
  const id = preview.value?.lesson?.lessonId
  preview.value = null
  if (id) router.push(`/lessons/${id}`)
}
const customDates = ref(false)

onMounted(() => {
  auth.fetchMe()
  load()
  loadHelpRequests()
})
</script>

<template>
  <div class="main">
    <div class="main-head">
      <div>
        <h2 class="page-title">课程管理</h2>
        <p class="page-sub">
          共 {{ lessons.length }} 个班级 · {{ totalStudents }} 名学生
          <template v-if="counts.ONGOING"> · <span class="hot">{{ counts.ONGOING }} 个进行中</span></template>
        </p>
      </div>
      <button class="btn primary" @click="createOpen = true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <line x1="12" y1="5" x2="12" y2="19" stroke="#fff" stroke-width="2.2" stroke-linecap="round" />
          <line x1="5" y1="12" x2="19" y2="12" stroke="#fff" stroke-width="2.2" stroke-linecap="round" />
        </svg>
        新建课程
      </button>
    </div>

    <div class="filter-bar">
      <div class="chips">
        <button class="chip" :class="{ on: filter === 'ALL' }" @click="filter = 'ALL'">全部 {{ counts.ALL }}</button>
        <button v-if="counts.TODAY" class="chip" :class="{ on: filter === 'TODAY' }" @click="filter = 'TODAY'">今天有课 {{ counts.TODAY }}</button>
        <button class="chip" :class="{ on: filter === 'ONGOING' }" @click="filter = 'ONGOING'">进行中 {{ counts.ONGOING || 0 }}</button>
        <button class="chip" :class="{ on: filter === 'PLANNED' }" @click="filter = 'PLANNED'">未开课 {{ counts.PLANNED || 0 }}</button>
        <button class="chip" :class="{ on: filter === 'FINISHED' }" @click="filter = 'FINISHED'">已结课 {{ counts.FINISHED || 0 }}</button>
      </div>
      <div class="search-box" style="width: 250px">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <circle cx="11" cy="11" r="7" stroke="#A1A1A6" stroke-width="1.9" />
          <line x1="16" y1="16" x2="20" y2="20" stroke="#A1A1A6" stroke-width="1.9" stroke-linecap="round" />
        </svg>
        <input v-model="keyword" placeholder="搜索班级或课程" />
      </div>
    </div>

    <div class="content">
      <!-- 学生求助（§3.5），接口不可用时整块不渲染 -->
      <div v-if="helpRequests.length" class="panel help-box">
        <div class="help-head">
          <span class="help-badge">{{ helpRequests.length }}</span>
          学生求助待处理
        </div>
        <div v-for="r in helpRequests" :key="rid(r)" class="help-row">
          <div class="help-mid">
            <div class="help-who">{{ r.studentName || r.studentNo || '学生' }}</div>
            <div class="help-q">{{ r.question }}</div>
          </div>
          <button class="btn sm" :disabled="handling === rid(r)" @click="askReply(r)">
            {{ handling === rid(r) ? '处理中…' : '处理' }}
          </button>
        </div>
      </div>

      <div v-if="loading" class="cards">
        <div v-for="i in 6" :key="i" class="panel lesson-card"><div class="skeleton" style="height: 150px"></div></div>
      </div>
      <div v-else-if="!filtered.length" class="empty-hint">
        {{ lessons.length ? '没有符合条件的课程' : '还没有课程，点击右上角「新建课程」开始' }}
      </div>
      <div v-else class="cards">
        <div v-for="l in filtered" :key="l.lessonId" class="panel lesson-card" @click="router.push(`/lessons/${l.lessonId}`)">
          <div class="lc-head">
            <div>
              <div class="lc-code">{{ l.classCode || '未设班级' }}</div>
              <div class="lc-title">{{ l.title }}<span v-if="hasToday(l)" class="today-tag">今天</span></div>
            </div>
            <span class="pill" :class="l.status === 'ONGOING' ? 'ok' : 'muted'">{{ lessonStatusLabel(l.status) }}</span>
          </div>
          <div class="lc-stats">
            <div>
              <div class="n">{{ l.enrolledCount ?? 0 }}</div>
              <div class="t">参课学生</div>
            </div>
            <div>
              <div class="n">{{ (l.actionTypes || []).length }}</div>
              <div class="t">训练动作</div>
            </div>
            <div>
              <div class="n">{{ (l.enabledCheckpoints || []).length }}</div>
              <div class="t">检查点</div>
            </div>
          </div>
          <div class="lc-meta">
            <div class="meta-row">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                <rect x="3.5" y="5" width="17" height="15" rx="2.5" stroke="#A1A1A6" stroke-width="1.8" />
                <line x1="3.5" y1="9.5" x2="20.5" y2="9.5" stroke="#A1A1A6" stroke-width="1.8" />
              </svg>
              <span v-if="isWeekly(l)" class="sched">
                {{ fmtSchedule(l) }}
                <small>{{ l.nextOccurrence ? `下次 ${fmtOccurrence(l.nextOccurrence, todayPlain())}` : '本学期已没有待上的课' }}</small>
              </span>
              <span v-else>
                <template v-if="l.scheduledAt">{{ fmtDate(l.scheduledAt) }} {{ fmtWeekday(l.scheduledAt) }} {{ fmtTime(l.scheduledAt) }}</template>
                <template v-else>未排课</template>
                <template v-if="l.durationMinutes"> · {{ l.durationMinutes }} 分钟</template>
              </span>
            </div>
            <div class="meta-row">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="8.5" stroke="#FF6A2C" stroke-width="1.8" />
                <path d="M12 7.5V12l3 2" stroke="#FF6A2C" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="acts">
                <template v-if="(l.actionTypes || []).length">
                  {{ l.actionTypes.slice(0, 3).map(a => resolveActionName(null, a)).join(' · ') }}<template v-if="l.actionTypes.length > 3"> 等</template>
                  <!-- {{ l.actionTypes.slice(0, 3).map(actionLabel).join(' · ') }}<template v-if="l.actionTypes.length > 3"> 等</template> -->
                </template>
                <template v-else>未配置动作</template>
              </span>
            </div>
          </div>
          <div class="lc-foot">
            <span v-if="l.status === 'ONGOING'" class="pill brand"><span class="dot" style="animation: recpulse 1.6s infinite"></span>课堂进行中</span>
            <span v-else class="muted-note">{{ l.gradeBand || ' ' }}</span>
            <span class="enter">进入班级<span style="font-size: 16px">›</span></span>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- 新建课程 -->
  <Modal :open="createOpen" title="新建课程" :width="620" @close="createOpen = false">
    <div class="cform">
      <div class="fld">
        <label>课程名称 <span class="req">*</span></label>
        <input v-model="form.title" class="txt" placeholder="如：投篮基础课" />
      </div>
      <div class="two">
        <div class="fld">
          <label>班级编号</label>
          <input v-model="form.classCode" class="txt" placeholder="如：2026060002" />
        </div>
        <div class="fld">
          <label>年级段</label>
          <input v-model="form.gradeBand" class="txt" placeholder="如：初一 / 高二" />
        </div>
      </div>
      <div class="fld">
        <label>上课方式</label>
        <div class="seg">
          <button type="button" :class="{ on: form.scheduleType === 'ONCE' }" @click="setScheduleType('ONCE')">单次课</button>
          <button type="button" :class="{ on: form.scheduleType === 'WEEKLY' }" @click="setScheduleType('WEEKLY')">每周固定上课</button>
        </div>
      </div>
      <template v-if="form.scheduleType === 'WEEKLY'">
        <div class="fld">
          <label>学期 <span class="req">*</span></label>
          <select v-model="form.termId" class="txt">
            <option value="" disabled>{{ termsLoaded ? (terms.length ? '选择学期' : '还没有学期') : '加载中…' }}</option>
            <option v-for="t in terms" :key="t.termId" :value="t.termId">
              {{ t.name }}（{{ plainDate(t.startDate) }} 至 {{ plainDate(t.endDate) }}）
            </option>
          </select>
          <div v-if="termsLoaded && !terms.length" class="fhint warn">请先由管理员创建学期</div>
        </div>
        <div class="two">
          <div class="fld">
            <label>每周 <span class="req">*</span></label>
            <select v-model.number="form.weekday" class="txt">
              <option v-for="n in 7" :key="n" :value="n">{{ weekdayLabel(n) }}</option>
            </select>
          </div>
          <div class="fld">
            <label>开始时间 <span class="req">*</span></label>
            <input v-model="form.startTime" type="time" class="txt" />
          </div>
        </div>
        <button v-if="!customDates" type="button" class="link-btn" @click="customDates = true">
          起止日期：{{ pickedTerm ? `${plainDate(pickedTerm.startDate)} 至 ${plainDate(pickedTerm.endDate)}` : '随学期' }} · 单独设置
        </button>
        <div v-else class="two">
          <div class="fld">
            <label>起始日期（不填随学期）</label>
            <input v-model="form.startDate" type="date" class="txt" :min="pickedTerm?.startDate" :max="pickedTerm?.endDate" />
          </div>
          <div class="fld">
            <label>结束日期（不填随学期）</label>
            <input v-model="form.endDate" type="date" class="txt" :min="pickedTerm?.startDate" :max="pickedTerm?.endDate" />
          </div>
        </div>
        <div class="fld">
          <label>时长（分钟，10–240）</label>
          <input v-model="form.durationMinutes" type="number" min="10" max="240" class="txt" />
        </div>
      </template>
      <div v-else class="two">
        <div class="fld">
          <label>上课时间</label>
          <input v-model="form.scheduledAt" type="datetime-local" class="txt" />
        </div>
        <div class="fld">
          <label>时长（分钟，10–240）</label>
          <input v-model="form.durationMinutes" type="number" min="10" max="240" class="txt" />
        </div>
      </div>
      <div class="fld">
        <label>训练动作 <span class="req">*</span></label>
        <div class="pick-row">
          <button
            v-for="a in [...new Set([...ACTION_PRESETS, ...form.actionTypes])]"
            :key="a"
            class="pick"
            :class="{ on: form.actionTypes.includes(a) }"
            @click="toggleIn(form.actionTypes, a)"
          >
            <!-- {{ actionLabel(a) }} -->
            {{ resolveActionName(null, a) }}
          </button>
        </div>
        <div class="add-row">
          <input v-model="form.customAction" class="txt" style="height: 40px; border-radius: 10px" placeholder="自定义动作 ID（需与后端词表一致）" @keyup.enter="addCustom('customAction', 'actionTypes')" />
          <button class="btn sm" @click="addCustom('customAction', 'actionTypes')">添加</button>
        </div>
      </div>
      <div class="fld">
        <label>启用检查点</label>
        <div class="pick-row">
          <button
            v-for="c in [...new Set([...CHECKPOINT_PRESETS, ...form.enabledCheckpoints])]"
            :key="c"
            class="pick"
            :class="{ on: form.enabledCheckpoints.includes(c) }"
            @click="toggleIn(form.enabledCheckpoints, c)"
          >
            {{ resolveCheckpointName(null, c) }}
          </button>
        </div>
        <div class="add-row">
          <input v-model="form.customCheckpoint" class="txt" style="height: 40px; border-radius: 10px" placeholder="自定义检查点 ID" @keyup.enter="addCustom('customCheckpoint', 'enabledCheckpoints')" />
          <button class="btn sm" @click="addCustom('customCheckpoint', 'enabledCheckpoints')">添加</button>
        </div>
      </div>
    </div>
    <template #foot>
      <button class="btn" @click="createOpen = false">取消</button>
      <button class="btn primary" :disabled="creating" @click="create">{{ creating ? '创建中…' : '创建课程' }}</button>
    </template>
  </Modal>

  <!-- 周期课保存后的排课预告 -->
  <Modal :open="!!preview" title="排课结果" :width="460" @close="closePreview">
    <div v-if="!preview?.list" class="pv-load">加载中…</div>
    <template v-else>
      <div class="pv-sum">{{ preview.text }}</div>
      <div class="pv-list">
        <div v-for="o in preview.list" :key="o.occurrenceId || o.date" class="pv-row" :class="{ off: o.status === 'CANCELLED' }">
          <span>{{ plainDateCn(o.date) }}</span>
          <span v-if="o.status === 'CANCELLED'" class="pv-why">{{ o.note || '停课' }}</span>
          <span v-else>第 {{ o.seqNo }} 次</span>
        </div>
      </div>
    </template>
    <template #foot>
      <button class="btn primary" @click="closePreview">查看课程</button>
    </template>
  </Modal>

  <!-- 回复学生求助。status 是必填的，所以这里给两个明确出口：
       回复并解决 = RESOLVED，忽略 = DISMISSED -->
  <Modal
    :open="!!replyTarget"
    :title="`回复 ${replyTarget?.studentName || replyTarget?.studentNo || '学生'}`"
    @close="replyTarget = null"
  >
    <div class="rp-q">{{ replyTarget?.question }}</div>
    <div class="fld">
      <label>回复内容</label>
      <textarea v-model="replyText" class="txt" rows="4" maxlength="4000" placeholder="学生会在「我的求助」里看到这段话"></textarea>
    </div>
    <template #foot>
      <button class="btn" @click="submitHelp('DISMISSED')">忽略这条</button>
      <button class="btn primary" :disabled="!replyText.trim()" @click="submitHelp('RESOLVED')">
        回复并标记已解决
      </button>
    </template>
  </Modal>
</template>

<style scoped>
.today-tag {
  margin-left: 8px;
  font-size: 12px;
  font-weight: 700;
  color: #fff;
  background: var(--brand);
  border-radius: 6px;
  padding: 1px 7px;
  vertical-align: 2px;
}
.sched {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sched small {
  font-size: 12px;
  color: var(--ink-5);
}
.fhint.warn {
  color: var(--red-deep, #c0392b);
}
.link-btn {
  align-self: flex-start;
  font-size: 13px;
  color: var(--ink-4);
  padding: 2px 0;
}
.link-btn:hover {
  color: var(--brand-deep);
}
.pv-load {
  color: var(--ink-5);
  padding: 12px 0;
}
.pv-sum {
  font-size: 16px;
  font-weight: 700;
  margin-bottom: 10px;
}
.pv-list {
  max-height: 320px;
  overflow-y: auto;
  border-top: 1px solid var(--line);
}
.pv-row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  padding: 7px 2px;
  border-bottom: 1px solid var(--line);
}
.pv-row.off {
  color: var(--ink-6);
}
.pv-why {
  font-weight: 600;
  color: var(--ink-4);
}
.seg {
  display: inline-flex;
  background: var(--fill-2);
  border-radius: 12px;
  padding: 4px;
  gap: 4px;
}
.seg button {
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-3);
  border-radius: 9px;
  padding: 8px 16px;
}
.seg button.on {
  background: #fff;
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
.fhint {
  font-size: 12px;
  color: var(--gray-2);
  line-height: 1.6;
  margin-top: 6px;
}
.rp-q {
  background: var(--fill-2);
  border-radius: 14px;
  padding: 13px 15px;
  font-size: 14px;
  color: var(--ink-2);
  line-height: 1.65;
  margin-bottom: 18px;
  word-break: break-word;
}
.help-box {
  padding: 18px 22px;
  margin-bottom: 18px;
  border-left: 3px solid var(--brand);
}
.help-head {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 12px;
}
.help-badge {
  min-width: 22px;
  height: 22px;
  padding: 0 7px;
  border-radius: 99px;
  background: var(--brand);
  color: #fff;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.help-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 11px 0;
  border-top: 1px solid var(--divider);
}
.help-mid {
  flex: 1;
  min-width: 0;
}
.help-who {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
}
.help-q {
  font-size: 13px;
  color: var(--gray);
  margin-top: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hot {
  color: var(--brand-deep);
  font-weight: 600;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 16px;
  align-content: start;
}
.lesson-card {
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 15px;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  transition: box-shadow 0.15s, transform 0.15s;
}
.lesson-card:hover {
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.07);
  transform: translateY(-1px);
}
.lc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.lc-code {
  font: 600 12px/1 var(--mono);
  color: var(--gray-2);
  margin-bottom: 7px;
}
.lc-title {
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.lc-stats {
  display: flex;
  gap: 26px;
}
.lc-stats .n {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.lc-stats .t {
  font-size: 12px;
  color: var(--gray);
  margin-top: 2px;
}
.lc-meta {
  display: flex;
  flex-direction: column;
  gap: 9px;
  border-top: 1px solid var(--divider);
  padding-top: 14px;
}
.meta-row {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 13px;
  color: var(--ink-3);
}
.acts {
  color: var(--ink-2);
}
.lc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--divider);
  padding-top: 13px;
}
.muted-note {
  font-size: 13px;
  color: var(--gray-2);
}
.enter {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gray);
}
.lesson-card:hover .enter {
  color: var(--brand-deep);
}
.cform {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}
.req {
  color: var(--brand-deep);
}
.pick-row {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin-bottom: 9px;
}
.pick {
  font-size: 13px;
  font-weight: 500;
  color: var(--gray);
  background: var(--fill-2);
  border: 1px solid var(--line-2);
  border-radius: 11px;
  padding: 9px 15px;
}
.pick.on {
  font-weight: 600;
  color: #fff;
  background: var(--brand);
  border-color: var(--brand);
}
.add-row {
  display: flex;
  gap: 9px;
}
</style>
