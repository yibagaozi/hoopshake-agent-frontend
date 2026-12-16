// 场边主机本机接口。页面由 edge 托管，用同源相对路径，开发时由 vite 代理转发。

import { ApiError, request } from "./http.js";

const BASE = "/local";

const get = (path) => request(`${BASE}${path}`);
const post = (path, body) => request(`${BASE}${path}`, { method: "POST", body: body ?? {} });
const del = (path) => request(`${BASE}${path}`, { method: "DELETE" });

/* ---------- 状态快照 ---------- */

/** 首屏与轮询都用它：课程 / 会话 / 机位 / 采集 / 磁盘 一次返回 */
export const getState = () => get("/state");

/** 重启采集，不传 camId 则四路全部重启 */
export const restartCapture = (camId) =>
  post(`/capture/restart${camId ? `?camId=${encodeURIComponent(camId)}` : ""}`);

/* ---------- 算法进程（CV） ---------- */

/**
 * 拉起算法。session 就是当前选定课程的 session —— 它决定算法去哪个
 * gallery 认人，传错了识别结果里 student_id / global_id 会全是 null。
 */
export const startCv = (session) =>
  post(`/cv/start?session=${encodeURIComponent(session)}`);

export const stopCv = () => post("/cv/stop");

/** 以当前 session 重启 */
export const restartCv = () => post("/cv/restart");

/**
 * 算法状态 {state, session}。
 * 这是「通道在不在线」的权威来源，比从 /local/state 里猜字段名靠谱。
 */
export const getCvStatus = () => get("/cv/status");

/* ---------- 球场标定 ---------- */

/**
 * 查本课的标定产物。session 就是课程 id，产物按课程隔离在
 * {work-dir}/data/calibration/live_{课程id}/ 下 —— 镜头动过就该重标，
 * 所以上一节课的外参不会带到这一节。
 *
 * 只读文件系统，编排开关关着也能查。
 * ready 是上课闸看的那个字段：**只看产物齐不齐，不看跑没跑过**
 * （进程可能失败、也可能被人中断，退出码 0 但产物不全一样算没标定）。
 */
export const getCalibrationStatus = (session) =>
  get(`/calibration/status?session=${encodeURIComponent(session)}`);

/**
 * 触发标定。立即回 RUNNING，之后轮询 getCalibrationStatus 直到 SUCCEEDED/FAILED。
 *
 * 注意这**不是全自动**：标定含 GUI 标注这一步，要人在算法机前点选控制点。
 * 这里只是替人省掉敲一行命令，界面上必须把「还要去算法机完成标注」说清楚。
 *
 * force=false 且产物已齐时不重复执行，直接回上次结果（免得误触覆盖好产物）；
 * 镜头动过或换场地才用 force=true。
 *
 * 错误码：40918 已有任务在跑、50333 边缘未启用标定、40000 session 非法。
 */
export const runCalibration = (session, force = false) =>
  post("/calibration/run", { session, force });

/* ---------- 选课 ---------- */

/**
 * 选课。
 * 按 edge-frontend-api §1，请求体只有 {lessonId} —— edge 自己去云端拉课程上下文，
 * 浏览器不再透传 title/actionTypes/enabledCheckpoints 那一串
 * （早期版本是前端透传的，传旧上下文反而可能盖掉 edge 刚拉到的那份）。
 */
export const selectLesson = (lessonId) => post("/lesson/select", { lessonId });

/**
 * 下面两个不在 §1 的端点表里，属于早期版本遗留。
 * 课程与会话的当前值都能从 /local/state 拿到，所以调用方一律走 getState，
 * 这两个只在个别场景兜底，失败按「没有」处理，不要让页面报错。
 */
export const getLesson = () => get("/lesson");
export const clearLesson = () => del("/lesson");

/* ---------- 课堂会话 ---------- */

/** 同上，非文档端点；常规读取请用 getState().session */
export const getSession = () => get("/session");

/** 开始上课，已选课时可不传 lessonId */
export const startSession = (lessonId) =>
  post("/session/start", lessonId ? { lessonId } : {});

export const pauseSession = () => post("/session/pause");
export const resumeSession = () => post("/session/resume");
export const stopSession = () => post("/session/stop");

/** 各路录制进程存活情况 */
export const getSessionHealth = () => get("/session/health");

/** 手动对该会话跑算法批处理并出云。异步，立即返回 accepted；未配 batch → 50331 */
export const processSession = (sessionId) => post(`/session/${sessionId}/process`);

/** 手动把已跑好的 cloud/ingest.json 直接出云，不跑批处理；交接文件不存在 → 40915 */
export const publishSession = (sessionId) => post(`/session/${sessionId}/publish`);

/* ---------- 存储（增量包 A） ---------- */

/**
 * 存储状态。带 retentionDays 时是「按这个天数清理会怎样」的预览，policy.preview 为 true，
 * 不真删。
 */
export const getStorage = (retentionDays) =>
  get(`/storage${retentionDays ? `?retentionDays=${encodeURIComponent(retentionDays)}` : ""}`);

/** 立即清理。返回删除的录制数、文件数、字节数与清理后剩余空间 */
export const cleanupStorage = (retentionDays) =>
  post(`/storage/cleanup${retentionDays ? `?retentionDays=${encodeURIComponent(retentionDays)}` : ""}`);

/** 设置/取消某段录制的「保留」。保留的不会被清理 */
export const keepSession = (sessionId, keep) =>
  request(`${BASE}/storage/sessions/${encodeURIComponent(sessionId)}/keep?keep=${keep ? "true" : "false"}`, {
    method: "PUT",
  });

/* ---------- 视频来源（增量包 H）：用本地视频代替摄像头 ---------- */

/** {mode: DEVICE | FILE, available, ...}。available=false 或 50334 时整块不显示 */
export const getCaptureSource = () => get("/capture/source");

/** 分组 [{name, files, complete}]，不完整的分组缺某些机位 */
export const getCaptureVideos = () => get("/capture/videos");

/**
 * 改用本地视频。body 二选一：{group} 或逐机位 {files}；
 * 可选 startSeconds、transcode、loop。录制或暂停中返回 40910。
 */
export const useCaptureVideos = (body) =>
  request(`${BASE}/capture/source`, { method: "PUT", body });

/** 切回摄像头 */
export const useCaptureDevice = () => del("/capture/source");

/* ---------- 待上传队列（增量包 D） ---------- */

/** {enabled, pending, delivered, dead, dropped, consecutiveFailures, nextAttemptAt, lastError} */
export const getOutbox = () => get("/outbox");

/* ---------- 名单 ---------- */

/** 本地缓存名单，断网可用。非文档端点，取不到时名单面板留空即可 */
export const getRoster = () => get("/roster");

/** 触发重拉，现场注册完成后调用 */
export const syncRoster = (lessonId) => post("/roster/sync", { lessonId });

/** 按 10 位学号精确匹配 */
export const matchStudent = (studentNo) => post("/roster/match", { studentNo });

/* ---------- 现场注册 ---------- */

/**
 * 开始采集（edge 托管）。
 *
 * 注意这是**整班一次**的采集，不是按学号一个个建档 —— 拉起算法采集进程，
 * 跑完后用 identities 看脸绑学号。session 约定就是当前课程 id。
 *
 * @param {string} session      必填，= lessonId，只允许字母数字和 _ -，≤64
 * @param {object} [opts]       enrollCamera / seconds / sampleHz / expectedPersons，
 *                              留空则用 edge 配置默认值
 */
export const startEnroll = (session, opts = {}) =>
  post("/enroll/start", {
    session,
    ...(opts.enrollCamera ? { enrollCamera: opts.enrollCamera } : {}),
    ...(opts.seconds ? { seconds: opts.seconds } : {}),
    ...(opts.sampleHz ? { sampleHz: opts.sampleHz } : {}),
    ...(opts.expectedPersons ? { expectedPersons: opts.expectedPersons } : {}),
    // 用导入目录里已有的视频注册（增量包 A），取值为 getEnrollVideos 返回的 video
    ...(opts.video ? { video: opts.video } : {}),
  });

/** 导入目录里可用的视频：[{ video, sizeBytes, modifiedAt }] */
export const getEnrollVideos = () => get("/enroll/videos");

/**
 * 上传一段视频并立即开始注册（multipart，单个文件最大 4GB）。
 *
 * 用 XHR 而不是 fetch：fetch 拿不到上传进度，几个 G 的文件没有进度条
 * 老师会以为卡死了。返回值与 startEnroll 一样是注册运行状态，之后照样轮询 status。
 *
 * @param {File} file
 * @param {string} session  = lessonId
 * @param {{seconds?: number, sampleHz?: number, expectedPersons?: number}} [opts]
 * @param {(loaded: number, total: number) => void} [onProgress]
 * @returns {{ promise: Promise<any>, abort: () => void }}
 */
export function importEnrollVideo(file, session, opts = {}, onProgress) {
  const xhr = new XMLHttpRequest();
  const promise = new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("session", session);
    if (opts.seconds) fd.append("seconds", String(opts.seconds));
    if (opts.sampleHz) fd.append("sampleHz", String(opts.sampleHz));
    if (opts.expectedPersons) fd.append("expectedPersons", String(opts.expectedPersons));
    xhr.open("POST", `${BASE}/enroll/import`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded, e.total);
    };
    xhr.onerror = () => reject(new ApiError(0, "上传中断，请检查网络后重试"));
    xhr.onabort = () => reject(new ApiError(0, "已取消上传"));
    xhr.onload = () => {
      let env = null;
      try {
        env = JSON.parse(xhr.responseText);
      } catch {
        // 413 之类可能没有信封
      }
      if (env && env.code === 0) return resolve(env.data);
      if (env) return reject(new ApiError(env.code, env.message, env.data));
      reject(new ApiError(xhr.status, xhr.status === 413 ? "文件太大，单个视频最大 4GB" : `HTTP ${xhr.status}`));
    };
    xhr.send(fd);
  });
  return { promise, abort: () => xhr.abort() };
}

/**
 * 采集状态轮询。state ∈ RUNNING / SUCCEEDED / FAILED / NONE。
 * 采集进度**不走 WS**，只能轮询这里，建议 2~3 秒一次。
 */
export const getEnrollStatus = (session) =>
  get(`/enroll/status?session=${encodeURIComponent(session)}`);

/* ---------- 看脸绑学号 ---------- */

/**
 * 拉注册结果。session **必填**，就是 start 时传的那个课程 id ——
 * 不传拿不到数据（404 NOT_FOUND）。
 *
 * 每个 person：{ localId, globalId, hasThumbnail, bound, boundStudentNo, boundDisplayName }。
 * 已绑/未绑直接看 bound，不用再拿 /enroll/bindings 交叉查。
 */
export const getEnrollIdentities = (session) =>
  get(`/enroll/identities?session=${encodeURIComponent(session)}`);

/** 人脸缩略图 URL（image/jpeg）。直接塞进 <img src>，不走 JSON 信封 */
export const enrollThumbnailUrl = (session, localId) =>
  `${BASE}/enroll/thumbnail?session=${encodeURIComponent(session || "")}&id=${encodeURIComponent(localId)}`;

/**
 * 批量绑定。session 必填且要与拉 identities 用的是同一个（= 课程 id），
 * 不带会 400 PARAM_INVALID。
 *
 * edge 用名单 find(studentNo) 回填 studentId 并缓存 global_id→学号。
 * 回包每条带 matchedInRoster：false 表示学号不在本课名单，仍然绑上，
 * 云端入库时会再按学号解析。
 */
export const bindEnroll = (session, bindings) => post("/enroll/bind", { session, bindings });

/**
 * 当前已持久化的跨课次人脸绑定，globalId → {studentNo,studentId,displayName} 的 map。
 * 排查用；本课某张脸绑没绑看 identities 的 bound 字段即可，不必调这个。
 */
export const getEnrollBindings = () => get("/enroll/bindings");

/* ---------- 录制 ---------- */

export const startRecord = () => post("/record/start");
export const stopRecord = () => post("/record/stop");
export const getRecordStatus = () => get("/record/status");

/** 今日录制记录，dir 缺省取 edge 配置的 data-root */
export const getTodayRecordings = (dir) =>
  get(`/record/today${dir ? `?dir=${encodeURIComponent(dir)}` : ""}`);
