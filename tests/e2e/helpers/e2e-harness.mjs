import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BACKEND_ROOT = path.resolve(__dirname, '..', '..', '..');
export const DIST_ENTRY = path.join(BACKEND_ROOT, 'dist', 'src', 'index.js');
export const DIST_CONFIG = path.join(BACKEND_ROOT, 'dist', 'src', 'config', 'index.js');
export const DIST_SEED = path.join(BACKEND_ROOT, 'dist', 'prisma', 'seed.js');

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SEED_CREDENTIALS = Object.freeze({
  ADMIN: Object.freeze({
    email: process.env.E2E_ADMIN_EMAIL || 'admin@gmail.com',
    password: process.env.E2E_ADMIN_PASSWORD || 'Admin2024!',
  }),
  CLIENT: Object.freeze({
    email: process.env.E2E_CLIENT_EMAIL || 'cliente@gmail.com',
    password: process.env.E2E_CLIENT_PASSWORD || 'Cliente2024!',
  }),
  DRIVER: Object.freeze({
    email: process.env.E2E_DRIVER_EMAIL || 'conductor@gmail.com',
    password: process.env.E2E_DRIVER_PASSWORD || 'Conductor2024!',
  }),
});

export const SEED_PAYMENT_METHOD_IDS = Object.freeze({
  NEQUI: 'a58b97d0-101a-4ab5-950c-7b447477c77c',
  BANCOLOMBIA: 'b58b97d0-202b-4ab5-950c-7b447477c77c',
});

// Minimal valid 1x1 transparent PNG (68 bytes)
export const VALID_1X1_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const SUITE_LOCK_PORT = 31999;
const MAX_LOG_BYTES = 64 * 1024;

function appendBounded(current, chunk) {
  const next = current + chunk.toString('utf8');
  if (next.length <= MAX_LOG_BYTES) return next;
  return next.slice(next.length - MAX_LOG_BYTES);
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function raceWithTimeout(promise, ms, fallbackValue) {
  let timerId;
  const timeoutPromise = new Promise((resolve) => {
    timerId = setTimeout(() => resolve(fallbackValue), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
}

export async function acquireSuiteLock(timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const server = net.createServer();
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(SUITE_LOCK_PORT, '127.0.0.1', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });

      let released = false;
      return {
        async release() {
          if (released) return;
          released = true;
          await new Promise((resolve) => {
            server.close(() => resolve());
          });
        },
      };
    } catch (err) {
      try {
        server.close();
      } catch {
        // Ignore close errors on failed bind
      }
      if (err && err.code === 'EADDRINUSE' && Date.now() < deadline) {
        await delay(50);
        continue;
      }
      throw new Error(`Failed to acquire E2E suite TCP lock on 127.0.0.1:${SUITE_LOCK_PORT}: ${err?.message || err}`);
    }
  }
}

export function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate ephemeral port')));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function waitForHealth(baseUrl, child, getLogs, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let earlyExit = null;

  const onExit = (code, signal) => {
    earlyExit = { code, signal };
  };
  child.once('exit', onExit);

  try {
    while (Date.now() < deadline) {
      if (earlyExit) {
        const logs = getLogs();
        throw new Error(
          `Server exited prematurely during startup (code=${earlyExit.code}, signal=${earlyExit.signal}).\nSTDOUT:\n${logs.stdout}\nSTDERR:\n${logs.stderr}`,
        );
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`, {
          signal: AbortSignal.timeout(1000),
        });
        if (res.status === 200) {
          return;
        }
      } catch {
        // Server not yet listening
      }
      await delay(100);
    }

    const logs = getLogs();
    throw new Error(
      `Timed out waiting for ${baseUrl}/api/health after ${timeoutMs}ms.\nSTDOUT:\n${logs.stdout}\nSTDERR:\n${logs.stderr}`,
    );
  } finally {
    child.removeListener('exit', onExit);
  }
}

export async function startTestServer(envOverrides = {}) {
  if (process.env.E2E_BASE_URL && Object.keys(envOverrides).length === 0) {
    return {
      baseUrl: process.env.E2E_BASE_URL.replace(/\/+$/, ''),
      port: null,
      uploadsDir: null,
      external: true,
      child: null,
      getLogs: () => ({ stdout: '', stderr: '' }),
      async stop() {
        return { exitCode: 0, signalCode: null, stdout: '', stderr: '' };
      },
    };
  }

  assert.ok(
    fs.existsSync(DIST_ENTRY),
    `Compiled server entrypoint not found at ${DIST_ENTRY}. Run npm run build first.`,
  );

  const port = envOverrides.PORT !== undefined ? Number(envOverrides.PORT) : await getFreePort();
  const callerProvidedUploads = envOverrides.UPLOADS_DIR !== undefined;
  const uploadsDir = callerProvidedUploads
    ? path.resolve(envOverrides.UPLOADS_DIR)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'movex-e2e-uploads-'));

  const baseUrl = `http://127.0.0.1:${port}`;
  const childEnv = {
    ...process.env,
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: String(port),
    UPLOADS_DIR: uploadsDir,
    RATE_LIMIT_GLOBAL: '100000',
    RATE_LIMIT_AUTH: '10000',
    ...envOverrides,
  };

  let stdout = '';
  let stderr = '';

  const child = spawn(process.execPath, [DIST_ENTRY], {
    cwd: BACKEND_ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
  });

  child.stdout?.on('data', (chunk) => {
    stdout = appendBounded(stdout, chunk);
  });
  child.stderr?.on('data', (chunk) => {
    stderr = appendBounded(stderr, chunk);
  });

  const getLogs = () => ({ stdout, stderr });

  let stopped = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (exitCode, signalCode) => {
      resolve({ exitCode, signalCode });
    });
  });

  const stop = async () => {
    if (stopped) {
      return { exitCode: child.exitCode, signalCode: child.signalCode, stdout, stderr };
    }
    stopped = true;

    let exitResult;
    if (child.exitCode !== null || child.signalCode !== null) {
      exitResult = { exitCode: child.exitCode, signalCode: child.signalCode };
    } else {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignore if process already exited
      }

      const timeoutResult = await raceWithTimeout(exitPromise, 4000, null);

      if (timeoutResult) {
        exitResult = timeoutResult;
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
        exitResult = await raceWithTimeout(exitPromise, 2000, {
          exitCode: child.exitCode,
          signalCode: child.signalCode,
        });
      }
    }

    child.stdout?.destroy();
    child.stderr?.destroy();

    if (!callerProvidedUploads) {
      try {
        fs.rmSync(uploadsDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        // Ignore transient Windows file lock on temp uploads directory cleanup
      }
    }

    return {
      exitCode: exitResult.exitCode,
      signalCode: exitResult.signalCode,
      stdout,
      stderr,
    };
  };

  try {
    await waitForHealth(baseUrl, child, getLogs, 15000);
  } catch (err) {
    await stop();
    throw err;
  }

  return {
    baseUrl,
    port,
    uploadsDir,
    external: false,
    child,
    getLogs,
    stop,
  };
}

export async function spawnExpectStartupFailure(envOverrides = {}) {
  assert.ok(
    fs.existsSync(DIST_ENTRY),
    `Compiled server entrypoint not found at ${DIST_ENTRY}. Run npm run build first.`,
  );

  const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'movex-e2e-emptycwd-'));
  const tempUploads = fs.mkdtempSync(path.join(os.tmpdir(), 'movex-e2e-failuploads-'));
  const port = await getFreePort();

  try {
    const cleanEnv = { ...process.env };
    delete cleanEnv.DATABASE_URL;
    delete cleanEnv.JWT_SECRET;
    delete cleanEnv.ALLOW_DEMO_RESET_TOKEN;
    delete cleanEnv.CORS_ORIGINS;

    const childEnv = {
      ...cleanEnv,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      UPLOADS_DIR: tempUploads,
      ...envOverrides,
    };

    let stdout = '';
    let stderr = '';

    const child = spawn(process.execPath, [DIST_ENTRY], {
      cwd: tempCwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv,
    });

    child.stdout?.on('data', (chunk) => {
      stdout = appendBounded(stdout, chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr = appendBounded(stderr, chunk);
    });

    const exitPromise = new Promise((resolve) => {
      child.once('exit', (exitCode, signalCode) => resolve({ exitCode, signalCode }));
    });

    const result = await raceWithTimeout(exitPromise, 10000, null);

    if (!result) {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      await exitPromise;
      child.stdout?.destroy();
      child.stderr?.destroy();
      throw new Error('Server unexpectedly stayed alive instead of failing startup validation');
    }

    child.stdout?.destroy();
    child.stderr?.destroy();
    return { ...result, stdout, stderr };
  } finally {
    try {
      fs.rmSync(tempCwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Ignore transient Windows file lock on temp cwd cleanup
    }
    try {
      fs.rmSync(tempUploads, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Ignore transient Windows file lock on temp uploads cleanup
    }
  }
}

export function runConfigProbe(envOverrides = {}) {
  assert.ok(
    fs.existsSync(DIST_CONFIG),
    `Compiled config module not found at ${DIST_CONFIG}. Run npm run build first.`,
  );

  const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'movex-e2e-cfgcwd-'));
  try {
    const cleanEnv = { ...process.env };
    delete cleanEnv.HOST;
    delete cleanEnv.PORT;
    delete cleanEnv.NODE_ENV;
    delete cleanEnv.UPLOADS_DIR;
    delete cleanEnv.CORS_ORIGINS;
    delete cleanEnv.ALLOW_DEMO_RESET_TOKEN;

    const script = [
      'const cfg = require(process.argv[1]).config;',
      'console.log(JSON.stringify({',
      '  host: cfg.host,',
      '  port: cfg.port,',
      '  env: cfg.env,',
      '  allowDemoResetToken: cfg.allowDemoResetToken,',
      '  uploadsDir: cfg.uploadsDir,',
      '  corsOrigins: cfg.corsOrigins,',
      '}));',
    ].join('\n');

    const res = spawnSync(process.execPath, ['-e', script, DIST_CONFIG], {
      cwd: tempCwd,
      encoding: 'utf8',
      env: { ...cleanEnv, ...envOverrides },
      timeout: 10000,
    });

    assert.equal(
      res.status,
      0,
      `Config probe failed (status=${res.status}): ${res.stderr}`,
    );
    return JSON.parse(res.stdout.trim());
  } finally {
    fs.rmSync(tempCwd, { recursive: true, force: true });
  }
}

export function runSeedScript() {
  assert.ok(
    fs.existsSync(DIST_SEED),
    `Compiled seed script not found at ${DIST_SEED}. Run npm run build first.`,
  );

  const res = spawnSync(process.execPath, [DIST_SEED], {
    cwd: BACKEND_ROOT,
    encoding: 'utf8',
    env: { ...process.env },
    timeout: 30000,
  });

  return {
    exitCode: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

export function resolveBashExecutable() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Git\\bin\\bash.exe',
          'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
          'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
          'bash',
        ]
      : ['bash'];

  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !fs.existsSync(candidate)) {
      continue;
    }
    const probe = spawnSync(candidate, ['-c', 'exit 0'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (probe.status === 0) {
      return candidate;
    }
  }

  throw new Error('No working bash executable found in PATH or Git for Windows directories');
}

export function runBashSyntaxCheck(relativePaths) {
  for (const relPath of relativePaths) {
    const content = fs.readFileSync(path.join(BACKEND_ROOT, relPath), 'utf8');
    assert.equal(
      content.includes('\r\n'),
      false,
      `${relPath} must use LF line endings (found CRLF \\r\\n, which fails bash on Linux/Windows)`,
    );
  }

  const bashExe = resolveBashExecutable();
  const res = spawnSync(bashExe, ['-n', ...relativePaths], {
    cwd: BACKEND_ROOT,
    encoding: 'utf8',
    timeout: 10000,
  });

  return {
    executable: bashExe,
    exitCode: res.status,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

export async function httpRequest(baseUrl, urlPath, options = {}) {
  const target = urlPath.startsWith('http://') || urlPath.startsWith('https://')
    ? urlPath
    : `${baseUrl}${urlPath.startsWith('/') ? '' : '/'}${urlPath}`;

  const response = await fetch(target, {
    signal: AbortSignal.timeout(15000),
    ...options,
  });

  const buffer = Buffer.from(await response.arrayBuffer());
  const text = buffer.toString('utf8');
  const contentType = response.headers.get('content-type') || '';

  let json = null;
  if (contentType.includes('application/json') || text.startsWith('{') || text.startsWith('[')) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }

  return {
    status: response.status,
    headers: response.headers,
    contentType,
    buffer,
    text,
    json,
  };
}

export async function httpJson(baseUrl, method, urlPath, { token, body, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }
  let payload;
  if (body !== undefined) {
    reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }

  return httpRequest(baseUrl, urlPath, {
    method,
    headers: reqHeaders,
    body: payload,
  });
}

export async function httpMultipart(baseUrl, method, urlPath, { token, fields = {}, files = [], headers = {} } = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null) {
      form.append(key, String(value));
    }
  }
  for (const file of files) {
    const blob = new Blob([file.buffer], { type: file.contentType || 'application/octet-stream' });
    form.append(file.fieldName, blob, file.filename);
  }

  const reqHeaders = { ...headers };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  return httpRequest(baseUrl, urlPath, {
    method,
    headers: reqHeaders,
    body: form,
  });
}

export async function loginAs(baseUrl, role = 'ADMIN') {
  const upper = role.toUpperCase();
  const routeMap = {
    ADMIN: '/api/auth/login',
    CLIENT: '/api/auth/client/login',
    DRIVER: '/api/auth/driver/login',
  };
  const route = routeMap[upper];
  assert.ok(route, `Unknown role for loginAs: ${role}`);

  const creds = SEED_CREDENTIALS[upper];
  const res = await httpJson(baseUrl, 'POST', route, { body: creds });
  assert.equal(
    res.status,
    200,
    `Expected 200 login for ${upper}, got ${res.status}: ${res.text}`,
  );
  assert.ok(res.json?.accessToken, `Missing accessToken for ${upper}`);
  return res.json;
}

export function generateUniqueEmail(prefix = 'e2e-user') {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}@example.com`;
}

export function generateUniquePhone() {
  const randomSeven = crypto.randomInt(1000000, 9999999);
  return `399${randomSeven}`;
}

export async function createTempClientAndLogin(baseUrl, prefix = 'e2e-client') {
  const email = generateUniqueEmail(prefix);
  const phone = generateUniquePhone();
  const password = 'TempClient2024!';

  const regRes = await httpJson(baseUrl, 'POST', '/api/auth/register', {
    body: {
      firstName: 'E2E',
      lastName: 'Tester',
      email,
      phone,
      password,
    },
  });
  assert.equal(
    regRes.status,
    201,
    `Failed to register temp client: ${regRes.status} ${regRes.text}`,
  );

  const loginRes = await httpJson(baseUrl, 'POST', '/api/auth/client/login', {
    body: { email, password },
  });
  assert.equal(
    loginRes.status,
    200,
    `Failed to login temp client: ${loginRes.status} ${loginRes.text}`,
  );

  return {
    email,
    phone,
    password,
    userId: regRes.json.id,
    accessToken: loginRes.json.accessToken,
  };
}

export function readBackendFile(relPath) {
  return fs.readFileSync(path.join(BACKEND_ROOT, relPath), 'utf8');
}

export function backendFileExists(relPath) {
  return fs.existsSync(path.join(BACKEND_ROOT, relPath));
}

export function listDirSafe(dirPath) {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath);
}
