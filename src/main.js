const { app, BrowserWindow, globalShortcut, ipcMain, safeStorage, screen, shell } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const core = require('./core');
const { createRiotClient, PLATFORM_LABELS } = require('./riot');

const DATA_DIR = () => app.getPath('userData');
const file = (name) => path.join(DATA_DIR(), name);

let win;
let clickThrough = false;
let cdragonRaw = null; // JSON completo en memoria (≈25 MB)

// ---------- Configuración ----------

const DEFAULT_CONFIG = {
  riotId: '',
  platform: 'la1',
  setNumber: null, // null = el set más nuevo disponible
  branch: 'latest', // 'latest' (live) o 'pbe'
  lang: 'es_es',
  opacity: 0.94,
  matchCount: 20,
};

async function readJson(p, fallback) {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
}

async function loadConfig() {
  return { ...DEFAULT_CONFIG, ...(await readJson(file('config.json'), {})) };
}

async function saveConfig(patch) {
  const cfg = { ...(await loadConfig()), ...patch };
  await fs.mkdir(DATA_DIR(), { recursive: true });
  await fs.writeFile(file('config.json'), JSON.stringify(cfg, null, 2));
  return cfg;
}

// La API key se guarda cifrada con el almacén del sistema cuando es posible.
async function getApiKey() {
  try {
    const buf = await fs.readFile(file('apikey.bin'));
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
  } catch {
    return '';
  }
}

async function setApiKey(key) {
  await fs.mkdir(DATA_DIR(), { recursive: true });
  const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(key) : Buffer.from(key, 'utf8');
  await fs.writeFile(file('apikey.bin'), data);
}

// ---------- Datos del set (CommunityDragon) ----------

async function loadCdragon(cfg, force) {
  const base = `https://raw.communitydragon.org/${cfg.branch}`;
  const cachePath = file(`cdragon-${cfg.branch}-${cfg.lang}.json`);
  const metaPath = file(`cdragon-${cfg.branch}-${cfg.lang}.meta.json`);
  let remoteVersion = null;
  try {
    const r = await fetch(`${base}/content-metadata.json`);
    if (r.ok) remoteVersion = (await r.json()).version;
  } catch {
    // Sin conexión: se usa la caché.
  }
  const meta = await readJson(metaPath, {});
  const cacheValid = !force && meta.version && (!remoteVersion || meta.version === remoteVersion);
  if (cacheValid) {
    if (!cdragonRaw || cdragonRaw.__key !== cachePath + meta.version) {
      cdragonRaw = await readJson(cachePath, null);
      if (cdragonRaw) cdragonRaw.__key = cachePath + meta.version;
    }
    if (cdragonRaw) return { raw: cdragonRaw, version: meta.version, fromCache: true };
  }
  const r = await fetch(`${base}/cdragon/tft/${cfg.lang}.json`);
  if (!r.ok) throw new Error(`No se pudieron descargar los datos del set (${r.status}).`);
  const text = await r.text();
  await fs.mkdir(DATA_DIR(), { recursive: true });
  await fs.writeFile(cachePath, text);
  await fs.writeFile(metaPath, JSON.stringify({ version: remoteVersion, fetchedAt: Date.now() }));
  cdragonRaw = JSON.parse(text);
  cdragonRaw.__key = cachePath + remoteVersion;
  return { raw: cdragonRaw, version: remoteVersion, fromCache: false };
}

// ---------- Caché de partidas ----------

const matchCache = {
  async get(id) {
    return readJson(file(path.join('matches', `${id}.json`)), null);
  },
  async set(id, m) {
    await fs.mkdir(file('matches'), { recursive: true });
    await fs.writeFile(file(path.join('matches', `${id}.json`)), JSON.stringify(m));
  },
};

// ---------- Ventana overlay ----------

function createWindow(cfg) {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 430;
  const height = Math.min(820, workArea.height - 40);
  win = new BrowserWindow({
    width,
    height,
    x: workArea.x + workArea.width - width - 20,
    y: workArea.y + 20,
    minWidth: 360,
    minHeight: 400,
    frame: false,
    transparent: true,
    resizable: true,
    skipTaskbar: false,
    alwaysOnTop: true,
    show: false,
    title: 'TFT Overlay',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Nivel "screen-saver" para quedar encima de juegos en modo ventana sin bordes.
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setOpacity(cfg.opacity);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function setClickThrough(on) {
  clickThrough = on;
  win.setIgnoreMouseEvents(on, { forward: true });
  win.webContents.send('overlay:click-through', on);
}

function registerShortcuts() {
  // Mostrar / ocultar el overlay.
  globalShortcut.register('CommandOrControl+Shift+T', () => {
    if (!win) return;
    if (win.isVisible()) win.hide();
    else {
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    }
  });
  // Modo "fantasma": los clics atraviesan el overlay hacia el juego.
  globalShortcut.register('CommandOrControl+Shift+X', () => win && setClickThrough(!clickThrough));
}

// ---------- IPC ----------

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e.message || String(e), status: e.status };
    }
  });
}

handle('config:get', async () => ({ ...(await loadConfig()), hasApiKey: !!(await getApiKey()), platforms: PLATFORM_LABELS }));
handle('config:set', async (patch) => {
  const allowed = ['riotId', 'platform', 'setNumber', 'branch', 'lang', 'opacity', 'matchCount'];
  const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => allowed.includes(k)));
  const cfg = await saveConfig(clean);
  if (win && typeof clean.opacity === 'number') win.setOpacity(Math.min(1, Math.max(0.3, clean.opacity)));
  return cfg;
});
handle('apikey:set', async (key) => {
  await setApiKey(String(key || '').trim());
  return true;
});

handle('set:load', async ({ force } = {}) => {
  const cfg = await loadConfig();
  const { raw, version, fromCache } = await loadCdragon(cfg, force);
  const sets = core.listSets(raw);
  const number = sets.some((s) => s.number === cfg.setNumber) ? cfg.setNumber : sets[0].number;
  return { set: core.normalizeSet(raw, number), sets, version, fromCache, branch: cfg.branch };
});

handle('riot:profile', async () => {
  const cfg = await loadConfig();
  const apiKey = await getApiKey();
  if (!apiKey) throw new Error('Falta la API key de Riot (pestaña Perfil → Configurar).');
  if (!cfg.riotId) throw new Error('Falta tu Riot ID (Nombre#TAG).');
  const riot = createRiotClient({ apiKey, platform: cfg.platform, cache: matchCache });
  const account = await riot.account(cfg.riotId);
  const [league, ids] = await Promise.all([
    riot.league(account.puuid).catch(() => []),
    riot.matchIds(account.puuid, cfg.matchCount),
  ]);
  const matches = await riot.matches(ids);
  return { account, league, matches };
});

handle('window:minimize', () => win.minimize());
handle('window:hide', () => win.hide());
handle('window:click-through', (on) => setClickThrough(!!on));
handle('open:external', (url) => {
  if (/^https:\/\/(developer\.riotgames\.com|raw\.communitydragon\.org)\//.test(url)) shell.openExternal(url);
});

// ---------- Ciclo de vida ----------

app.whenReady().then(async () => {
  const cfg = await loadConfig();
  createWindow(cfg);
  registerShortcuts();
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
