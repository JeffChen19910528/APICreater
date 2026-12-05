// ─── Python FastAPI database layer generator ─────────────────────────────────

const { planEndpoint, subPathOf, pathParams, PAGE_DEFAULT, PAGE_MAX } = require('./shared');
const { validateDbConfig, isLocalHost } = require('./validate');

// A JSON string literal is also a valid Python string literal.
const lit = value => JSON.stringify(String(value));

const PYTHON_DB_PACKAGES = {
  mysql:      ['databases[mysql]>=0.9.0', 'aiomysql>=0.2.0', 'cryptography>=44.0.1', 'python-dotenv>=1.0.1'],
  postgresql: ['databases[postgresql]>=0.9.0', 'asyncpg>=0.29.0', 'python-dotenv>=1.0.1'],
  sqlite:     ['databases[sqlite]>=0.9.0', 'aiosqlite>=0.20.0', 'python-dotenv>=1.0.1'],
  mssql:      ['pyodbc>=5.1.0', 'python-dotenv>=1.0.1'],
  oracle:     ['oracledb>=2.4.0', 'python-dotenv>=1.0.1']
};

const PYTHON_ASYNC_DB = ['mysql', 'postgresql', 'sqlite'];

function buildPythonDbFile(dbConfig) {
  const d = validateDbConfig(dbConfig);
  const head = 'import os\n';
  const env = 'from dotenv import load_dotenv\n';

  if (d.type === 'mysql' || d.type === 'postgresql') {
    const mysql = d.type === 'mysql';
    return `${head}from urllib.parse import quote

from databases import Database
${env}
load_dotenv()


def _build_url() -> str:
    user = quote(os.getenv("DB_USER", ${lit(d.username || (mysql ? 'root' : 'postgres'))}), safe="")
    password = quote(os.getenv("DB_PASSWORD", ""), safe="")
    host = os.getenv("DB_HOST", ${lit(d.host || 'localhost')})
    port = os.getenv("DB_PORT") or "${d.port || (mysql ? 3306 : 5432)}"
    name = quote(os.getenv("DB_NAME", ${lit(d.database || 'mydb')}), safe="")
    return f"${mysql ? 'mysql+aiomysql' : 'postgresql+asyncpg'}://{user}:{password}@{host}:{port}/{name}"


database = Database(
    os.getenv("DATABASE_URL") or _build_url(),
    min_size=1,
    max_size=int(os.getenv("DB_POOL", "10")),
)
`;
  }

  if (d.type === 'sqlite') {
    return `${head}
from databases import Database
${env}
load_dotenv()

database = Database(os.getenv("DATABASE_URL") or ${lit(`sqlite+aiosqlite:///${(d.filePath || './database.db').replace(/\\/g, '/')}`)})
`;
  }

  if (d.type === 'mssql') {
    return `${head}
import pyodbc
${env}
load_dotenv()


def _odbc(value: str) -> str:
    # Braces keep ';' inside a value from injecting extra connection options.
    return "{" + value.replace("}", "}}") + "}"


def get_connection():
    server = os.getenv("DB_HOST", ${lit(d.host || 'localhost')})
    port = os.getenv("DB_PORT") or "${d.port || 1433}"
    name = os.getenv("DB_NAME", ${lit(d.database || 'mydb')})
    user = os.getenv("DB_USER", ${lit(d.username || 'sa')})
    password = os.getenv("DB_PASSWORD", "")
    trust = os.getenv("DB_TRUST_CERT", "${isLocalHost(d.host) ? 'true' : 'false'}") == "true"
    return pyodbc.connect(
        "DRIVER={ODBC Driver 18 for SQL Server};"
        f"SERVER={_odbc(server + ',' + port)};DATABASE={_odbc(name)};"
        f"UID={_odbc(user)};PWD={_odbc(password)};"
        f"Encrypt=yes;TrustServerCertificate={'yes' if trust else 'no'}"
    )
`;
  }

  return `${head}import threading

import oracledb
${env}
load_dotenv()

_pool = None
_lock = threading.Lock()


def get_connection():
    """Borrow a pooled connection; close() returns it to the pool."""
    global _pool
    with _lock:
        if _pool is None:
            _pool = oracledb.create_pool(
                user=os.getenv("DB_USER", ${lit(d.username || 'hr')}),
                password=os.getenv("DB_PASSWORD", ""),
                dsn=os.getenv("DB_CONNECT_STRING", ${lit(`${d.host || 'localhost'}:${d.port || 1521}/${d.serviceName || 'XEPDB1'}`)}),
                min=1,
                max=int(os.getenv("DB_POOL", "10")),
            )
    return _pool.acquire()
`;
}

// python-dotenv understands backslash escapes inside single quotes.
function envValue(value) {
  const s = String(value);
  if (/^[A-Za-z0-9_.\/:@-]*$/.test(s)) return s;
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function buildPythonDbEnv(dbConfig) {
  const d = validateDbConfig(dbConfig);
  const lines = ['# Database Configuration (do not commit this file)'];
  if (d.type === 'sqlite') {
    lines.push(`DATABASE_URL=${envValue(`sqlite+aiosqlite:///${(d.filePath || './database.db').replace(/\\/g, '/')}`)}`);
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
    '', '# Access control: set a long random value before exposing this service.',
    '# While empty, only requests from this machine are accepted.',
    'API_KEY=', 'ALLOWED_ORIGINS='
  );
  return lines.join('\n') + '\n';
}

function buildPythonSecurity() {
  return `import hmac
import os

from fastapi.responses import JSONResponse

LOOPBACK = {"127.0.0.1", "::1"}
LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]"}


async def security(request, call_next):
    """With API_KEY set every request must present it; otherwise local only."""
    key = os.getenv("API_KEY", "")
    if key:
        auth = request.headers.get("authorization", "")
        given = request.headers.get("x-api-key") or (auth[7:] if auth.lower().startswith("bearer ") else "")
        allowed = hmac.compare_digest(given.encode(), key.encode())
    else:
        host = request.headers.get("host", "").lower()
        if not host.endswith("]"):
            host = host.rsplit(":", 1)[0]
        client = request.client.host if request.client else ""
        # The Host check blocks DNS-rebinding attacks from a browser.
        allowed = (client in LOOPBACK and host in LOCAL_HOSTS
                   and "x-forwarded-for" not in request.headers)
    if not allowed:
        return JSONResponse({"error": "Unauthorized"}, status_code=401)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Cache-Control"] = "no-store"
    return response
`;
}

// ─── Router ──────────────────────────────────────────────────────────────────

const QUOTE = {
  mysql:      n => `\`${n}\``,
  postgresql: n => `"${n}"`,
  sqlite:     n => `"${n}"`,
  mssql:      n => `[${n}]`,
  oracle:     n => n.toUpperCase()
};

const pyType = type => (type === 'int' ? 'int' : 'str');
const pyDict = pairs => `{${pairs.join(', ')}}`;
// field -> (sql column, whether JSON objects / arrays are accepted)
const columnMap = (columns, q) => pyDict(columns.map(c =>
  `${lit(c.name)}: (${lit(q(c.name))}, ${c.type === 'object' || c.type === 'array' ? 'True' : 'False'})`));

const HELPERS = `

def pick(payload: dict, columns: dict, fill: bool = False) -> list:
    """Return (field, sql_column, value) for the known columns in the body."""
    present = [name for name in columns if name in payload]
    if not present:
        raise HTTPException(status_code=400, detail="No recognised fields in body")
    values = []
    for name in (columns if fill else present):
        column, structured = columns[name]
        value = payload.get(name)
        if isinstance(value, (dict, list)):
            if not structured:
                raise HTTPException(status_code=400, detail=f"{name} must be a scalar value")
            value = json.dumps(value)
        values.append((name, column, value))
    return values
`;

function listParams(plan) {
  const params = [
    `limit: int = Query(${PAGE_DEFAULT}, ge=1, le=${PAGE_MAX})`,
    'offset: int = Query(0, ge=0)'
  ];
  if (plan.cursor) params.push(`after: Optional[${pyType(plan.cursor.type)}] = None`);
  return params.join(', ');
}

function asyncBody(plan, type) {
  const q = QUOTE[type];
  const table = q(plan.table);
  const where = plan.keys.map((k, i) => `${q(k.column)} = :k${i}`).join(' AND ');
  const keyDict = pyDict(plan.keys.map((k, i) => `"k${i}": ${k.param}`));
  const echo = pyDict([...plan.keys.map(k => `${lit(k.column)}: ${k.param}`), '**{name: value for name, _, value in values}']);
  const missing = 'raise HTTPException(status_code=404, detail="Not found")';
  const exists = [
    `if not await database.fetch_one(query=${lit(`SELECT 1 FROM ${table} WHERE ${where}`)}, values=${keyDict}):`,
    `    ${missing}`
  ];

  if (plan.kind === 'list') {
    const order = plan.orderBy.length ? ` ORDER BY ${plan.orderBy.map(q).join(', ')}` : '';
    const tail = ' LIMIT :limit OFFSET :offset';
    const lines = [
      `query = ${lit(`SELECT * FROM ${table}${order}${tail}`)}`,
      'values = {"limit": limit, "offset": offset}'
    ];
    if (plan.cursor) {
      lines.push(
        'if after is not None:',
        `    query = ${lit(`SELECT * FROM ${table} WHERE ${q(plan.cursor.name)} > :after${order}${tail}`)}`,
        '    values["after"] = after'
      );
    }
    lines.push('rows = await database.fetch_all(query=query, values=values)', 'return [dict(row._mapping) for row in rows]');
    return lines;
  }
  if (plan.kind === 'get') {
    return [
      `row = await database.fetch_one(query=${lit(`SELECT * FROM ${table} WHERE ${where}`)}, values=${keyDict})`,
      'if not row:', `    ${missing}`, 'return dict(row._mapping)'
    ];
  }
  if (plan.kind === 'create') {
    const returning = type === 'postgresql' ? ' RETURNING *' : '';
    const lines = [
      `values = pick(payload, ${columnMap(plan.insertable, q)})`,
      `query = (${lit(`INSERT INTO ${table} (`)} + ", ".join(column for _, column, _ in values)`,
      `         + ") VALUES (" + ", ".join(f":c{i}" for i in range(len(values))) + ${lit(`)${returning}`)})`,
      'binds = {f"c{i}": value for i, (_, _, value) in enumerate(values)}'
    ];
    if (type === 'postgresql') {
      lines.push('row = await database.fetch_one(query=query, values=binds)', 'return dict(row._mapping)');
    } else {
      lines.push('new_id = await database.execute(query=query, values=binds)', 'data = {name: value for name, _, value in values}');
      lines.push(plan.cursor ? `return {${lit(plan.cursor.name)}: new_id, **data}` : 'return data');
    }
    return lines;
  }
  if (plan.kind === 'replace' || plan.kind === 'patch') {
    if (!plan.updatable.length) return ['raise HTTPException(status_code=400, detail="No updatable columns")'];
    return [
      `values = pick(payload, ${columnMap(plan.updatable, q)}, ${plan.kind === 'replace' ? 'True' : 'False'})`,
      ...exists,
      `query = (${lit(`UPDATE ${table} SET `)} + ", ".join(f"{column} = :c{i}" for i, (_, column, _) in enumerate(values))`,
      `         + ${lit(` WHERE ${where}`)})`,
      'binds = {f"c{i}": value for i, (_, _, value) in enumerate(values)}',
      `await database.execute(query=query, values={**binds, **${keyDict}})`,
      `return ${echo}`
    ];
  }
  return [
    ...exists,
    `await database.execute(query=${lit(`DELETE FROM ${table} WHERE ${where}`)}, values=${keyDict})`,
    'return {"message": "Deleted"}'
  ];
}

function syncBody(plan, type) {
  const q = QUOTE[type];
  const table = q(plan.table);
  const oracle = type === 'oracle';
  const mark = i => (oracle ? `:${i}` : '?');
  const where = offset => plan.keys.map((k, i) => `${q(k.column)} = ${mark(offset + i + 1)}`).join(' AND ');
  const keyList = plan.keys.map(k => k.param).join(', ');
  const missing = 'raise HTTPException(status_code=404, detail="Not found")';
  const toDicts = 'columns = [col[0] for col in cursor.description]';
  const marks = oracle ? '", ".join(f":{i + 1}" for i in range(len(values)))' : '", ".join("?" for _ in values)';

  if (plan.kind === 'list') {
    const order = plan.orderBy.length ? plan.orderBy.map(q).join(', ') : (oracle ? '1' : '(SELECT NULL)');
    const tail = first => ` ORDER BY ${order} OFFSET ${mark(first)} ROWS FETCH NEXT ${mark(first + 1)} ROWS ONLY`;
    const lines = [`query, binds = ${lit(`SELECT * FROM ${table}${tail(1)}`)}, [offset, limit]`];
    if (plan.cursor) {
      lines.push(
        'if after is not None:',
        `    query = ${lit(`SELECT * FROM ${table} WHERE ${q(plan.cursor.name)} > ${mark(1)}${tail(2)}`)}`,
        '    binds = [after, offset, limit]'
      );
    }
    lines.push('cursor.execute(query, binds)', toDicts, 'return [dict(zip(columns, row)) for row in cursor.fetchall()]');
    return lines;
  }
  if (plan.kind === 'get') {
    return [
      `cursor.execute(${lit(`SELECT * FROM ${table} WHERE ${where(0)}`)}, [${keyList}])`,
      'row = cursor.fetchone()', 'if not row:', `    ${missing}`, toDicts, 'return dict(zip(columns, row))'
    ];
  }
  if (plan.kind === 'create') {
    return [
      `values = pick(payload, ${columnMap(plan.insertable, q)})`,
      `query = (${lit(`INSERT INTO ${table} (`)} + ", ".join(column for _, column, _ in values)`,
      `         + ") VALUES (" + ${marks} + ")")`,
      'cursor.execute(query, [value for _, _, value in values])',
      'conn.commit()',
      'return {name: value for name, _, value in values}'
    ];
  }
  if (plan.kind === 'replace' || plan.kind === 'patch') {
    if (!plan.updatable.length) return ['raise HTTPException(status_code=400, detail="No updatable columns")'];
    const set = oracle ? 'f"{column} = :{i + 1}"' : 'f"{column} = ?"';
    const conditions = oracle
      ? plan.keys.map((k, i) => `${lit(`${q(k.column)} = :`)} + str(len(values) + ${i + 1})`).join(' + " AND " + ')
      : lit(where(0));
    return [
      `values = pick(payload, ${columnMap(plan.updatable, q)}, ${plan.kind === 'replace' ? 'True' : 'False'})`,
      `query = (${lit(`UPDATE ${table} SET `)} + ", ".join(${set} for i, (_, column, _) in enumerate(values))`,
      `         + " WHERE " + ${conditions})`,
      `cursor.execute(query, [value for _, _, value in values] + [${keyList}])`,
      'if not cursor.rowcount:', `    ${missing}`,
      'conn.commit()',
      `return ${pyDict([...plan.keys.map(k => `${lit(k.column)}: ${k.param}`), '**{name: value for name, _, value in values}'])}`
    ];
  }
  return [
    `cursor.execute(${lit(`DELETE FROM ${table} WHERE ${where(0)}`)}, [${keyList}])`,
    'if not cursor.rowcount:', `    ${missing}`,
    'conn.commit()',
    'return {"message": "Deleted"}'
  ];
}

// `stub` renders endpoints of the resource that are not bound to a table.
function buildPythonDbRouter(resource, endpoints, dbConfig, handlerNames, stub) {
  const type = validateDbConfig(dbConfig).type;
  const isAsync = PYTHON_ASYNC_DB.includes(type);

  let out = 'import json\nfrom typing import Optional\n\n';
  out += 'from fastapi import APIRouter, Body, HTTPException, Query\n';
  out += `from database import ${isAsync ? 'database' : 'get_connection'}\n`;
  out += '\nrouter = APIRouter()\n';
  out += HELPERS;
  out += '\n\n';

  endpoints.forEach((ep, index) => {
    const plan = planEndpoint(ep);
    const subPath = subPathOf(ep.path, resource).replace(/:(\w+)/g, '{$1}');
    const decorator = `@router.${ep.method.toLowerCase()}("${subPath}"${ep.method === 'POST' ? ', status_code=201' : ''})\n`;
    if (!plan) {
      out += decorator + stub(ep, handlerNames[index]) + '\n\n';
      return;
    }

    const params = pathParams(ep.path).map(name => {
      const key = plan.keys.find(k => k.param === name);
      return `${name}: ${key ? pyType(key.type) : 'str'}`;
    });
    if (plan.kind === 'list') params.push(listParams(plan));
    if (['create', 'replace', 'patch'].includes(plan.kind)) params.push('payload: dict = Body(...)');

    out += decorator;
    out += `${isAsync ? 'async ' : ''}def ${handlerNames[index]}(${params.join(', ')}):\n`;
    const body = isAsync ? asyncBody(plan, type) : syncBody(plan, type);
    if (isAsync) {
      out += body.map(l => '    ' + l).join('\n') + '\n';
    } else {
      out += '    conn = get_connection()\n    try:\n        cursor = conn.cursor()\n';
      out += body.map(l => '        ' + l).join('\n') + '\n';
      out += '    finally:\n        conn.close()\n';
    }
    out += '\n\n';
  });

  return out.trimEnd() + '\n';
}

module.exports = {
  PYTHON_DB_PACKAGES,
  PYTHON_ASYNC_DB,
  buildPythonDbFile,
  buildPythonDbEnv,
  buildPythonSecurity,
  buildPythonDbRouter
};
