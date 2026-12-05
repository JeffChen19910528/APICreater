// ─── Input validation / normalisation ────────────────────────────────────────
// Everything that ends up inside generated source code passes through here.
// The inputs are untrusted: API definitions typed in the UI, and table/column
// names read from whatever database the user connected to. Names are checked
// against allow-lists (not escaped after the fact) so a value can never break
// out of a string literal, a comment, an SQL identifier or the output folder.
// Dependency-free so it can be bundled for the in-app preview.

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const FIELD_TYPES  = new Set(['string', 'int', 'number', 'boolean', 'array', 'object']);
const DB_TYPES     = new Set(['mysql', 'postgresql', 'sqlite', 'mssql', 'oracle']);

const IDENTIFIER   = /^[\p{L}_][\p{L}\p{N}_]{0,127}$/u;
const RESOURCE     = /^[\p{L}_][\p{L}\p{N}_-]{0,127}$/u;
const SEGMENT      = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,127}$/u;
const PARAM        = /^:[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// Control characters plus the Unicode line separators that end a `//` comment.
const CONTROL      = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const CONTROL_ALL  = new RegExp(CONTROL.source, 'g');
const HOST         = /^[A-Za-z0-9._:\[\]\\-]{1,255}$/;
const DB_NAME      = /^[\p{L}\p{N}_. -]{1,128}$/u;
const USERNAME     = /^[\p{L}\p{N}_.@#\\ -]{1,128}$/u;

// Words that cannot be used as a path parameter name in at least one target
// language, plus the names generated handlers already use.
const RESERVED_PARAMS = new Set((
  'abstract and as assert async await base bool boolean break byte case catch char class const continue ' +
  'decimal def default del delete do double elif else enum event except export extends false final finally ' +
  'float for from function global goto if implements import in instanceof int interface internal is lambda ' +
  'let lock long namespace new nonlocal not null object operator or out override package params pass private ' +
  'protected public raise readonly ref return sbyte sealed short sizeof static string struct super switch ' +
  'synchronized this throw throws transient true try typeof uint ulong unchecked unsafe ushort using var ' +
  'virtual void volatile while with yield None True False body payload'
).split(' '));

const isValidParam = name => PARAM.test(':' + name) && !RESERVED_PARAMS.has(name);

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

function fail(what, value) {
  const shown = JSON.stringify(String(value)).slice(0, 80);
  throw new ValidationError(`${what}：${shown}`);
}

// The project name becomes a folder, package and namespace name, so it is
// reduced to a safe form ("My Cool Project!" -> "My-Cool-Project").
function toProjectName(name) {
  const safe = String(name || '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[^A-Za-z]+/, '')
    .slice(0, 64)
    .replace(/[-_]+$/, '');
  return safe || 'api-project';
}

function assertIdentifier(name, what) {
  if (typeof name !== 'string' || !IDENTIFIER.test(name) || name === '__proto__') {
    fail(`${what}含有不支援的字元（只允許文字、數字與底線）`, name);
  }
  return name;
}

// Descriptions are only ever emitted into comments and markdown. Newlines would
// end the comment; backslashes matter because Java expands \uXXXX in comments.
function cleanText(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(CONTROL_ALL, ' ').replace(/\\/g, '/').slice(0, 500);
}

function normalizePath(path) {
  if (typeof path !== 'string' || path.length > 1024) fail('API 路徑格式錯誤', path);
  const segments = path.split('/').filter(Boolean);
  const params = new Set();
  segments.forEach((segment, index) => {
    if (index === 0) {
      if (!RESOURCE.test(segment)) fail('路徑第一段（資源名稱）只能使用文字、數字、- 與 _', path);
    } else if (segment.startsWith(':')) {
      const name = segment.slice(1);
      if (!PARAM.test(segment) || RESERVED_PARAMS.has(name)) fail('路徑參數名稱不合法或為保留字', path);
      if (params.has(name)) fail('路徑參數名稱重複', path);
      params.add(name);
    } else if (!SEGMENT.test(segment)) {
      fail('API 路徑含有不支援的字元', path);
    }
  });
  return '/' + segments.join('/');
}

function normalizeSchema(schema, depth = 0) {
  if (schema === undefined || schema === null) return {};
  if (typeof schema !== 'object' || Array.isArray(schema)) fail('Schema 必須是物件', schema);
  if (depth > 10) fail('Schema 巢狀層數過深', depth);
  return Object.fromEntries(Object.entries(schema).map(([key, value]) => {
    assertIdentifier(key, '欄位名稱');
    if (typeof value === 'object' && value !== null) return [key, normalizeSchema(value, depth + 1)];
    if (!FIELD_TYPES.has(value)) fail(`欄位 ${key} 的型別不支援`, value);
    return [key, value];
  }));
}

function normalizeColumns(columns) {
  if (columns === undefined || columns === null) return [];
  if (!Array.isArray(columns)) fail('資料表欄位格式錯誤', columns);
  const seen = new Set();
  return columns.map(column => {
    const name = assertIdentifier(column && column.name, '資料表欄位名稱');
    if (seen.has(name)) fail('資料表欄位名稱重複', name);
    seen.add(name);
    return {
      ...column,
      name,
      type: FIELD_TYPES.has(column.type) ? column.type : 'string',
      primaryKey: !!column.primaryKey
    };
  });
}

function normalizeApi(api) {
  const method = String(api && api.method).toUpperCase();
  if (!HTTP_METHODS.has(method)) fail('不支援的 HTTP Method', api && api.method);
  const normalized = {
    ...api,
    method,
    path: normalizePath(api.path),
    description: cleanText(api.description),
    requestSchema: normalizeSchema(api.requestSchema),
    responseSchema: normalizeSchema(api.responseSchema)
  };
  if (api.tableName) {
    normalized.tableName = assertIdentifier(api.tableName, '資料表名稱');
    normalized.tableColumns = normalizeColumns(api.tableColumns);
  }
  return normalized;
}

// O(total size of the definitions): one pass, hash lookups for duplicates.
function normalizeApis(apis) {
  if (!Array.isArray(apis)) fail('API 清單格式錯誤', apis);
  const routes = new Set();
  const resources = new Map();
  return apis.map(api => {
    const normalized = normalizeApi(api);
    const signature = `${normalized.method} ${normalized.path.replace(/:\w+/g, ':')}`;
    if (routes.has(signature)) fail('API 重複定義（相同的 Method 與路徑）', `${normalized.method} ${normalized.path}`);
    routes.add(signature);

    // Different resources must not collapse onto the same file / class name.
    const resource = normalized.path.split('/')[1] || 'index';
    const key = resource.toLowerCase().replace(/[-_]/g, '');
    if (resources.has(key) && resources.get(key) !== resource) {
      fail(`資源名稱 ${resources.get(key)} 與下列名稱產生的檔名相同`, resource);
    }
    resources.set(key, resource);
    return normalized;
  });
}

function optional(value, pattern, what) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !pattern.test(value)) fail(`資料庫設定「${what}」含有不支援的字元`, value);
  return value;
}

function validateDbConfig(config) {
  if (!config) return null;
  if (!DB_TYPES.has(config.type)) fail('不支援的資料庫類型', config.type);

  let port;
  if (config.port !== undefined && config.port !== null && config.port !== '') {
    port = Number(config.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('資料庫 Port 必須介於 1–65535', config.port);
  }

  const password = config.password ? String(config.password) : '';
  if (CONTROL.test(password)) throw new ValidationError('資料庫密碼不可包含換行或控制字元');

  const filePath = config.filePath ? String(config.filePath) : undefined;
  if (filePath && (CONTROL.test(filePath) || /["'`;?#${}]/.test(filePath))) {
    fail('SQLite 檔案路徑含有不支援的字元', filePath);
  }

  return {
    type: config.type,
    port,
    password,
    filePath,
    host: optional(config.host, HOST, '主機'),
    database: optional(config.database, DB_NAME, '資料庫名稱'),
    serviceName: optional(config.serviceName, DB_NAME, '服務名稱'),
    username: optional(config.username, USERNAME, '使用者名稱')
  };
}

function isLocalHost(host) {
  return !host || /^(localhost|127\.0\.0\.1|\[?::1\]?|\.)(\\.*)?$/i.test(host);
}

module.exports = {
  ValidationError,
  toProjectName,
  validateDbConfig,
  normalizeApi,
  normalizeApis,
  isLocalHost,
  isValidParam
};
