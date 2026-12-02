import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  acquireSuiteLock,
  BACKEND_ROOT,
  backendFileExists,
  createTempClientAndLogin,
  generateUniqueEmail,
  generateUniquePhone,
  httpJson,
  httpMultipart,
  httpRequest,
  listDirSafe,
  loginAs,
  readBackendFile,
  SEED_CREDENTIALS,
  SEED_PAYMENT_METHOD_IDS,
  spawnExpectStartupFailure,
  startTestServer,
  VALID_1X1_PNG_BYTES,
} from './helpers/e2e-harness.mjs';
import {
  cleanupPasswordResetTokensForEmail,
  cleanupUserByEmail,
  disconnectCleanupPrisma,
} from './helpers/db-cleanup.mjs';

const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

describe('Tier 2 — E2E Boundary, Auth/RBAC & Negative Verification (E2E-F1..E2E-F9)', () => {
  let suiteLock;
  let server;
  let adminToken;
  let clientToken;
  let driverToken;
  let existingVehicleId;
  let existingServiceId;
  const testStart = new Date();

  before(async () => {
    suiteLock = await acquireSuiteLock();
    server = await startTestServer();
    const [adminAuth, clientAuth, driverAuth] = await Promise.all([
      loginAs(server.baseUrl, 'ADMIN'),
      loginAs(server.baseUrl, 'CLIENT'),
      loginAs(server.baseUrl, 'DRIVER'),
    ]);
    adminToken = adminAuth.accessToken;
    clientToken = clientAuth.accessToken;
    driverToken = driverAuth.accessToken;

    const [vRes, sRes] = await Promise.all([
      httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken }),
      httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken }),
    ]);
    existingVehicleId = vRes.json[0].id;
    existingServiceId = sRes.json[0].id;
  });

  after(async () => {
    try {
      try {
        await cleanupPasswordResetTokensForEmail(SEED_CREDENTIALS.CLIENT.email, testStart);
      } catch {
        // Ignore cleanup error on teardown
      }
      if (server) {
        await server.stop().catch(() => {});
      }
      await disconnectCleanupPrisma().catch(() => {});
    } finally {
      await suiteLock?.release();
    }
  });

  // ===========================================================================
  // E2E-F1: Health endpoint boundaries (5 tests)
  // ===========================================================================
  test('T2-01 [E2E-F1]: POST /api/health returns 404', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/health', { body: {} });
    assert.equal(res.status, 404);
  });

  test('T2-02 [E2E-F1]: PUT /api/health returns 404', async () => {
    const res = await httpJson(server.baseUrl, 'PUT', '/api/health', { body: {} });
    assert.equal(res.status, 404);
  });

  test('T2-03 [E2E-F1]: DELETE /api/health returns 404', async () => {
    const res = await httpJson(server.baseUrl, 'DELETE', '/api/health');
    assert.equal(res.status, 404);
  });

  test('T2-04 [E2E-F1]: GET /api/nonexistent-route returns 404', async () => {
    const res = await httpRequest(server.baseUrl, '/api/nonexistent-route');
    assert.equal(res.status, 404);
  });

  test('T2-05 [E2E-F1]: GET /api/health ignores extra query parameters and returns 200 UP', async () => {
    const res = await httpRequest(server.baseUrl, '/api/health?probe=1&format=xml');
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'UP');
  });

  // ===========================================================================
  // E2E-F2: Catalog auth boundaries (5 tests)
  // ===========================================================================
  test('T2-06 [E2E-F2]: GET /api/vehicle-types without Authorization returns 401', async () => {
    const res = await httpRequest(server.baseUrl, '/api/vehicle-types');
    assert.equal(res.status, 401);
  });

  test('T2-07 [E2E-F2]: GET /api/vehicle-types with malformed Bearer token returns 401', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', {
      token: 'not.a.valid.jwt.token',
    });
    assert.equal(res.status, 401);
  });

  test('T2-08 [E2E-F2]: GET /api/vehicle-types with Basic auth scheme returns 401', async () => {
    const res = await httpRequest(server.baseUrl, '/api/vehicle-types', {
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
    });
    assert.equal(res.status, 401);
  });

  test('T2-09 [E2E-F2]: GET /api/service-types without Authorization returns 401', async () => {
    const res = await httpRequest(server.baseUrl, '/api/service-types');
    assert.equal(res.status, 401);
  });

  test('T2-10 [E2E-F2]: GET /api/service-types with invalid Bearer token returns 401', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', {
      token: 'eyJhbGciOiJIUzI1NiJ9.invalid.sig',
    });
    assert.equal(res.status, 401);
  });

  // ===========================================================================
  // E2E-F3: Catalog RBAC, validation & not-found boundaries (18 tests)
  // ===========================================================================
  test('T2-11 [E2E-F3]: Unauthenticated POST /api/vehicle-types returns 401', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      body: { name: 'Van', code: 'VAN' },
    });
    assert.equal(res.status, 401);
  });

  test('T2-12 [E2E-F3]: Unauthenticated PUT and DELETE /api/vehicle-types/:id return 401', async () => {
    const putRes = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${existingVehicleId}`, {
      body: { name: 'Hack' },
    });
    const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${existingVehicleId}`);
    assert.equal(putRes.status, 401);
    assert.equal(delRes.status, 401);
  });

  test('T2-13 [E2E-F3]: Unauthenticated POST/PUT/DELETE /api/service-types return 401', async () => {
    const postRes = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      body: { name: 'X', code: 'DELIVERY' },
    });
    const putRes = await httpJson(server.baseUrl, 'PUT', `/api/service-types/${existingServiceId}`, {
      body: { name: 'X' },
    });
    const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${existingServiceId}`);
    assert.equal(postRes.status, 401);
    assert.equal(putRes.status, 401);
    assert.equal(delRes.status, 401);
  });

  test('T2-14 [E2E-F3]: CLIENT calling POST /api/vehicle-types returns 403', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      token: clientToken,
      body: { name: 'Van', code: 'VAN' },
    });
    assert.equal(res.status, 403);
  });

  test('T2-15 [E2E-F3]: CLIENT calling PUT and DELETE /api/vehicle-types/:id return 403', async () => {
    const putRes = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${existingVehicleId}`, {
      token: clientToken,
      body: { name: 'Forbidden' },
    });
    const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${existingVehicleId}`, {
      token: clientToken,
    });
    assert.equal(putRes.status, 403);
    assert.equal(delRes.status, 403);
  });

  test('T2-16 [E2E-F3]: DRIVER calling POST /api/vehicle-types returns 403', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      token: driverToken,
      body: { name: 'Van', code: 'VAN' },
    });
    assert.equal(res.status, 403);
  });

  test('T2-17 [E2E-F3]: DRIVER calling PUT and DELETE /api/vehicle-types/:id return 403', async () => {
    const putRes = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${existingVehicleId}`, {
      token: driverToken,
      body: { name: 'Forbidden' },
    });
    const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${existingVehicleId}`, {
      token: driverToken,
    });
    assert.equal(putRes.status, 403);
    assert.equal(delRes.status, 403);
  });

  test('T2-18 [E2E-F3]: CLIENT calling POST/PUT/DELETE /api/service-types return 403', async () => {
    const postRes = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      token: clientToken,
      body: { name: 'X', code: 'DELIVERY' },
    });
    const putRes = await httpJson(server.baseUrl, 'PUT', `/api/service-types/${existingServiceId}`, {
      token: clientToken,
      body: { name: 'X' },
    });
    const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${existingServiceId}`, {
      token: clientToken,
    });
    assert.equal(postRes.status, 403);
    assert.equal(putRes.status, 403);
    assert.equal(delRes.status, 403);
  });

  test('T2-19 [E2E-F3]: DRIVER calling POST/PUT/DELETE /api/service-types return 403', async () => {
    const postRes = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      token: driverToken,
      body: { name: 'X', code: 'DELIVERY' },
    });
    const putRes = await httpJson(server.baseUrl, 'PUT', `/api/service-types/${existingServiceId}`, {
      token: driverToken,
      body: { name: 'X' },
    });
    const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${existingServiceId}`, {
      token: driverToken,
    });
    assert.equal(postRes.status, 403);
    assert.equal(putRes.status, 403);
    assert.equal(delRes.status, 403);
  });

  test('T2-20 [E2E-F3]: POST /api/vehicle-types with missing or blank name returns 400', async () => {
    const missing = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      token: adminToken,
      body: { code: 'VAN' },
    });
    const blank = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      token: adminToken,
      body: { name: '   ', code: 'VAN' },
    });
    assert.equal(missing.status, 400);
    assert.equal(blank.status, 400);
    assert.equal(typeof missing.json?.message, 'string');
  });

  test('T2-21 [E2E-F3]: POST /api/vehicle-types with invalid enum code returns 400', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      token: adminToken,
      body: { name: 'Nave', code: 'SPACESHIP' },
    });
    assert.equal(res.status, 400);
    assert.equal(typeof res.json?.message, 'string');
    assert.ok(res.json.message.length > 0);
  });

  test('T2-22 [E2E-F3]: POST /api/vehicle-types with duplicate code CAR returns 400', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
      token: adminToken,
      body: { name: 'Otro Carro', code: 'CAR' },
    });
    assert.equal(res.status, 400);
    assert.equal(typeof res.json?.message, 'string');
    assert.ok(res.json.message.length > 0);
  });

  test('T2-23 [E2E-F3]: POST /api/service-types with missing or blank name returns 400', async () => {
    const missing = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      token: adminToken,
      body: { code: 'DELIVERY' },
    });
    const blank = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      token: adminToken,
      body: { name: '', code: 'DELIVERY' },
    });
    assert.equal(missing.status, 400);
    assert.equal(blank.status, 400);
  });

  test('T2-24 [E2E-F3]: POST /api/service-types with invalid enum code returns 400', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      token: adminToken,
      body: { name: 'Carga Aérea', code: 'FREIGHT' },
    });
    assert.equal(res.status, 400);
    assert.equal(typeof res.json?.message, 'string');
    assert.ok(res.json.message.length > 0);
  });

  test('T2-25 [E2E-F3]: POST /api/service-types with duplicate code TRANSPORT returns 400', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
      token: adminToken,
      body: { name: 'Transporte Duplicado', code: 'TRANSPORT' },
    });
    assert.equal(res.status, 400);
    assert.equal(typeof res.json?.message, 'string');
    assert.ok(res.json.message.length > 0);
  });

  test('T2-26 [E2E-F3]: PUT /api/vehicle-types/:id with non-UUID or missing UUID returns 400 Tipo de vehículo no encontrado', async () => {
    const nonUuid = await httpJson(server.baseUrl, 'PUT', '/api/vehicle-types/999', {
      token: adminToken,
      body: { name: 'X' },
    });
    const missingUuid = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${MISSING_UUID}`, {
      token: adminToken,
      body: { name: 'X' },
    });
    assert.equal(nonUuid.status, 400);
    assert.equal(nonUuid.json?.message, 'Tipo de vehículo no encontrado');
    assert.equal(missingUuid.status, 400);
    assert.equal(missingUuid.json?.message, 'Tipo de vehículo no encontrado');
  });

  test('T2-27 [E2E-F3]: DELETE /api/vehicle-types/:id with non-UUID or missing UUID returns 400 Tipo de vehículo no encontrado', async () => {
    const nonUuid = await httpJson(server.baseUrl, 'DELETE', '/api/vehicle-types/not-a-uuid', {
      token: adminToken,
    });
    const missingUuid = await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${MISSING_UUID}`, {
      token: adminToken,
    });
    assert.equal(nonUuid.status, 400);
    assert.equal(nonUuid.json?.message, 'Tipo de vehículo no encontrado');
    assert.equal(missingUuid.status, 400);
    assert.equal(missingUuid.json?.message, 'Tipo de vehículo no encontrado');
  });

  test('T2-28 [E2E-F3]: PUT and DELETE /api/service-types/:id with non-UUID or missing UUID return 400 Tipo de servicio no encontrado', async () => {
    const putNonUuid = await httpJson(server.baseUrl, 'PUT', '/api/service-types/999', {
      token: adminToken,
      body: { name: 'X' },
    });
    const putMissing = await httpJson(server.baseUrl, 'PUT', `/api/service-types/${MISSING_UUID}`, {
      token: adminToken,
      body: { name: 'X' },
    });
    const delNonUuid = await httpJson(server.baseUrl, 'DELETE', '/api/service-types/not-a-uuid', {
      token: adminToken,
    });
    const delMissing = await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${MISSING_UUID}`, {
      token: adminToken,
    });
    assert.equal(putNonUuid.status, 400);
    assert.equal(putNonUuid.json?.message, 'Tipo de servicio no encontrado');
    assert.equal(putMissing.status, 400);
    assert.equal(putMissing.json?.message, 'Tipo de servicio no encontrado');
    assert.equal(delNonUuid.status, 400);
    assert.equal(delNonUuid.json?.message, 'Tipo de servicio no encontrado');
    assert.equal(delMissing.status, 400);
    assert.equal(delMissing.json?.message, 'Tipo de servicio no encontrado');
  });

  // ===========================================================================
  // E2E-F4: Uploads path & MIME boundaries (5 tests)
  // ===========================================================================
  test('T2-29 [E2E-F4]: GET /uploads/does-not-exist.png returns 404', async () => {
    const res = await httpRequest(server.baseUrl, '/uploads/does-not-exist.png');
    assert.equal(res.status, 404);
  });

  test('T2-30 [E2E-F4]: Path traversal attempts on /uploads/ are rejected and never leak files', async () => {
    const r1 = await httpRequest(server.baseUrl, '/uploads/..%2Fpackage.json');
    const r2 = await httpRequest(server.baseUrl, '/uploads/%2e%2e%2f.env');
    assert.notEqual(r1.status, 200);
    assert.notEqual(r2.status, 200);
    assert.equal(r1.text.includes('"dependencies"'), false);
    assert.equal(r2.text.includes('DATABASE_URL'), false);
  });

  test('T2-31 [E2E-F4]: POST /api/auth/register/driver rejects disallowed MIME (text/plain) with >= 400 and writes zero files', async () => {
    const email = generateUniqueEmail('e2e-badmime');
    const phone = generateUniquePhone();
    const beforeFiles = listDirSafe(server.uploadsDir);

    try {
      const res = await httpMultipart(server.baseUrl, 'POST', '/api/auth/register/driver', {
        fields: {
          firstName: 'Bad',
          lastName: 'Mime',
          email,
          phone,
          password: 'Driver2024!',
          serviceType: 'DELIVERY',
          vehicleType: 'MOTORCYCLE',
          documentNumber: `DOC-${Date.now()}`,
          licenseNumber: `LIC-${Date.now()}`,
        },
        files: [
          {
            fieldName: 'ID_DOCUMENT',
            filename: 'malicious.txt',
            contentType: 'text/plain',
            buffer: Buffer.from('not an image', 'utf8'),
          },
        ],
      });

      assert.ok(res.status >= 400, `Expected HTTP >= 400, got ${res.status}`);
      const afterFiles = listDirSafe(server.uploadsDir);
      assert.deepEqual(afterFiles, beforeFiles, 'Disallowed MIME must write zero files to UPLOADS_DIR');
    } finally {
      await cleanupUserByEmail(email);
    }
  });

  test('T2-32 [E2E-F4]: POST /api/recharges without receipt file returns 400', async () => {
    const res = await httpMultipart(server.baseUrl, 'POST', '/api/recharges', {
      token: driverToken,
      fields: {
        amount: '25000',
        paymentMethodId: SEED_PAYMENT_METHOD_IDS.NEQUI,
        transferDate: new Date().toISOString(),
      },
      files: [],
    });
    assert.equal(res.status, 400);
    assert.equal(res.json?.message, 'Se requiere subir un comprobante de transferencia');
  });

  test('T2-33 [E2E-F4]: POST /api/recharges with valid PNG receipt but missing amount returns 400 and unlinks uploaded file', async () => {
    const beforeFiles = listDirSafe(server.uploadsDir);
    const res = await httpMultipart(server.baseUrl, 'POST', '/api/recharges', {
      token: driverToken,
      fields: {
        paymentMethodId: SEED_PAYMENT_METHOD_IDS.NEQUI,
        transferDate: new Date().toISOString(),
      },
      files: [
        {
          fieldName: 'receipt',
          filename: 'receipt.png',
          contentType: 'image/png',
          buffer: VALID_1X1_PNG_BYTES,
        },
      ],
    });
    assert.equal(res.status, 400);
    assert.equal(res.json?.message, 'Se requieren amount, paymentMethodId y transferDate');
    const afterFiles = listDirSafe(server.uploadsDir);
    assert.deepEqual(afterFiles, beforeFiles, 'Failed recharge upload must unlink temp receipt file');
  });

  // ===========================================================================
  // E2E-F5: forgot-password & reset-password negative boundaries (5 tests)
  // ===========================================================================
  test('T2-34 [E2E-F5]: POST /api/auth/forgot-password with unknown email omits demoToken even in development', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
      body: { email: 'nonexistent-e2e-user@example.com' },
    });
    assert.equal(res.status, 200);
    assert.equal('demoToken' in res.json, false);
  });

  test('T2-35 [E2E-F5]: POST /api/auth/forgot-password with empty string email omits demoToken', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
      body: { email: '' },
    });
    assert.ok(res.status === 200 || res.status === 400);
    assert.equal('demoToken' in (res.json || {}), false);
  });

  test('T2-36 [E2E-F5]: POST /api/auth/forgot-password with missing email field fails safely without demoToken', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
      body: {},
    });
    assert.equal(res.status, 400);
    assert.equal('demoToken' in (res.json || {}), false);
  });

  test('T2-37 [E2E-F5]: POST /api/auth/reset-password with invalid token returns 400', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/auth/reset-password', {
      body: { token: 'invalid-nonexistent-token-12345', newPassword: 'NewPassword2024!' },
    });
    assert.equal(res.status, 400);
    assert.equal(res.json?.message, 'Token de recuperación no válido');
  });

  test('T2-38 [E2E-F5]: POST /api/auth/reset-password rejects already-used demoToken with 400', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-reuse-tok');
    try {
      const forgot = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
        body: { email: tempClient.email },
      });
      assert.equal(forgot.status, 200);
      const token = forgot.json.demoToken;

      const firstReset = await httpJson(server.baseUrl, 'POST', '/api/auth/reset-password', {
        body: { token, newPassword: 'FirstPassword2024!' },
      });
      assert.equal(firstReset.status, 200);

      const secondReset = await httpJson(server.baseUrl, 'POST', '/api/auth/reset-password', {
        body: { token, newPassword: 'SecondPassword2024!' },
      });
      assert.equal(secondReset.status, 400);
      assert.equal(secondReset.json?.message, 'Este token ya ha sido utilizado');
    } finally {
      await cleanupUserByEmail(tempClient.email);
    }
  });

  // ===========================================================================
  // E2E-F6: Production startup failures, CORS reject, rate-limit, DB hygiene (6 tests)
  // ===========================================================================
  test('T2-39 [E2E-F6]: NODE_ENV=production fails startup from empty temp cwd when DATABASE_URL is empty', async () => {
    const result = await spawnExpectStartupFailure({
      DATABASE_URL: '',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
    });
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr, /DATABASE_URL/i);
  });

  test('T2-40 [E2E-F6]: NODE_ENV=production fails startup from empty temp cwd when JWT_SECRET is insecure default', async () => {
    const result = await spawnExpectStartupFailure({
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/movex',
      JWT_SECRET: 'super_secret_key_change_in_production_min32chars',
    });
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr, /JWT_SECRET/i);
  });

  test('T2-41 [E2E-F6]: Restricted CORS_ORIGINS omits Access-Control-Allow-Origin for disallowed origin', async () => {
    const corsServer = await startTestServer({
      NODE_ENV: 'production',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
      CORS_ORIGINS: 'https://panel.movex.example',
    });
    try {
      const res = await httpRequest(corsServer.baseUrl, '/api/health', {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    } finally {
      await corsServer.stop();
    }
  });

  test('T2-42 [E2E-F6]: RATE_LIMIT_AUTH=2 enforces HTTP 429 on 3rd auth request', async () => {
    const rlServer = await startTestServer({
      NODE_ENV: 'development',
      RATE_LIMIT_AUTH: '2',
    });
    try {
      const r1 = await httpJson(rlServer.baseUrl, 'POST', '/api/auth/login', {
        body: { email: 'nonexistent@example.com', password: 'wrong' },
      });
      const r2 = await httpJson(rlServer.baseUrl, 'POST', '/api/auth/login', {
        body: { email: 'nonexistent@example.com', password: 'wrong' },
      });
      const r3 = await httpJson(rlServer.baseUrl, 'POST', '/api/auth/login', {
        body: { email: 'nonexistent@example.com', password: 'wrong' },
      });
      assert.equal(r1.status, 400);
      assert.equal(r2.status, 400);
      assert.equal(r3.status, 429);
    } finally {
      await rlServer.stop();
    }
  });

  test('T2-43 [E2E-F6]: Malformed JSON payload returns error status without crashing server', async () => {
    const badRes = await httpRequest(server.baseUrl, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email": "broken-json',
    });
    assert.ok(badRes.status === 400 || badRes.status === 500);
    const health = await httpRequest(server.baseUrl, '/api/health');
    assert.equal(health.status, 200);
  });

  test('T2-44 [E2E-F6]: Compiled dist/src/database/index.js has zero ALTER TABLE, execSync, or hardcoded Windows workspace paths', () => {
    const dbJs = readBackendFile('dist/src/database/index.js');
    assert.equal(/ALTER\s+TABLE/i.test(dbJs), false);
    assert.equal(dbJs.includes('execSync'), false);
    assert.equal(dbJs.includes('npx prisma generate'), false);
    assert.equal(dbJs.toLowerCase().includes('d:/projects/movex/backend'), false);
    assert.equal(dbJs.toLowerCase().includes('d:\\projects\\movex\\backend'), false);
  });

  // ===========================================================================
  // E2E-F7: Hygiene & migration negative checks (5 tests)
  // ===========================================================================
  test('T2-45 [E2E-F7]: Obsolete prisma/seed.js does not exist', () => {
    assert.equal(backendFileExists('prisma/seed.js'), false);
  });

  test('T2-46 [E2E-F7]: .env.example contains no live secrets or hardcoded devtunnel URLs', () => {
    const envEx = readBackendFile('.env.example');
    assert.equal(envEx.includes('devtunnels.ms'), false);
    assert.equal(/DATABASE_URL=.*@[^l\s]+(rds|neon|supabase|render|railway)/i.test(envEx), false);
  });

  test('T2-47 [E2E-F7]: prisma/migrations/20260101000000_init/migration.sql has zero DROP TABLE or TRUNCATE statements', () => {
    const sql = readBackendFile('prisma/migrations/20260101000000_init/migration.sql');
    assert.equal(/\bDROP\s+TABLE\b/i.test(sql), false);
    assert.equal(/\bTRUNCATE\b/i.test(sql), false);
  });

  test('T2-48 [E2E-F7]: package.json main/start do not reference stale dist/index.js entrypoint', () => {
    const pkg = JSON.parse(readBackendFile('package.json'));
    assert.notEqual(pkg.main, 'dist/index.js');
    assert.equal(pkg.scripts.start.includes('node dist/index.js'), false);
  });

  test('T2-49 [E2E-F7]: Repository uploads/ keeps .gitkeep and contains no stray E2E test files', () => {
    assert.ok(backendFileExists('uploads/.gitkeep'));
    const repoUploads = listDirSafe(path.join(BACKEND_ROOT, 'uploads'));
    assert.equal(
      repoUploads.some((f) => f.startsWith('e2e-') || f.startsWith('ID_DOCUMENT-') || f.startsWith('receipt-')),
      false,
    );
  });

  // ===========================================================================
  // E2E-F8: Service contract negative boundaries (5 tests)
  // ===========================================================================
  test('T2-50 [E2E-F8]: POST /api/services (CLIENT) rejects invalid serviceType HELICOPTER with 400', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-svc-badtype');
    try {
      const res = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'HELICOPTER',
          pickupAddress: 'A',
          pickupLat: 4.6,
          pickupLng: -74.0,
          destinationAddress: 'B',
          destinationLat: 4.7,
          destinationLng: -74.1,
        },
      });
      assert.equal(res.status, 400);
      assert.match(res.json?.message || '', /no válido/i);
    } finally {
      await cleanupUserByEmail(tempClient.email);
    }
  });

  test('T2-51 [E2E-F8]: POST /api/services (CLIENT) rejects missing coordinates with 400', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-svc-nocoord');
    try {
      const res = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'TRANSPORT',
          pickupAddress: 'A',
          destinationAddress: 'B',
        },
      });
      assert.equal(res.status, 400);
      assert.match(res.json?.message || '', /Coordenadas/i);
    } finally {
      await cleanupUserByEmail(tempClient.email);
    }
  });

  test('T2-52 [E2E-F8]: POST /api/services as DRIVER returns 403', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/services', {
      token: driverToken,
      body: {
        serviceType: 'TRANSPORT',
        pickupAddress: 'A',
        pickupLat: 4.6,
        pickupLng: -74.0,
        destinationAddress: 'B',
        destinationLat: 4.7,
        destinationLng: -74.1,
      },
    });
    assert.equal(res.status, 403);
  });

  test('T2-53 [E2E-F8]: POST /api/services (CLIENT) rejects missing pickupAddress or destinationAddress with 400', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-svc-noaddr');
    try {
      const res = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'DELIVERY',
          pickupLat: 4.6,
          pickupLng: -74.0,
          destinationLat: 4.7,
          destinationLng: -74.1,
        },
      });
      assert.equal(res.status, 400);
    } finally {
      await cleanupUserByEmail(tempClient.email);
    }
  });

  test('T2-54 [E2E-F8]: GET /api/services?serviceType=TRANSPORT without auth returns 401', async () => {
    const res = await httpRequest(server.baseUrl, '/api/services?serviceType=TRANSPORT');
    assert.equal(res.status, 401);
  });

  // ===========================================================================
  // E2E-F9: Deploy artifact negative checks (5 tests)
  // ===========================================================================
  test('T2-55 [E2E-F9]: deploy/nginx-movex-api.conf has no active uncommented listen 443 directive', () => {
    const nginxConf = readBackendFile('deploy/nginx-movex-api.conf');
    const activeLines = nginxConf
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.equal(/\blisten\s+443\b/.test(activeLines), false);
    assert.equal(/\bcertbot\b/i.test(activeLines), false);
  });

  test('T2-56 [E2E-F9]: deploy/setup-vps.sh does not install or invoke docker', () => {
    const setupSh = readBackendFile('deploy/setup-vps.sh');
    const activeLines = setupSh
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.equal(/\bdocker\b/i.test(activeLines), false);
  });

  test('T2-57 [E2E-F9]: All deploy/ files contain zero stale references to port 3002', () => {
    const deployFiles = [
      'deploy/setup-vps.sh',
      'deploy/nginx-movex-api.conf',
      'deploy/ecosystem.config.cjs',
      'deploy/deploy.sh',
      'deploy/backup-movex-vps.ps1',
      'deploy/GUIA_DESPLIEGUE_MOBAXTERM.md',
    ];
    for (const file of deployFiles) {
      const content = readBackendFile(file);
      assert.equal(content.includes('3002'), false, `${file} must not reference stale port 3002`);
    }
  });

  test('T2-58 [E2E-F9]: deploy/backup-movex-vps.ps1 streams backups locally without leaving temp files on VPS', () => {
    const ps1 = readBackendFile('deploy/backup-movex-vps.ps1');
    const activeLines = ps1
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.equal(/\bscp\b/i.test(activeLines), false, 'Should stream over ssh rather than writing temp archive + scp');
    assert.match(activeLines, /pg_dump\s+-Fc/);
  });

  test('T2-59 [E2E-F9]: deploy/GUIA_DESPLIEGUE_MOBAXTERM.md does not require a domain/HTTPS for initial IP setup', () => {
    const guide = readBackendFile('deploy/GUIA_DESPLIEGUE_MOBAXTERM.md');
    assert.match(guide, /opcional|futuro/i);
    assert.match(guide, /http:\/\/<|http:\/\/TU_IP|http:\/\/127\.0\.0\.1:3000|puerto\s+80/i);
  });
});
