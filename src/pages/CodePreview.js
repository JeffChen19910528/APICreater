import React, { useMemo, useState } from 'react';
import { buildFiles } from '../generator/buildFiles';
import { highlight } from '../utils/highlight';
import './CodePreview.css';

// ─── File Tree Groups ─────────────────────────────────────────────────────────

function getFileGroups(files, language) {
  const keys = Object.keys(files);
  if (language === 'python') {
    return {
      'Root': keys.filter(f => !f.includes('/')),
      'Routers': keys.filter(f => f.startsWith('routers/')),
      'Models': keys.filter(f => f.startsWith('models/'))
    };
  }
  if (language === 'csharp') {
    return {
      'Root': keys.filter(f => !f.includes('/')),
      'Controllers': keys.filter(f => f.startsWith('Controllers/')),
      'Models': keys.filter(f => f.startsWith('Models/'))
    };
  }
  if (language === 'java') {
    return {
      'Root': keys.filter(f => !f.includes('/') || f === 'pom.xml'),
      'Application': keys.filter(f => f.endsWith('Application.java') || f.endsWith('application.properties')),
      'Controllers': keys.filter(f => f.includes('/controller/')),
      'Models': keys.filter(f => f.includes('/model/'))
    };
  }
  return {
    'Root': keys.filter(f => !f.includes('/')),
    'Routes': keys.filter(f => f.startsWith('routes/')),
    'Controllers': keys.filter(f => f.startsWith('controllers/')),
    'Models': keys.filter(f => f.startsWith('models/'))
  };
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function CodePreview({ apis, projectName, language, version, dbConfig }) {
  const [selected, setSelected] = useState(null);
  const [revision, setRevision] = useState(0);

  // The builders are pure, so the preview runs in the renderer without IPC.
  const { files, error } = useMemo(() => {
    if (!apis || apis.length === 0) return { files: {}, error: '尚無 API，請先在「API 設計器」新增 API。' };
    try {
      return { files: buildFiles(apis, projectName, language, version, dbConfig), error: null };
    } catch (e) {
      return { files: {}, error: e.message };
    }
  }, [apis, projectName, language, version, dbConfig, revision]);

  const selectedFile = files[selected] !== undefined ? selected : Object.keys(files)[0] || null;
  const markup = useMemo(
    () => (selectedFile ? highlight(files[selectedFile], language, selectedFile) : ''),
    [files, selectedFile, language]
  );

  const fileGroups = getFileGroups(files, language);

  const langLabel = { nodejs: 'Node.js', python: 'Python', csharp: 'C#', java: 'Java' }[language] || language;

  return (
    <div className="code-preview">
      <div className="preview-sidebar">
        <div className="preview-header">
          <span className="preview-title">程式碼預覽 <span className="lang-tag">{langLabel}</span></span>
          <button className="refresh-btn" onClick={() => setRevision(r => r + 1)}>
            重整
          </button>
        </div>
        <div className="file-tree">
          {error ? (
            <div className="preview-error">{error}</div>
          ) : (
            Object.entries(fileGroups).map(([group, groupFiles]) =>
              groupFiles.length > 0 && (
                <div key={group} className="file-group">
                  <div className="file-group-label">{group}</div>
                  {groupFiles.map(f => (
                    <button
                      key={f}
                      className={`file-item ${selectedFile === f ? 'active' : ''}`}
                      onClick={() => setSelected(f)}
                    >
                      <span className="file-icon">{fileIcon(f)}</span>
                      <span className="file-name">{f.split('/').pop()}</span>
                    </button>
                  ))}
                </div>
              )
            )
          )}
        </div>
      </div>

      <div className="code-area">
        {selectedFile && files[selectedFile] !== undefined ? (
          <>
            <div className="code-tab-bar">
              <span className="code-tab active">{selectedFile}</span>
            </div>
            <div className="code-scroll">
              <pre
                className="code-content"
                dangerouslySetInnerHTML={{ __html: markup }}
              />
            </div>
          </>
        ) : (
          <div className="code-placeholder">
            {apis.length === 0 ? '請先在 API 設計器新增 API' : '選擇左側檔案查看程式碼'}
          </div>
        )}
      </div>
    </div>
  );
}

function fileIcon(filename) {
  if (filename.endsWith('.py')) return 'py';
  if (filename.endsWith('.cs')) return 'cs';
  if (filename.endsWith('.java')) return 'java';
  if (filename.endsWith('.json')) return '{}';
  if (filename.endsWith('.csproj') || filename === 'pom.xml') return 'xml';
  if (filename.endsWith('.txt')) return 'txt';
  if (filename.endsWith('.md')) return 'md';
  if (filename.endsWith('.properties')) return 'cfg';
  return 'js';
}
