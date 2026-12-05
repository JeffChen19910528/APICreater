/**
 * 安全性回歸測試 — 對應滲透測試發現的問題
 */
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const { generateProject, generatePreview } = require('../src/generator/codeBuilder');
const { crudTemplates } = require('../src/utils/apiTemplates');
const { highlight } = require('../src/utils/highlight');

const COLUMNS = [
  { name: 'id', type: 'int', primaryKey: true },
  { name: 'class', type: 'string', primaryKey: false }
];
const LANGUAGES = [['nodejs', 'express4'], ['python', 'pydantic2'], ['java', 'springboot3'], ['csharp', 'net8']];
const DATABASES = ['mysql', 'postgresql', 'sqlite', 'mssql', 'oracle'];

const api = extra => ({ id: 1, method: 'GET', path: '/users', description: '', requestSchema: {}, responseSchema: { id: 'int' }, ...extra });
const gen = (apis, extra = {}) => generatePreview({ apis, projectName: 'p', language: 'nodejs', version: 'express4', ...extra });
const all = files => Object.values(files).join('\n');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'api-generator-sec-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

describe('惡意輸入應被拒絕', () => {
  const cases = {
    '路徑穿越': [api({ path: '/../../x' })],
    '反斜線路徑穿越': [api({ path: '/..\\..\\x' })],
    '路徑中的程式碼注入': [api({ path: "/users/a',require('child_process'),'" })],
    '資料表名稱注入': [api({ tableName: "users`');process.exit(1);//", tableColumns: COLUMNS })],
    '欄位名稱注入': [api({ tableName: 'users', tableColumns: [{ name: 'a}=1;x(', type: 'string' }] })],
    'Schema 欄位注入': [api({ responseSchema: { 'a: 1, b': 'string' } })],
    '不支援的 Method': [api({ method: 'GET(){};//' })],
    '重複的 API': [api({}), api({ id: 2 })]
  };
  for (const [name, apis] of Object.entries(cases)) {
    it(name, async () => {
      for (const [language, version] of LANGUAGES) {
        await assert.rejects(gen(apis, { language, version, dbConfig: { type: 'mysql' } }), { name: 'ValidationError' });
      }
    });
  }

  it('資料庫設定注入', async () => {
    for (const bad of [
      { host: "x'||process.exit()||'" },
      { database: 'db;allowLoadLocalInfile=true' },
      { username: 'a"b' },
      { password: 'x\nNODE_OPTIONS=--require=e.js' },
      { port: '1; DROP' },
      { type: 'sqlite', filePath: 'a"); x("' }
    ]) {
      await assert.rejects(gen([api({})], { dbConfig: { type: 'mysql', ...bad } }), { name: 'ValidationError' });
    }
  });

  it('不應寫出輸出資料夾以外的檔案', async () => {
    const outputDir = path.join(TMP, 'a', 'out');
    await assert.rejects(generateProject({ apis: [api({ path: '/../../escape' })], projectName: 'p', language: 'nodejs', outputDir }));
    assert.ok(!fs.existsSync(path.join(TMP, 'a')));
  });

  it('專案名稱與描述不能跳出字串或註解', async () => {
    const files = await gen([api({ description: 'a\nprocess.exit()\u2028y()' })], { projectName: "x'+process.exit()+'" });
    assert.ok(!all(files).includes('\nprocess.exit()'));
    assert.ok(!files['app.js'].includes("'+process"));
    const java = await gen([api({ description: '\\u000a evil();' })], { language: 'java', version: 'springboot3' });
    assert.ok(!all(java).includes('\\u000a'));
  });
});

describe('產出專案的安全預設', () => {
  const dbApis = crudTemplates('users', COLUMNS);

  for (const [language, version] of LANGUAGES) {
    it(`${language}: 有存取控制、分頁上限，且不洩漏密碼到可提交的檔案`, async () => {
      for (const type of DATABASES) {
        const files = await gen(dbApis, { language, version, dbConfig: { type, password: 'S3cretPw' } });
        const text = all(files);
        assert.match(text, /API_KEY/, `${type} 應有 API Key 控管`);
        assert.match(text, /1000/, `${type} 應限制分頁大小`);
        for (const [name, content] of Object.entries(files)) {
          if (name !== '.env') assert.ok(!content.includes('S3cretPw'), `${type}: ${name} 含有密碼`);
        }
        assert.match(files['.gitignore'], /\.env/);
      }
    });
  }

  it('Node.js: 保留字欄位仍產生合法 JavaScript', async () => {
    for (const type of DATABASES) {
      const files = await gen(dbApis, { dbConfig: { type } });
      for (const [name, content] of Object.entries(files)) {
        if (name.endsWith('.js')) assert.doesNotThrow(() => new vm.Script(content), `${type} ${name}`);
      }
    }
  });

  it('Node.js: 資料庫錯誤細節不回傳給用戶端', async () => {
    const files = await gen(dbApis, { dbConfig: { type: 'mysql' } });
    const controller = files['controllers/usersController.js'];
    assert.ok(controller.includes("error: 'Internal Server Error'"));
    assert.ok(!/status\(500\)[^\n]*err\./.test(controller));
  });

  it('Python: CORS 預設不開放任意來源', async () => {
    const files = await gen([api({})], { language: 'python', version: 'pydantic2' });
    assert.ok(!files['main.py'].includes('allow_origins=["*"]'));
  });
});

describe('資料表匯入範本', () => {
  it('同一毫秒匯入多張表時 id 不重複', () => {
    const apis = Array.from({ length: 50 }, (_, i) => crudTemplates('t' + i, COLUMNS)).flat();
    assert.equal(new Set(apis.map(a => a.id)).size, apis.length);
  });

  it('複合主鍵使用多個路徑參數；無主鍵只產生清單與新增', async () => {
    const composite = crudTemplates('link', [{ name: 'a', type: 'int', primaryKey: true }, { name: 'b', type: 'int', primaryKey: true }]);
    assert.ok(composite.some(a => a.path === '/link/:a/:b'));
    const files = await gen(composite, { dbConfig: { type: 'mysql' } });
    assert.ok(files['controllers/linkController.js'].includes('WHERE `a` = ? AND `b` = ?'));
    assert.deepEqual(crudTemplates('logs', [{ name: 'msg', type: 'string' }]).map(a => a.method), ['GET', 'POST']);
  });
});

describe('語法高亮', () => {
  it('不產生來源以外的 HTML 標籤', () => {
    const html = highlight('const a = "<img src=x onerror=alert(1)>"; // <script>', 'nodejs', 'a.js');
    assert.ok(!/<(?!\/?span)/.test(html));
  });

  it('大量未閉合引號仍為線性時間', () => {
    const started = Date.now();
    highlight('"\\'.repeat(200000), 'nodejs', 'a.js');
    assert.ok(Date.now() - started < 2000);
  });
});
