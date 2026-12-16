import { http } from '../http.js'

/** §13 知识库管理 /api/admin/knowledge · ADMIN */
export const knowledgeApi = {
  create: (payload) => http.post('/api/admin/knowledge/documents', payload),
  list: (page = 0, size = 20) => http.get('/api/admin/knowledge/documents', { page, size }),
  detail: (docId) => http.get(`/api/admin/knowledge/documents/${docId}`),
  remove: (docId) => http.delete(`/api/admin/knowledge/documents/${docId}`),
  reindex: (docId) => http.post(`/api/admin/knowledge/documents/${docId}/reindex`),
  search: (query, topK = 5) => http.post('/api/admin/knowledge/search', { query, topK }),
}

/** 学期 /api/admin/terms · ADMIN。周期课依赖学期 */
export const termAdminApi = {
  list: () => http.get('/api/admin/terms'),
  /** {name, startDate, endDate}，日期 yyyy-MM-dd */
  create: (payload) => http.post('/api/admin/terms', payload),
  update: (termId, payload) => http.put(`/api/admin/terms/${termId}`, payload),
  /** 被课程引用的学期会被拒绝 */
  remove: (termId) => http.delete(`/api/admin/terms/${termId}`),
}

/**
 * 节假日 /api/admin/holidays · ADMIN
 *
 * 没有单条新增/修改接口：单条也走 import，只提交一条 items、不带 replaceYear。
 * 带 replaceYear 时该年本次没提供的日期会被删 —— 页面必须明确提示。
 */
export const holidayAdminApi = {
  list: (year) => http.get('/api/admin/holidays', { year }),
  /** {items:[{day, kind, name, followsWeekday}], source, replaceYear} → {changedDays, lessonsResynced} */
  import: (payload) => http.post('/api/admin/holidays/import', payload),
  remove: (day) => http.delete(`/api/admin/holidays/${day}`),
}
