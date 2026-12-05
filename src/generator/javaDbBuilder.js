// ─── Java Spring Boot database layer generator ───────────────────────────────

const { planEndpoint, subPathOf, PAGE_DEFAULT, PAGE_MAX } = require('./shared');
const { validateDbConfig, isLocalHost } = require('./validate');

// Values here are validated to contain no quotes or control characters.
const lit = value => JSON.stringify(String(value));

const QUOTE = {
  mysql:      n => `\`${n}\``,
  postgresql: n => `"${n}"`,
  sqlite:     n => `"${n}"`,
  mssql:      n => `[${n}]`,
  oracle:     n => n.toUpperCase()
};

// java.util.Properties treats backslash as an escape character.
const prop = value => String(value).replace(/\\/g, '\\\\');

// The password is never written to the project; it comes from DB_PASSWORD.
function buildJavaDbProps(dbConfig) {
  const d = validateDbConfig(dbConfig);
  const host = d.host || 'localhost';
  let url;
  switch (d.type) {
    case 'mysql':
      url = `jdbc:mysql://${host}:${d.port || 3306}/${d.database || 'mydb'}?serverTimezone=UTC${isLocalHost(d.host) ? '&allowPublicKeyRetrieval=true' : ''}`;
      break;
    case 'postgresql':
      url = `jdbc:postgresql://${host}:${d.port || 5432}/${d.database || 'mydb'}`;
      break;
    case 'sqlite':
      url = `jdbc:sqlite:${(d.filePath || './database.db').replace(/\\/g, '/')}`;
      break;
    case 'mssql':
      url = `jdbc:sqlserver://${host}:${d.port || 1433};databaseName={${d.database || 'mydb'}};encrypt=true;trustServerCertificate=${isLocalHost(d.host)}`;
      break;
    default:
      url = `jdbc:oracle:thin:@//${host}:${d.port || 1521}/${d.serviceName || 'XEPDB1'}`;
  }
  const lines = [`spring.datasource.url=\${DB_URL:${prop(url)}}`];
  if (d.type !== 'sqlite') {
    lines.push(`spring.datasource.username=\${DB_USER:${prop(d.username || '')}}`);
    lines.push('spring.datasource.password=${DB_PASSWORD:}');
  }
  lines.push(
    'spring.datasource.hikari.maximum-pool-size=${DB_POOL:10}',
    'spring.datasource.hikari.connection-timeout=5000',
    '# Access control: while API_KEY is empty only local requests are accepted.',
    'app.api-key=${API_KEY:}'
  );
  return lines.join('\n');
}

function buildApiKeyFilter(basePackage, cfg) {
  const ee = cfg.jakartaImport ? 'jakarta' : 'javax';
  return `package ${basePackage}.security;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Set;
import ${ee}.servlet.FilterChain;
import ${ee}.servlet.ServletException;
import ${ee}.servlet.http.HttpServletRequest;
import ${ee}.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** With API_KEY set every request must present it; otherwise local only. */
@Component
public class ApiKeyFilter extends OncePerRequestFilter {

    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "0:0:0:0:0:0:0:1", "::1");
    private static final Set<String> LOCAL_HOSTS = Set.of("localhost", "127.0.0.1", "[::1]");

    private final String apiKey;

    public ApiKeyFilter(@Value("\${app.api-key:}") String apiKey) {
        this.apiKey = apiKey;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (!allowed(request)) {
            response.setStatus(401);
            response.setContentType("application/json");
            response.getWriter().write("{\\"error\\":\\"Unauthorized\\"}");
            return;
        }
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Cache-Control", "no-store");
        chain.doFilter(request, response);
    }

    private boolean allowed(HttpServletRequest request) {
        if (!apiKey.isEmpty()) {
            String given = request.getHeader("X-API-Key");
            String auth = request.getHeader("Authorization");
            if (given == null && auth != null && auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
                given = auth.substring(7);
            }
            return given != null && MessageDigest.isEqual(
                    given.getBytes(StandardCharsets.UTF_8), apiKey.getBytes(StandardCharsets.UTF_8));
        }
        // The Host check blocks DNS-rebinding attacks from a browser.
        return LOOPBACK.contains(request.getRemoteAddr())
                && LOCAL_HOSTS.contains(request.getServerName().toLowerCase())
                && request.getHeader("X-Forwarded-For") == null;
    }
}
`;
}

const javaKeyType = type => (type === 'int' ? 'Long' : 'String');

function columnArray(name, columns, q) {
  const rows = columns.map(c => `        {${lit(c.name)}, ${lit(q(c.name))}}`).join(',\n');
  return `    private static final String[][] ${name} = {\n${rows}\n    };\n\n`;
}

const HELPERS = `    // Keeps only known columns from the body; 'fill' sends null for missing ones.
    private static List<String[]> pick(Map<String, Object> body, String[][] columns, boolean fill) {
        List<String[]> used = new ArrayList<>();
        boolean any = false;
        for (String[] column : columns) {
            boolean present = body.containsKey(column[0]);
            any |= present;
            if (present || fill) used.add(column);
        }
        if (!any) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "No recognised fields in body");
        return used;
    }

    private static List<Object> values(Map<String, Object> body, List<String[]> used) {
        List<Object> values = new ArrayList<>();
        for (String[] column : used) {
            Object value = body.get(column[0]);
            if (value instanceof Map || value instanceof List) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, column[0] + " must be a scalar value");
            }
            values.add(value);
        }
        return values;
    }

    private static Map<String, Object> echo(List<String[]> used, List<Object> values) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < used.size(); i++) result.put(used.get(i)[0], values.get(i));
        return result;
    }
`;

// `stub` renders endpoints of the resource that are not bound to a table.
function buildJavaDbController(resource, endpoints, dbConfig, basePackage, className, actions, stub) {
  const type = validateDbConfig(dbConfig).type;
  const q = QUOTE[type];
  const offsetFetch = type === 'mssql' || type === 'oracle';
  const constants = new Map();
  let methods = '';

  // One constant per distinct column list.
  const constant = columns => {
    const key = columns.map(c => c.name).join(',');
    if (!constants.has(key)) constants.set(key, { name: `COLUMNS_${constants.size + 1}`, columns });
    return constants.get(key).name;
  };

  endpoints.forEach((ep, index) => {
    const action = actions[index];
    const plan = planEndpoint(ep);
    const subPath = subPathOf(ep.path, resource).replace(/:(\w+)/g, '{$1}');
    const annotation = { GET: '@GetMapping', POST: '@PostMapping', PUT: '@PutMapping', PATCH: '@PatchMapping', DELETE: '@DeleteMapping' }[ep.method];
    if (ep.description) methods += `    // ${ep.description}\n`;
    methods += `    ${annotation}${subPath ? `("${subPath}")` : ''}\n`;
    if (!plan) {
      methods += stub(ep, action) + '\n';
      return;
    }

    const table = q(plan.table);
    const params = plan.keys.map(k => `@PathVariable("${k.param}") ${javaKeyType(k.type)} ${k.param}`);
    const where = plan.keys.map(k => `${q(k.column)} = ?`).join(' AND ');
    const keyArgs = plan.keys.map(k => k.param).join(', ');
    const body = [];
    const notFound = 'return ResponseEntity.notFound().build();';

    if (plan.kind === 'list') {
      params.push(`@RequestParam(name = "limit", defaultValue = "${PAGE_DEFAULT}") int limit`);
      params.push('@RequestParam(name = "offset", defaultValue = "0") long offset');
      if (plan.cursor) params.push(`@RequestParam(name = "after", required = false) ${javaKeyType(plan.cursor.type)} after`);
      const order = plan.orderBy.length ? plan.orderBy.map(q).join(', ') : (type === 'mssql' ? '(SELECT NULL)' : type === 'oracle' ? '1' : '');
      const tail = (order ? ` ORDER BY ${order}` : '') +
        (offsetFetch ? ' OFFSET ? ROWS FETCH NEXT ? ROWS ONLY' : ' LIMIT ? OFFSET ?');
      const pageArgs = offsetFetch ? 'offset, size' : 'size, offset';
      body.push('if (limit < 1 || offset < 0) return ResponseEntity.badRequest().body(Map.of("error", "limit/offset out of range"));');
      body.push(`int size = Math.min(limit, ${PAGE_MAX});`);
      if (plan.cursor) {
        body.push('if (after != null) {');
        body.push(`    return ResponseEntity.ok(jdbc.queryForList(${lit(`SELECT * FROM ${table} WHERE ${q(plan.cursor.name)} > ?${tail}`)}, after, ${pageArgs}));`);
        body.push('}');
      }
      body.push(`return ResponseEntity.ok(jdbc.queryForList(${lit(`SELECT * FROM ${table}${tail}`)}, ${pageArgs}));`);
    } else if (plan.kind === 'get') {
      body.push(`List<Map<String, Object>> rows = jdbc.queryForList(${lit(`SELECT * FROM ${table} WHERE ${where}`)}, ${keyArgs});`);
      body.push(`if (rows.isEmpty()) ${notFound}`, 'return ResponseEntity.ok(rows.get(0));');
    } else if (plan.kind === 'create') {
      params.push('@RequestBody Map<String, Object> body');
      body.push(`List<String[]> used = pick(body, ${constant(plan.insertable)}, false);`);
      body.push('List<Object> values = values(body, used);');
      body.push(`String sql = ${lit(`INSERT INTO ${table} (`)} + used.stream().map(c -> c[1]).collect(Collectors.joining(", "))`);
      body.push('        + ") VALUES (" + String.join(", ", Collections.nCopies(used.size(), "?")) + ")";');
      body.push('jdbc.update(sql, values.toArray());', 'return ResponseEntity.status(201).body(echo(used, values));');
    } else if (plan.kind === 'replace' || plan.kind === 'patch') {
      if (!plan.updatable.length) {
        body.push('return ResponseEntity.badRequest().body(Map.of("error", "No updatable columns"));');
      } else {
        params.push('@RequestBody Map<String, Object> body');
        body.push(`List<String[]> used = pick(body, ${constant(plan.updatable)}, ${plan.kind === 'replace'});`);
        body.push('List<Object> values = values(body, used);');
        body.push(`String sql = ${lit(`UPDATE ${table} SET `)} + used.stream().map(c -> c[1] + " = ?").collect(Collectors.joining(", "))`);
        body.push(`        + ${lit(` WHERE ${where}`)};`);
        body.push('List<Object> args = new ArrayList<>(values);');
        plan.keys.forEach(k => body.push(`args.add(${k.param});`));
        body.push(`if (jdbc.update(sql, args.toArray()) == 0) ${notFound}`, 'return ResponseEntity.ok(echo(used, values));');
      }
    } else {
      body.push(`if (jdbc.update(${lit(`DELETE FROM ${table} WHERE ${where}`)}, ${keyArgs}) == 0) ${notFound}`);
      body.push('return ResponseEntity.ok(Map.of("message", "Deleted"));');
    }

    methods += `    public ResponseEntity<?> ${action}(${params.join(', ')}) {\n`;
    methods += body.map(l => '        ' + l).join('\n') + '\n    }\n\n';
  });

  const imports = [
    'java.util.ArrayList', 'java.util.Collections', 'java.util.LinkedHashMap', 'java.util.List',
    'java.util.Map', 'java.util.stream.Collectors',
    'org.springframework.http.HttpStatus', 'org.springframework.http.ResponseEntity',
    'org.springframework.jdbc.core.JdbcTemplate', 'org.springframework.web.bind.annotation.*',
    'org.springframework.web.server.ResponseStatusException'
  ].map(i => `import ${i};`).join('\n');

  const columnConstants = [...constants.values()].map(c => columnArray(c.name, c.columns, q)).join('');

  return `package ${basePackage}.controller;

${imports}

@RestController
@RequestMapping("/${resource}")
public class ${className}Controller {

${columnConstants}    private final JdbcTemplate jdbc;

    public ${className}Controller(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

${methods}${HELPERS}}
`;
}

module.exports = { buildJavaDbProps, buildApiKeyFilter, buildJavaDbController };
