/**
 * 中部3天2夜小旅行 — 零相依本機靜態伺服器
 * 優先使用 http://127.0.0.1:8081，若連接埠已被占用則自動順延尋找可用連接埠。
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname);

const HOST = '127.0.0.1';
const PREFERRED_PORT = Number(process.env.PORT) || 8081;
const MAX_PORT = PREFERRED_PORT + 20;
const SHOULD_OPEN_BROWSER = process.argv.includes('--open');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8'
};

function createRequestHandler() {
  return (req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let reqPathname = '/';
    try {
      const parsed = new URL(req.url || '/', `http://${HOST}`);
      reqPathname = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (reqPathname === '/') {
      reqPathname = '/index.html';
    }

    const safeRelative = reqPathname.replace(/^\/+/, '');
    const fullPath = path.resolve(ROOT_DIR, safeRelative);

    // 防止路徑穿越（Path Traversal）
    if (!fullPath.startsWith(ROOT_DIR + path.sep) && fullPath !== ROOT_DIR) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    fs.stat(fullPath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache'
      });

      if (method === 'HEAD') {
        res.end();
        return;
      }

      fs.createReadStream(fullPath).pipe(res);
    });
  };
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function tryListen(port) {
  const server = http.createServer(createRequestHandler());

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < MAX_PORT) {
      console.log(`連接埠 ${port} 已被占用，自動改試連接埠 ${port + 1}...`);
      tryListen(port + 1);
      return;
    }
    console.error('本機伺服器啟動失敗：', err.message);
    process.exit(1);
  });

  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`;
    console.log('======================================================');
    console.log('  中部3天2夜小旅行（第一階段本機模擬版）已啟動！');
    console.log(`  網站網址：${url}`);
    console.log('  按 Ctrl + C 或關閉此視窗即可停止伺服器');
    console.log('======================================================');
    if (SHOULD_OPEN_BROWSER) {
      openBrowser(url);
    }
  });
}

tryListen(PREFERRED_PORT);
