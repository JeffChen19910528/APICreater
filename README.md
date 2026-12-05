# API Generator

> **語言切換 / Language Switch:** [🇹🇼 中文](#中文說明) | [🇬🇧 English](#english-documentation)

---

<a name="中文說明"></a>

# API Generator — 中文說明

**No-Code RESTful API Generator** — 不需寫程式碼，透過 GUI 設計 REST API，即時預覽，一鍵產生可部署專案。

支援四種語言 × 多個版本：**Node.js (Express 4/5)**、**Python (FastAPI + Pydantic v1/v2)**、**C# (ASP.NET Core 3.1/5/6/8)**、**Java (Spring Boot 2.7/3.5)**

---

## 功能一覽

| 功能 | 說明 |
|------|------|
| API 設計器 | 視覺化新增／編輯 REST API（Method、Path、Description） |
| Schema Builder | 設定 Request / Response JSON 結構，支援 nested object、型別選單 |
| **🗄 資料庫匯入** | 連接資料庫，讀取資料表結構，自動產生完整 CRUD API |
| 版本選擇 | 依語言選擇 Framework 版本，相容舊伺服器部署環境 |
| 程式碼預覽 | 即時瀏覽產生的所有檔案，含語法高亮 |
| 匯出專案 | 選擇資料夾，一鍵輸出完整可執行專案 |

---

## 🗄 資料庫匯入功能

### 支援資料庫

| 資料庫 | 驅動程式 | 預設 Port |
|--------|---------|---------|
| MySQL | `mysql2` (純 JS) | 3306 |
| PostgreSQL | `pg` (純 JS) | 5432 |
| SQLite | `better-sqlite3` | — |
| MS SQL Server | `mssql` (純 JS) | 1433 |
| Oracle | `oracledb` | 1521 |

### 使用方式

1. 點擊側欄「**資料庫匯入**」頁面
2. 選擇資料庫類型，填入連線資訊
3. 點擊「**連線並讀取資料表**」
4. 勾選要產生 API 的資料表
5. 點擊「**匯入至 API 設計器**」

系統會為每張資料表自動產生 5 個 CRUD API：

| 方法 | 路徑 | 說明 |
|------|------|------|
| GET | `/tablename` | 列出所有資料 |
| GET | `/tablename/:id` | 取得單筆 |
| POST | `/tablename` | 新增 |
| PUT | `/tablename/:id` | 更新 |
| DELETE | `/tablename/:id` | 刪除 |

複合主鍵會使用多個路徑參數；沒有主鍵的資料表只產生清單與新增 API。

### 產生的程式碼特色

產生專案時，如有連接資料庫，會自動產生：

- **`db/index.js`** — 資料庫連線池設定（Node.js）
- **`.env`** — 環境變數（含資料庫連線資訊；Node.js / Python）
- **`.gitignore`** — 自動排除 `.env`
- **Controllers** — 包含真實 SQL 查詢（非 TODO 佔位符）

各語言對應的查詢方式：

| 語言 | DB 函式庫 |
|------|---------|
| Node.js + MySQL | `mysql2/promise` + connection pool |
| Node.js + PostgreSQL | `pg` + Pool |
| Node.js + SQLite | `better-sqlite3` (同步) |
| Node.js + MSSQL | `mssql` + poolPromise |
| Node.js + Oracle | `oracledb` + getConnection |
| Python + MySQL/PG/SQLite | `databases` (async) |
| Python + MSSQL | `pyodbc` (同步) |
| Python + Oracle | `oracledb` + 連線池 |
| C# | Dapper + 對應 ADO.NET provider |
| Java | Spring JDBC (JdbcTemplate) |

### SQLite / Oracle 安裝注意事項

SQLite 與 Oracle 為選用相依套件，若未自動安裝可手動執行：

```bash
# SQLite
npm install better-sqlite3
npx electron-builder install-app-deps

# Oracle
npm install oracledb
```

---

## 🔒 安全性與效能（產生的專案）

- **輸入驗證**：專案名稱會自動整理；路徑、資料表、欄位、連線設定採白名單檢查，不安全或重複的 API 會被拒絕
- **存取控制（資料庫專案）**：未設定 `API_KEY` 時僅接受本機請求；對外開放請設定 `API_KEY`，並以 `X-API-Key` 標頭呼叫
- **分頁**：清單 API 預設回傳 100 筆、上限 1000 筆，支援 `?limit=`、`?offset=`、`?after=`（keyset 分頁）
- **密碼**：Java / C# 專案不會把資料庫密碼寫入設定檔，請以環境變數 `DB_PASSWORD` 提供；Node.js / Python 寫入已被 `.gitignore` 排除的 `.env`
- **請求格式**：資料庫專案的新增／更新一律使用 JSON Body；資料庫錯誤細節只記錄在伺服器端
- **CORS（Python）**：預設關閉，需要時設定 `ALLOWED_ORIGINS`

> ⚠️ `net5`、`net31`、`springboot2`、`pydantic1`、`legacy` 等舊版本選項所依賴的框架已停止維護，仍有無法在該版本線修補的已知弱點，新專案請使用預設版本。`net5` 的產出目前無法編譯。

---

## 版本選擇

### Node.js (Express)

| 版本 | 徽章 | 最低需求 | 說明 |
|------|------|---------|------|
| `express4`（預設） | Latest | Node.js 14+ | Express 4.x — 廣泛使用，最穩定 |
| `express5` | Stable | Node.js 18+ | Express 5.x — async 錯誤自動轉送 |

### Python (FastAPI)

| 版本 | 徽章 | 最低需求 | 說明 |
|------|------|---------|------|
| `pydantic2`（預設） | Latest | Python 3.10+ | Pydantic v2 — 最新型別系統 |
| `pydantic1` | LTS | Python 3.8+ | Pydantic v1 — 相容性較廣 |
| `legacy` | Legacy | Python 3.7+ | FastAPI 0.68+ / Pydantic v1 |

### C# (ASP.NET Core)

| 版本 | 徽章 | 最低需求 |
|------|------|---------|
| `net8`（預設） | LTS | .NET 8.0 SDK |
| `net6` | LTS | .NET 6.0 SDK |
| `net5` | EOL | .NET 5.0 SDK |
| `net31` | EOL | .NET Core 3.1 SDK |

### Java (Spring Boot)

| 版本 | 徽章 | 最低需求 |
|------|------|---------|
| `springboot3`（預設） | Latest | Java 17+、Maven 3.6+ |
| `springboot2` | Stable | Java 11+、Maven 3.6+ |

---

## 快速啟動

```bash
# 需要 Node.js 22.12 以上
# 安裝依賴
npm install

# 啟動應用程式
npm run launch
# 或
node launcher.js
```

---

## 執行測試

```bash
# 全部測試（含資料庫功能測試）
node tests/run-tests.js

# 個別測試
npm run test:node      # Node.js 產生器
npm run test:python    # Python 產生器
npm run test:csharp    # C# 產生器
npm run test:database  # 資料庫匯入功能（70 項測試）
npm run test:security  # 安全性回歸測試
```

**測試涵蓋範圍（共 224 項）：**
- Node.js 產生器：15 項
- Python 產生器：21 項
- C# 產生器：23 項
- Java 產生器：26 項
- Integration 磁碟：13 項
- 版本差異：34 項
- 資料庫功能：70 項（型別對應、SQL 產生、5 種資料庫）
- 安全性回歸：22 項（注入、路徑穿越、存取控制、分頁）

---

## 技術架構

| 層次 | 技術 |
|------|------|
| 桌面容器 | Electron 45 |
| 前端 UI | React 18（esbuild 打包） |
| 程式碼產生 | Node.js（純函式字串樣板） |
| IPC 通訊 | Electron contextBridge |
| 資料庫連線 | mysql2 / pg / mssql（主程序） |

### 產生器架構

所有程式碼產生邏輯集中於 `src/generator/`，且只有**一份**實作：

- `buildFiles.js` — 純函式，無 `fs`/`path` 依賴，可同時被 Electron 主程序與瀏覽器端打包使用
- `codeBuilder.js` — 主程序專用，呼叫 `buildFiles` 並寫入磁碟
- `pythonBuilder.js` / `javaBuilder.js` / `csharpBuilder.js` — 各語言產生器
- `*DbBuilder.js` — 各語言的資料庫專案產生器
- `validate.js` — 輸入白名單驗證
- `shared.js` — 共用工具（資源分組、端點規劃、分頁常數）
- `dbSchemaReader.js` — 資料庫 schema 讀取，僅主程序使用

`src/pages/CodePreview.js`（瀏覽器即時預覽）與匯出流程（Electron 主程序）直接呼叫同一個 `buildFiles()`，不再各自維護一份重複邏輯。

---

<a name="english-documentation"></a>

# API Generator — English Documentation

**No-Code RESTful API Generator** — Design REST APIs visually, preview code in real-time, and export complete deployable projects — no programming required.

Supports **Node.js (Express 4/5)**, **Python (FastAPI + Pydantic v1/v2)**, **C# (ASP.NET Core 3.1/5/6/8)**, and **Java (Spring Boot 2.7/3.5)**.

---

## Features

| Feature | Description |
|---------|-------------|
| API Designer | Visually create/edit REST APIs (Method, Path, Description) |
| Schema Builder | Define Request/Response JSON schemas with nested object support |
| **🗄 Database Import** | Connect to a database, read table structure, auto-generate CRUD APIs |
| Version Selection | Choose framework version per language for legacy environment compatibility |
| Code Preview | Browse all generated files with syntax highlighting in real-time |
| Export Project | One-click export of a complete, runnable project |

---

## 🗄 Database Import Feature

### Supported Databases

| Database | Driver | Default Port |
|----------|--------|-------------|
| MySQL | `mysql2` (pure JS) | 3306 |
| PostgreSQL | `pg` (pure JS) | 5432 |
| SQLite | `better-sqlite3` | — |
| MS SQL Server | `mssql` (pure JS) | 1433 |
| Oracle | `oracledb` | 1521 |

### How to Use

1. Click **"資料庫匯入" (Database Import)** in the sidebar
2. Select a database type and fill in connection details
3. Click **"Connect and Read Tables"**
4. Check the tables you want to generate APIs for
5. Click **"Import to API Designer"**

For each selected table, the system auto-generates 5 CRUD endpoints:

| Method | Path | Description |
|--------|------|-------------|
| GET | `/tablename` | List all records |
| GET | `/tablename/:id` | Get one by ID |
| POST | `/tablename` | Create new record |
| PUT | `/tablename/:id` | Update record |
| DELETE | `/tablename/:id` | Delete record |

Composite primary keys use several path parameters; tables without a primary key only get list and create endpoints.

### Generated Code Features

When exporting with a database connection configured, the project includes:

- **`db/index.js`** — Database connection pool setup (Node.js)
- **`.env`** — Environment variables with DB credentials
- **`.gitignore`** — Excludes `.env` from source control
- **Controllers** — Real SQL queries (not TODO placeholders)

Database library mapping per language/DB:

| Language | Library |
|----------|---------|
| Node.js + MySQL | `mysql2/promise` + connection pool |
| Node.js + PostgreSQL | `pg` + Pool |
| Node.js + SQLite | `better-sqlite3` (synchronous) |
| Node.js + MSSQL | `mssql` + poolPromise |
| Node.js + Oracle | `oracledb` + getConnection |
| Python + MySQL/PG/SQLite | `databases` (async) |
| Python + MSSQL | `pyodbc` (sync) |
| Python + Oracle | `oracledb` + pool |
| C# | Dapper + ADO.NET provider |
| Java | Spring JDBC (JdbcTemplate) |

### SQLite / Oracle Installation Notes

SQLite and Oracle drivers are optional dependencies; install them manually if they were skipped:

```bash
# SQLite
npm install better-sqlite3
npx electron-builder install-app-deps

# Oracle
npm install oracledb
```

---

## 🔒 Security and Performance (generated projects)

- **Input validation**: project names are sanitized; paths, tables, columns and connection settings are allow-listed, and unsafe or duplicate APIs are rejected
- **Access control (database projects)**: without `API_KEY` only local requests are accepted; set `API_KEY` for remote access and send it in the `X-API-Key` header
- **Pagination**: list endpoints return 100 rows by default and 1000 at most, with `?limit=`, `?offset=` and `?after=` (keyset)
- **Passwords**: Java / C# projects never write the database password to config files; supply it via `DB_PASSWORD`. Node.js / Python store it in a git-ignored `.env`
- **Request format**: create/update endpoints of database projects take a JSON body; database error details stay in server logs
- **CORS (Python)**: off by default; set `ALLOWED_ORIGINS` when needed

> ⚠️ The older options (`net5`, `net31`, `springboot2`, `pydantic1`, `legacy`) depend on end-of-life frameworks with known vulnerabilities that cannot be patched within those release lines. Use the default versions for new projects. `net5` output currently does not compile.

---

## Version Selection

### Node.js (Express)

| Version | Badge | Min Requirement | Notes |
|---------|-------|----------------|-------|
| `express4` (default) | Latest | Node.js 14+ | Widely used, most stable |
| `express5` | Stable | Node.js 18+ | Async error auto-forwarding |

### Python (FastAPI)

| Version | Badge | Min Requirement | Notes |
|---------|-------|----------------|-------|
| `pydantic2` (default) | Latest | Python 3.10+ | Pydantic v2 type system |
| `pydantic1` | LTS | Python 3.8+ | Broad compatibility |
| `legacy` | Legacy | Python 3.7+ | FastAPI 0.68+ / Pydantic v1 |

### C# (ASP.NET Core)

| Version | Badge | Min Requirement |
|---------|-------|----------------|
| `net8` (default) | LTS | .NET 8.0 SDK |
| `net6` | LTS | .NET 6.0 SDK |
| `net5` | EOL | .NET 5.0 SDK |
| `net31` | EOL | .NET Core 3.1 SDK |

### Java (Spring Boot)

| Version | Badge | Min Requirement |
|---------|-------|----------------|
| `springboot3` (default) | Latest | Java 17+, Maven 3.6+ |
| `springboot2` | Stable | Java 11+, Maven 3.6+ |

---

## Quick Start

```bash
# Requires Node.js 22.12 or later
# Install dependencies
npm install

# Launch the application
npm run launch
# or
node launcher.js
```

---

## Running Tests

```bash
# All tests (including database feature tests)
node tests/run-tests.js

# Individual suites
npm run test:node      # Node.js generator
npm run test:python    # Python generator
npm run test:csharp    # C# generator
npm run test:database  # Database import feature (70 tests)
npm run test:security  # Security regression tests
```

**Test coverage (224 tests total):**
- Node.js generator: 15 tests
- Python generator: 21 tests
- C# generator: 23 tests
- Java generator: 26 tests
- Integration (disk I/O): 13 tests
- Version variance: 34 tests
- Database feature: 70 tests (type mapping, SQL generation, 5 databases)
- Security regression: 22 tests (injection, path traversal, access control, pagination)

---

## Architecture

| Layer | Technology |
|-------|-----------|
| Desktop container | Electron 45 |
| Frontend UI | React 18 (bundled with esbuild) |
| Code generation | Node.js (pure string builders) |
| IPC communication | Electron contextBridge |
| DB connectivity | mysql2 / pg / mssql (main process) |

### Generator architecture

All code-generation logic lives under `src/generator/`, with a **single implementation** shared by every consumer:

- `buildFiles.js` — pure functions with no `fs`/`path` dependency, so it can be bundled for the browser as well as required directly by the Electron main process
- `codeBuilder.js` — main-process-only wrapper that calls `buildFiles` and writes the result to disk
- `pythonBuilder.js` / `javaBuilder.js` / `csharpBuilder.js` — per-language generators
- `*DbBuilder.js` — per-language generators for database-backed projects
- `validate.js` — allow-list input validation
- `shared.js` — helpers shared across generators (resource grouping, endpoint planning, pagination limits)
- `dbSchemaReader.js` — database schema introspection, main process only

`src/pages/CodePreview.js` (the in-app live preview) and the export flow (Electron main process) both call the same `buildFiles()` — there is no separate, hand-maintained fallback implementation.
