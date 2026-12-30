const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  appInfo: () => ipcRenderer.invoke('app:info'),
  accountsList: () => ipcRenderer.invoke('accounts:list'),
  accountsAdd: (data) => ipcRenderer.invoke('accounts:add', data),
  accountsUpdate: (id, niche) => ipcRenderer.invoke('accounts:update', { id, niche }),
  accountsRemove: (id) => ipcRenderer.invoke('accounts:remove', { id }),
  accountsOpen: (id, target) => ipcRenderer.invoke('accounts:open', { id, target }),
  accountsInspect: (id) => ipcRenderer.invoke('accounts:inspect', { id }),
  accountsClose: (id) => ipcRenderer.invoke('accounts:close', { id }),
  chooseVideo: () => ipcRenderer.invoke('dialog:video'),
  publishRun: (accountIds, payload) => ipcRenderer.invoke('publish:run', { accountIds, payload }),
  jobsList: () => ipcRenderer.invoke('jobs:list'),
  metricsRefresh: (accountIds) => ipcRenderer.invoke('metrics:refresh', { accountIds }),
  metricsSet: (accountId, values) => ipcRenderer.invoke('metrics:set', { accountId, values }),
  metricsList: () => ipcRenderer.invoke('metrics:list'),
  creativeSources: () => ipcRenderer.invoke('creative:sources'),
  creativeFetch: (force) => ipcRenderer.invoke('creative:fetch', { force }),
  creativeIdea: (item, accountId) => ipcRenderer.invoke('creative:idea', { item, accountId }),
  openDataDir: () => ipcRenderer.invoke('logs:open'),
  setChromePath: (chromePath) => ipcRenderer.invoke('settings:set', { chromePath }),
  on: (channel, cb) => ipcRenderer.on(channel, (_, payload) => cb(payload)),
});
