<script setup>
// 视频来源（增量包 H）：用本地视频代替摄像头，测试与演示用。
// 后端没开模拟（available=false / 50334）或接口不存在时整块不显示。
import { computed, onMounted, ref } from "vue";
import { edgeErrText } from "@/api/http.js";
import * as edgeApi from "@/api/edge.js";
import { useEdgeStore } from "@/stores/edge.js";

const edge = useEdgeStore();

const source = ref(null);
const available = ref(false);
const groups = ref([]);
/** 不分组的视频（有的版本只给文件列表） */
const looseFiles = ref([]);
/** 场边报告的视频目录，列表为空时显示出来便于排查 */
const videoDir = ref("");
const loadingVideos = ref(false);
const busy = ref(false);
const msg = ref("");
const err = ref("");

/** group = 按分组用；cams = 逐机位选 */
const pickMode = ref("group");
const pickedGroup = ref("");
const perCam = ref({});
const startSeconds = ref("");
const loop = ref(true);
const transcode = ref(false);
const open = ref(false);

const isFile = computed(() => String(source.value?.mode || "").toUpperCase() === "FILE");
/** 录制或暂停时不能切换（后端 40910） */
const locked = computed(() => {
  const r = String(edge.record?.state || "").toUpperCase();
  return edge.recording || edge.paused || r === "RECORDING" || r === "PAUSED";
});

/** files 可能是字符串数组、对象数组或 {camId: file}，统一成 [{camId, file}] */
function normFiles(files) {
  if (!files) return [];
  if (Array.isArray(files)) {
    return files.map((f, i) =>
      typeof f === "string"
        ? { camId: "", file: f, key: i }
        : { camId: f.camId || f.camera || f.cam || "", file: f.file || f.path || f.video || f.name || "", key: i },
    );
  }
  return Object.entries(files).map(([camId, f], i) => ({
    camId,
    file: typeof f === "string" ? f : f?.file || f?.path || "",
    key: i,
  }));
}

const groupRows = computed(() =>
  groups.value.map((g) => ({
    name: g.name,
    files: normFiles(g.files),
    complete: g.complete !== false,
    missing: g.missing || g.missingCameras || [],
  })),
);

/** 逐机位时可选的全部视频 */
const allFiles = computed(() => {
  const set = new Set();
  groupRows.value.forEach((g) => g.files.forEach((f) => f.file && set.add(f.file)));
  looseFiles.value.forEach((f) => set.add(f));
  return [...set].sort();
});

const camIds = computed(() => {
  const ids = edge.cameras.map((c) => c.camId).filter(Boolean);
  return ids.length ? ids : ["cam_01", "cam_02", "cam_03", "cam_04"];
});

const currentFiles = computed(() => normFiles(source.value?.files || source.value?.simulation?.files));

const fileName = (p) => String(p || "").replace(/\\/g, "/").split("/").pop();

async function loadSource() {
  try {
    const s = await edgeApi.getCaptureSource();
    source.value = s;
    available.value = s?.available !== false;
  } catch {
    // 50334 未开启 / 404 老版本 edge / 连不上：都不显示面板
    available.value = false;
  }
}

async function loadVideos() {
  loadingVideos.value = true;
  try {
    const res = await edgeApi.getCaptureVideos();
    const list = Array.isArray(res) ? res : res?.groups || res?.items || [];
    // 数组里可能是分组对象，也可能直接是文件（字符串或 {file|path|name}）
    const isGroup = (x) => x && typeof x === "object" && (x.files || x.cameras);
    groups.value = list.filter(isGroup).map((g) => ({ ...g, name: g.name || g.group || g.id || "" }));
    const flat = [...list.filter((x) => !isGroup(x)), ...(Array.isArray(res?.videos) ? res.videos : []), ...(Array.isArray(res?.files) ? res.files : [])];
    looseFiles.value = flat
      .map((f) => (typeof f === "string" ? f : f?.file || f?.path || f?.video || f?.name || ""))
      .filter(Boolean);
    videoDir.value = (!Array.isArray(res) && (res?.dir || res?.directory || res?.root || res?.baseDir)) || "";
    if (!groups.value.length && looseFiles.value.length) pickMode.value = "cams";
    if (!pickedGroup.value) {
      const first = groupRows.value.find((g) => g.complete) || groupRows.value[0];
      if (first) pickedGroup.value = first.name;
    }
  } catch (e) {
    err.value = edgeErrText(e, "读取视频列表失败");
  } finally {
    loadingVideos.value = false;
  }
}

function toggleOpen() {
  open.value = !open.value;
  err.value = "";
  if (open.value && !groups.value.length) loadVideos();
}

async function useVideos() {
  err.value = "";
  msg.value = "";
  const body = {};
  if (pickMode.value === "group") {
    if (!pickedGroup.value) return (err.value = "先选一组视频");
    body.group = pickedGroup.value;
  } else {
    const files = Object.fromEntries(Object.entries(perCam.value).filter(([, f]) => f));
    if (!Object.keys(files).length) return (err.value = "至少给一路机位选视频");
    body.files = files;
  }
  if (startSeconds.value !== "") body.startSeconds = Number(startSeconds.value) || 0;
  body.loop = loop.value;
  body.transcode = transcode.value;
  busy.value = true;
  try {
    source.value = (await edgeApi.useCaptureVideos(body)) || source.value;
    open.value = false;
    msg.value = "已切到本地视频，各路几秒后上线";
    await loadSource();
    edge.refresh();
  } catch (e) {
    err.value = e?.code === 40910 ? "录制中不能切换视频来源" : edgeErrText(e, "切换失败");
  } finally {
    busy.value = false;
  }
}

async function useDevice() {
  err.value = "";
  msg.value = "";
  busy.value = true;
  try {
    await edgeApi.useCaptureDevice();
    msg.value = "已切回摄像头";
    await loadSource();
    edge.refresh();
  } catch (e) {
    err.value = e?.code === 40910 ? "录制中不能切换视频来源" : edgeErrText(e, "切换失败");
  } finally {
    busy.value = false;
  }
}

onMounted(loadSource);
</script>

<template>
  <div v-if="available" class="src">
    <div class="s-head">
      <span class="s-ttl">视频来源</span>
      <span class="s-mode" :class="{ file: isFile }">{{ isFile ? "本地视频" : "摄像头" }}</span>
      <span class="s-sp" />
      <button v-if="isFile" class="s-btn" :disabled="busy || locked" @click="useDevice">切回摄像头</button>
      <button class="s-btn" :class="{ go: !isFile }" :disabled="busy || locked" @click="toggleOpen">
        {{ open ? "收起" : isFile ? "换视频" : "使用本地视频" }}
      </button>
    </div>

    <div v-if="isFile && currentFiles.length" class="s-cur">
      <span v-for="f in currentFiles" :key="f.key" class="mono">
        <b v-if="f.camId">{{ f.camId }}</b> {{ fileName(f.file) }}
      </span>
    </div>

    <div v-if="locked" class="s-lock">录制中不能切换</div>
    <div v-if="msg" class="s-msg">{{ msg }}</div>
    <div v-if="err" class="s-err">{{ err }}</div>

    <div v-if="open && !locked" class="s-pick">
      <div class="seg">
        <button :class="{ on: pickMode === 'group' }" @click="pickMode = 'group'">按分组</button>
        <button :class="{ on: pickMode === 'cams' }" @click="pickMode = 'cams'">逐机位</button>
        <span class="s-sp" />
        <button class="s-link" :disabled="loadingVideos" @click="loadVideos">{{ loadingVideos ? "…" : "刷新" }}</button>
      </div>

      <template v-if="pickMode === 'group'">
        <div v-if="!groupRows.length && !loadingVideos" class="s-empty">
          没有可用的视频<template v-if="videoDir">，目录 <span class="mono">{{ videoDir }}</span></template>
        </div>
        <label v-for="g in groupRows" :key="g.name" class="g-row" :class="{ on: pickedGroup === g.name }">
          <input v-model="pickedGroup" type="radio" :value="g.name" />
          <span class="g-name">{{ g.name }}</span>
          <span class="g-n">{{ g.files.length }} 路</span>
          <span v-if="!g.complete" class="g-miss">缺 {{ g.missing.length ? g.missing.join("、") : "机位" }}</span>
        </label>
      </template>

      <template v-else>
        <div v-for="cam in camIds" :key="cam" class="c-row">
          <span class="mono c-id">{{ cam }}</span>
          <select v-model="perCam[cam]">
            <option value="">不使用</option>
            <option v-for="f in allFiles" :key="f" :value="f">{{ fileName(f) }}</option>
          </select>
        </div>
        <div v-if="!allFiles.length && !loadingVideos" class="s-empty">
          没有可用的视频<template v-if="videoDir">，目录 <span class="mono">{{ videoDir }}</span></template>
        </div>
      </template>

      <div class="opts">
        <label class="o-num">起始 <input v-model="startSeconds" inputmode="numeric" placeholder="0" /> 秒</label>
        <label><input v-model="loop" type="checkbox" /> 循环</label>
        <label><input v-model="transcode" type="checkbox" /> 重新编码</label>
      </div>

      <button class="s-go" :disabled="busy" @click="useVideos">{{ busy ? "切换中…" : "使用" }}</button>
    </div>
  </div>
</template>

<style scoped>
.src {
  align-self: stretch;
  border-top: 1px solid var(--line);
  padding-top: 14px;
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.s-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.s-ttl {
  font-size: 14px;
  color: var(--ink-5);
  letter-spacing: 0.06em;
}
.s-mode {
  font-size: 12px;
  font-weight: 700;
  border-radius: 99px;
  padding: 3px 10px;
  background: var(--fill-2);
  color: var(--ink-3);
}
.s-mode.file {
  background: var(--brand);
  color: #fff;
}
.s-sp {
  flex: 1;
}
.s-btn {
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--line-3);
  background: var(--card);
  border-radius: 9px;
  padding: 6px 11px;
}
.s-btn.go {
  border-color: var(--brand);
  color: var(--brand-deep);
}
.s-btn:disabled,
.s-go:disabled {
  opacity: 0.45;
}
.s-cur {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: 12px;
  color: var(--ink-4);
}
.s-cur b {
  color: var(--ink-2);
  font-weight: 600;
}
.s-lock,
.s-msg {
  font-size: 12px;
  color: var(--ink-5);
}
.s-err {
  font-size: 12px;
  color: var(--red-deep);
}
.s-pick {
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--card-2);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px 12px;
}
.seg {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 2px;
}
.seg button {
  font-size: 12px;
  border-radius: 8px;
  padding: 4px 10px;
  color: var(--ink-4);
}
.seg button.on {
  background: var(--card);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.s-link {
  font-size: 12px;
  color: var(--ink-4);
}
.s-empty {
  font-size: 12px;
  color: var(--ink-6);
  padding: 6px 0;
}
.g-row,
.c-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  padding: 5px 4px;
  border-radius: 8px;
}
.g-row {
  cursor: pointer;
}
.g-row.on {
  background: var(--brand-bg-2);
}
.g-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.g-n {
  font-size: 12px;
  color: var(--ink-5);
}
.g-miss {
  font-size: 11px;
  font-weight: 600;
  color: var(--red-deep);
}
.c-id {
  width: 60px;
  font-size: 12px;
  color: var(--ink-3);
}
.c-row select {
  flex: 1;
  min-width: 0;
  height: 30px;
  border: 1px solid var(--line-3);
  border-radius: 8px;
  font-size: 12px;
}
.opts {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: var(--ink-3);
  margin-top: 4px;
}
.opts label {
  display: flex;
  align-items: center;
  gap: 4px;
}
.o-num input {
  width: 48px;
  height: 26px;
  border: 1px solid var(--line-3);
  border-radius: 7px;
  text-align: center;
}
.s-go {
  margin-top: 4px;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  background: var(--brand);
  border-radius: 10px;
  padding: 9px;
}
.mono {
  font-family: var(--mono);
}
</style>
