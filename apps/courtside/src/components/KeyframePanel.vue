<script setup>
// 出手关键帧（增量包 C）。蓄力 / 出手两张图并排，骨架与检查点标注叠在图上。
// 只用于展示，不产生提示；数值和提示可能差几度（两边取的帧不同），以提示为准。
import { computed, ref, watch } from "vue";
import SkeletonFigure from "./SkeletonFigure.vue";

const props = defineProps({
  /** actionKeyframes 事件的 payload */
  data: { type: Object, default: null },
  tone: { type: String, default: "light" },
  /** 单张图的最大高度（像素），大屏可以给大一点 */
  maxHeight: { type: Number, default: 300 },
});

/** COCO-17 骨架连线：肩、臂、躯干、腿 */
const EDGES = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10],
  [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16],
];
const MIN_SCORE = 0.2;

/** 腕角目前没有意义：17 点骨架没有手部关键点，恒为 180° 左右，压腕标注总是达标 */
const WRIST = new Set([9, 10]);

const STATUS = {
  OK: { text: "达标", cls: "ok" },
  LOW: { text: "偏小", cls: "bad" },
  HIGH: { text: "偏大", cls: "bad" },
  UNKNOWN: { text: "缺测", cls: "na" },
};

/** 图片 404 的帧：退回示意图 */
const broken = ref(new Set());
watch(
  () => props.data?.actionId,
  () => (broken.value = new Set()),
);
function onErr(i) {
  const next = new Set(broken.value);
  next.add(i);
  broken.value = next;
}

const frames = computed(() =>
  (props.data?.keyframes || []).map((k, i) => {
    const pts = Array.isArray(k.keypoints) && k.keypoints.length === 17 ? k.keypoints : null;
    const ok = (p) => p && Number(p[2] ?? 1) >= MIN_SCORE;
    const lines = pts
      ? EDGES.filter(([a, b]) => ok(pts[a]) && ok(pts[b])).map(([a, b]) => ({
          x1: pts[a][0], y1: pts[a][1], x2: pts[b][0], y2: pts[b][1],
        }))
      : [];
    const joints = pts ? pts.map((p, j) => ({ j, x: p[0], y: p[1], on: ok(p) })).filter((p) => p.on && p.j >= 5) : [];
    const marks = (k.highlights || []).map((h) => {
      const p = pts && Number.isInteger(h.jointIndex) ? pts[h.jointIndex] : null;
      const wrist = WRIST.has(h.jointIndex);
      const st = STATUS[h.status] || STATUS.UNKNOWN;
      const range =
        h.min !== null && h.min !== undefined && h.max !== null && h.max !== undefined
          ? `${h.min}–${h.max}`
          : h.min !== null && h.min !== undefined
            ? `≥${h.min}`
            : h.max !== null && h.max !== undefined
              ? `≤${h.max}`
              : "";
      return {
        ...h,
        x: p && ok(p) ? clamp(p[0]) : null,
        y: p && ok(p) ? clamp(p[1]) : null,
        wrist,
        cls: wrist ? "na" : st.cls,
        statusText: wrist ? "参考" : st.text,
        valueText: h.value === null || h.value === undefined ? "—" : `${h.value}${h.unit || ""}`,
        range: range ? `${range}${h.unit || ""}` : "",
      };
    });
    const w = Number(k.width) || 16;
    const h = Number(k.height) || 9;
    return {
      i,
      title: k.label || (k.kind === "load" ? "蓄力" : k.kind === "release" ? "出手" : k.kind === "action" ? "动作" : k.kind),
      url: k.url,
      ratio: `${w} / ${h}`,
      maxWidth: Math.round((props.maxHeight * w) / h),
      lines,
      joints,
      marks,
      noPerson: !pts,
      broken: broken.value.has(i) || !k.url,
    };
  }),
);

function clamp(v) {
  return Math.min(1, Math.max(0, Number(v)));
}

/** 名单里有学号的显示姓名，没绑的 displayName 是当堂编号 */
const who = computed(() => props.data?.displayName || props.data?.studentLocalId || "未识别");
const made = computed(() => (props.data?.made === true ? "命中" : props.data?.made === false ? "未中" : ""));
const anyWrist = computed(() => frames.value.some((f) => f.marks.some((m) => m.wrist)));
</script>

<template>
  <div class="kfp" :class="tone">
    <div class="kf-cap">
      <span class="who">{{ who }}</span>
      <span v-if="data?.actionLabel || data?.actionType" class="act">{{ data.actionLabel || data.actionType }}</span>
      <span v-if="made" class="made" :class="data.made ? 'in' : 'out'">{{ made }}</span>
    </div>

    <div class="kf-row">
      <div v-for="f in frames" :key="f.i" class="kf">
        <div class="kf-t">{{ f.title }}</div>
        <div class="kf-box" :style="{ aspectRatio: f.ratio, maxWidth: f.maxWidth + 'px' }">
          <!-- 图取不到（404、未转存）：退回示意图 -->
          <div v-if="f.broken" class="kf-fallback">
            <SkeletonFigure :width="120" :height="150" :tone="tone" />
          </div>
          <template v-else>
            <img :src="f.url" alt="" class="kf-img" @error="onErr(f.i)" />
            <svg class="kf-svg" viewBox="0 0 1 1" preserveAspectRatio="none">
              <line
                v-for="(l, li) in f.lines"
                :key="li"
                :x1="l.x1" :y1="l.y1" :x2="l.x2" :y2="l.y2"
                class="bone"
                vector-effect="non-scaling-stroke"
              />
            </svg>
            <span
              v-for="p in f.joints"
              :key="'j' + p.j"
              class="joint"
              :style="{ left: p.x * 100 + '%', top: p.y * 100 + '%' }"
            />
            <!-- 检查点标注落在对应关节上 -->
            <span
              v-for="m in f.marks.filter((x) => x.x !== null)"
              :key="'m' + m.checkpointId"
              class="mark"
              :class="[m.cls, { safety: m.safety }]"
              :style="{ left: m.x * 100 + '%', top: m.y * 100 + '%' }"
            >
              <i class="ring" />
              <b>{{ m.valueText }}</b>
            </span>
            <div v-if="f.noPerson" class="kf-note">这一帧没认出投篮人</div>
          </template>
        </div>

        <!-- 标注明细：关节上只放数值，名称和范围列在图下，避免挤在一起 -->
        <div v-if="f.marks.length" class="kf-list">
          <div v-for="m in f.marks" :key="m.checkpointId" class="kl" :class="m.cls">
            <span class="kl-dot" />
            <span class="kl-name">{{ m.label || m.checkpointId }}<em v-if="m.safety">安全</em></span>
            <span class="kl-v mono">{{ m.valueText }}</span>
            <span class="kl-r mono">{{ m.range }}</span>
            <span class="kl-s">{{ m.statusText }}</span>
          </div>
        </div>
      </div>
    </div>

    <div class="kf-foot">
      关键帧仅作展示，数值可能和提示差几度，以提示为准<template v-if="anyWrist">；腕角暂不准确，仅供参考</template>。
    </div>
  </div>
</template>

<style scoped>
.kfp {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.kf-cap {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.who {
  font-weight: 700;
}
.act {
  color: var(--ink-4);
}
.made {
  font-size: 11px;
  font-weight: 700;
  border-radius: 99px;
  padding: 2px 8px;
}
.made.in {
  background: var(--green-bg);
  color: var(--green);
}
.made.out {
  background: var(--fill-2);
  color: var(--ink-4);
}
.kf-row {
  display: flex;
  gap: 10px;
  justify-content: center;
}
.kf {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.kf-t {
  align-self: stretch;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-3);
}
.kf-box {
  position: relative;
  width: 100%;
  border-radius: 12px;
  overflow: hidden;
  background: #111;
}
.kf-img,
.kf-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.kf-img {
  object-fit: fill;
  display: block;
}
.bone {
  stroke: rgba(255, 255, 255, 0.85);
  stroke-width: 2.5;
  stroke-linecap: round;
}
.joint {
  position: absolute;
  width: 6px;
  height: 6px;
  margin: -3px 0 0 -3px;
  border-radius: 50%;
  background: #fff;
}
.mark {
  position: absolute;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  gap: 4px;
  pointer-events: none;
}
.mark .ring {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 3px solid currentColor;
  background: rgba(0, 0, 0, 0.2);
}
.mark b {
  font: 700 11px/1 var(--mono);
  color: #fff;
  background: var(--mc);
  border-radius: 6px;
  padding: 3px 5px;
  transform: translateX(4px);
  white-space: nowrap;
}
.mark.ok {
  --mc: #2fb170;
  color: var(--mc);
}
.mark.bad {
  --mc: #e5484d;
  color: var(--mc);
}
.mark.na {
  --mc: #8a8a8e;
  color: var(--mc);
}
.mark.safety .ring {
  border-style: double;
  border-width: 4px;
}
.kf-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--fill);
}
.kf-note {
  position: absolute;
  left: 8px;
  bottom: 8px;
  font-size: 11px;
  color: #fff;
  background: rgba(0, 0, 0, 0.55);
  border-radius: 6px;
  padding: 3px 7px;
}
.kf-list {
  align-self: stretch;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.kl {
  display: grid;
  grid-template-columns: 8px 1fr auto auto auto;
  gap: 6px;
  align-items: center;
  font-size: 11px;
}
.kl-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
.kl.ok {
  color: var(--green);
}
.kl.bad {
  color: var(--red);
}
.kl.na {
  color: var(--ink-5);
}
.kl-name {
  color: var(--ink-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kl-name em {
  font-style: normal;
  font-size: 10px;
  color: var(--red);
  margin-left: 4px;
}
.kl-v {
  color: var(--ink-2);
  font-weight: 600;
}
.kl-r {
  color: var(--ink-5);
}
.kl-s {
  font-weight: 700;
}
.kf-foot {
  font-size: 10px;
  color: var(--ink-6);
  text-align: center;
}
.dark .kf-t,
.dark .kl-name,
.dark .kl-v,
.dark .who {
  color: var(--dark-ink-2);
}
.dark .act,
.dark .kf-foot,
.dark .kl-r {
  color: var(--dark-ink-4);
}
.dark .kf-fallback {
  background: var(--dark-2);
}
.mono {
  font-family: var(--mono);
}
</style>
