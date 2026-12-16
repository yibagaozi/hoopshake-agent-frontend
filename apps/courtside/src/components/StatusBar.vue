<script setup>
// 四个操作台页面共用的常驻状态条。
import { computed, watch } from "vue";
import { useRouter } from "vue-router";
import AppLogo from "./AppLogo.vue";
import LessonPicker from "./LessonPicker.vue";
import { useAuthStore } from "@/stores/auth.js";
import { useEdgeStore } from "@/stores/edge.js";
import { clock, initial } from "@/utils/format.js";
import { BUILD_LABEL, BUILD_TITLE } from "@hoopshake/core";

const auth = useAuthStore();
const edge = useEdgeStore();
const router = useRouter();

/** 机位在线数不足时的告警条数 */
const warnCount = computed(() => edge.camerasDegraded.length);

const chips = computed(() => [
  {
    key: "cv",
    label: "CV",
    // 通道在线以 /local/state 为准；在线但没帧单独提示，
    // 真算法当前不发实时事件（edge-frontend-api §5），这时「无帧」是预期的
    tone: !edge.cvAlive ? "warn" : edge.poseAlive ? "ok" : "warn",
    title: !edge.cvAlive
      ? "算法通道离线"
      : edge.poseAlive
        ? "正在接收骨架帧"
        : "通道在线，但未收到骨架帧",
  },
  {
    key: "media",
    label: "录制",
    tone: edge.mediamtxReady && edge.ffmpegReady ? "ok" : "bad",
    title: !edge.mediamtxReady
      ? "流媒体服务未就绪（mediamtx）"
      : !edge.ffmpegReady
        ? "录制组件不可用（ffmpeg）"
        : "录制链路就绪",
  },
  {
    key: "cam",
    label: `机位 ${edge.camerasHealthy}/${edge.camerasTotal}`,
    tone:
      edge.camerasTotal === 0
        ? "off"
        : edge.camerasHealthy === edge.camerasTotal
          ? "ok"
          : edge.camerasHealthy === 0
            ? "bad"
            : "warn",
    title: "在线且有信号的机位数",
  },
  {
    key: "net",
    label: "网络",
    tone: edge.wsStatus === "open" ? "ok" : "bad",
    title: `实时通道 ${edge.wsStatus}`,
  },
  {
    key: "cloud",
    label: "云同步",
    tone: auth.signedIn ? "ok" : "warn",
    title: auth.signedIn ? "已登录云端" : "未登录云端",
  },
]);

/* ---------- 课次（增量包 B）：session 带 occurrenceId / occurrenceDate ---------- */
const occurrence = computed(() => {
  const ses = edge.session;
  if (!ses?.occurrenceId && !ses?.occurrenceDate) return null;
  const d = String(ses.occurrenceDate || "").slice(0, 10);
  const t = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const today = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  // 第几次课：选课列表里那门课的 nextOccurrence 正好是这一次时才知道
  const l = auth.lessons.find((x) => x.lessonId === edge.lesson?.lessonId);
  const seq = l?.nextOccurrence?.occurrenceId === ses.occurrenceId ? l.nextOccurrence.seqNo : null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  const when = m ? `${Number(m[2])}月${Number(m[3])}日` : d === today ? "今天" : "";
  const seg = ses.segmentNo ?? ses.segmentIndex ?? ses.segment ?? ses.recordingNo;
  const parts = [`${when}${seq ? ` 第${seq}次课` : " 课次"}`];
  if (seg) parts.push(`录制第${seg}段`);
  return { text: parts.join(" · "), title: ses.occurrenceId || "" };
});

// 「第几次课」要从课程列表里的 nextOccurrence 拿；列表原来只在打开选课菜单时才拉，
// 刷新页面后顶部就只剩「今天 的课次」。有课次又没列表时后台拉一次。
watch(
  () => [edge.session?.occurrenceId, auth.signedIn],
  ([occId, signedIn]) => {
    if (occId && signedIn && !auth.lessons.length) auth.loadLessons();
  },
  { immediate: true },
);

/* ---------- 待上传（增量包 D） ---------- */
const outbox = computed(() => {
  const o = edge.outbox;
  if (!o || o.enabled === false) return null;
  const pending = Number(o.pending) || 0;
  const dead = Number(o.dead) || 0;
  if (!pending && !dead) return null;
  const failing = pending > 0 && Number(o.consecutiveFailures) > 0;
  return {
    pending,
    dead,
    tone: dead > 0 ? "bad" : failing ? "warn" : "ok",
    label: pending ? `待上传 ${pending}` : `被拒 ${dead}`,
    title: [
      failing ? `云端暂不可达，数据已保存在本机，恢复后自动上传${o.lastError ? `（${o.lastError}）` : ""}` : "",
      !failing && pending ? "正在上传到云端" : "",
      dead ? `有 ${dead} 条数据被云端拒收，需要运维排查` : "",
    ]
      .filter(Boolean)
      .join("；"),
  };
});

function signOut() {
  auth.signOut();
  router.push("/login");
}
</script>

<template>
  <header class="bar">
    <div class="left">
      <AppLogo :size="28" />
      <LessonPicker />
      <span v-if="occurrence" class="occ" :title="occurrence.title">{{ occurrence.text }}</span>
      <div class="timer">
        <span class="lab">上课</span>
        <span class="mono val">{{ clock(edge.elapsedSeconds) }}</span>
      </div>
    </div>

    <div class="right">
      <button v-for="c in chips" :key="c.key" class="chip" :title="c.title">
        <span class="dot" :class="c.tone" />
        <span class="mono">{{ c.label }}</span>
      </button>

      <button v-if="outbox" class="chip" :title="outbox.title">
        <span class="dot" :class="outbox.tone" />
        <span class="mono">{{ outbox.label }}</span>
      </button>

      <button v-if="warnCount" class="warn" @click="router.push('/console/record')">
        <span class="dot warn" />注意 {{ warnCount }}
      </button>

      <!-- 构建版本。线上少了个新功能时，第一件事是看这儿的提交号对不对，
           不用再去宿主机敲 curl -->
      <span class="build mono" :title="BUILD_TITLE">{{ BUILD_LABEL }}</span>

      <button class="avatar" :title="auth.displayName || '未登录'" @click="signOut">
        {{ auth.signedIn ? initial(auth.displayName) : "—" }}
      </button>
    </div>
  </header>
</template>

<style scoped>
.occ {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--brand-deep);
  background: var(--brand-bg);
  border-radius: 99px;
  padding: 4px 10px;
  white-space: nowrap;
}
.build {
  flex: none;
  font-size: 11px;
  color: var(--ink-6);
  letter-spacing: 0.02em;
  cursor: default;
  user-select: all;
}
.bar {
  height: 66px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  background: var(--card);
  border-bottom: 1px solid var(--line-2);
  position: relative;
  z-index: 5;
}

.left {
  display: flex;
  align-items: center;
  gap: 14px;
}

.right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.timer {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.timer .lab {
  font-size: 12px;
  color: var(--ink-6);
}

.timer .val {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.chip {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--fill);
  border: 1px solid var(--line-2);
  border-radius: 9px;
  padding: 7px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
}

.dot.ok {
  background: var(--green);
}
.dot.warn {
  background: var(--brand);
}
.dot.bad {
  background: var(--red);
}
.dot.off {
  background: var(--ink-8);
}

.warn {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 600;
  color: var(--brand-deep);
  background: var(--brand-bg);
  border: 1px solid var(--brand-line);
  border-radius: 9px;
  padding: 7px 12px;
}

.avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--ink);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  flex: none;
}
</style>
