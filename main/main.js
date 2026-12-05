const { app, BrowserWindow, ipcMain, dialog, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { generateProject } = require('../src/generator/codeBuilder');
const { toProjectName, validateDbConfig } = require('../src/generator/validate');

const isDev = process.env.NODE_ENV === 'development' || process.env.ELECTRON_DEV === 'true';

const APP_URL = isDev
  ? 'http://127.0.0.1:3000/'
  : pathToFileURL(path.join(__dirname, '../build/index.html')).href;

const isAppUrl = url => typeof url === 'string' && url.split(/[?#]/)[0] === APP_URL;

// Only folders the user picked in the native dialog may be written to.
const approvedDirs = new Set();

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js')
    },
    titleBarStyle: 'default',
    title: 'API Generator'
  });

  mainWindow.loadURL(APP_URL);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// The window only ever shows the bundled UI: no navigation, popups or webviews.
app.on('web-contents-created', (event, contents) => {
  contents.on('will-navigate', (navigation, url) => {
    if (!isAppUrl(url)) navigation.preventDefault();
  });
  contents.on('will-attach-webview', attach => attach.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(false));
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});

// IPC handlers answer only the application's own page.
function handle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame || !isAppUrl(event.senderFrame.url)) throw new Error('Untrusted sender');
    return handler(...args);
  });
}

// IPC: 選擇輸出目錄
handle('select-output-dir', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    title: '選擇專案輸出資料夾'
  });
  if (result.canceled) return null;
  approvedDirs.add(result.filePaths[0]);
  return result.filePaths[0];
});

// IPC: 選擇 SQLite 資料庫檔案
handle('select-sqlite-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    title: '選擇 SQLite 資料庫檔案',
    filters: [
      { name: 'SQLite Database', extensions: ['db', 'sqlite', 'sqlite3'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  if (result.canceled) return null;
  return result.filePaths[0];
});

// IPC: 連接資料庫並讀取 Schema
handle('db-connect', async (dbConfig) => {
  try {
    const { connectAndGetSchema } = require('../src/generator/dbSchemaReader');
    const schema = await connectAndGetSchema(validateDbConfig(dbConfig));
    return { success: true, schema };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: 產生專案
handle('generate-project', async ({ apis, projectName, language, version, outputDir, dbConfig }) => {
  try {
    if (!approvedDirs.has(outputDir)) throw new Error('請使用「瀏覽」按鈕選擇輸出資料夾');
    const projectPath = path.join(outputDir, toProjectName(projectName));
    if (fs.existsSync(projectPath) && fs.readdirSync(projectPath).length > 0) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        buttons: ['取消', '覆寫'],
        defaultId: 0,
        cancelId: 0,
        message: '目標資料夾已有檔案，同名檔案會被覆寫。',
        detail: projectPath
      });
      if (response !== 1) throw new Error('已取消產生專案');
    }
    await generateProject({ apis, projectName, language, version, outputDir: projectPath, dbConfig });
    return { success: true, projectPath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});
