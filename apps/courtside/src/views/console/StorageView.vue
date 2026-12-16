<script setup>
// 教师操作台 · 存储（增量包 A）。磁盘还能录多久、哪些录制能清、哪些要保留。
import { computed, onMounted, ref } from "vue";
import { edgeErrText } from "@/api/http.js";
import * as edgeApi from "@/api/edge.js";

const loading = ref(true);
const st = ref(null);
const msg = ref("");
const err = ref("");

/** 按天数预览：不真删，只看「清了会腾出多少」 */
const days = ref("");
const previewing = ref(false);
const cleaning = ref(false);
const confirmClean = ref(false);
const lastResult = ref(null);
const keepBusy = ref("");

const GB = 1024 ** 3;
const fmtBytes = (b) => {
  const n = Number(b);
  if (!Number.isFinite(n)) return "—";
  return n >= GB ? `${(n / GB).toFixed(1)} GB` : `${(n / 1024 ** 2).toFixed(0)} MB`;
};
const fmtTime = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fmtMinutes = (m) => {
  const n = Number(m);
  if (!Number.isFinite(n)) return "—";
  return n >= 120 ? `${(n / 60).toFixed(1)} 小时` : `${Math.round(n)} 分钟`;
};

const usedPct = computed(() => {
  const s = st.value;
  if (!s?.totalBytes) return 0;
  return Math.round(((s.totalBytes - s.freeBytes) / s.totalBytes) * 100);
});
const preview = computed(() => !!st.value?.policy?.preview);
const items = computed(() =>
  [...(st.value?.items || [])].sort((a, b) =>
    String(b.startedAt || b.startAt || "").localeCompare(String(a.startedAt || a.startAt || "")),
  ),
);

/** 不可清理的原因：后端给 reason 码或文字，认识的翻成人话 */
const REASON = {
  KEEP: "已标记保留",
  KEPT: "已标记保留",
  RECORDING: "正在录制",
  ACTIVE: "正在录制",
  NOT_PUBLISHED: "还没上传云端",
  UNPUBLISHED: "还没上传云端",
  NO_HANDOFF: "还没跑课后处理",
  TOO_RECENT: "未到保留期",
  WITHIN_RETENTION: "未到保留期",
  RAW_DELETED: "原始视频已清理",
};
const reasonText = (r) => (r ? REASON[r] || r : "");

async function load(d = days.value) {
  err.value = "";
  try {
    st.value = await edgeApi.getStorage(d || undefined);
  } catch (e) {
    err.value = edgeErrText(e, "读取存储状态失败");
  } finally {
    loading.value = false;
  }
}

async function doPreview() {
  previewing.value = true;
  await load(days.value);
  previewing.value = false;
}

async function resetPreview() {
  days.value = "";
  await load("");
}

async function doCleanup() {
  confirmClean.value = false;
  cleaning.value = true;
  msg.value = "";
  try {
    lastResult.value = await edgeApi.cleanupStorage(days.value || undefined);
    await load(days.value);
  } catch (e) {
    err.value = edgeErrText(e, "清理失败");
  } finally {
    cleaning.value = false;
  }
}

async function toggleKeep(it) {
  keepBusy.value = it.sessionId;
  try {
    await edgeApi.keepSession(it.sessionId, !it.keep);
    it.keep = !it.keep;
    await load(days.value);
  } catch (e) {
    err.value = edgeErrText(e, "设置保留失败");
  } finally {
    keepBusy.value = "";
  }
}

/** 清理结果的字段名各认几种 */
const resultText = computed(() => {
  const r = lastResult.value;
  if (!r) return "";
  const s = r.deletedSessions ?? r.sessions ?? r.sessionsDeleted ?? 0;
  const f = r.deletedFiles ?? r.files ?? r.filesDeleted ?? 0;
  const b = r.deletedBytes ?? r.bytes ?? r.bytesDeleted ?? 0;
  const free = r.freeBytes ?? r.freeBytesAfter;
  return `已清理 ${s} 段录制、${f} 个文件，腾出 ${fmtBytes(b)}${free !== undefined ? `，现在剩余 ${fmtBytes(free)}` : ""}`;
});

onMounted(() => load(""));
</script>

<template>
  <div class="page">
    <section class="card left">
      <div class="label">存储 · 录制空间</div>

      <div v-if="loading" class="sk" />
      <template v-else-if="st">
        <div class="big">
          <span class="mono">{{ fmtMinutes(st.minutesLeft) }}</span>
          <i>还能录</i>
        </div>

        <div class="bar"><div class="fill" :class="{ hot: usedPct >= 90 }" :style="{ width: usedPct + '%' }" /></div>
        <div class="kv">
          <span>剩余</span><b>{{ fmtBytes(st.freeBytes) }} / {{ fmtBytes(st.totalBytes) }}</b>
          <span>录制原始视频</span><b>{{ fmtBytes(st.rawBytes) }}</b>
          <span>录制段数</span><b>{{ st.sessions ?? items.length }}</b>
          <span>{{ preview ? `按 ${days} 天可清理` : "当前可清理" }}</span>
          <b>{{ st.eligibleSessions ?? 0 }} 段 · {{ fmtBytes(st.eligibleBytes) }}</b>
          <template v-if="st.policy && !preview">
            <span>保留天数</span><b>{{ st.policy.retentionDays ?? "—" }} 天</b>
            <span>只清理已上传</span><b>{{ (st.policy.onlyPublished ?? st.policy.publishedOnly ?? st.policy.requirePublished) === false ? "否" : "是" }}</b>
            <template v-if="st.policy.minFreeBytes ?? st.policy.thresholdBytes ?? st.policy.freeThresholdBytes">
              <span>空间阈值</span><b>{{ fmtBytes(st.policy.minFreeBytes ?? st.policy.thresholdBytes ?? st.policy.freeThresholdBytes) }}</b>
            </template>
          </template>
        </div>

        <div class="pv">
          <label>按天数预览</label>
          <div class="pv-row">
            <input v-model="days" inputmode="numeric" placeholder="如 7" @keyup.enter="doPreview" />
            <span>天前的</span>
            <button class="ghost" :disabled="previewing || !days" @click="doPreview">预览</button>
            <button v-if="preview" class="link" @click="resetPreview">取消预览</button>
          </div>
          <div v-if="preview" class="pv-note">预览，未删除</div>
        </div>

        <button class="danger" :disabled="cleaning || !st.eligibleSessions" @click="confirmClean = true">
          {{ cleaning ? "清理中…" : `立即清理 ${st.eligibleSessions || 0} 段（${fmtBytes(st.eligibleBytes)}）` }}
        </button>

        <div v-if="resultText" class="ok-msg">{{ resultText }}</div>
      </template>
      <div v-if="err" class="err-msg">{{ err }}</div>
    </section>

    <section class="card right">
      <div class="r-head">
        <div class="label">录制列表</div>
        <button class="ghost sm" @click="load(days)">刷新</button>
      </div>
      <div v-if="!items.length && !loading" class="empty">本机还没有录制</div>
      <div class="list">
        <div v-for="it in items" :key="it.sessionId" class="row" :class="{ gone: it.rawDeleted, can: it.eligible }">
          <div class="r-main">
            <div class="r-title">
              <span class="mono">{{ String(it.sessionId).slice(0, 8) }}</span>
              <span class="when">{{ fmtTime(it.startedAt || it.startAt) }} – {{ fmtTime(it.endedAt || it.endAt) }}</span>
            </div>
            <div class="tags">
              <span class="tag" :class="it.published ? 'ok' : 'warn'">{{ it.published ? "已上传" : "未上传" }}</span>
              <span v-if="it.handoff" class="tag">已处理</span>
              <span v-if="it.keep" class="tag brand">保留</span>
              <span v-if="it.rawDeleted" class="tag">原始视频已清</span>
              <span v-else-if="it.eligible" class="tag bad">可清理</span>
              <span v-else-if="reasonText(it.reason)" class="why">{{ reasonText(it.reason) }}</span>
            </div>
            <div class="files">
              <span v-for="f in it.files || it.cameras || []" :key="f.camId || f.file || f.name" class="file mono">
                {{ f.camId || f.name || f.file }} · {{ fmtBytes(f.bytes ?? f.sizeBytes) }}
                <template v-if="f.avgMbps"> · {{ Number(f.avgMbps).toFixed(1) }} Mbps</template>
              </span>
            </div>
          </div>
          <div class="r-side">
            <b class="mono">{{ fmtBytes(it.rawBytes) }}</b>
            <button
              v-if="!it.rawDeleted"
              class="ghost sm"
              :class="{ on: it.keep }"
              :disabled="keepBusy === it.sessionId"
              @click="toggleKeep(it)"
            >
              {{ it.keep ? "取消保留" : "保留" }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <div v-if="confirmClean" class="mask" @click.self="confirmClean = false">
      <div class="dlg">
        <div class="dlg-t">确认清理</div>
        <div class="dlg-s">
          将删除 {{ st?.eligibleSessions }} 段录制，共 {{ fmtBytes(st?.eligibleBytes) }}，不可恢复。
        </div>
        <div class="dlg-b">
          <button class="ghost" @click="confirmClean = false">取消</button>
          <button class="danger" @click="doCleanup">确认清理</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.page {
  position: absolute;
  inset: 0;
  display: flex;
  padding: 24px 30px 116px;
  gap: 22px;
  min-height: 0;
}
.card {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 22px;
  box-shadow: var(--shadow-card);
}
.label {
  font-size: 14px;
  color: var(--ink-5);
  letter-spacing: 0.06em;
}
.left {
  width: 380px;
  flex: none;
  padding: 26px 28px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}
.right {
  flex: 1;
  min-width: 0;
  padding: 22px 0 0;
  display: flex;
  flex-direction: column;
}
.sk {
  height: 220px;
  border-radius: 14px;
  background: var(--fill);
}
.big {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-top: 6px;
}
.big .mono {
  font-size: 34px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.big i {
  font-style: normal;
  font-size: 14px;
  color: var(--ink-4);
}
.hint {
  font-size: 12px;
  color: var(--ink-6);
  line-height: 1.6;
}
.bar {
  height: 8px;
  border-radius: 99px;
  background: var(--fill-2);
  overflow: hidden;
}
.fill {
  height: 100%;
  background: var(--brand);
}
.fill.hot {
  background: var(--red);
}
.kv {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px 12px;
  font-size: 13px;
  color: var(--ink-4);
}
.kv b {
  font-family: var(--mono);
  color: var(--ink-2);
  font-weight: 600;
}
.pv {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.pv label {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-4);
}
.pv-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: 13px;
  color: var(--ink-4);
}
.pv-row input {
  width: 64px;
  height: 34px;
  border: 1px solid var(--line-3);
  border-radius: 9px;
  text-align: center;
  font-size: 14px;
}
.pv-note {
  margin-top: 8px;
  font-size: 12px;
  color: var(--brand-deep);
}
.ghost {
  font-size: 13px;
  font-weight: 600;
  border: 1px solid var(--line-3);
  background: var(--card);
  border-radius: 9px;
  padding: 7px 12px;
}
.ghost.sm {
  padding: 5px 10px;
  font-size: 12px;
}
.ghost.on {
  border-color: var(--brand);
  color: var(--brand-deep);
}
.link {
  font-size: 12px;
  color: var(--ink-4);
  text-decoration: underline;
}
.danger {
  font-size: 14px;
  font-weight: 700;
  color: #fff;
  background: var(--red);
  border-radius: 12px;
  padding: 12px 16px;
}
.danger:disabled,
.ghost:disabled {
  opacity: 0.45;
}
.ok-msg {
  font-size: 13px;
  color: var(--green);
  background: var(--green-bg);
  border-radius: 10px;
  padding: 9px 12px;
}
.err-msg {
  font-size: 13px;
  color: var(--red-deep);
  background: var(--red-bg);
  border-radius: 10px;
  padding: 9px 12px;
}
.r-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px 12px;
  border-bottom: 1px solid var(--line);
}
.empty {
  padding: 40px;
  text-align: center;
  color: var(--ink-6);
  font-size: 14px;
}
.list {
  flex: 1;
  overflow-y: auto;
}
.row {
  display: flex;
  gap: 16px;
  padding: 14px 24px;
  border-bottom: 1px solid var(--line);
}
.row.gone {
  opacity: 0.55;
}
.r-main {
  flex: 1;
  min-width: 0;
}
.r-title {
  display: flex;
  gap: 12px;
  align-items: baseline;
  font-size: 14px;
  font-weight: 600;
}
.when {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-4);
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  align-items: center;
}
.tag {
  font-size: 11px;
  font-weight: 600;
  border-radius: 99px;
  padding: 2px 8px;
  background: var(--fill-2);
  color: var(--ink-4);
}
.tag.ok {
  background: var(--green-bg);
  color: var(--green);
}
.tag.warn {
  background: var(--brand-bg);
  color: var(--brand-deep);
}
.tag.brand {
  background: var(--brand);
  color: #fff;
}
.tag.bad {
  background: var(--red-bg);
  color: var(--red-deep);
}
.why {
  font-size: 11px;
  color: var(--ink-6);
}
.files {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-top: 6px;
}
.file {
  font-size: 11px;
  color: var(--ink-5);
}
.r-side {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  font-size: 13px;
}
.mono {
  font-family: var(--mono);
}
.mask {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(18, 18, 20, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
}
.dlg {
  width: 420px;
  background: var(--card);
  border-radius: 18px;
  padding: 22px 24px;
}
.dlg-t {
  font-size: 17px;
  font-weight: 700;
  margin-bottom: 10px;
}
.dlg-s {
  font-size: 14px;
  color: var(--ink-3);
  line-height: 1.7;
}
.dlg-b {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
}
</style>
