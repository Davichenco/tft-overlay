const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) {
    const err = new Error(r.error);
    err.status = r.status;
    throw err;
  }
  return r.data;
};

contextBridge.exposeInMainWorld('tft', {
  getConfig: () => call('config:get'),
  setConfig: (patch) => call('config:set', patch),
  setApiKey: (key) => call('apikey:set', key),
  loadSet: (opts) => call('set:load', opts),
  profile: () => call('riot:profile'),
  minimize: () => call('window:minimize'),
  hide: () => call('window:hide'),
  setClickThrough: (on) => call('window:click-through', on),
  openExternal: (url) => call('open:external', url),
  onClickThrough: (cb) => ipcRenderer.on('overlay:click-through', (_e, on) => cb(on)),
});
