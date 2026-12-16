import { http } from '../http.js'
import { sseRequest } from '../sse.js'

/** §5 课程管理 /api/teacher/lessons */
export const lessonApi = {
  create: (payload) => http.post('/api/teacher/lessons', payload),
  list: ({ status, from, to, page = 0, size = 50 } = {}) =>
    http.get('/api/teacher/lessons', { status, from, to, page, size }),
  detail: (lessonId) => http.get(`/api/teacher/lessons/${lessonId}`),
  update: (lessonId, payload) => http.put(`/api/teacher/lessons/${lessonId}`, payload),
  setStatus: (lessonId, status) => http.post(`/api/teacher/lessons/${lessonId}/status`, { status }),
  enrollments: (lessonId) => http.get(`/api/teacher/lessons/${lessonId}/enrollments`),
  enroll: (lessonId, students) => http.post(`/api/teacher/lessons/${lessonId}/enrollments`, { students }),
  unenroll: (lessonId, studentId) => http.delete(`/api/teacher/lessons/${lessonId}/enrollments/${studentId}`),
  previewEnroll: (lessonId, students) =>
    http.post(`/api/teacher/lessons/${lessonId}/enrollments/preview`, { students }),
  live: (lessonId) => http.get(`/api/teacher/lessons/${lessonId}/live`),
  /* ---------- 周期课（增量包 B） ---------- */
  /** 新建周期课时的学期下拉 */
  terms: () => http.get('/api/teacher/terms'),
  /** 课次日历 */
  occurrences: (lessonId) => http.get(`/api/teacher/lessons/${lessonId}/occurrences`),
  /** 补课：{date: yyyy-MM-dd, startTime: HH:mm, note} */
  addOccurrence: (lessonId, payload) =>
    http.post(`/api/teacher/lessons/${lessonId}/occurrences`, payload),
  /** 取消课次，note 最多 128 字 */
  cancelOccurrence: (lessonId, occurrenceId, note) =>
    http.post(`/api/teacher/lessons/${lessonId}/occurrences/${occurrenceId}/cancel`, { note: note || undefined }),
  restoreOccurrence: (lessonId, occurrenceId) =>
    http.post(`/api/teacher/lessons/${lessonId}/occurrences/${occurrenceId}/restore`),
  /** SSE 课堂实况：events = snapshot/feedback/safety_alert/session_status */
  liveStream: (lessonId, { onEvent, signal }) =>
    sseRequest(`/api/teacher/lessons/${lessonId}/live/stream`, { method: 'GET', onEvent, signal }),
}

/** §6 学生管理 /api/teacher/students */
export const teacherStudentApi = {
  create: (payload) => http.post('/api/teacher/students', payload),
  list: ({ keyword, page = 0, size = 20 } = {}) =>
    http.get('/api/teacher/students', { keyword, page, size }),
  detail: (studentId) => http.get(`/api/teacher/students/${studentId}`),
  update: (studentId, payload) => http.put(`/api/teacher/students/${studentId}`, payload),
  stats: (studentId) => http.get(`/api/teacher/students/${studentId}/stats`),
  /**
   * 把学生密码重置回学校统一的初始密码（配置项 hoopshake.student.initial-password，
   * 留空则是学号本身）。**不回明文** —— 所以界面上别做「复制新密码」那种交互，
   * 只能提示教师按学校约定告知。账号保持 ACTIVE，不退回待激活。
   */
  resetPassword: (studentId) => http.post(`/api/teacher/students/${studentId}/password/reset`),
  /** 🚧 50100 */
  reidCorrection: (studentId, payload) =>
    http.post(`/api/teacher/students/${studentId}/reid/corrections`, payload),
}

/** §8 课末汇总 /api/teacher/summary */
export const summaryApi = {
  session: (sessionId) => http.get(`/api/teacher/summary/sessions/${sessionId}`),
  /** 🚧 50100 */
  exportSession: (sessionId) => http.post(`/api/teacher/summary/sessions/${sessionId}/export`),
}

/**
 * 求助处理 /api/teacher/help-requests · TEACHER
 * 列表只返回本教师名下学生的工单；status 可空 = 全部。
 */
export const teacherHelpApi = {
  list: ({ status, page = 0, size = 20 } = {}) =>
    http.get('/api/teacher/help-requests', { status, page, size }),
  /** status 必填（四选一），reply 可空、≤4000 字。只发 reply 会被 400 打回 */
  handle: (requestId, { status, reply } = {}) =>
    http.post(`/api/teacher/help-requests/${requestId}/handle`, {
      status,
      ...(reply ? { reply } : {}),
    }),
}

/** §7 备课工作台 /api/teacher/plan（🚧 全部 50100，前端灰置） */
export const planApi = {
  createTask: (payload) => http.post('/api/teacher/plan/tasks', payload),
  listTasks: () => http.get('/api/teacher/plan/tasks'),
}

/**
 * §3.1 教师教学助手 /api/teacher/chat
 * 路径与事件同学生端对称，agentType=teaching_agent，唯一差别是**没有 interrupt**
 * （cloud-frontend-api §3.1）。
 */
export const teacherChatApi = {
  createSession: (payload = {}) => http.post('/api/teacher/chat/sessions', payload),
  listSessions: (page = 0, size = 50) => http.get('/api/teacher/chat/sessions', { page, size }),
  listMessages: (sessionId, page = 0, size = 100) =>
    http.get(`/api/teacher/chat/sessions/${sessionId}/messages`, { page, size }),
  /** SSE 提问：events = meta/delta/tool/rag/assist/done/error */
  ask: (sessionId, { content, lessonId }, { onEvent, signal }) =>
    sseRequest(`/api/teacher/chat/sessions/${sessionId}/ask`, {
      method: 'POST',
      body: { content, ...(lessonId ? { lessonId } : {}) },
      onEvent,
      signal,
    }),
  rename: (sessionId, title) => http.patch(`/api/teacher/chat/sessions/${sessionId}`, { title }),
  removeSession: (sessionId) => http.delete(`/api/teacher/chat/sessions/${sessionId}`),
}

/**
 * 词表 /api/meta —— 全系统唯一权威来源，任意已登录用户可读。
 * 一般不直接调它：用 vocabulary.js 里的 loadVocabulary()，那边带 version 缓存与兜底。
 */
export const metaApi = {
  vocabulary: () => http.get('/api/meta/vocabulary'),
}
