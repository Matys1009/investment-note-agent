export const routes = {
  home: '/',
  notes: '/notes',
  assistant: '/assistant',
  noteSearch: '/notes/search',
  noteCalendar: '/calendar',
  noteMemory: '/notes/memory',
  noteTimeline: '/notes/timeline',
  noteSelect: '/notes/select',
  noteNew: '/notes/new',
  system: '/system',
  systemVersions: '/system/versions',
  systemConfig: '/system/config',
  topicResearch: '/topic-research',
  topicResearchChat: (topicId: string, fullscreen = false) =>
    `/topic-research?topicId=${encodeURIComponent(topicId)}${fullscreen ? '&fullscreen=1' : ''}`,
  emptyTopicNotes: '/notes?view=topics',
  topicNotes: (topicId: string) => `/notes?topicId=${encodeURIComponent(topicId)}`,
  topicNoteSearch: (topicId: string) => `/notes/search?topicId=${encodeURIComponent(topicId)}`,
  topicAssistant: (topicId: string, fullscreen = false) =>
    `/notes?topicId=${encodeURIComponent(topicId)}&assistant=1${fullscreen ? '&fullscreen=1' : ''}`,
  noteDetail: (id: string) => `/notes/${id}`,
  noteEdit: (id: string) => `/notes/${id}/edit`,
} as const;
