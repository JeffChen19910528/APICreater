// ─── Shared helpers used by every language builder ───────────────────────────
// Kept dependency-free (no `fs`/`path`) so it can be bundled for the browser
// preview as well as required directly by the Electron main process.

function resourceOf(path) {
  return path.replace(/^\//, '').split('/')[0] || 'index';
}

function groupByResource(apis) {
  const groups = {};
  for (const api of apis) {
    const resource = resourceOf(api.path);
    if (!Object.hasOwn(groups, resource)) groups[resource] = [];
    groups[resource].push(api);
  }
  return groups;
}

// Path relative to the resource prefix ('' for the collection itself).
function subPathOf(path, resource) {
  const prefix = '/' + resource;
  if (path === prefix || path === '/') return '';
  return path.startsWith(prefix + '/') ? path.slice(prefix.length) : path;
}

function pathParams(path) {
  return (path.match(/:\w+/g) || []).map(p => p.slice(1));
}

// Returns `name`, or `name2`, `name3`… if already taken.
function uniqueName(name, used) {
  let candidate = name;
  for (let n = 2; used.has(candidate); n++) candidate = name + n;
  used.add(candidate);
  return candidate;
}

// ─── Database operation planning ─────────────────────────────────────────────
// Decides once, for every language, what a table-backed endpoint does.

function planEndpoint(endpoint) {
  const { tableName } = endpoint;
  if (!tableName) return null;

  const method = endpoint.method.toUpperCase();
  const path = endpoint.fullPath || endpoint.path;
  const params = pathParams(path);
  const columns = endpoint.tableColumns || [];
  const primary = columns.filter(c => c.primaryKey);
  const idColumn = columns.find(c => c.name === 'id') ||
    (columns.length === 0 ? { name: 'id', type: 'int' } : null);
  const keyColumns = primary.length > 0 ? primary : (idColumn ? [idColumn] : []);

  let kind;
  if (method === 'POST') kind = 'create';
  else if (method === 'GET') kind = params.length === 0 ? 'list' : 'get';
  else kind = { PUT: 'replace', PATCH: 'patch', DELETE: 'delete' }[method];

  let keys = [];
  if (kind !== 'list' && kind !== 'create') {
    if (keyColumns.length === 0 || params.length !== keyColumns.length) {
      throw new Error(
        `${method} ${path}：路徑參數數量必須等於資料表 ${tableName} 的主鍵欄位數（${keyColumns.length}）`
      );
    }
    keys = keyColumns.map((column, i) => ({ column: column.name, type: column.type, param: params[i] }));
  }

  return {
    kind,
    table: tableName,
    keys,
    orderBy: keyColumns.map(c => c.name),
    // Keyset pagination (`?after=`) needs exactly one unique, ordered column.
    cursor: keyColumns.length === 1 ? keyColumns[0] : null,
    insertable: columns,
    updatable: columns.filter(c => !keyColumns.some(k => k.name === c.name))
  };
}

const PAGE_DEFAULT = 100;
const PAGE_MAX = 1000;

module.exports = {
  resourceOf,
  groupByResource,
  subPathOf,
  pathParams,
  uniqueName,
  planEndpoint,
  PAGE_DEFAULT,
  PAGE_MAX
};
