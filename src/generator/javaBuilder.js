// ─── Java Spring Boot Code Generator ─────────────────────────────────────────

const { groupByResource, subPathOf, pathParams, uniqueName } = require('./shared');
const { buildJavaDbProps, buildApiKeyFilter, buildJavaDbController } = require('./javaDbBuilder');

// ─── Version Configurations ───────────────────────────────────────────────────

const JAVA_VERSION_CONFIG = {
  springboot3: {
    springBootVersion: '3.5.16',
    javaVersion: '17',
    groupId: '',          // filled at runtime
    jakartaImport: true,  // Spring Boot 3 uses jakarta.*
    label: 'Spring Boot 3.5 (Java 17)',
    securityOverrides: {
      'tomcat.version': '10.1.62',
      'jackson-bom.version': '2.21.9',
      'log4j2.version': '2.25.5',
      'commons-lang3.version': '3.18.0',
      'postgresql.version': '42.7.15'
    }
  },
  springboot2: {
    springBootVersion: '2.7.18',
    javaVersion: '11',
    groupId: '',
    jakartaImport: false, // Spring Boot 2 uses javax.*
    label: 'Spring Boot 2.7 (Java 11)',
    securityOverrides: {
      'tomcat.version': '9.0.124',
      'spring-framework.version': '5.3.39',
      'jackson-bom.version': '2.18.12',
      'logback.version': '1.2.13',
      'snakeyaml.version': '1.33',
      'log4j2.version': '2.25.5',
      'commons-lang3.version': '3.18.0',
      'postgresql.version': '42.7.15'
    }
  }
};

// ─── Type Mapping ─────────────────────────────────────────────────────────────

function toJavaType(val) {
  if (typeof val === 'object' && val !== null) return 'Object';
  switch (val) {
    case 'string':  return 'String';
    case 'int':     return 'Integer';
    case 'number':  return 'Double';
    case 'boolean': return 'Boolean';
    case 'array':   return 'java.util.List<Object>';
    default:        return 'Object';
  }
}

function toJavaDefault(val) {
  if (typeof val === 'object' && val !== null) return 'null';
  switch (val) {
    case 'string':  return '"example"';
    case 'int':     return '0';
    case 'number':  return '0.0';
    case 'boolean': return 'false';
    case 'array':   return 'new java.util.ArrayList<>()';
    default:        return 'null';
  }
}

// ─── Naming helpers ───────────────────────────────────────────────────────────

function toPascal(str) {
  return str.split(/[_\-./\s]/).map(s => s.charAt(0).toUpperCase() + s.slice(1)).join('');
}

function toCamel(str) {
  const p = toPascal(str);
  return p.charAt(0).toLowerCase() + p.slice(1);
}

const JAVA_KEYWORDS = new Set((
  'abstract assert boolean break byte case catch char class const continue default do double else enum ' +
  'extends false final finally float for goto if implements import instanceof int interface long native ' +
  'new null package private protected public return short static strictfp super switch synchronized this ' +
  'throw throws transient true try void volatile while'
).split(' '));

// A field name that is never a reserved word.
function toField(key) {
  const name = toCamel(key) || key;
  // `class` is also excluded because getClass() is final on java.lang.Object.
  return JAVA_KEYWORDS.has(name) ? name + '_' : name;
}

function toPackageName(str) {
  return str.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function toActionName(method, path) {
  const parts = path.replace(/^\//, '').split('/').map(p =>
    p.startsWith(':') ? 'By' + toPascal(p.slice(1)) : toPascal(p)
  );
  return toCamel(method.toLowerCase()) + parts.slice(1).join('');
}

function toSpringPath(path) {
  return path.replace(/:(\w+)/g, '{$1}');
}

function httpAnnotation(method) {
  return {
    GET:    '@GetMapping',
    POST:   '@PostMapping',
    PUT:    '@PutMapping',
    PATCH:  '@PatchMapping',
    DELETE: '@DeleteMapping'
  }[method] || '@GetMapping';
}

// ─── Build POJO fields ────────────────────────────────────────────────────────

function buildFields(schema, indent = '    ') {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) return '';
  return Object.entries(schema).map(([key, val]) => {
    const jType = toJavaType(val);
    const defVal = toJavaDefault(val);
    return `${indent}private ${jType} ${toField(key)} = ${defVal};`;
  }).join('\n');
}

function buildGettersSetters(schema, indent = '    ') {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) return '';
  return Object.entries(schema).map(([key, val]) => {
    const jType = toJavaType(val);
    const fieldName = toField(key);
    const propName = fieldName.charAt(0).toUpperCase() + fieldName.slice(1);
    return [
      `${indent}public ${jType} get${propName}() { return ${fieldName}; }`,
      `${indent}public void set${propName}(${jType} ${fieldName}) { this.${fieldName} = ${fieldName}; }`
    ].join('\n');
  }).join('\n\n');
}

function buildReturnMap(schema) {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) {
    return 'java.util.Map.of("message", "ok")';
  }
  const entries = Object.entries(schema).map(([k, v]) => {
    return `"${toCamel(k)}", ${toJavaDefault(v)}`;
  });
  // Map.of supports up to 10 key-value pairs
  if (entries.length <= 10) {
    return `java.util.Map.of(${entries.join(', ')})`;
  }
  // Fallback for larger maps
  const lines = entries.map(e => `            map.put(${e});`).join('\n');
  return `(java.util.function.Supplier<java.util.Map<String,Object>>) (() -> {\n` +
    `            java.util.Map<String,Object> map = new java.util.LinkedHashMap<>();\n` +
    `${lines}\n            return map;\n        }).get()`;
}

// ─── DB dependencies ──────────────────────────────────────────────────────────

const dependency = (groupId, artifactId, version) => `    <dependency>
      <groupId>${groupId}</groupId>
      <artifactId>${artifactId}</artifactId>${version ? `\n      <version>${version}</version>` : ''}
      <scope>runtime</scope>
    </dependency>`;

const JAVA_DB_DEPS = {
  mysql:      dependency('com.mysql', 'mysql-connector-j'),
  postgresql: dependency('org.postgresql', 'postgresql'),
  sqlite:     dependency('org.xerial', 'sqlite-jdbc', '3.50.3.0'),
  mssql:      dependency('com.microsoft.sqlserver', 'mssql-jdbc'),
  oracle:     dependency('com.oracle.database.jdbc', 'ojdbc11', '23.9.0.25.07')
};

const JAVA_SPRING_JDBC_DEP = `    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-jdbc</artifactId>
    </dependency>`;

// ─── pom.xml ──────────────────────────────────────────────────────────────────

function buildPom(groupId, artifactId, cfg, dbConfig) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0
             https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>

  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>${cfg.springBootVersion}</version>
    <relativePath/>
  </parent>

  <groupId>${groupId}</groupId>
  <artifactId>${artifactId}</artifactId>
  <version>0.0.1-SNAPSHOT</version>
  <name>${artifactId}</name>
  <description>Generated by API Generator — ${cfg.label}</description>

  <properties>
    <java.version>${cfg.javaVersion}</java.version>
    <!-- Patched releases ahead of the versions the Spring Boot parent pins. -->
${Object.entries(cfg.securityOverrides).map(([name, version]) => `    <${name}>${version}</${name}>`).join('\n')}
  </properties>

  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springdoc</groupId>
      <artifactId>${cfg.jakartaImport ? 'springdoc-openapi-starter-webmvc-ui' : 'springdoc-openapi-ui'}</artifactId>
      <version>${cfg.springBootVersion.startsWith('3') ? '2.8.17' : '1.8.0'}</version>
    </dependency>
    ${dbConfig ? JAVA_SPRING_JDBC_DEP + '\n    ' + (JAVA_DB_DEPS[dbConfig.type] || '') : ''}
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-test</artifactId>
      <scope>test</scope>
    </dependency>
  </dependencies>

  <build>
    <plugins>
      <plugin>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-maven-plugin</artifactId>
      </plugin>
    </plugins>
  </build>
</project>
`;
}

function buildDbStub(ep, action) {
  const params = pathParams(ep.path).map(p => `@PathVariable("${p}") String ${p}`).join(', ');
  return `    public ResponseEntity<?> ${action}(${params}) {\n        // TODO: implement logic\n` +
    `        return ResponseEntity.ok(${buildReturnMap(ep.responseSchema)});\n    }\n`;
}

// ─── Main builder ─────────────────────────────────────────────────────────────

function buildJavaFiles(apis, projectName, version = 'springboot3', dbConfig = null) {
  const cfg = JAVA_VERSION_CONFIG[version] || JAVA_VERSION_CONFIG.springboot3;
  const files = {};
  const groups = groupByResource(apis);

  const artifactId = projectName.toLowerCase().replace(/[^a-z0-9\-]/g, '-');
  const packageName = toPackageName(projectName);
  const groupId = `com.${JAVA_KEYWORDS.has(packageName) ? packageName + 'app' : packageName}`;
  const basePackage = `${groupId}`;
  const basePath = `src/main/java/${basePackage.replace(/\./g, '/')}`;

  // ── pom.xml ──
  files['pom.xml'] = buildPom(groupId, artifactId, cfg, dbConfig);

  // ── Application.java ──
  files[`${basePath}/Application.java`] = `package ${basePackage};

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class Application {
    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }
}
`;

  // ── application.properties ──
  const dbProps = dbConfig ? '\n' + buildJavaDbProps(dbConfig) : '';
  if (dbConfig) {
    files[`${basePath}/security/ApiKeyFilter.java`] = buildApiKeyFilter(basePackage, cfg);
    files['.gitignore'] = 'target/\n.env\n';
  }
  files['src/main/resources/application.properties'] = `# Generated by API Generator — ${cfg.label}
server.port=8080
spring.application.name=${projectName}
springdoc.api-docs.path=/api-docs
springdoc.swagger-ui.path=/swagger-ui.html${dbProps}
`;

  // ── README.md ──
  files['README.md'] = `# ${projectName}

Generated by **API Generator** — ${cfg.label}.

## Requirements

- Java ${cfg.javaVersion}+
- Maven 3.6+

## Getting Started

\`\`\`bash
mvn spring-boot:run
\`\`\`

Swagger UI: http://localhost:8080/swagger-ui.html
${dbConfig ? `
## Security

- Set \`DB_PASSWORD\` in the environment; it is not stored in the project.
- Set \`API_KEY\` and send it as \`X-API-Key\`. While empty, only local requests are accepted.
` : ''}

## Endpoints

${apis.map(api => `### ${api.method} \`${api.path}\`\n${api.description ? `> ${api.description}\n` : ''}`).join('\n')}
`;

  for (const [resource, endpoints] of Object.entries(groups)) {
    const ctrl = toPascal(resource);
    const controllerPkg = `${basePackage}.controller`;
    const modelPkg = `${basePackage}.model`;
    const controllerPath = `${basePath}/controller`;
    const modelPath = `${basePath}/model`;
    const hasTableEndpoint = endpoints.some(ep => ep.tableName);

    const usedNames = new Set();
    const actions = endpoints.map(ep => uniqueName(toActionName(ep.method, ep.path), usedNames));
    // All models share one package, so class names carry the resource.
    const models = actions.map(action => ctrl + toPascal(action));

    // Use JdbcTemplate controller if dbConfig + table endpoints
    if (dbConfig && hasTableEndpoint) {
      files[`${controllerPath}/${ctrl}Controller.java`] =
        buildJavaDbController(resource, endpoints, dbConfig, basePackage, ctrl, actions, buildDbStub);
      continue;
    }

    // ── Model POJOs ──
    endpoints.forEach((ep, i) => {
      const action = models[i];

      // Request model
      if (ep.requestSchema && Object.keys(ep.requestSchema).length > 0) {
        const fields = buildFields(ep.requestSchema);
        const gettersSetters = buildGettersSetters(ep.requestSchema);
        files[`${modelPath}/${action}Request.java`] = `package ${modelPkg};

public class ${action}Request {
${fields}

${gettersSetters}
}
`;
      }

      // Response model
      if (ep.responseSchema && Object.keys(ep.responseSchema).length > 0) {
        const fields = buildFields(ep.responseSchema);
        const gettersSetters = buildGettersSetters(ep.responseSchema);
        files[`${modelPath}/${action}Response.java`] = `package ${modelPkg};

public class ${action}Response {
${fields}

${gettersSetters}
}
`;
      }
    });

    // ── Controller ──
    // Collect needed imports
    const importLines = new Set([
      'import org.springframework.web.bind.annotation.*;',
      'import org.springframework.http.ResponseEntity;'
    ]);

    endpoints.forEach((ep, i) => {
      const action = models[i];
      if (ep.requestSchema && Object.keys(ep.requestSchema).length > 0)
        importLines.add(`import ${modelPkg}.${action}Request;`);
      if (ep.responseSchema && Object.keys(ep.responseSchema).length > 0)
        importLines.add(`import ${modelPkg}.${action}Response;`);
    });

    let ctrlFile = `package ${controllerPkg};

${[...importLines].join('\n')}

@RestController
@RequestMapping("/${resource}")
public class ${ctrl}Controller {

`;

    endpoints.forEach((ep, i) => {
      const action = actions[i];
      const modelName = models[i];
      const subPath = toSpringPath(subPathOf(ep.path, resource));
      const routeParams = pathParams(ep.path).map(p => `@PathVariable("${p}") String ${p}`);
      const hasBody = ['POST', 'PUT', 'PATCH'].includes(ep.method) &&
                      ep.requestSchema && Object.keys(ep.requestSchema).length > 0;
      const params = [
        ...routeParams,
        hasBody ? `@RequestBody ${modelName}Request body` : null
      ].filter(Boolean).join(', ');

      const httpAnn = httpAnnotation(ep.method);
      const routeAttr = subPath ? `("${subPath}")` : '';
      const retVal = buildReturnMap(ep.responseSchema);

      if (ep.description) ctrlFile += `    // ${ep.description}\n`;
      ctrlFile += `    ${httpAnn}${routeAttr}\n`;
      ctrlFile += `    public ResponseEntity<?> ${action}(${params}) {\n`;
      ctrlFile += `        // TODO: implement logic\n`;
      ctrlFile += `        return ResponseEntity.ok(${retVal});\n`;
      ctrlFile += `    }\n\n`;
    });

    ctrlFile += `}\n`;
    files[`${controllerPath}/${ctrl}Controller.java`] = ctrlFile;
  }

  return files;
}

module.exports = { buildJavaFiles, buildJavaDbProps };
