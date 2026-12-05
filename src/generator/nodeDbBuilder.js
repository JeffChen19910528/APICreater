// ─── Node.js / Express database layer generator ──────────────────────────────
// Generates connection pool, request helpers, access guard and CRUD controllers.

const { planEndpoint, PAGE_DEFAULT, PAGE_MAX } = require('./shared');
const { validateDbConfig, normalizeApi, isLocalHost } = require('./validate');

// Emit a value as a source literal. Single quotes when nothing needs escaping.
function lit(value) {
  const s = String(value);
  return /^[^'\\\u0000-\u001f\u2028\u2029]*$/.test(s) ? `'${s}'` : JSON.stringify(s);
}

// ─── db/index.js ─────────────────────────────────────────────────────────────

function generateDbIndex(dbConfig) {
  const d = validateDbConfig(dbConfig);
  const host = lit(d.host || 'localhost');
  switch (d.type) {
    case 'mysql':
      return `const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host:     process.env.DB_HOST     || ${host},
  port:     parseInt(process.env.DB_PORT, 10) || ${d.port || 3306},
  user:     process.env.DB_USER     || ${lit(d.username || 'root')},
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME     || ${lit(d.database || 'mydb')},
  waitForConnections: true,
  connectionLimit: parseInt(process.env.DB_POOL, 10) || 10,
  queueLimit: 1000,          // shed load instead of queueing without bound
  connectTimeout: 5000,
  ssl: process.env.DB_SSL === 'true' ? {} : undefined,
  // MySQL 8 password exchange without TLS; only safe against a local server.
  allowPublicKeyRetrieval: ${isLocalHost(d.host)}
});

module.exports = pool;
`;

    case 'postgresql':
      return `const { Pool } = require('pg');

const pool = new Pool({
  host:     process.env.DB_HOST     || ${host},
  port:     parseInt(process.env.DB_PORT, 10) || ${d.port || 5432},
  user:     process.env.DB_USER     || ${lit(d.username || 'postgres')},
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME     || ${lit(d.database || 'mydb')},
  max: parseInt(process.env.DB_POOL, 10) || 10,
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000
});

// An idle client dropping its connection must not take the process down.
pool.on('error', err => console.error('PostgreSQL pool error:', err.message));

module.exports = pool;
`;

    case 'sqlite':
      return `const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.resolve(process.env.DB_PATH || ${lit((d.filePath || './database.db').replace(/\\/g, '/'))}));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('busy_timeout = 5000');

// Compile each SQL statement once and reuse it.
const statements = new Map();
db.cached = sql => {
  let statement = statements.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    if (statements.size < 500) statements.set(sql, statement);
  }
  return statement;
};

module.exports = db;
`;

    case 'mssql':
      return `const sql = require('mssql');

const config = {
  server:   process.env.DB_HOST     || ${host},
  port:     parseInt(process.env.DB_PORT, 10) || ${d.port || 1433},
  user:     process.env.DB_USER     || ${lit(d.username || 'sa')},
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME     || ${lit(d.database || 'mydb')},
  pool: { max: parseInt(process.env.DB_POOL, 10) || 10 },
  options: {
    encrypt: process.env.DB_ENCRYPT !== 'false',
    // Only skip certificate validation for a local server.
    trustServerCertificate: process.env.DB_TRUST_CERT
      ? process.env.DB_TRUST_CERT === 'true'
      : ${isLocalHost(d.host)}
  }
};

const poolPromise = sql.connect(config);
poolPromise.catch(err => console.error('SQL Server connection failed:', err.message));

module.exports = { sql, poolPromise };
`;

    case 'oracle':
      return `const oracledb = require('oracledb');

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;

const dbConfig = {
  user:          process.env.DB_USER           || ${lit(d.username || 'hr')},
  password:      process.env.DB_PASSWORD       || '',
  connectString: process.env.DB_CONNECT_STRING || ${lit(`${d.host || 'localhost'}:${d.port || 1521}/${d.serviceName || 'XEPDB1'}`)},
  poolMax:       parseInt(process.env.DB_POOL, 10) || 10
};

let poolPromise;

// Borrow from a shared pool; closing the connection returns it.
async function getConnection() {
  if (!poolPromise) {
    poolPromise = oracledb.createPool(dbConfig).catch(err => {
      poolPromise = undefined;
      throw err;
    });
  }
  return (await poolPromise).getConnection();
}

module.exports = { getConnection, oracledb };
`;

    default:
      return '';
  }
}

// ─── .env ────────────────────────────────────────────────────────────────────

// dotenv takes quoted values literally, so pick a quote the value lacks.
function envValue(value) {
  const s = String(value);
  if (/^[A-Za-z0-9_.\/:@\\-]*$/.test(s)) return s;
  const quote = ["'", '`', '"'].find(q => !s.includes(q) && !(q === '"' && s.includes('\\')));
  if (!quote) throw new Error('資料庫設定值同時包含多種引號，無法寫入 .env');
  return quote + s + quote;
}

function generateEnvFile(dbConfig) {
  const d = validateDbConfig(dbConfig);
  const lines = ['# Database Configuration (do not commit this file)'];

  if (d.type === 'sqlite') {
    lines.push(`DB_PATH=${envValue(d.filePath || './database.db')}`);
  } else if (d.type === 'oracle') {
    lines.push(`DB_USER=${envValue(d.username || '')}`);
    lines.push(`DB_PASSWORD=${envValue(d.password)}`);
    lines.push(`DB_CONNECT_STRING=${envValue(`${d.host || 'localhost'}:${d.port || 1521}/${d.serviceName || 'XEPDB1'}`)}`);
  } else {
    lines.push(`DB_HOST=${envValue(d.host || 'localhost')}`);
    lines.push(`DB_PORT=${d.port || ''}`);
    lines.push(`DB_NAME=${envValue(d.database || '')}`);
    lines.push(`DB_USER=${envValue(d.username || '')}`);
    lines.push(`DB_PASSWORD=${envValue(d.password)}`);
  }

  lines.push(
    '', '# Server Configuration', 'PORT=3000',
    '', '# Access control: set a long random value before exposing this service.',
    '# While empty, only requests from this machine are accepted.',
    'API_KEY='
  );
  return lines.join('\n') + '\n';
}

// ─── middleware/security.js ──────────────────────────────────────────────────

function generateSecurityMiddleware() {
  return `const crypto = require('crypto');

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const digest = value => crypto.createHash('sha256').update(String(value)).digest();

// With API_KEY set, every request must present it (X-API-Key or Bearer token).
// Without it, only direct requests from this machine are served.
module.exports = function security(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  const key = process.env.API_KEY;
  if (key) {
    const given = req.get('x-api-key') || (req.get('authorization') || '').replace(/^Bearer /i, '');
    if (given && crypto.timingSafeEqual(digest(given), digest(key))) return next();
  } else {
    const host = (req.get('host') || '').replace(/:\\d+$/, '').toLowerCase();
    // The Host check blocks DNS-rebinding attacks from a browser.
    if (LOOPBACK.has(req.socket.remoteAddress) && LOCAL_HOSTS.has(host) && !req.get('x-forwarded-for')) {
      return next();
    }
  }
  return res.status(401).json({ error: 'Unauthorized' });
};
`;
}

// ─── db/request.js ───────────────────────────────────────────────────────────

function generateRequestHelpers() {
  return `const PAGE_DEFAULT = ${PAGE_DEFAULT};
const PAGE_MAX = ${PAGE_MAX};

class BadRequest extends Error {}

function integer(value, name) {
  const text = String(value);
  if (!/^-?\\d{1,19}$/.test(text)) throw new BadRequest(name + ' must be an integer');
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : text;
}

// A single key / cursor value taken from the URL.
function key(value, type, name) {
  if (typeof value !== 'string') throw new BadRequest(name + ' is invalid');
  return type === 'int' ? integer(value, name) : value;
}

// ?limit=&offset=&after=  — \`after\` (last key seen) stays fast on any page depth.
function page(query, cursorType) {
  const limit = query.limit === undefined ? PAGE_DEFAULT : Number(integer(query.limit, 'limit'));
  const offset = query.offset === undefined ? 0 : Number(integer(query.offset, 'offset'));
  if (limit < 1 || offset < 0) throw new BadRequest('limit/offset out of range');
  const after = cursorType && query.after !== undefined ? key(query.after, cursorType, 'after') : undefined;
  return { limit: Math.min(limit, PAGE_MAX), offset, after };
}

// Keep only known columns from the body. \`all\` fills missing ones with null.
function fields(body, columns, all) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequest('JSON object body required');
  const has = name => Object.prototype.hasOwnProperty.call(body, name);
  const present = columns.filter(c => has(c.field));
  if (present.length === 0) throw new BadRequest('No recognised fields in body');
  const used = all ? columns : present;
  const values = used.map(c => {
    const value = has(c.field) ? body[c.field] : null;
    if (value === null || typeof value !== 'object') return value;
    if (c.type === 'array' || c.type === 'object') return c.type === 'array' && Array.isArray(value) ? value : JSON.stringify(value);
    throw new BadRequest(c.field + ' must be a scalar value');
  });
  return { used, values, echo: Object.fromEntries(used.map((c, i) => [c.field, values[i]])) };
}

module.exports = { BadRequest, key, page, fields };
`;
}

// ─── Controllers ─────────────────────────────────────────────────────────────

const DIALECTS = {
  mysql:      { quote: n => `\`${n}\``,        mark: () => '?' },
  postgresql: { quote: n => `"${n}"`,          mark: i => `$${i}` },
  sqlite:     { quote: n => `"${n}"`,          mark: () => '?' },
  mssql:      { quote: n => `[${n}]`,          mark: () => '?' },
  oracle:     { quote: n => n.toUpperCase(),   mark: i => `:${i}` }
};

function columnList(columns, dialect) {
  const items = columns.map(c => `{ field: ${lit(c.name)}, column: ${lit(dialect.quote(c.name))}, type: ${lit(c.type)} }`);
  return `[${items.join(', ')}]`;
}

const keyValues = plan => plan.keys.map(k => `key(req.params.${k.param}, ${lit(k.type)}, ${lit(k.param)})`);
const keyEcho = plan => plan.keys.map(k => `${JSON.stringify(k.column)}: req.params.${k.param}`).join(', ');
const NOT_FOUND = `return res.status(404).json({ message: 'Not found' });`;

// MySQL, PostgreSQL, SQLite and Oracle share one shape: SQL text + value array.
function positionalBody(plan, type) {
  const dialect = DIALECTS[type];
  const q = dialect.quote;
  const table = q(plan.table);
  const out = [];

  const run = (sqlExpr, valuesExpr, target) => {
    switch (type) {
      case 'mysql':      return `const [${target}] = await db.query(${sqlExpr}, ${valuesExpr});`;
      case 'postgresql': return `const ${target} = await db.query(${sqlExpr}, ${valuesExpr});`;
      case 'oracle':     return `const ${target} = await conn.execute(${sqlExpr}, ${valuesExpr}, { autoCommit: true });`;
      default:           return '';
    }
  };
  const rowsOf = target => ({ mysql: target, postgresql: `${target}.rows`, oracle: `${target}.rows` })[type];
  const affected = target => ({
    mysql: `${target}.affectedRows`, postgresql: `${target}.rowCount`, oracle: `${target}.rowsAffected`
  })[type];
  // WHERE key columns, numbering placeholders after `offset` earlier values.
  const where = offset => plan.keys.map((k, i) => `${q(k.column)} = ${dialect.mark(offset + i + 1)}`).join(' AND ');

  if (plan.kind === 'list') {
    const order = plan.orderBy.length ? ` ORDER BY ${plan.orderBy.map(q).join(', ')}` : '';
    const tail = first => type === 'oracle'
      ? ` OFFSET ${dialect.mark(first + 1)} ROWS FETCH NEXT ${dialect.mark(first)} ROWS ONLY`
      : ` LIMIT ${dialect.mark(first)} OFFSET ${dialect.mark(first + 1)}`;
    const plain = lit(`SELECT * FROM ${table}${order}${tail(1)}`);
    out.push(`const { limit, offset, after } = page(req.query${plan.cursor ? `, ${lit(plan.cursor.type)}` : ''});`);
    let sql = plain;
    let values = '[limit, offset]';
    if (plan.cursor) {
      const seek = lit(`SELECT * FROM ${table} WHERE ${q(plan.cursor.name)} > ${dialect.mark(1)}${order}${tail(2)}`);
      sql = `after === undefined\n      ? ${plain}\n      : ${seek}`;
      values = 'after === undefined ? [limit, offset] : [after, limit, offset]';
    }
    out.push(`const sql = ${sql};`, `const values = ${values};`);
    if (type === 'sqlite') {
      out.push('res.json(db.cached(sql).all(...values));');
    } else {
      out.push(run('sql', 'values', 'result'), `res.json(${rowsOf('result')});`);
    }
  } else if (plan.kind === 'get') {
    const sql = lit(`SELECT * FROM ${table} WHERE ${where(0)}`);
    const values = `[${keyValues(plan).join(', ')}]`;
    if (type === 'sqlite') {
      out.push(`const row = db.cached(${sql}).get(...${values});`, `if (!row) ${NOT_FOUND}`, 'res.json(row);');
    } else {
      out.push(run(sql, values, 'result'), `if (!${rowsOf('result')}.length) ${NOT_FOUND}`, `res.json(${rowsOf('result')}[0]);`);
    }
  } else if (plan.kind === 'create') {
    out.push(`const { used, values, echo } = fields(req.body, ${columnList(plan.insertable, dialect)});`);
    const marks = type === 'postgresql' ? `used.map((c, i) => '$' + (i + 1))`
      : type === 'oracle' ? `used.map((c, i) => ':' + (i + 1))`
      : `used.map(() => '?')`;
    const returning = type === 'postgresql' ? ' RETURNING *' : '';
    out.push(`const sql = ${lit(`INSERT INTO ${table} (`)} + used.map(c => c.column).join(', ') +\n      ') VALUES (' + ${marks}.join(', ') + ')${returning}';`);
    const idName = plan.cursor ? JSON.stringify(plan.cursor.name) : null;
    if (type === 'sqlite') {
      out.push('const result = db.cached(sql).run(...values.map(sqliteValue));');
      out.push(`res.status(201).json(${idName ? `{ ${idName}: result.lastInsertRowid, ...echo }` : 'echo'});`);
    } else {
      out.push(run('sql', 'values', 'result'));
      if (type === 'postgresql') out.push('res.status(201).json(result.rows[0]);');
      else if (type === 'mysql') out.push(`res.status(201).json(${idName ? `{ ${idName}: result.insertId, ...echo }` : 'echo'});`);
      else out.push(`res.status(201).json({ message: 'Created', ...echo });`);
    }
  } else if (plan.kind === 'replace' || plan.kind === 'patch') {
    if (plan.updatable.length === 0) {
      out.push(`res.status(400).json({ error: 'This table has no updatable columns' });`);
      return out;
    }
    out.push(`const { used, values, echo } = fields(req.body, ${columnList(plan.updatable, dialect)}, ${plan.kind === 'replace'});`);
    const mark = type === 'postgresql' ? `'$' + (i + 1)` : type === 'oracle' ? `':' + (i + 1)` : `'?'`;
    const keyMark = type === 'postgresql' ? '$' : type === 'oracle' ? ':' : null;
    const conditions = keyMark
      ? plan.keys.map((k, i) => `${lit(`${q(k.column)} = ${keyMark}`)} + (used.length + ${i + 1})`).join(` + ' AND ' + `)
      : lit(where(0));
    out.push(`const sql = ${lit(`UPDATE ${table} SET `)} + used.map((c, i) => c.column + ' = ' + ${mark}).join(', ') +\n      ' WHERE ' + ${conditions};`);
    const all = `[...values, ${keyValues(plan).join(', ')}]`;
    if (type === 'sqlite') {
      out.push(`const result = db.cached(sql).run(...${all}.map(sqliteValue));`, `if (!result.changes) ${NOT_FOUND}`);
    } else {
      out.push(run('sql', all, 'result'), `if (!${affected('result')}) ${NOT_FOUND}`);
    }
    out.push(`res.json({ ${keyEcho(plan)}, ...echo });`);
  } else {
    const sql = lit(`DELETE FROM ${table} WHERE ${where(0)}`);
    const values = `[${keyValues(plan).join(', ')}]`;
    if (type === 'sqlite') {
      out.push(`const result = db.cached(${sql}).run(...${values});`, `if (!result.changes) ${NOT_FOUND}`);
    } else {
      out.push(run(sql, values, 'result'), `if (!${affected('result')}) ${NOT_FOUND}`);
    }
    out.push(`res.json({ message: 'Deleted' });`);
  }
  return out;
}

// SQL Server uses named parameters bound on a request object.
function mssqlBody(plan) {
  const q = DIALECTS.mssql.quote;
  const table = q(plan.table);
  const out = ['const request = (await poolPromise).request();'];
  const keyParam = (k, i) => (/^[A-Za-z_]\w*$/.test(k.column) ? k.column : `k${i}`);
  const where = plan.keys.map((k, i) => `${q(k.column)} = @${keyParam(k, i)}`).join(' AND ');
  const bindKeys = () => plan.keys.forEach((k, i) => {
    const sqlType = k.type === 'int' ? 'sql.BigInt' : 'sql.NVarChar';
    out.push(`request.input(${lit(keyParam(k, i))}, ${sqlType}, key(req.params.${k.param}, ${lit(k.type)}, ${lit(k.param)}));`);
  });

  if (plan.kind === 'list') {
    const order = plan.orderBy.length ? plan.orderBy.map(q).join(', ') : '(SELECT NULL)';
    const tail = ` ORDER BY ${order} OFFSET @_offset ROWS FETCH NEXT @_limit ROWS ONLY`;
    out.push(`const { limit, offset, after } = page(req.query${plan.cursor ? `, ${lit(plan.cursor.type)}` : ''});`);
    out.push(`request.input('_limit', sql.Int, limit).input('_offset', sql.BigInt, offset);`);
    if (plan.cursor) {
      out.push(`if (after !== undefined) request.input('_after', after);`);
      out.push(`const result = await request.query(after === undefined\n      ? ${lit(`SELECT * FROM ${table}${tail}`)}\n      : ${lit(`SELECT * FROM ${table} WHERE ${q(plan.cursor.name)} > @_after${tail}`)});`);
    } else {
      out.push(`const result = await request.query(${lit(`SELECT * FROM ${table}${tail}`)});`);
    }
    out.push('res.json(result.recordset);');
  } else if (plan.kind === 'get') {
    bindKeys();
    out.push(`const result = await request.query(${lit(`SELECT * FROM ${table} WHERE ${where}`)});`);
    out.push(`if (!result.recordset.length) ${NOT_FOUND}`, 'res.json(result.recordset[0]);');
  } else if (plan.kind === 'create') {
    out.push(`const { used, values } = fields(req.body, ${columnList(plan.insertable, DIALECTS.mssql)});`);
    out.push(`values.forEach((value, i) => request.input('c' + i, value));`);
    out.push(`const result = await request.query(${lit(`INSERT INTO ${table} (`)} + used.map(c => c.column).join(', ') +\n      ') OUTPUT INSERTED.* VALUES (' + used.map((c, i) => '@c' + i).join(', ') + ')');`);
    out.push('res.status(201).json(result.recordset[0]);');
  } else if (plan.kind === 'replace' || plan.kind === 'patch') {
    if (plan.updatable.length === 0) return [`res.status(400).json({ error: 'This table has no updatable columns' });`];
    out.push(`const { used, values, echo } = fields(req.body, ${columnList(plan.updatable, DIALECTS.mssql)}, ${plan.kind === 'replace'});`);
    out.push(`values.forEach((value, i) => request.input('c' + i, value));`);
    bindKeys();
    out.push(`const result = await request.query(${lit(`UPDATE ${table} SET `)} + used.map((c, i) => c.column + ' = @c' + i).join(', ') +\n      ${lit(` WHERE ${where}`)});`);
    out.push(`if (!result.rowsAffected[0]) ${NOT_FOUND}`, `res.json({ ${keyEcho(plan)}, ...echo });`);
  } else {
    bindKeys();
    out.push(`const result = await request.query(${lit(`DELETE FROM ${table} WHERE ${where}`)});`);
    out.push(`if (!result.rowsAffected[0]) ${NOT_FOUND}`, `res.json({ message: 'Deleted' });`);
  }
  return out;
}

const IMPORTS = {
  mysql:      `const db = require('../db');`,
  postgresql: `const db = require('../db');`,
  sqlite:     `const db = require('../db');`,
  mssql:      `const { sql, poolPromise } = require('../db');`,
  oracle:     `const { getConnection } = require('../db');\nconst { oracledb } = require('../db');`
};

// `stub` renders endpoints of the resource that are not bound to a table.
function generateDbController(resource, endpoints, dbConfig, stub) {
  const type = validateDbConfig(dbConfig).type;
  const parts = [
    `${IMPORTS[type]}\nconst { BadRequest, key, page, fields } = require('../db/request');`
  ];
  if (type === 'sqlite') {
    parts.push(`const sqliteValue = v => (typeof v === 'boolean' ? Number(v) : Array.isArray(v) ? JSON.stringify(v) : v);`);
  }

  for (const raw of endpoints) {
    const ep = { ...raw, ...normalizeApi({ ...raw, path: raw.fullPath || raw.path }) };
    const plan = planEndpoint({ ...ep, fullPath: ep.path });
    if (!plan) {
      if (stub) parts.push(stub(raw));
      continue;
    }
    const body = type === 'mssql' ? mssqlBody(plan) : positionalBody(plan, type);
    const indent = lines => lines.map(l => '    ' + l).join('\n');
    const asyncKw = type === 'sqlite' ? '' : 'async ';
    const open = type === 'oracle' ? `  let conn;\n  try {\n    conn = await getConnection();\n` : '  try {\n';
    const close = type === 'oracle' ? ` finally {\n    if (conn) await conn.close();\n  }` : '';
    parts.push(
      `// ${ep.method} ${ep.path}\n` +
      `exports.${raw.handlerName} = ${asyncKw}(req, res) => {\n` +
      open + indent(body) + '\n' +
      `  } catch (err) {\n` +
      `    if (err instanceof BadRequest) return res.status(400).json({ error: err.message });\n` +
      `    console.error(err);\n` +
      `    res.status(500).json({ error: 'Internal Server Error' });\n` +
      `  }${close}\n};`
    );
  }

  return parts.join('\n\n') + '\n';
}

module.exports = {
  generateDbIndex,
  generateEnvFile,
  generateDbController,
  generateSecurityMiddleware,
  generateRequestHelpers
};
