const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('api', {
  getState: () => invoke('state:get'),
  getInfo: () => invoke('app:info'),
  openClock: todoId => invoke('clock:open', todoId),
  exportWallpaper: payload => invoke('wallpaper:export', payload),
  saveWallpaper: dataUrl => invoke('wallpaper:save', dataUrl),

  addTodo: (p) => invoke('todo:add', p),
  updateTodo: (id, patch) => invoke('todo:update', { id, patch }),
  repeatTodo: (id, rule) => invoke('todo:repeat', { id, rule }),
  deleteTodo: (id) => invoke('todo:delete', id),
  undoTodo: () => invoke('todo:undo'),
  redoTodo: () => invoke('todo:redo'),

  addProject: (p) => invoke('project:add', p),
  updateProject: (id, patch) => invoke('project:update', { id, patch }),
  deleteProject: (id) => invoke('project:delete', id),

  addTeam: (p) => invoke('team:add', p),
  updateTeam: (id, patch) => invoke('team:update', { id, patch }),
  deleteTeam: (id) => invoke('team:delete', id),

  updateSettings: (patch) => invoke('settings:update', patch),
  ackMissed: () => invoke('notif:ack'),
  syncNow: () => invoke('sync:now'),
  pairDevice: () => invoke('sync:pair'),
  integrations: (payload) => invoke('integrations:request', payload),
  // 노션 · 구글 캘린더: state | start | pages | subscribe | unsubscribe | disconnect | sync → { ok, ... }
  tools: (action, payload) => invoke('tools:request', { action, payload }),
  openExternal: (url) => invoke('shell:open', url),
  // 회의록 (로컬 저장소): { team, memo, names } → { ok, path, folder }; showInFolder(path) opens the folder with the file picked.
  saveMemoFile: (p) => invoke('memo:save', p),
  showInFolder: (p) => invoke('memo:show', p),

  signIn: (email, password) => invoke('auth:signin', { email, password }),
  signUp: (email, password) => invoke('auth:signup', { email, password }),
  signOut: () => invoke('auth:signout'),
  recoverPassword: (email) => invoke('auth:recover', email),


  onDbChanged: (cb) => ipcRenderer.on('db-changed', (_, db) => cb(db)),
  // 팀버전 (Work): the team state the main process looks at every 10 s, and asking for a fresh look now.
  onWorkState: (cb) => ipcRenderer.on('work-state', (_, s) => cb(s)),
  workRefresh: () => invoke('work:refresh'),
  // 다이브 화면 공유: what can be shared (screens, windows — with a small picture), and the one picked.
  screenSources: () => invoke('screen:sources'),
  screenPick: (id) => invoke('screen:pick', id),
  onOpenView: (cb) => ipcRenderer.on('open-view', (_, view) => cb(view)),
});
