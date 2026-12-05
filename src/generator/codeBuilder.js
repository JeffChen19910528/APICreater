// ─── Project generation entry point (Electron main process only) ────────────
// File-writing wrapper around the pure builders in ./buildFiles.

const fs = require('fs');
const path = require('path');
const { buildFiles, generateDbIndex, generateEnvFile, generateDbController } = require('./buildFiles');

async function generateProject({ apis, projectName, language, version, outputDir, dbConfig }) {
  const files = buildFiles(apis, projectName, language, version, dbConfig);
  const root = path.resolve(outputDir);

  // Defence in depth: names are already validated, but never write outside root.
  const targets = Object.entries(files).map(([filePath, content]) => {
    const fullPath = path.resolve(root, filePath);
    if (!fullPath.startsWith(root + path.sep)) throw new Error(`拒絕寫入輸出資料夾以外的路徑：${filePath}`);
    return [fullPath, content];
  });

  const directories = new Set(targets.map(([fullPath]) => path.dirname(fullPath)));
  await Promise.all([...directories].map(dir => fs.promises.mkdir(dir, { recursive: true })));
  // Write in bounded batches: parallel, without exhausting file handles.
  for (let i = 0; i < targets.length; i += 64) {
    await Promise.all(targets.slice(i, i + 64).map(([fullPath, content]) =>
      fs.promises.writeFile(fullPath, content, 'utf-8')));
  }
  return outputDir;
}

async function generatePreview({ apis, projectName, language, version, dbConfig }) {
  return buildFiles(apis, projectName, language, version, dbConfig);
}

module.exports = {
  generateProject,
  generatePreview,
  generateDbIndex,
  generateEnvFile,
  generateDbController
};
