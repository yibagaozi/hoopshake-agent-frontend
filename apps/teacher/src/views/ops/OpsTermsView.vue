<script setup>
import { computed, onMounted, ref } from 'vue'
import { errText, isCode, pageItems, plainDate, termAdminApi, todayPlain } from '@hoopshake/core'
import { toast } from '../../toast.js'
import Modal from '../../components/Modal.vue'
import OpsTabs from '../../components/OpsTabs.vue'

/**
 * 学期（增量包 B）。周期课依赖学期：新建周期课时从这里选，
 * 课次在学期起止范围内按每周规则展开。
 */
const loading = ref(true)
const terms = ref([])
const editOpen = ref(false)
const editing = ref(null) // null = 新建
const form = ref({ name: '', startDate: '', endDate: '' })
const saving = ref(false)
const delTarget = ref(null)

const today = todayPlain()
const termState = (t) => (t.endDate < today ? 'past' : t.startDate > today ? 'future' : 'current')
const STATE_LABEL = { past: '已结束', current: '进行中', future: '未开始' }

const sorted = computed(() => [...terms.value].sort((a, b) => String(b.startDate).localeCompare(String(a.startDate))))

async function load() {
  loading.value = true
  try {
    terms.value = pageItems(await termAdminApi.list())
  } catch (err) {
    toast.err(errText(err, '加载学期失败'))
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editing.value = null
  form.value = { name: '', startDate: '', endDate: '' }
  editOpen.value = true
}

function openEdit(t) {
  editing.value = t
  form.value = { name: t.name, startDate: plainDate(t.startDate), endDate: plainDate(t.endDate) }
  editOpen.value = true
}

async function save() {
  const f = form.value
  if (!f.name.trim() || !f.startDate || !f.endDate) {
    toast('名称和起止日期都要填')
    return
  }
  if (f.startDate > f.endDate) {
    toast('开始日期不能晚于结束日期')
    return
  }
  saving.value = true
  const payload = { name: f.name.trim(), startDate: f.startDate, endDate: f.endDate }
  try {
    if (editing.value) await termAdminApi.update(editing.value.termId, payload)
    else await termAdminApi.create(payload)
    toast.ok(editing.value ? '学期已修改' : '学期已新建')
    editOpen.value = false
    load()
  } catch (err) {
    toast.err(err?.message && (isCode(err, 40000) || isCode(err, 40910)) ? err.message : errText(err, '保存失败'))
  } finally {
    saving.value = false
  }
}

async function doDelete() {
  const t = delTarget.value
  delTarget.value = null
  try {
    await termAdminApi.remove(t.termId)
    toast.ok('已删除')
    load()
  } catch (err) {
    // 被课程引用的学期后端会拒绝，原因用后端原话
    toast.err(err?.message && !isCode(err, -1) ? err.message : errText(err, '删除失败'))
  }
}

onMounted(load)
</script>

<template>
  <div class="main">
    <div class="main-head">
      <div>
        <h2 class="page-title">学期</h2>
        <p class="page-sub">周期课按学期展开课次。删除被课程引用的学期会被拒绝。</p>
      </div>
      <button class="btn primary" @click="openCreate">＋ 新建学期</button>
    </div>

    <OpsTabs />

    <div class="content">
      <div class="panel" style="overflow: hidden">
        <div v-if="loading" style="padding: 20px 24px">
          <div v-for="i in 3" :key="i" class="skeleton" style="height: 36px; margin-bottom: 10px"></div>
        </div>
        <div v-else-if="!sorted.length" class="empty-hint">还没有学期。周期课要先有学期才能建。</div>
        <div v-else class="gtable" style="--cols: 1.6fr 1.2fr 1.2fr 0.8fr 1fr">
          <div class="thead"><span>名称</span><span>开始</span><span>结束</span><span>状态</span><span></span></div>
          <div v-for="t in sorted" :key="t.termId" class="trow">
            <span class="t-name">{{ t.name }}</span>
            <span class="mono">{{ plainDate(t.startDate) }}</span>
            <span class="mono">{{ plainDate(t.endDate) }}</span>
            <span><span class="pill" :class="termState(t) === 'current' ? 'ok' : 'muted'">{{ STATE_LABEL[termState(t)] }}</span></span>
            <span class="acts">
              <button class="btn sm" @click="openEdit(t)">修改</button>
              <button class="btn sm" @click="delTarget = t">删除</button>
            </span>
          </div>
        </div>
      </div>
    </div>

    <Modal :open="editOpen" :title="editing ? '修改学期' : '新建学期'" @close="editOpen = false">
      <div class="fld">
        <label>名称 <span class="req">*</span></label>
        <input v-model="form.name" class="txt" placeholder="如：2026 秋季学期" />
      </div>
      <div class="two">
        <div class="fld">
          <label>开始日期 <span class="req">*</span></label>
          <input v-model="form.startDate" class="txt" type="date" />
        </div>
        <div class="fld">
          <label>结束日期 <span class="req">*</span></label>
          <input v-model="form.endDate" class="txt" type="date" />
        </div>
      </div>
      <div v-if="editing" class="hint">改起止日期会让该学期下周期课的课次重新展开，已上过的课次不受影响。</div>
      <template #foot>
        <button class="btn" @click="editOpen = false">取消</button>
        <button class="btn primary" :disabled="saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
      </template>
    </Modal>

    <Modal :open="!!delTarget" title="删除学期" @close="delTarget = null">
      <div class="hint" style="font-size: 14px; color: var(--ink-2)">
        删除「{{ delTarget?.name }}」？还有课程引用它时会被拒绝。
      </div>
      <template #foot>
        <button class="btn" @click="delTarget = null">取消</button>
        <button class="btn dark" @click="doDelete">删除</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.t-name {
  font-weight: 600;
}
.mono {
  font-family: var(--mono);
  font-size: 13px;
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
  margin-top: 14px;
}
.hint {
  margin-top: 14px;
  font-size: 12px;
  color: var(--gray-2);
  line-height: 1.6;
}
</style>
