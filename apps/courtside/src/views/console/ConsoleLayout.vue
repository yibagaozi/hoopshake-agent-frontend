<script setup>
// 操作台外壳：常驻状态条 + 内容区 + 底部导航。edge 连接在这里建立，四个子页共用。
import { computed, onMounted, onUnmounted } from "vue";
import StatusBar from "@/components/StatusBar.vue";
import DockNav from "@/components/DockNav.vue";
import { useEdgeStore } from "@/stores/edge.js";
import { useScreenStore } from "@/stores/screen.js";

const edge = useEdgeStore();

const outboxNote = computed(() => {
  const o = edge.outbox;
  if (!o || o.enabled === false) return null;
  const pending = Number(o.pending) || 0;
  const dead = Number(o.dead) || 0;
  if (dead > 0) {
    return { tone: "bad", text: `有 ${dead} 条课堂数据被云端拒收，需要运维排查。`, err: o.lastError || "" };
  }
  if (pending > 0 && Number(o.consecutiveFailures) > 0) {
    return {
      tone: "warn",
      text: `云端暂不可达，${pending} 条数据已保存在本机，恢复后自动上传。`,
      err: o.lastError || "",
    };
  }
  return null;
});
const screen = useScreenStore();

onMounted(() => {
  edge.connect("console");
  edge.refreshRoster();
  screen.listenAsConsole();
});

onUnmounted(() => edge.disconnect());
</script>

<template>
  <div class="shell">
    <StatusBar />

    <div v-if="edge.lastError" class="banner">
      {{ edge.lastError }}
    </div>

    <!-- 本地视频模拟：画面不是摄像头，必须醒目 -->
    <div v-if="edge.simulation" class="banner sim">
      当前播放本地视频，不是摄像头画面
      <span v-for="f in edge.simulation.files" :key="f.camId + f.name" class="b-err">
        {{ f.camId ? f.camId + " " : "" }}{{ f.name }}
      </span>
    </div>

    <!-- 待上传（增量包 D）：云端连不上时数据先存本机，要让老师知道没丢 -->
    <div v-if="outboxNote" class="banner" :class="outboxNote.tone">
      {{ outboxNote.text }}
      <span v-if="outboxNote.err" class="b-err">{{ outboxNote.err }}</span>
    </div>

    <main class="body">
      <RouterView />
    </main>

    <DockNav />
  </div>
</template>

<style scoped>
.shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--page);
  position: relative;
  overflow: hidden;
}

.banner {
  flex: none;
  background: var(--red-bg-2);
  border-bottom: 1px solid var(--red-line);
  color: var(--red-deep);
  font-size: 13px;
  font-weight: 600;
  padding: 9px 24px;
}

.banner.sim {
  background: #2b2f36;
  border-bottom-color: #2b2f36;
  color: #ffb27a;
}
.banner.warn {
  background: var(--brand-bg-2);
  border-bottom-color: var(--brand-line);
  color: var(--brand-deep);
}
.b-err {
  font-family: var(--mono);
  font-weight: 500;
  font-size: 12px;
  margin-left: 8px;
  opacity: 0.8;
}
.body {
  flex: 1;
  position: relative;
  min-height: 0;
}
</style>
