<script setup>
import { computed, onMounted, ref } from 'vue'
import {
  HOLIDAY_KIND,
  errText,
  holidayAdminApi,
  pageItems,
  plainDate,
  plainDateCn,
  weekdayLabel,
} from '@hoopshake/core'
import { toast } from '../../toast.js'
import Modal from '../../components/Modal.vue'
import OpsTabs from '../../components/OpsTabs.vue'

/**
 * 节假日（增量包 B）。周期课展开课次时：放假日跳过；调休上班日按 followsWeekday
 * 那天的课表上课（为空则当天不上课）。改动后后端会重新同步受影响的课程课次。
 *
 * 后端没有「单条新增/修改」接口：单条也走 import，只交一条 items、不带 replaceYear。
 */
const thisYear = new Date().getFullYear()
const year = ref(thisYear)
const loading = ref(true)
const days = ref([])

async function load() {
  loading.value = true
  try {
    days.value = pageItems(await holidayAdminApi.list(year.value)).sort((a, b) =>
      String(a.day).localeCompare(String(b.day)),
    )
  } catch (err) {
    toast.err(errText(err, '加载节假日失败'))
  } finally {
    loading.value = false
  }
}

function setYear(y) {
  year.value = y
  load()
}

const counts = computed(() => ({
  holiday: days.value.filter((d) => d.kind === 'HOLIDAY').length,
  workday: days.value.filter((d) => d.kind === 'WORKDAY').length,
}))

/** 最近一次保存的结果，常驻显示 */
const lastResult = ref('')
const dayWeekday = (d) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '')
  if (!m) return ''
  return '周' + '日一二三四五六'[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()]
}

function resultText(r) {
  if (!r) return '已保存'
  return `改动 ${r.changedDays ?? 0} 天，重新同步了 ${r.lessonsResynced ?? 0} 门课的课次`
}

/* ---------- 单条新增 / 修改 ---------- */
const oneOpen = ref(false)
const oneEditing = ref(false)
const one = ref({ day: '', kind: 'HOLIDAY', name: '', followsWeekday: '' })
const saving = ref(false)

function openAdd() {
  oneEditing.value = false
  one.value = { day: '', kind: 'HOLIDAY', name: '', followsWeekday: '' }
  oneOpen.value = true
}

function openEdit(d) {
  oneEditing.value = true
  one.value = {
    day: plainDate(d.day),
    kind: d.kind,
    name: d.name || '',
    followsWeekday: d.followsWeekday ?? '',
  }
  oneOpen.value = true
}

async function saveOne() {
  const o = one.value
  if (!o.day) {
    toast('请选择日期')
    return
  }
  saving.value = true
  try {
    const r = await holidayAdminApi.import({
      items: [
        {
          day: o.day,
          kind: o.kind,
          name: o.name.trim() || undefined,
          // 只对调休上班日有效；空 = 当天不上课
          followsWeekday: o.kind === 'WORKDAY' && o.followsWeekday !== '' ? Number(o.followsWeekday) : null,
        },
      ],
      source: 'manual',
      // 单条一定不带 replaceYear，否则这一年其他日子全被删掉
    })
    lastResult.value = resultText(r)
    toast.ok(lastResult.value)
    oneOpen.value = false
    if (o.day.slice(0, 4) !== String(year.value)) year.value = Number(o.day.slice(0, 4))
    load()
  } catch (err) {
    toast.err(err?.code === 40000 && err.message ? err.message : errText(err, '保存失败'))
  } finally {
    saving.value = false
  }
}

const delTarget = ref(null)
async function doDelete() {
  const d = delTarget.value
  delTarget.value = null
  try {
    await holidayAdminApi.remove(plainDate(d.day))
    toast.ok(`已删除 ${plainDateCn(d.day)}`)
    load()
  } catch (err) {
    toast.err(errText(err, '删除失败'))
  }
}

/* ---------- 批量导入 ---------- */
const bulkOpen = ref(false)
const bulkText = ref('')
const bulkReplace = ref(false)
const bulkSource = ref('')

const KIND_WORDS = { HOLIDAY: 'HOLIDAY', 放假: 'HOLIDAY', 休: 'HOLIDAY', WORKDAY: 'WORKDAY', 上班: 'WORKDAY', 调休: 'WORKDAY', 班: 'WORKDAY' }
const WD_WORDS = { 周一: 1, 周二: 2, 周三: 3, 周四: 4, 周五: 5, 周六: 6, 周日: 7, 周天: 7 }

/**
 * 每行一天：日期 类型 名称 [按周几]，逗号/空格/制表符分隔。
 *   2027-01-01 放假 元旦
 *   2027-02-07 上班 春节调休 周五
 */
const parsed = computed(() => {
  const ok = []
  const bad = []
  bulkText.value.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    if (!line || line.startsWith('#')) return
    const cols = line.split(/[,，\t ]+/).filter(Boolean)
    const day = /^\d{4}-\d{2}-\d{2}$/.test(cols[0]) ? cols[0] : null
    const kind = KIND_WORDS[cols[1]] || KIND_WORDS[String(cols[1]).toUpperCase()]
    if (!day || !kind) {
      bad.push(`第 ${i + 1} 行：${line}`)
      return
    }
    let follows = null
    const last = cols[cols.length - 1]
    if (kind === 'WORKDAY' && cols.length >= 4) {
      follows = WD_WORDS[last] || (/^[1-7]$/.test(last) ? Number(last) : null)
    }
    const nameCols = follows ? cols.slice(2, -1) : cols.slice(2)
    ok.push({ day, kind, name: nameCols.join(' ') || undefined, followsWeekday: follows })
  })
  return { ok, bad }
})

/** 勾了替换整年时，这一年里本次没提供、会被删掉的日子 */
const willDelete = computed(() => {
  if (!bulkReplace.value) return []
  const given = new Set(parsed.value.ok.map((x) => x.day))
  return days.value.filter((d) => !given.has(plainDate(d.day)))
})

const bulkYears = computed(() => [...new Set(parsed.value.ok.map((x) => x.day.slice(0, 4)))])

async function doBulk() {
  const p = parsed.value
  if (!p.ok.length) {
    toast('没有可导入的行')
    return
  }
  if (p.bad.length) {
    toast(`有 ${p.bad.length} 行格式不对，先改好再导入`)
    return
  }
  if (bulkReplace.value && bulkYears.value.length !== 1) {
    toast('替换整年时只能导入同一年的数据')
    return
  }
  saving.value = true
  try {
    const r = await holidayAdminApi.import({
      items: p.ok,
      source: bulkSource.value.trim() || 'import',
      ...(bulkReplace.value ? { replaceYear: Number(bulkYears.value[0]) } : {}),
    })
    lastResult.value = resultText(r)
    toast.ok(lastResult.value)
    bulkOpen.value = false
    bulkText.value = ''
    year.value = Number(bulkYears.value[0])
    load()
  } catch (err) {
    toast.err(err?.code === 40000 && err.message ? err.message : errText(err, '导入失败'))
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="main">
    <div class="main-head">
      <div>
        <h2 class="page-title">节假日</h2>
        <p class="page-sub">国务院办公厅通常在每年 11 月前后公布次年节假日安排，公布后请在此导入。</p>
      </div>
      <div style="display: flex; gap: 10px">
        <button class="btn" @click="bulkOpen = true">批量导入</button>
        <button class="btn primary" @click="openAdd">＋ 添加一天</button>
      </div>
    </div>

    <OpsTabs />

    <div class="filter-bar">
      <div class="chips">
        <button v-for="y in [thisYear - 1, thisYear, thisYear + 1]" :key="y" class="chip" :class="{ on: year === y }" @click="setYear(y)">
          {{ y }} 年
        </button>
      </div>
      <span class="cnt">
        放假 {{ counts.holiday }} 天 · 调休上班 {{ counts.workday }} 天
        <b v-if="lastResult" class="res">{{ lastResult }}</b>
      </span>
    </div>

    <div class="content">
      <div class="panel" style="overflow: hidden">
        <div v-if="loading" style="padding: 20px 24px">
          <div v-for="i in 4" :key="i" class="skeleton" style="height: 34px; margin-bottom: 10px"></div>
        </div>
        <div v-else-if="!days.length" class="empty-hint">{{ year }} 年还没有节假日数据</div>
        <div v-else class="gtable" style="--cols: 1.1fr 0.6fr 0.9fr 1.4fr 1.3fr 0.9fr 1fr">
          <div class="thead"><span>日期</span><span>星期</span><span>类型</span><span>名称</span><span>按周几上课</span><span>来源</span><span></span></div>
          <div v-for="d in days" :key="d.day" class="trow">
            <span class="mono">{{ plainDate(d.day) }}</span>
            <span>{{ dayWeekday(d.day) }}</span>
            <span><span class="pill" :class="d.kind === 'HOLIDAY' ? 'danger' : 'info'">{{ HOLIDAY_KIND[d.kind] || d.kind }}</span></span>
            <span>{{ d.name || '—' }}</span>
            <span class="sm">
              <template v-if="d.kind === 'HOLIDAY'">停课</template>
              <template v-else-if="d.followsWeekday">{{ weekdayLabel(d.followsWeekday) }}</template>
              <template v-else>不上课</template>
            </span>
            <span class="sm">{{ d.source || '—' }}</span>
            <span class="acts">
              <button class="btn sm" @click="openEdit(d)">修改</button>
              <button class="btn sm" @click="delTarget = d">删除</button>
            </span>
          </div>
        </div>
      </div>
    </div>

    <Modal :open="oneOpen" :title="oneEditing ? '修改这一天' : '添加一天'" @close="oneOpen = false">
      <div class="two">
        <div class="fld">
          <label>日期 <span class="req">*</span></label>
          <input v-model="one.day" class="txt" type="date" :disabled="oneEditing" />
        </div>
        <div class="fld">
          <label>类型</label>
          <select v-model="one.kind" class="txt">
            <option value="HOLIDAY">放假</option>
            <option value="WORKDAY">调休上班</option>
          </select>
        </div>
      </div>
      <div class="fld" style="margin-top: 14px">
        <label>名称</label>
        <input v-model="one.name" class="txt" placeholder="如：元旦 / 春节调休" />
      </div>
      <div v-if="one.kind === 'WORKDAY'" class="fld" style="margin-top: 14px">
        <label>当天按哪天的课表上课</label>
        <select v-model="one.followsWeekday" class="txt">
          <option value="">当天不上课</option>
          <option v-for="n in 7" :key="n" :value="n">{{ weekdayLabel(n) }}</option>
        </select>
      </div>
      <template #foot>
        <button class="btn" @click="oneOpen = false">取消</button>
        <button class="btn primary" :disabled="saving" @click="saveOne">{{ saving ? '保存中…' : '保存' }}</button>
      </template>
    </Modal>

    <Modal :open="!!delTarget" title="删除这一天" @close="delTarget = null">
      <div class="hint" style="font-size: 14px; color: var(--ink-2)">
        删除 {{ delTarget ? plainDateCn(delTarget.day) : '' }}（{{ delTarget?.name || HOLIDAY_KIND[delTarget?.kind] }}）？
        删除后这天恢复成普通日，周期课的课次会重新排。
      </div>
      <template #foot>
        <button class="btn" @click="delTarget = null">取消</button>
        <button class="btn dark" @click="doDelete">删除</button>
      </template>
    </Modal>

    <Modal :open="bulkOpen" title="批量导入节假日" :width="640" @close="bulkOpen = false">
      <textarea
        v-model="bulkText"
        class="txt"
        rows="7"
        style="font-family: var(--mono); font-size: 13px"
        placeholder="日期,类型,名称,按周几上课&#10;2027-01-01,放假,元旦&#10;2027-02-07,上班,春节调休,周五"
      />
      <div v-if="parsed.ok.length" class="pv-tbl">
        <div class="pv-h"><span>日期</span><span>星期</span><span>类型</span><span>名称</span><span>按周几上课</span></div>
        <div v-for="x in parsed.ok" :key="x.day" class="pv-r">
          <span class="mono">{{ x.day }}</span>
          <span>{{ dayWeekday(x.day) }}</span>
          <span>{{ HOLIDAY_KIND[x.kind] }}</span>
          <span>{{ x.name || '—' }}</span>
          <span>{{ x.followsWeekday ? weekdayLabel(x.followsWeekday) : '—' }}</span>
        </div>
      </div>
      <div v-if="parsed.bad.length" class="parse"><b class="bad">{{ parsed.bad.length }} 行格式不对</b></div>
      <div v-if="parsed.bad.length" class="bad-list">
        <div v-for="b in parsed.bad.slice(0, 5)" :key="b">{{ b }}</div>
      </div>
      <div class="fld" style="margin-top: 12px">
        <label>来源说明（选填）</label>
        <input v-model="bulkSource" class="txt" placeholder="如：国务院办公厅 2027 年放假安排" />
      </div>
      <label class="replace">
        <input v-model="bulkReplace" type="checkbox" />
        整年替换
      </label>
      <!-- replaceYear 会删数据，必须把要删的日子摆出来 -->
      <div v-if="bulkReplace" class="warn">
        <template v-if="bulkYears.length !== 1">替换整年时只能导入同一年的数据。</template>
        <template v-else-if="bulkYears[0] !== String(year)">
          将删除 {{ bulkYears[0] }} 年本次没写的所有日期（当前页面显示的是 {{ year }} 年，先切过去核对）。
        </template>
        <template v-else-if="willDelete.length">
          该年里本次未提供的日期会被删除，共 {{ willDelete.length }} 天：
          {{ willDelete.slice(0, 6).map((d) => plainDateCn(d.day) + (d.name ? ' ' + d.name : '')).join('、') }}
          <template v-if="willDelete.length > 6"> 等</template>
        </template>
        <template v-else>本次覆盖了该年已有的全部日期，不会额外删除。</template>
      </div>
      <template #foot>
        <button class="btn" @click="bulkOpen = false">取消</button>
        <button class="btn primary" :disabled="saving || !parsed.ok.length || parsed.bad.length > 0" @click="doBulk">
          {{ saving ? '导入中…' : `导入 ${parsed.ok.length} 天` }}
        </button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.res {
  margin-left: 12px;
  color: var(--ok-deep, #1f9d55);
  font-weight: 600;
}
.pv-tbl {
  margin-top: 10px;
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 13px;
}
.pv-h,
.pv-r {
  display: grid;
  grid-template-columns: 1.2fr 0.6fr 0.8fr 1.4fr 1fr;
  gap: 8px;
  padding: 6px 12px;
}
.pv-h {
  position: sticky;
  top: 0;
  background: var(--fill-1, #f5f5f7);
  color: var(--ink-4);
  font-size: 12px;
}
.pv-r + .pv-r {
  border-top: 1px solid var(--line);
}
.cnt {
  font-size: 13px;
  color: var(--gray);
}
.mono {
  font-family: var(--mono);
  font-size: 13px;
}
.sm {
  font-size: 13px;
  color: var(--gray);
}
.acts {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.hint {
  margin-top: 14px;
  font-size: 12px;
  color: var(--gray-2);
  line-height: 1.8;
}
.hint code {
  font: 500 12px/1 var(--mono);
  background: var(--fill-2);
  border-radius: 5px;
  padding: 2px 6px;
}
.parse {
  margin-top: 8px;
  font-size: 12px;
  color: var(--gray);
}
.bad {
  color: var(--danger);
}
.bad-list {
  margin-top: 6px;
  font: 500 12px/1.6 var(--mono);
  color: var(--danger);
}
.replace {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
  font-size: 13px;
  color: var(--ink-2);
}
.warn {
  margin-top: 10px;
  background: var(--danger-bg);
  color: var(--danger);
  font-size: 13px;
  line-height: 1.6;
  border-radius: 10px;
  padding: 10px 12px;
}
</style>
