'use strict';
// Shared by headless export, desktop, WebGL capture and the dependency check.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function resolve(name) {
  // Older production workspaces keep optional packages in a sibling project.
  return require.resolve(name, { paths: [__dirname, path.resolve(__dirname, '../../moodreel')] });
}

function driver() {
  try {
    return resolve('puppeteer-core');
  } catch {
    return resolve('puppeteer');
  }
}

function executable() {
  return [
    process.env.MINI_CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].find((file) => file && fs.existsSync(file));
}

async function launch(options) {
  const executablePath = executable();
  if (!executablePath) throw Error('请安装 Chrome 或 Edge，或设置 MINI_CHROME');
  const { default: puppeteer } = await import(pathToFileURL(driver()));
  return puppeteer.launch({ ...options, executablePath });
}

module.exports = { driver, executable, launch, resolve };
