// ─── C# ASP.NET Core database layer generator ────────────────────────────────

const { planEndpoint, subPathOf, PAGE_DEFAULT, PAGE_MAX } = require('./shared');
const { validateDbConfig, isLocalHost } = require('./validate');

// Values here are validated to contain no quotes or control characters.
const lit = value => JSON.stringify(String(value));

// Pinned (no floating `*`) to releases that still support the older targets.
const CSHARP_DB_PACKAGES = {
  mysql:      { name: 'MySqlConnector', version: '2.6.1' },
  postgresql: { name: 'Npgsql', version: '8.0.7', legacy: '4.1.14' },
  sqlite:     { name: 'Microsoft.Data.Sqlite', version: '9.0.9', legacy: '8.0.20',
                extra: { name: 'SQLitePCLRaw.bundle_e_sqlite3', version: '3.0.2' } },
  mssql:      { name: 'Microsoft.Data.SqlClient', version: '5.2.3',
                legacyExtra: { name: 'System.Formats.Asn1', version: '8.0.2' } },
  oracle:     { name: 'Oracle.ManagedDataAccess.Core', version: '3.21.180' }
};
const DAPPER_VERSION = '2.1.66';

const CSHARP_DB_NAMESPACES = {
  mysql:      'MySqlConnector',
  postgresql: 'Npgsql',
  sqlite:     'Microsoft.Data.Sqlite',
  mssql:      'Microsoft.Data.SqlClient',
  oracle:     'Oracle.ManagedDataAccess.Client'
};

const CSHARP_DB_CLASS = {
  mysql:      'MySqlConnection',
  postgresql: 'NpgsqlConnection',
  sqlite:     'SqliteConnection',
  mssql:      'SqlConnection',
  oracle:     'OracleConnection'
};

const QUOTE = {
  mysql:      n => `\`${n}\``,
  postgresql: n => `"${n}"`,
  sqlite:     n => `"${n}"`,
  mssql:      n => `[${n}]`,
  oracle:     n => n.toUpperCase()
};

function buildPackageRefs(dbConfig, legacy) {
  const pkg = CSHARP_DB_PACKAGES[dbConfig.type];
  const refs = [
    { name: pkg.name, version: (legacy && pkg.legacy) || pkg.version },
    ...(pkg.extra ? [pkg.extra] : []),
    ...(legacy && pkg.legacyExtra ? [pkg.legacyExtra] : []),
    { name: 'Dapper', version: DAPPER_VERSION }
  ];
  return refs.map(r => `    <PackageReference Include="${r.name}" Version="${r.version}" />\n`).join('');
}

// The password is never written to the project; it comes from DB_PASSWORD.
function buildCsharpConnString(dbConfig) {
  const d = validateDbConfig(dbConfig);
  const host = d.host || 'localhost';
  switch (d.type) {
    case 'mysql':
      return `Server=${host};Port=${d.port || 3306};Database=${d.database || 'mydb'};User ID=${d.username || 'root'};${isLocalHost(d.host) ? 'AllowPublicKeyRetrieval=True;' : ''}`;
    case 'postgresql':
      return `Host=${host};Port=${d.port || 5432};Database=${d.database || 'mydb'};Username=${d.username || 'postgres'};`;
    case 'sqlite':
      return `Data Source=${(d.filePath || './database.db').replace(/\\/g, '/')};`;
    case 'mssql':
      return `Server=${host},${d.port || 1433};Database=${d.database || 'mydb'};User Id=${d.username || 'sa'};Encrypt=True;TrustServerCertificate=${isLocalHost(d.host) ? 'True' : 'False'};`;
    default:
      return `Data Source=${host}:${d.port || 1521}/${d.serviceName || 'XEPDB1'};User Id=${d.username || 'hr'};`;
  }
}

// Statements that register the IDbConnection; `config` and `services` differ
// between minimal hosting and the Startup class.
function buildRegistration(dbConfig, config, services, indent) {
  const dbClass = CSHARP_DB_CLASS[dbConfig.type];
  const lines = [
    '// Database connection (password supplied through the DB_PASSWORD variable)',
    `var connectionString = ${config}.GetConnectionString("DefaultConnection");`,
    'var dbPassword = Environment.GetEnvironmentVariable("DB_PASSWORD");',
    'if (!string.IsNullOrEmpty(dbPassword))',
    '{',
    '    var csb = new System.Data.Common.DbConnectionStringBuilder { ConnectionString = connectionString };',
    '    csb["Password"] = dbPassword;',
    '    connectionString = csb.ConnectionString;',
    '}',
    `${services}.AddScoped<System.Data.IDbConnection>(_ => new ${dbClass}(connectionString));`
  ];
  return lines.map(l => indent + l).join('\n') + '\n';
}

function buildApiKeyGuard(namespace) {
  return `using System;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;

namespace ${namespace}.Security
{
    /// With API_KEY set every request must present it; otherwise local only.
    public static class ApiKeyGuard
    {
        public static async Task Invoke(HttpContext context, Func<Task> next)
        {
            if (!Allowed(context))
            {
                context.Response.StatusCode = 401;
                context.Response.ContentType = "application/json";
                await context.Response.WriteAsync("{\\"error\\":\\"Unauthorized\\"}");
                return;
            }
            context.Response.Headers["X-Content-Type-Options"] = "nosniff";
            context.Response.Headers["Cache-Control"] = "no-store";
            await next();
        }

        private static bool Allowed(HttpContext context)
        {
            var key = Environment.GetEnvironmentVariable("API_KEY");
            var headers = context.Request.Headers;
            if (!string.IsNullOrEmpty(key))
            {
                var given = headers["X-API-Key"].ToString();
                var auth = headers["Authorization"].ToString();
                if (given.Length == 0 && auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
                    given = auth.Substring(7);
                return CryptographicOperations.FixedTimeEquals(Hash(given), Hash(key));
            }
            // The Host check blocks DNS-rebinding attacks from a browser.
            var host = context.Request.Host.Host.ToLowerInvariant();
            var remote = context.Connection.RemoteIpAddress;
            return remote != null && IPAddress.IsLoopback(remote)
                && (host == "localhost" || host == "127.0.0.1" || host == "[::1]")
                && !headers.ContainsKey("X-Forwarded-For");
        }

        private static byte[] Hash(string value)
        {
            using var sha = SHA256.Create();
            return sha.ComputeHash(Encoding.UTF8.GetBytes(value));
        }
    }
}
`;
}

const csKeyType = type => (type === 'int' ? 'long' : 'string');

function columnArray(name, columns, q, indent) {
  const rows = columns.map(c => `${indent}    (${lit(c.name)}, ${lit(q(c.name))}, ${c.type === 'object' || c.type === 'array'})`).join(',\n');
  return `${indent}private static readonly (string Field, string Column, bool Structured)[] ${name} =\n${indent}{\n${rows}\n${indent}};\n\n`;
}

const HELPERS = `// Keeps only known columns from the body; 'fill' sends null for missing ones.
private static bool TryPick(Dictionary<string, JsonElement> body, (string Field, string Column, bool Structured)[] columns,
    bool fill, out List<(string Field, string Column, bool Structured)> used, out DynamicParameters values)
{
    used = new List<(string Field, string Column, bool Structured)>();
    values = new DynamicParameters();
    var any = false;
    foreach (var column in columns)
    {
        var present = body.TryGetValue(column.Field, out var element);
        if (!present && !fill) continue;
        any |= present;
        var kind = present ? element.ValueKind : JsonValueKind.Null;
        if (!column.Structured && (kind == JsonValueKind.Object || kind == JsonValueKind.Array)) return false;
        values.Add("c" + used.Count, present ? ToValue(element) : null);
        used.Add(column);
    }
    return any;
}

private static object ToValue(JsonElement e)
{
    switch (e.ValueKind)
    {
        case JsonValueKind.String: return e.GetString();
        case JsonValueKind.Number:
            if (e.TryGetInt64(out var whole)) return whole;
            return e.GetDecimal();
        case JsonValueKind.True: return true;
        case JsonValueKind.False: return false;
        case JsonValueKind.Null: return null;
        default: return e.GetRawText();
    }
}

private static Dictionary<string, object> Echo(List<(string Field, string Column, bool Structured)> used, DynamicParameters values)
{
    var result = new Dictionary<string, object>();
    for (var i = 0; i < used.Count; i++) result[used[i].Field] = values.Get<object>("c" + i);
    return result;
}`;

// `stub` renders endpoints of the resource that are not bound to a table.
function buildCsharpDbController({ resource, endpoints, dbConfig, namespace, className, actions, minimalHosting, stub }) {
  const type = validateDbConfig(dbConfig).type;
  const q = QUOTE[type];
  const at = type === 'oracle' ? ':' : '@';
  const offsetFetch = type === 'mssql' || type === 'oracle';
  const indent = minimalHosting ? '    ' : '        ';
  const constants = new Map();
  let methods = '';

  const constant = columns => {
    const key = columns.map(c => c.name).join(',');
    if (!constants.has(key)) constants.set(key, { name: `Columns${constants.size + 1}`, columns });
    return constants.get(key).name;
  };

  endpoints.forEach((ep, index) => {
    const action = actions[index];
    const plan = planEndpoint(ep);
    const subPath = subPathOf(ep.path, resource).replace(/:(\w+)/g, '{$1}').replace(/^\//, '');
    const attribute = { GET: 'HttpGet', POST: 'HttpPost', PUT: 'HttpPut', PATCH: 'HttpPatch', DELETE: 'HttpDelete' }[ep.method];
    if (ep.description) methods += `${indent}// ${ep.description}\n`;
    methods += `${indent}[${attribute}${subPath ? `("${subPath}")` : ''}]\n`;
    if (!plan) {
      methods += stub(ep, action, indent) + '\n';
      return;
    }

    const table = q(plan.table);
    const params = plan.keys.map(k => `[FromRoute] ${csKeyType(k.type)} ${k.param}`);
    const where = plan.keys.map((k, i) => `${q(k.column)} = ${at}k${i}`).join(' AND ');
    const keyObject = `new { ${plan.keys.map((k, i) => `k${i} = ${k.param}`).join(', ')} }`;
    const body = [];

    if (plan.kind === 'list') {
      params.push(`[FromQuery] int limit = ${PAGE_DEFAULT}`, '[FromQuery] long offset = 0');
      if (plan.cursor) params.push(plan.cursor.type === 'int' ? '[FromQuery] long? after = null' : '[FromQuery] string after = ""');
      const order = plan.orderBy.length ? plan.orderBy.map(q).join(', ') : (type === 'mssql' ? '(SELECT NULL)' : type === 'oracle' ? '1' : '');
      const tail = (order ? ` ORDER BY ${order}` : '') +
        (offsetFetch ? ` OFFSET ${at}skip ROWS FETCH NEXT ${at}take ROWS ONLY` : ` LIMIT ${at}take OFFSET ${at}skip`);
      body.push('if (limit < 1 || offset < 0) return BadRequest(new { error = "limit/offset out of range" });');
      body.push(`var take = Math.Min(limit, ${PAGE_MAX});`);
      if (plan.cursor) {
        body.push(plan.cursor.type === 'int' ? 'if (after != null)' : 'if (!string.IsNullOrEmpty(after))');
        body.push(`    return Ok(await _db.QueryAsync(${lit(`SELECT * FROM ${table} WHERE ${q(plan.cursor.name)} > ${at}after${tail}`)}, new { after, take, skip = offset }));`);
      }
      body.push(`return Ok(await _db.QueryAsync(${lit(`SELECT * FROM ${table}${tail}`)}, new { take, skip = offset }));`);
    } else if (plan.kind === 'get') {
      body.push(`var item = await _db.QueryFirstOrDefaultAsync(${lit(`SELECT * FROM ${table} WHERE ${where}`)}, ${keyObject});`);
      body.push('if (item == null) return NotFound();', 'return Ok(item);');
    } else if (plan.kind === 'create') {
      params.push('[FromBody] Dictionary<string, JsonElement> body');
      body.push(`if (!TryPick(body, ${constant(plan.insertable)}, false, out var used, out var values))`);
      body.push('    return BadRequest(new { error = "No recognised fields or invalid value in body" });');
      body.push(`var sql = ${lit(`INSERT INTO ${table} (`)} + string.Join(", ", used.Select(c => c.Column))`);
      body.push(`    + ") VALUES (" + string.Join(", ", used.Select((c, i) => "${at}c" + i)) + ")";`);
      body.push('await _db.ExecuteAsync(sql, values);', 'return StatusCode(201, Echo(used, values));');
    } else if (plan.kind === 'replace' || plan.kind === 'patch') {
      if (!plan.updatable.length) {
        body.push('await Task.CompletedTask;', 'return BadRequest(new { error = "No updatable columns" });');
      } else {
        params.push('[FromBody] Dictionary<string, JsonElement> body');
        body.push(`if (!TryPick(body, ${constant(plan.updatable)}, ${plan.kind === 'replace'}, out var used, out var values))`);
        body.push('    return BadRequest(new { error = "No recognised fields or invalid value in body" });');
        body.push(`var sql = ${lit(`UPDATE ${table} SET `)} + string.Join(", ", used.Select((c, i) => c.Column + " = ${at}c" + i))`);
        body.push(`    + ${lit(` WHERE ${where}`)};`);
        body.push('var result = Echo(used, values);');
        plan.keys.forEach((k, i) => body.push(`values.Add("k${i}", ${k.param});`));
        body.push('if (await _db.ExecuteAsync(sql, values) == 0) return NotFound();', 'return Ok(result);');
      }
    } else {
      body.push(`if (await _db.ExecuteAsync(${lit(`DELETE FROM ${table} WHERE ${where}`)}, ${keyObject}) == 0) return NotFound();`);
      body.push('return Ok(new { message = "Deleted" });');
    }

    methods += `${indent}public async Task<IActionResult> ${action}(${params.join(', ')})\n${indent}{\n`;
    methods += body.map(l => `${indent}    ${l}`).join('\n') + `\n${indent}}\n\n`;
  });

  const usings = [
    'System', 'System.Collections.Generic', 'System.Data', 'System.Linq', 'System.Text.Json',
    'System.Threading.Tasks', 'Dapper', 'Microsoft.AspNetCore.Mvc'
  ].map(u => `using ${u};`).join('\n');
  const columnConstants = [...constants.values()].map(c => columnArray(c.name, c.columns, q, indent)).join('');
  const members = `${columnConstants}${indent}private readonly IDbConnection _db;\n` +
    `${indent}public ${className}Controller(IDbConnection db) => _db = db;\n\n` +
    methods + HELPERS.split('\n').map(l => (l ? indent + l : l)).join('\n') + '\n';

  if (minimalHosting) {
    return `#nullable disable\n${usings}\n\nnamespace ${namespace}.Controllers;\n\n[ApiController]\n[Route("${resource}")]\npublic class ${className}Controller : ControllerBase\n{\n${members}}\n`;
  }
  return `${usings}\n\nnamespace ${namespace}.Controllers\n{\n    [ApiController]\n    [Route("${resource}")]\n    public class ${className}Controller : ControllerBase\n    {\n${members}    }\n}\n`;
}

module.exports = {
  CSHARP_DB_NAMESPACES,
  buildPackageRefs,
  buildCsharpConnString,
  buildRegistration,
  buildApiKeyGuard,
  buildCsharpDbController
};
