// Database schema reader — runs in Electron main process
// Supports: MySQL, PostgreSQL, SQLite, MS SQL Server, Oracle

// ─── Type Mappers ─────────────────────────────────────────────────────────────

function mapMysqlType(t) {
  t = (t || '').toLowerCase();
  if (['int','integer','bigint','smallint','tinyint','mediumint'].includes(t)) return 'int';
  if (['float','double','decimal','numeric','real'].includes(t)) return 'number';
  if (['bool','boolean'].includes(t)) return 'boolean';
  if (t === 'json') return 'object';
  return 'string';
}

function mapPostgresType(t) {
  t = (t || '').toLowerCase();
  if (['integer','bigint','smallint','int','int2','int4','int8'].includes(t)) return 'int';
  if (['real','double precision','numeric','decimal','float4','float8','money'].includes(t)) return 'number';
  if (['boolean','bool'].includes(t)) return 'boolean';
  if (['json','jsonb'].includes(t)) return 'object';
  if (t === 'array' || t.startsWith('_')) return 'array';
  return 'string';
}

function mapSqliteType(affinity) {
  const t = (affinity || '').toUpperCase();
  if (t.includes('INT')) return 'int';
  if (['REAL','FLOAT','DOUBLE','NUMERIC','DECIMAL'].some(k => t.includes(k))) return 'number';
  if (t.includes('BOOL')) return 'boolean';
  return 'string';
}

function mapMssqlType(t) {
  t = (t || '').toLowerCase();
  if (['int','bigint','smallint','tinyint'].includes(t)) return 'int';
  if (['float','real','decimal','numeric','money','smallmoney'].includes(t)) return 'number';
  if (t === 'bit') return 'boolean';
  return 'string';
}

function mapOracleType(t) {
  t = (t || '').toUpperCase();
  if (['INTEGER','INT','SMALLINT'].includes(t)) return 'int';
  if (['NUMBER','FLOAT','BINARY_FLOAT','BINARY_DOUBLE'].includes(t)) return 'number';
  return 'string';
}

module.exports.mapMysqlType = mapMysqlType;
module.exports.mapPostgresType = mapPostgresType;
module.exports.mapSqliteType = mapSqliteType;
module.exports.mapMssqlType = mapMssqlType;
module.exports.mapOracleType = mapOracleType;

// ─── Schema Readers ───────────────────────────────────────────────────────────
// Each reader fetches every column of every table in a constant number of
// queries (never one query per table) and groups the rows in a single pass.

const { isLocalHost } = require('./validate');

function groupColumns(rows, toColumn) {
  const tables = new Map();
  for (const row of rows) {
    const [tableName, column] = toColumn(row);
    let columns = tables.get(tableName);
    if (!columns) tables.set(tableName, columns = []);
    columns.push(column);
  }
  return Object.fromEntries(tables);
}

async function getMysqlSchema({ host, port, database, username, password }) {
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({
    host, port: port || 3306, user: username, password, database,
    connectTimeout: 10000,
    // MySQL 8 password exchange without TLS; only safe against a local server.
    allowPublicKeyRetrieval: isLocalHost(host)
  });
  try {
    const [rows] = await conn.query(
      `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS n, c.DATA_TYPE AS d,
              c.IS_NULLABLE AS u, c.COLUMN_KEY AS k
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES tb
         ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME
       WHERE c.TABLE_SCHEMA = ? AND tb.TABLE_TYPE = 'BASE TABLE'
       ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
      [database]
    );
    return groupColumns(rows, r => [r.t, {
      name: r.n,
      type: mapMysqlType(r.d),
      nullable: r.u === 'YES',
      primaryKey: r.k === 'PRI'
    }]);
  } finally {
    await conn.end();
  }
}

async function getPostgresSchema({ host, port, database, username, password }) {
  const { Client } = require('pg');
  const client = new Client({
    host, port: port || 5432, database, user: username, password,
    connectionTimeoutMillis: 10000
  });
  await client.connect();
  try {
    // pg_catalog is used directly: the information_schema constraint views
    // become very slow on databases with many tables.
    const { rows } = await client.query(`
      SELECT c.relname AS t, a.attname AS n,
             format_type(COALESCE(NULLIF(ty.typbasetype, 0), a.atttypid), NULL) AS d,
             NOT a.attnotnull AS u,
             COALESCE(a.attnum = ANY (i.indkey), false) AS k
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      JOIN pg_catalog.pg_type ty ON ty.oid = a.atttypid
      LEFT JOIN pg_catalog.pg_index i ON i.indrelid = c.oid AND i.indisprimary
      WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND has_any_column_privilege(c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
      ORDER BY c.relname, a.attnum
    `);
    return groupColumns(rows, r => [r.t, {
      name: r.n,
      type: mapPostgresType(r.d.endsWith('[]') ? 'array' : r.d),
      nullable: r.u,
      primaryKey: r.k
    }]);
  } finally {
    await client.end();
  }
}

function getSqliteSchema({ filePath }) {
  const Database = require('better-sqlite3');
  const db = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare(
      `SELECT m.name AS t, p.name AS n, p.type AS d, p."notnull" AS u, p.pk AS k
       FROM sqlite_master m JOIN pragma_table_info(m.name) p
       WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'
       ORDER BY m.name, p.cid`
    ).all();
    return groupColumns(rows, r => [r.t, {
      name: r.n,
      type: mapSqliteType(r.d),
      nullable: !r.u,
      primaryKey: r.k > 0
    }]);
  } finally {
    db.close();
  }
}

async function getMssqlSchema({ host, port, database, username, password }) {
  const sql = require('mssql');
  const pool = await new sql.ConnectionPool({
    server: host,
    port: port || 1433,
    user: username,
    password,
    database,
    // Certificate validation is skipped only for a local server.
    options: { encrypt: true, trustServerCertificate: isLocalHost(host) },
    connectionTimeout: 10000
  }).connect();
  try {
    const result = await pool.request()
      .input('db', sql.NVarChar, database)
      .query(`
        SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS n, c.DATA_TYPE AS d, c.IS_NULLABLE AS u,
               CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS k
        FROM INFORMATION_SCHEMA.COLUMNS c
        JOIN INFORMATION_SCHEMA.TABLES tb
          ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME
        LEFT JOIN (
          SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
          FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
          JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku
            ON ku.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND ku.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
          WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
        ) pk ON pk.TABLE_SCHEMA = c.TABLE_SCHEMA AND pk.TABLE_NAME = c.TABLE_NAME
            AND pk.COLUMN_NAME = c.COLUMN_NAME
        WHERE tb.TABLE_TYPE = 'BASE TABLE' AND tb.TABLE_CATALOG = @db
        ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION
      `);
    return groupColumns(result.recordset, r => [r.t, {
      name: r.n,
      type: mapMssqlType(r.d),
      nullable: r.u === 'YES',
      primaryKey: r.k === 1
    }]);
  } finally {
    await pool.close();
  }
}

async function getOracleSchema({ host, port, serviceName, username, password }) {
  const oracledb = require('oracledb');
  const connectString = `${host}:${port || 1521}/${serviceName || 'XEPDB1'}`;
  const conn = await oracledb.getConnection({ user: username, password, connectString });
  try {
    const owner = username.toUpperCase();
    const keys = await conn.execute(
      `SELECT acc.table_name, acc.column_name
       FROM all_constraints c
       JOIN all_cons_columns acc ON c.constraint_name = acc.constraint_name AND c.owner = acc.owner
       WHERE c.constraint_type = 'P' AND c.owner = :owner`,
      [owner]
    );
    const primary = new Set(keys.rows.map(([table, column]) => `${table}.${column}`));
    const columns = await conn.execute(
      `SELECT ac.table_name, ac.column_name, ac.data_type, ac.nullable
       FROM all_tab_columns ac
       JOIN all_tables t ON t.owner = ac.owner AND t.table_name = ac.table_name
       WHERE ac.owner = :owner
       ORDER BY ac.table_name, ac.column_id`,
      [owner]
    );
    return groupColumns(columns.rows, ([table, column, dataType, nullable]) => [table, {
      name: column.toLowerCase(),
      type: mapOracleType(dataType),
      nullable: nullable === 'Y',
      primaryKey: primary.has(`${table}.${column}`)
    }]);
  } finally {
    await conn.close();
  }
}

// ─── Main export ──────────────────────────────────────────────────────────────

async function connectAndGetSchema(dbConfig) {
  switch (dbConfig.type) {
    case 'mysql':      return getMysqlSchema(dbConfig);
    case 'postgresql': return getPostgresSchema(dbConfig);
    case 'sqlite':     return getSqliteSchema(dbConfig);
    case 'mssql':      return getMssqlSchema(dbConfig);
    case 'oracle':     return getOracleSchema(dbConfig);
    default: throw new Error(`Unsupported database type: ${dbConfig.type}`);
  }
}

module.exports.connectAndGetSchema = connectAndGetSchema;
