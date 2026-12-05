// ─── Python FastAPI Code Generator ───────────────────────────────────────────

const { groupByResource, subPathOf, pathParams, uniqueName } = require('./shared');
const {
  PYTHON_DB_PACKAGES, PYTHON_ASYNC_DB,
  buildPythonDbFile, buildPythonDbEnv, buildPythonSecurity, buildPythonDbRouter
} = require('./pythonDbBuilder');

// ─── Version Configurations ───────────────────────────────────────────────────

const PYTHON_VERSION_CONFIG = {
  pydantic2: {
    fastapi: 'fastapi>=0.115.0',
    uvicorn: 'uvicorn[standard]>=0.30.0',
    pydantic: 'pydantic>=2.0.0',
    pythonMin: '3.10',
    pydanticVersion: 2,
    useOptional: false,    // can use str | None natively
    hasClassConfig: false, // no class Config in Pydantic v2
    label: 'FastAPI 0.115+ / Pydantic v2'
  },
  pydantic1: {
    fastapi: 'fastapi>=0.95.0,<0.100.0',
    uvicorn: 'uvicorn[standard]>=0.22.0',
    pydantic: 'pydantic>=1.10.0,<2.0.0',
    pythonMin: '3.8',
    pydanticVersion: 1,
    useOptional: true,     // must use Optional[str]
    hasClassConfig: true,  // Pydantic v1 class Config
    label: 'FastAPI 0.95+ / Pydantic v1'
  },
  legacy: {
    fastapi: 'fastapi>=0.68.0,<0.95.0',
    uvicorn: 'uvicorn>=0.17.0',
    pydantic: 'pydantic>=1.6.0,<2.0.0',
    pythonMin: '3.7',
    pydanticVersion: 1,
    useOptional: true,
    hasClassConfig: true,
    label: 'FastAPI 0.68+ / Pydantic v1 (Legacy)'
  }
};

// ─── Type Mapping ─────────────────────────────────────────────────────────────

function toPythonType(val, cfg) {
  if (typeof val === 'object' && val !== null) return 'dict';
  const useBuiltinGenerics = cfg && cfg.pydanticVersion === 2;
  switch (val) {
    case 'string':  return 'str';
    case 'int':     return 'int';
    case 'number':  return 'float';
    case 'boolean': return 'bool';
    case 'array':   return useBuiltinGenerics ? 'list[Any]' : 'List[Any]';
    default:        return 'Any';
  }
}

function toPythonSample(val) {
  if (typeof val === 'object' && val !== null) return '{}';
  switch (val) {
    case 'string':  return '"example"';
    case 'int':     return '0';
    case 'number':  return '0.0';
    case 'boolean': return 'True';
    case 'array':   return '[]';
    default:        return 'None';
  }
}

function toFastAPIPath(path) {
  return path.replace(/:(\w+)/g, '{$1}');
}

function toSnakeHandler(method, path) {
  const parts = path.replace(/^\//, '').split('/').map(p =>
    p.startsWith(':') ? 'by_' + p.slice(1) : p
  );
  return method.toLowerCase() + '_' + parts.join('_').replace(/[-.]/g, '_').replace(/[^\p{L}\p{N}_]/gu, '');
}

// Names a Python module, field or variable may not take.
const PYTHON_KEYWORDS = new Set((
  'False None True and as assert async await break class continue def del elif else except finally for ' +
  'from global if import in is lambda nonlocal not or pass raise return try while with yield'
).split(' '));
const SHADOWED_MODULES = new Set(['app', 'database', 'security', 'main', 'os', 'FastAPI', 'CORSMiddleware']);

function toModuleName(resource) {
  const name = resource.replace(/-/g, '_');
  return PYTHON_KEYWORDS.has(name) || SHADOWED_MODULES.has(name) ? name + '_routes' : name;
}

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

// ─── Build Pydantic Model Fields ──────────────────────────────────────────────

function buildModelFields(schema, cfg, indent = '    ') {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) {
    return `${indent}pass`;
  }
  const lines = Object.entries(schema).map(([key, val]) => {
    const nested = typeof val === 'object' && val !== null;
    const pyType = nested ? 'dict' : toPythonType(val, cfg);
    const sample = nested ? '{}' : toPythonSample(val);
    return PYTHON_KEYWORDS.has(key)
      ? `${indent}${key}_: ${pyType} = Field(${sample}, alias="${key}")`
      : `${indent}${key}: ${pyType} = ${sample}`;
  });

  // Pydantic v1 adds class Config at end
  if (cfg.hasClassConfig) {
    lines.push('');
    lines.push(`${indent}class Config:`);
    lines.push(`${indent}    orm_mode = True`);
  }
  return lines.join('\n');
}

function buildReturnDict(schema) {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) {
    return '{"message": "ok"}';
  }
  const entries = Object.entries(schema).map(([k, v]) => {
    if (typeof v === 'object' && v !== null) return `"${k}": {}`;
    return `"${k}": ${toPythonSample(v)}`;
  });
  return `{${entries.join(', ')}}`;
}

// ─── Typing imports ───────────────────────────────────────────────────────────

function buildTypingImports(cfg) {
  if (cfg.pydanticVersion === 2) {
    return 'from typing import Any';
  }
  return 'from typing import Any, List, Optional';
}

// ─── Stubs ────────────────────────────────────────────────────────────────────

function buildDbStub(ep, handler) {
  const params = pathParams(ep.path).map(p => `${p}: str`).join(', ');
  return `def ${handler}(${params}):\n    # TODO: implement logic\n    return ${buildReturnDict(ep.responseSchema)}`;
}

// ─── Main builder ─────────────────────────────────────────────────────────────

function buildPythonFiles(apis, projectName, version = 'pydantic2', dbConfig = null) {
  const cfg = PYTHON_VERSION_CONFIG[version] || PYTHON_VERSION_CONFIG.pydantic2;
  const files = {};
  const groups = groupByResource(apis);
  const resourceNames = Object.keys(groups);
  const isAsync = dbConfig && PYTHON_ASYNC_DB.includes(dbConfig.type);

  // ── main.py ──
  const modules = Object.fromEntries(resourceNames.map(r => [r, toModuleName(r)]));
  const dbStartup = isAsync
    ? `\n\n@app.on_event("startup")\nasync def startup():\n    await database.connect()\n\n\n@app.on_event("shutdown")\nasync def shutdown():\n    await database.disconnect()\n`
    : '';
  const mainLines = [
    'import os',
    '',
    'from fastapi import FastAPI',
    'from fastapi.middleware.cors import CORSMiddleware',
    ...(isAsync ? ['from database import database'] : []),
    ...(dbConfig ? ['from security import security'] : []),
    ...resourceNames.map(r => `from routers import ${modules[r]}`),
    '',
    `app = FastAPI(title="${projectName}", version="1.0.0")`,
    '',
    ...(dbConfig ? ['app.middleware("http")(security)', ''] : []),
    '# Cross-origin access is off unless ALLOWED_ORIGINS lists the callers.',
    'app.add_middleware(',
    '    CORSMiddleware,',
    '    allow_origins=[o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()],',
    '    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],',
    '    allow_headers=["Authorization", "Content-Type", "X-API-Key"],',
    ')',
    '',
    ...resourceNames.map(r => `app.include_router(${modules[r]}.router, prefix="/${r}", tags=["${r}"])`)
  ];
  files['main.py'] = `${mainLines.join('\n')}\n${dbStartup}\n\n@app.get("/")\ndef root():\n    return {"message": "${projectName} is running"}\n`;

  // ── requirements.txt ──
  const dbPackages = dbConfig ? (PYTHON_DB_PACKAGES[dbConfig.type] || []) : [];
  files['requirements.txt'] = `# Generated by API Generator - ${cfg.label}\n# Python ${cfg.pythonMin}+ required\n${cfg.fastapi}\n${cfg.uvicorn}\n${cfg.pydantic}\n${dbPackages.join('\n')}\n`;

  // ── README.md ──
  files['README.md'] = `# ${projectName}

Generated by **API Generator** — ${cfg.label}.

## Requirements

- Python ${cfg.pythonMin}+

## Getting Started

\`\`\`bash
pip install -r requirements.txt
uvicorn main:app --reload
\`\`\`

Swagger UI: http://localhost:8000/docs

## Endpoints

${apis.map(api => `### ${api.method} \`${api.path}\`\n${api.description ? `> ${api.description}\n` : ''}`).join('\n')}
`;

  // ── DB files ──
  if (dbConfig) {
    files['database.py'] = buildPythonDbFile(dbConfig);
    files['security.py'] = buildPythonSecurity();
    files['.env'] = buildPythonDbEnv(dbConfig);
    files['.gitignore'] = '.env\n__pycache__/\n*.pyc\n';
  }

  // ── __init__.py ──
  files['routers/__init__.py'] = '';
  files['models/__init__.py'] = '';

  for (const [resource, endpoints] of Object.entries(groups)) {
    const moduleName = modules[resource];
    const usedNames = new Set();
    const handlers = endpoints.map(ep => uniqueName(toSnakeHandler(ep.method, ep.path), usedNames));

    const hasTableEndpoint = endpoints.some(ep => ep.tableName);

    // Use DB router if dbConfig + table endpoints, otherwise generate normal router
    if (dbConfig && hasTableEndpoint) {
      files[`routers/${moduleName}.py`] = buildPythonDbRouter(resource, endpoints, dbConfig, handlers, buildDbStub);
      files[`models/${moduleName}.py`] = `from pydantic import BaseModel\n${buildTypingImports(cfg)}\n`;
      continue;
    }

    // Collect model class names for import
    const modelImports = [];
    endpoints.forEach((ep, i) => {
      const handler = handlers[i];
      if (ep.requestSchema && Object.keys(ep.requestSchema).length > 0)
        modelImports.push(`${capitalize(handler)}Request`);
      if (ep.responseSchema && Object.keys(ep.responseSchema).length > 0)
        modelImports.push(`${capitalize(handler)}Response`);
    });
    const uniqueImports = [...new Set(modelImports)];

    // ── models/<resource>.py ──
    const needsField = endpoints.some(ep =>
      [ep.requestSchema, ep.responseSchema].some(s => Object.keys(s || {}).some(k => PYTHON_KEYWORDS.has(k))));
    let modelFile = `from pydantic import BaseModel${needsField ? ', Field' : ''}\n${buildTypingImports(cfg)}\n\n`;

    endpoints.forEach((ep, i) => {
      const handler = handlers[i];
      const reqFields = buildModelFields(ep.requestSchema, cfg);
      const resFields = buildModelFields(ep.responseSchema, cfg);

      if (ep.requestSchema && Object.keys(ep.requestSchema).length > 0) {
        modelFile += `\nclass ${capitalize(handler)}Request(BaseModel):\n${reqFields}\n`;
      }
      if (ep.responseSchema && Object.keys(ep.responseSchema).length > 0) {
        modelFile += `\nclass ${capitalize(handler)}Response(BaseModel):\n${resFields}\n`;
      }
    });

    files[`models/${moduleName}.py`] = modelFile;

    // ── routers/<resource>.py ──
    let routerFile = `from fastapi import APIRouter, HTTPException\n${buildTypingImports(cfg)}\n`;
    if (uniqueImports.length > 0) {
      routerFile += `from models.${moduleName} import ${uniqueImports.join(', ')}\n`;
    }
    routerFile += `\nrouter = APIRouter()\n\n`;

    endpoints.forEach((ep, i) => {
      const handler = handlers[i];
      const fastapiPath = toFastAPIPath(subPathOf(ep.path, resource));
      const hasBody = ['POST', 'PUT', 'PATCH'].includes(ep.method) &&
                      ep.requestSchema && Object.keys(ep.requestSchema).length > 0;

      const params = [
        ...pathParams(ep.path).map(p => `${p}: str`),
        hasBody ? `body: ${capitalize(handler)}Request` : null
      ].filter(Boolean).join(', ');

      const retVal = buildReturnDict(ep.responseSchema);

      if (ep.description) routerFile += `# ${ep.description}\n`;
      routerFile += `@router.${ep.method.toLowerCase()}("${fastapiPath}")\n`;

      if (cfg.pydanticVersion === 2) {
        routerFile += `async def ${handler}(${params}):\n    # TODO: implement logic\n    return ${retVal}\n\n`;
      } else {
        routerFile += `def ${handler}(${params}):\n    # TODO: implement logic\n    return ${retVal}\n\n`;
      }
    });

    files[`routers/${moduleName}.py`] = routerFile;
  }

  return files;
}

module.exports = { buildPythonFiles, buildPythonDbFile, buildPythonDbEnv };
