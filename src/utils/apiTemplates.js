// API definition factories shared by the designer and the database import.

const { normalizeApi, isValidParam } = require('../generator/validate');

// Strictly increasing, so APIs created in the same millisecond stay unique.
let lastId = 0;
function nextApiId() {
  lastId = Math.max(lastId + 1, Date.now());
  return lastId;
}

// First of `base`, `base2`, `base3`… that no existing GET already uses.
function unusedPath(apis, base = '/resource') {
  const taken = new Set(apis.map(a => a.path));
  let path = base;
  for (let n = 2; taken.has(path); n++) path = base + n;
  return path;
}

// The CRUD set for one table. Item routes need a primary key (or an `id`
// column); composite keys get one path parameter per key column.
function crudTemplates(tableName, columns) {
  const schema = Object.fromEntries(columns.map(c => [c.name, c.type]));
  const writable = Object.fromEntries(columns.filter(c => !c.primaryKey).map(c => [c.name, c.type]));
  let keys = columns.filter(c => c.primaryKey);
  if (keys.length === 0) keys = columns.filter(c => c.name === 'id');
  const itemPath = `/${tableName}` + keys
    .map((c, i) => `/:${isValidParam(c.name) ? c.name : keys.length === 1 ? 'id' : `key${i + 1}`}`)
    .join('');

  const api = (method, path, description, requestSchema, responseSchema) => ({
    id: nextApiId(), method, path, description, requestSchema, responseSchema,
    tableName, tableColumns: columns
  });

  return [
    api('GET', `/${tableName}`, `取得所有 ${tableName}`, {}, schema),
    keys.length && api('GET', itemPath, `取得單筆 ${tableName}`, {}, schema),
    api('POST', `/${tableName}`, `建立 ${tableName}`, writable, schema),
    keys.length && api('PUT', itemPath, `更新 ${tableName}`, writable, schema),
    keys.length && api('DELETE', itemPath, `刪除 ${tableName}`, {}, { message: 'string' })
  ].filter(Boolean);
}

// Why a table cannot be turned into code, or null if it can.
function tableProblem(tableName, columns) {
  try {
    crudTemplates(tableName, columns).forEach(normalizeApi);
    return null;
  } catch (err) {
    return err.message;
  }
}

module.exports = { nextApiId, unusedPath, crudTemplates, tableProblem };
