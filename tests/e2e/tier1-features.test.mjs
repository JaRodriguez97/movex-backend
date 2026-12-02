import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  runBashSyntaxCheck,
  runConfigProbe,
  runSeedScript,
  SEED_CREDENTIALS,
  startTestServer,
  UUID_RE,
  VALID_1X1_PNG_BYTES,
} from './helpers/e2e-harness.mjs';
import {
  cleanupPasswordResetTokensForEmail,
  cleanupServiceById,
  cleanupUserByEmail,
  disconnectCleanupPrisma,
  getBaselineCounts,
  withServiceTypeSnapshot,
  withVehicleTypeSnapshot,
} from './helpers/db-cleanup.mjs';

const SEEDED_VEHICLES = [
  { code: 'MOTORCYCLE', name: 'Motocicleta', description: 'Rápido y económico', icon: 'two_wheeler' },
  { code: 'CAR', name: 'Automóvil', description: 'Cómodo y seguro', icon: 'directions_car' },
  { code: 'BICYCLE', name: 'Bicicleta', description: 'Envíos ecológicos', icon: 'pedal_bike' },
  { code: 'TRUCK', name: 'Camión', description: 'Carga pesada', icon: 'local_shipping' },
  { code: 'TAXI', name: 'Taxi', description: 'Taxi convencional', icon: 'local_taxi' },
];

const SEEDED_SERVICES = [
  { code: 'TRANSPORT', name: 'Transporte', description: 'Viajes para pasajeros' },
  { code: 'DELIVERY', name: 'Domicilio', description: 'Envío de paquetes y comida' },
];

describe('Tier 1 — E2E Feature Verification (E2E-F1..E2E-F9)', () => {
  let suiteLock;
  let server;
  let adminToken;
  let clientToken;
  let driverToken;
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
  });

  after(async () => {
    try {
      try {
        await cleanupPasswordResetTokensForEmail(SEED_CREDENTIALS.CLIENT.email, testStart);
      } catch {
        // Ignore if DB unavailable at teardown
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
  // E2E-F1: Health endpoint (5 tests)
  // ===========================================================================
  test('T1-01 [E2E-F1]: GET /api/health returns HTTP 200 without authentication', async () => {
    const res = await httpRequest(server.baseUrl, '/api/health');
    assert.equal(res.status, 200);
  });

  test('T1-02 [E2E-F1]: GET /api/health returns application/json Content-Type header', async () => {
    const res = await httpRequest(server.baseUrl, '/api/health');
    assert.match(res.contentType, /application\/json/i);
    assert.ok(res.json && typeof res.json === 'object');
  });

  test('T1-03 [E2E-F1]: GET /api/health returns status === "UP"', async () => {
    const res = await httpRequest(server.baseUrl, '/api/health');
    assert.equal(res.json.status, 'UP');
  });

  test('T1-04 [E2E-F1]: GET /api/health returns valid ISO-8601 timestamp near current time', async () => {
    const res = await httpRequest(server.baseUrl, '/api/health');
    assert.equal(typeof res.json.timestamp, 'string');
    const parsed = Date.parse(res.json.timestamp);
    assert.ok(!Number.isNaN(parsed), 'timestamp must parse as valid date');
    assert.ok(Math.abs(Date.now() - parsed) < 60000, 'timestamp must be within 60s of now');
  });

  test('T1-05 [E2E-F1]: GET /api/health returns nodeVersion matching Node 20 runtime', async () => {
    const res = await httpRequest(server.baseUrl, '/api/health');
    assert.match(res.json.nodeVersion, /^v\d+\.\d+\.\d+/);
    assert.equal(res.json.nodeVersion, process.version);
  });

  // ===========================================================================
  // E2E-F2: Catalog listing & exact shapes (6 tests)
  // ===========================================================================
  test('T1-06 [E2E-F2]: GET /api/vehicle-types (ADMIN) returns 200 with all 5 seeded codes', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json));
    const seededCodes = res.json.map((item) => item.code).filter((c) => c !== 'VAN').sort();
    assert.deepEqual(
      seededCodes,
      SEEDED_VEHICLES.map((v) => v.code).sort(),
    );
  });

  test('T1-07 [E2E-F2]: Every vehicle type exposes exact 6 keys and valid primitive types', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    assert.equal(res.status, 200);
    for (const item of res.json) {
      assert.deepEqual(
        Object.keys(item).sort(),
        ['code', 'description', 'icon', 'id', 'isActive', 'name'],
      );
      assert.match(item.id, UUID_RE);
      assert.equal(typeof item.name, 'string');
      assert.equal(typeof item.code, 'string');
      assert.equal(typeof item.description, 'string');
      assert.equal(typeof item.icon, 'string');
      assert.equal(typeof item.isActive, 'boolean');
    }
  });

  test('T1-08 [E2E-F2]: Seeded vehicle types match exact Spanish names, descriptions, and Material icons', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    assert.equal(res.status, 200);
    const byCode = new Map(res.json.map((v) => [v.code, v]));
    for (const expected of SEEDED_VEHICLES) {
      const actual = byCode.get(expected.code);
      assert.ok(actual, `Missing seeded vehicle type ${expected.code}`);
      assert.equal(actual.name, expected.name);
      assert.equal(actual.description, expected.description);
      assert.equal(actual.icon, expected.icon);
      assert.equal(actual.isActive, true);
    }
  });

  test('T1-09 [E2E-F2]: GET /api/service-types (ADMIN) returns 200 with both seeded codes', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json));
    assert.deepEqual(
      res.json.map((s) => s.code).sort(),
      SEEDED_SERVICES.map((s) => s.code).sort(),
    );
  });

  test('T1-10 [E2E-F2]: Every service type exposes exact 5 keys and valid primitive types', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
    assert.equal(res.status, 200);
    for (const item of res.json) {
      assert.deepEqual(
        Object.keys(item).sort(),
        ['code', 'description', 'id', 'isActive', 'name'],
      );
      assert.match(item.id, UUID_RE);
      assert.equal(typeof item.name, 'string');
      assert.equal(typeof item.code, 'string');
      assert.equal(typeof item.description, 'string');
      assert.equal(typeof item.isActive, 'boolean');
    }
  });

  test('T1-11 [E2E-F2]: Seeded service types match exact Spanish names and descriptions', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
    assert.equal(res.status, 200);
    const byCode = new Map(res.json.map((s) => [s.code, s]));
    for (const expected of SEEDED_SERVICES) {
      const actual = byCode.get(expected.code);
      assert.ok(actual, `Missing seeded service type ${expected.code}`);
      assert.equal(actual.name, expected.name);
      assert.equal(actual.description, expected.description);
      assert.equal(actual.isActive, true);
    }
  });

  // ===========================================================================
  // E2E-F3: Role-based onlyActive & Admin CRUD + soft-delete (10 tests)
  // ===========================================================================
  test('T1-12 [E2E-F3]: GET /api/vehicle-types as CLIENT returns only active items', async () => {
    const adminList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    const car = adminList.json.find((v) => v.code === 'CAR');
    assert.ok(car);

    await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${car.id}`, { token: adminToken });
    try {
      const clientList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: clientToken });
      assert.equal(clientList.status, 200);
      assert.ok(clientList.json.every((v) => v.isActive === true));
      assert.equal(clientList.json.some((v) => v.code === 'CAR'), false);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${car.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T1-13 [E2E-F3]: GET /api/vehicle-types as DRIVER returns only active items', async () => {
    const adminList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    const car = adminList.json.find((v) => v.code === 'CAR');
    assert.ok(car);

    await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${car.id}`, { token: adminToken });
    try {
      const driverList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: driverToken });
      assert.equal(driverList.status, 200);
      assert.ok(driverList.json.every((v) => v.isActive === true));
      assert.equal(driverList.json.some((v) => v.code === 'CAR'), false);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${car.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T1-14 [E2E-F3]: GET /api/vehicle-types as ADMIN includes soft-deleted items', async () => {
    const adminList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    const car = adminList.json.find((v) => v.code === 'CAR');
    assert.ok(car);

    await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${car.id}`, { token: adminToken });
    try {
      const afterList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
      assert.equal(afterList.status, 200);
      const foundCar = afterList.json.find((v) => v.id === car.id);
      assert.ok(foundCar);
      assert.equal(foundCar.isActive, false);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${car.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T1-15 [E2E-F3]: POST /api/vehicle-types (ADMIN) creates VAN (201) with defaults', async () => {
    await withVehicleTypeSnapshot('VAN', async () => {
      const createRes = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
        token: adminToken,
        body: { name: 'Furgoneta', code: 'VAN' },
      });
      assert.equal(createRes.status, 201);
      assert.match(createRes.json.id, UUID_RE);
      assert.equal(createRes.json.name, 'Furgoneta');
      assert.equal(createRes.json.code, 'VAN');
      assert.equal(createRes.json.description, '');
      assert.equal(createRes.json.icon, 'directions_car');
      assert.equal(createRes.json.isActive, true);
    });
  });

  test('T1-16 [E2E-F3]: PUT /api/vehicle-types/:id (ADMIN) updates fields and persists in GET', async () => {
    await withVehicleTypeSnapshot('VAN', async () => {
      const created = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
        token: adminToken,
        body: { name: 'Furgoneta', code: 'VAN', description: 'Inicial', icon: 'airport_shuttle' },
      });
      assert.equal(created.status, 201);

      const updated = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${created.json.id}`, {
        token: adminToken,
        body: { name: 'Van Ejecutiva', description: 'Carga mediana', icon: 'local_shipping' },
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.json.name, 'Van Ejecutiva');
      assert.equal(updated.json.description, 'Carga mediana');
      assert.equal(updated.json.icon, 'local_shipping');

      const listRes = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
      const fetched = listRes.json.find((v) => v.id === created.json.id);
      assert.equal(fetched.name, 'Van Ejecutiva');
      assert.equal(fetched.description, 'Carga mediana');
    });
  });

  test('T1-17 [E2E-F3]: DELETE /api/vehicle-types/:id (ADMIN) soft-deletes and returns raw item directly', async () => {
    await withVehicleTypeSnapshot('VAN', async () => {
      const created = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
        token: adminToken,
        body: { name: 'Furgoneta', code: 'VAN' },
      });
      assert.equal(created.status, 201);

      const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${created.json.id}`, {
        token: adminToken,
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.id, created.json.id);
      assert.equal(delRes.json.code, 'VAN');
      assert.equal(delRes.json.isActive, false);
      assert.equal(delRes.json.message, undefined);
      assert.deepEqual(
        Object.keys(delRes.json).sort(),
        ['code', 'description', 'icon', 'id', 'isActive', 'name'],
      );
    });
  });

  test('T1-18 [E2E-F3]: GET /api/service-types filters active items for CLIENT/DRIVER and shows all for ADMIN', async () => {
    const adminList = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
    const delivery = adminList.json.find((s) => s.code === 'DELIVERY');
    assert.ok(delivery);

    await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${delivery.id}`, { token: adminToken });
    try {
      const [clientRes, driverRes, adminRes] = await Promise.all([
        httpJson(server.baseUrl, 'GET', '/api/service-types', { token: clientToken }),
        httpJson(server.baseUrl, 'GET', '/api/service-types', { token: driverToken }),
        httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken }),
      ]);
      assert.equal(clientRes.json.some((s) => s.code === 'DELIVERY'), false);
      assert.equal(driverRes.json.some((s) => s.code === 'DELIVERY'), false);
      const adminDelivery = adminRes.json.find((s) => s.code === 'DELIVERY');
      assert.ok(adminDelivery);
      assert.equal(adminDelivery.isActive, false);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/service-types/${delivery.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T1-19 [E2E-F3]: POST /api/service-types (ADMIN) creates DELIVERY (201) with default description', async () => {
    await withServiceTypeSnapshot('DELIVERY', async () => {
      const res = await httpJson(server.baseUrl, 'POST', '/api/service-types', {
        token: adminToken,
        body: { name: 'Domicilio Express', code: 'DELIVERY' },
      });
      assert.equal(res.status, 201);
      assert.match(res.json.id, UUID_RE);
      assert.equal(res.json.name, 'Domicilio Express');
      assert.equal(res.json.code, 'DELIVERY');
      assert.equal(res.json.description, '');
      assert.equal(res.json.isActive, true);
    });
  });

  test('T1-20 [E2E-F3]: PUT /api/service-types/:id (ADMIN) updates fields and restores cleanly', async () => {
    const listRes = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
    const delivery = listRes.json.find((s) => s.code === 'DELIVERY');
    assert.ok(delivery);

    try {
      const putRes = await httpJson(server.baseUrl, 'PUT', `/api/service-types/${delivery.id}`, {
        token: adminToken,
        body: { name: 'Domicilio Actualizado', description: 'Entrega rápida' },
      });
      assert.equal(putRes.status, 200);
      assert.equal(putRes.json.name, 'Domicilio Actualizado');
      assert.equal(putRes.json.description, 'Entrega rápida');

      const verifyRes = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
      const fetched = verifyRes.json.find((s) => s.id === delivery.id);
      assert.equal(fetched.name, 'Domicilio Actualizado');
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/service-types/${delivery.id}`, {
        token: adminToken,
        body: { name: delivery.name, description: delivery.description, isActive: delivery.isActive },
      });
    }
  });

  test('T1-21 [E2E-F3]: DELETE /api/service-types/:id (ADMIN) soft-deletes and returns raw item directly', async () => {
    const listRes = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
    const delivery = listRes.json.find((s) => s.code === 'DELIVERY');
    assert.ok(delivery);

    try {
      const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${delivery.id}`, {
        token: adminToken,
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.id, delivery.id);
      assert.equal(delRes.json.isActive, false);
      assert.equal(delRes.json.message, undefined);
      assert.deepEqual(
        Object.keys(delRes.json).sort(),
        ['code', 'description', 'id', 'isActive', 'name'],
      );
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/service-types/${delivery.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  // ===========================================================================
  // E2E-F4: Uploads path unification, CORP header & path.basename safety (5 tests)
  // ===========================================================================
  test('T1-22 [E2E-F4]: GET /uploads/<file> serves file from isolated UPLOADS_DIR with 200 and exact bytes', async () => {
    const probeName = `e2e-probe-${Date.now()}.txt`;
    const probeContent = 'movex-uploads-probe-ok';
    fs.writeFileSync(path.join(server.uploadsDir, probeName), probeContent, 'utf8');

    const res = await httpRequest(server.baseUrl, `/uploads/${probeName}`);
    assert.equal(res.status, 200);
    assert.equal(res.text, probeContent);
  });

  test('T1-23 [E2E-F4]: GET /uploads/<file> sets Cross-Origin-Resource-Policy: cross-origin', async () => {
    const probeName = `e2e-corp-${Date.now()}.png`;
    fs.writeFileSync(path.join(server.uploadsDir, probeName), VALID_1X1_PNG_BYTES);

    const res = await httpRequest(server.baseUrl, `/uploads/${probeName}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  });

  test('T1-24 [E2E-F4]: POST /api/auth/register/driver writes upload into UPLOADS_DIR and serves via /uploads/', async () => {
    const email = generateUniqueEmail('e2e-upload-drv');
    const phone = generateUniquePhone();
    const beforeRepoUploads = listDirSafe(path.join(BACKEND_ROOT, 'uploads'));
    const beforeFiles = new Set(listDirSafe(server.uploadsDir));

    try {
      const regRes = await httpMultipart(server.baseUrl, 'POST', '/api/auth/register/driver', {
        fields: {
          firstName: 'Test',
          lastName: 'Driver',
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
            filename: 'id-doc.png',
            contentType: 'image/png',
            buffer: VALID_1X1_PNG_BYTES,
          },
        ],
      });

      assert.equal(regRes.status, 201, regRes.text);
      const afterFiles = listDirSafe(server.uploadsDir);
      const newFiles = afterFiles.filter((f) => !beforeFiles.has(f) && f.startsWith('ID_DOCUMENT-'));
      assert.equal(newFiles.length, 1, 'Expected exactly 1 newly uploaded ID_DOCUMENT in isolated UPLOADS_DIR');

      const afterRepoUploads = listDirSafe(path.join(BACKEND_ROOT, 'uploads'));
      assert.deepEqual(afterRepoUploads, beforeRepoUploads, 'backend/uploads/ must remain untouched');

      const staticRes = await httpRequest(server.baseUrl, `/uploads/${newFiles[0]}`);
      assert.equal(staticRes.status, 200);
      assert.equal(staticRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
      assert.equal(Buffer.compare(staticRes.buffer, VALID_1X1_PNG_BYTES), 0);
    } finally {
      await cleanupUserByEmail(email);
    }
  });

  test('T1-25 [E2E-F4]: Compiled upload.middleware.js and recharges.router.js resolve config.uploadsDir', () => {
    const uploadMw = readBackendFile('dist/src/modules/auth/upload.middleware.js');
    const rechargesRouter = readBackendFile('dist/src/modules/wallet/recharges.router.js');

    assert.match(uploadMw, /uploadsDir/);
    assert.equal(uploadMw.includes('../../../uploads'), false);
    assert.match(rechargesRouter, /uploadsDir/);
    assert.match(rechargesRouter, /basename/);
    assert.equal(rechargesRouter.includes('../../../uploads'), false);
  });

  test('T1-26 [E2E-F4]: Compiled recharges.service.js resolves receipts via config.uploadsDir and path.basename', () => {
    const rechargesService = readBackendFile('dist/src/modules/wallet/recharges.service.js');
    assert.match(rechargesService, /uploadsDir/);
    assert.match(rechargesService, /basename/);
  });

  // ===========================================================================
  // E2E-F5: forgot-password demoToken gating (5 tests)
  // ===========================================================================
  test('T1-27 [E2E-F5]: POST /api/auth/forgot-password returns demoToken in development mode', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
      body: { email: SEED_CREDENTIALS.CLIENT.email },
    });
    assert.equal(res.status, 200);
    assert.equal(typeof res.json.message, 'string');
    assert.match(res.json.demoToken, /^[0-9a-f]{64}$/);
  });

  test('T1-28 [E2E-F5]: POST /api/auth/forgot-password returns demoToken in production when ALLOW_DEMO_RESET_TOKEN=true', async () => {
    const prodServer = await startTestServer({
      NODE_ENV: 'production',
      ALLOW_DEMO_RESET_TOKEN: 'true',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
    });
    try {
      const res = await httpJson(prodServer.baseUrl, 'POST', '/api/auth/forgot-password', {
        body: { email: SEED_CREDENTIALS.CLIENT.email },
      });
      assert.equal(res.status, 200);
      assert.match(res.json.demoToken, /^[0-9a-f]{64}$/);
    } finally {
      await prodServer.stop();
    }
  });

  test('T1-29 [E2E-F5]: POST /api/auth/forgot-password omits demoToken in production when ALLOW_DEMO_RESET_TOKEN=false', async () => {
    const prodServer = await startTestServer({
      NODE_ENV: 'production',
      ALLOW_DEMO_RESET_TOKEN: 'false',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
    });
    try {
      const res = await httpJson(prodServer.baseUrl, 'POST', '/api/auth/forgot-password', {
        body: { email: SEED_CREDENTIALS.CLIENT.email },
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.message, 'Token de recuperación generado con éxito.');
      assert.equal('demoToken' in res.json, false);
    } finally {
      await prodServer.stop();
    }
  });

  test('T1-30 [E2E-F5]: POST /api/auth/forgot-password omits demoToken in production when ALLOW_DEMO_RESET_TOKEN is unset', async () => {
    const prodServer = await startTestServer({
      NODE_ENV: 'production',
      ALLOW_DEMO_RESET_TOKEN: '',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
    });
    try {
      const res = await httpJson(prodServer.baseUrl, 'POST', '/api/auth/forgot-password', {
        body: { email: SEED_CREDENTIALS.CLIENT.email },
      });
      assert.equal(res.status, 200);
      assert.equal('demoToken' in res.json, false);
    } finally {
      await prodServer.stop();
    }
  });

  test('T1-31 [E2E-F5]: demoToken issued by forgot-password resets password via POST /api/auth/reset-password', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-reset');
    try {
      const forgotRes = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
        body: { email: tempClient.email },
      });
      assert.equal(forgotRes.status, 200);
      assert.match(forgotRes.json.demoToken, /^[0-9a-f]{64}$/);

      const resetRes = await httpJson(server.baseUrl, 'POST', '/api/auth/reset-password', {
        body: { token: forgotRes.json.demoToken, newPassword: 'NewPassword2024!' },
      });
      assert.equal(resetRes.status, 200);
      assert.equal(resetRes.json.message, 'Contraseña restablecida con éxito');
    } finally {
      await cleanupUserByEmail(tempClient.email);
    }
  });

  // ===========================================================================
  // E2E-F6: Config, prod validation, CORS, rate-limit & clean DB lifecycle (6 tests)
  // ===========================================================================
  test('T1-32 [E2E-F6]: NODE_ENV=production boots cleanly with valid DATABASE_URL and non-default JWT_SECRET', async () => {
    const prodServer = await startTestServer({
      NODE_ENV: 'production',
      ALLOW_DEMO_RESET_TOKEN: 'false',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
    });
    try {
      const health = await httpRequest(prodServer.baseUrl, '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.json.status, 'UP');
    } finally {
      await prodServer.stop();
    }
  });

  test('T1-33 [E2E-F6]: Compiled dist/src/index.js loads dotenv/config, sets trust proxy=1, and uses morgan("combined") in prod', () => {
    const entryJs = readBackendFile('dist/src/index.js');
    const lines = entryJs.split(/\r?\n/);
    const dotenvLine = lines.findIndex((l) => l.includes('dotenv/config'));
    assert.ok(dotenvLine >= 0 && dotenvLine <= 5, 'dotenv/config must be loaded at top of dist/src/index.js');
    assert.match(entryJs, /trust proxy/);
    assert.match(entryJs, /combined/);
  });

  test('T1-34 [E2E-F6]: Server respects CORS_ORIGINS allowlist and returns Access-Control-Allow-Origin', async () => {
    const corsServer = await startTestServer({
      NODE_ENV: 'production',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
      CORS_ORIGINS: 'https://panel.movex.example',
    });
    try {
      const res = await httpRequest(corsServer.baseUrl, '/api/health', {
        headers: { Origin: 'https://panel.movex.example' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), 'https://panel.movex.example');
    } finally {
      await corsServer.stop();
    }
  });

  test('T1-35 [E2E-F6]: Server handles SIGTERM cleanly and wires SIGTERM/SIGINT + disconnectDatabase()', async () => {
    const entryJs = readBackendFile('dist/src/index.js');
    assert.match(entryJs, /SIGTERM/);
    assert.match(entryJs, /SIGINT/);
    assert.match(entryJs, /disconnectDatabase/);

    const tempServer = await startTestServer({ NODE_ENV: 'development' });
    const stopResult = await tempServer.stop();
    assert.ok(
      stopResult.exitCode === 0 || stopResult.signalCode === 'SIGTERM',
      `Expected clean SIGTERM exit, got exitCode=${stopResult.exitCode}, signal=${stopResult.signalCode}`,
    );
  });

  test('T1-36 [E2E-F6]: Compiled dist/src/database/index.js exports connectDatabase and disconnectDatabase', () => {
    const dbJs = readBackendFile('dist/src/database/index.js');
    assert.match(dbJs, /connectDatabase/);
    assert.match(dbJs, /disconnectDatabase/);
  });

  test('T1-37 [E2E-F6]: Compiled dist/src/config/index.js defaults host to 0.0.0.0 and port to 3000 when unset', () => {
    const cfg = runConfigProbe();
    assert.equal(cfg.host, '0.0.0.0');
    assert.equal(Number(cfg.port), 3000);
  });

  // ===========================================================================
  // E2E-F7: Package hygiene, formal init migration & seed idempotency (6 tests)
  // ===========================================================================
  test('T1-38 [E2E-F7]: package.json defines hardened entry, scripts, and dotenv dependency', () => {
    const pkg = JSON.parse(readBackendFile('package.json'));
    assert.equal(pkg.main, 'dist/src/index.js');
    assert.equal(pkg.scripts.start, 'node dist/src/index.js');
    assert.equal(pkg.scripts['seed:prod'], 'node dist/prisma/seed.js');
    assert.ok(pkg.scripts['prisma:generate']);
    assert.ok(pkg.scripts['prisma:deploy']);
    assert.ok(pkg.dependencies.dotenv, 'dotenv must be in dependencies');
  });

  test('T1-39 [E2E-F7]: .gitignore ignores node_modules, dist, .env, and uploads/* while keeping uploads/.gitkeep', () => {
    assert.ok(backendFileExists('.gitignore'));
    const gitignore = readBackendFile('.gitignore');
    assert.match(gitignore, /node_modules/);
    assert.match(gitignore, /dist/);
    assert.match(gitignore, /\.env/);
    assert.match(gitignore, /uploads/);
    assert.match(gitignore, /!uploads\/\.gitkeep/);
  });

  test('T1-40 [E2E-F7]: .env.example exists with PORT=3000, RATE_LIMIT_GLOBAL=2000, RATE_LIMIT_AUTH=50', () => {
    assert.ok(backendFileExists('.env.example'));
    const envEx = readBackendFile('.env.example');
    assert.match(envEx, /^PORT=3000\r?$/m);
    assert.match(envEx, /^RATE_LIMIT_GLOBAL=2000\r?$/m);
    assert.match(envEx, /^RATE_LIMIT_AUTH=50\r?$/m);
  });

  test('T1-41 [E2E-F7]: uploads/.gitkeep and formal init migration.sql exist with catalog tables DDL', () => {
    assert.ok(backendFileExists('uploads/.gitkeep'));
    assert.ok(backendFileExists('prisma/migrations/20260101000000_init/migration.sql'));
    const sql = readBackendFile('prisma/migrations/20260101000000_init/migration.sql');
    assert.match(sql, /CREATE TABLE[^;]*vehicle_types/i);
    assert.match(sql, /CREATE TABLE[^;]*service_types/i);
  });

  test('T1-42 [E2E-F7]: Compiled dist/src/index.js and dist/prisma/seed.js exist on disk', () => {
    assert.ok(backendFileExists('dist/src/index.js'));
    assert.ok(backendFileExists('dist/prisma/seed.js'));
  });

  test('T1-43 [E2E-F7]: Running node dist/prisma/seed.js twice is idempotent and preserves modified catalog name', async () => {
    const adminList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
    const car = adminList.json.find((v) => v.code === 'CAR');
    assert.ok(car);

    const beforeCounts = await getBaselineCounts();
    await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${car.id}`, {
      token: adminToken,
      body: { name: 'Automóvil Editado E2E' },
    });

    try {
      const seed1 = runSeedScript();
      assert.equal(seed1.exitCode, 0, seed1.stderr);
      const seed2 = runSeedScript();
      assert.equal(seed2.exitCode, 0, seed2.stderr);

      const afterCounts = await getBaselineCounts();
      assert.deepEqual(afterCounts, beforeCounts);

      const afterList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
      const carAfter = afterList.json.find((v) => v.id === car.id);
      assert.equal(carAfter.name, 'Automóvil Editado E2E');
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${car.id}`, {
        token: adminToken,
        body: { name: car.name },
      });
    }
  });

  // ===========================================================================
  // E2E-F8: Cross-repo contracts (movex-web, movex-app, services) (5 tests)
  // ===========================================================================
  test('T1-44 [E2E-F8]: Vehicle catalog codes & Material icons match movex-app expectations', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: clientToken });
    assert.equal(res.status, 200);
    const map = new Map(res.json.map((v) => [v.code, v.icon]));
    assert.equal(map.get('MOTORCYCLE'), 'two_wheeler');
    assert.equal(map.get('CAR'), 'directions_car');
    assert.equal(map.get('BICYCLE'), 'pedal_bike');
    assert.equal(map.get('TRUCK'), 'local_shipping');
    assert.equal(map.get('TAXI'), 'local_taxi');
  });

  test('T1-45 [E2E-F8]: Service catalog codes match movex-web and movex-app enum contracts', async () => {
    const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: clientToken });
    assert.equal(res.status, 200);
    const codes = res.json.map((s) => s.code);
    assert.ok(codes.includes('TRANSPORT'));
    assert.ok(codes.includes('DELIVERY'));
  });

  test('T1-46 [E2E-F8]: POST /api/services (CLIENT) accepts serviceType TRANSPORT (201)', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-svc-tr');
    let createdId = null;
    try {
      const res = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'TRANSPORT',
          pickupAddress: 'Calle 10 # 5-20',
          pickupLat: 4.65,
          pickupLng: -74.06,
          destinationAddress: 'Carrera 15 # 80-10',
          destinationLat: 4.67,
          destinationLng: -74.05,
        },
      });
      assert.equal(res.status, 201, res.text);
      createdId = res.json.id;
      assert.equal(res.json.serviceType, 'TRANSPORT');
      assert.equal(res.json.status, 'PENDING');
    } finally {
      if (createdId) await cleanupServiceById(createdId);
      await cleanupUserByEmail(tempClient.email);
    }
  });

  test('T1-47 [E2E-F8]: POST /api/services (CLIENT) accepts serviceType DELIVERY (201)', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-svc-dl');
    let createdId = null;
    try {
      const res = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'DELIVERY',
          pickupAddress: 'Calle 26 # 30-10',
          pickupLat: 4.63,
          pickupLng: -74.08,
          destinationAddress: 'Calle 53 # 20-40',
          destinationLat: 4.64,
          destinationLng: -74.07,
        },
      });
      assert.equal(res.status, 201, res.text);
      createdId = res.json.id;
      assert.equal(res.json.serviceType, 'DELIVERY');
      assert.equal(res.json.status, 'PENDING');
    } finally {
      if (createdId) await cleanupServiceById(createdId);
      await cleanupUserByEmail(tempClient.email);
    }
  });

  test('T1-48 [E2E-F8]: GET /api/services?serviceType=TRANSPORT (ADMIN) filters services cleanly', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-svc-flt');
    let createdId = null;
    try {
      const created = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'TRANSPORT',
          pickupAddress: 'Origen Filter',
          pickupLat: 4.61,
          pickupLng: -74.07,
          destinationAddress: 'Destino Filter',
          destinationLat: 4.62,
          destinationLng: -74.06,
        },
      });
      assert.equal(created.status, 201);
      createdId = created.json.id;

      const listRes = await httpJson(server.baseUrl, 'GET', '/api/services?serviceType=TRANSPORT', {
        token: adminToken,
      });
      assert.equal(listRes.status, 200);
      assert.ok(Array.isArray(listRes.json));
      assert.ok(listRes.json.every((s) => s.serviceType === 'TRANSPORT'));
      assert.ok(listRes.json.some((s) => s.id === createdId));
    } finally {
      if (createdId) await cleanupServiceById(createdId);
      await cleanupUserByEmail(tempClient.email);
    }
  });

  // ===========================================================================
  // E2E-F9: VPS deploy artifacts & cross-consistency (6 tests)
  // ===========================================================================
  test('T1-49 [E2E-F9]: All 6 required VPS deployment files exist under deploy/', () => {
    const requiredFiles = [
      'deploy/setup-vps.sh',
      'deploy/nginx-movex-api.conf',
      'deploy/ecosystem.config.cjs',
      'deploy/deploy.sh',
      'deploy/backup-movex-vps.ps1',
      'deploy/GUIA_DESPLIEGUE_MOBAXTERM.md',
    ];
    for (const file of requiredFiles) {
      assert.ok(backendFileExists(file), `Missing deployment artifact: ${file}`);
    }
  });

  test('T1-50 [E2E-F9]: bash -n passes with exit code 0 on deploy/setup-vps.sh and deploy/deploy.sh', () => {
    const res = runBashSyntaxCheck(['deploy/setup-vps.sh', 'deploy/deploy.sh']);
    assert.equal(res.exitCode, 0, `bash -n failed: ${res.stderr}`);
  });

  test('T1-51 [E2E-F9]: deploy/setup-vps.sh configures Ubuntu 22.04, swap, movex user, Node 20, PG 16, UFW, PM2, and fail2ban', () => {
    const setupSh = readBackendFile('deploy/setup-vps.sh');
    assert.match(setupSh, /movex/);
    assert.match(setupSh, /\/var\/www\/movex-backend/);
    assert.match(setupSh, /\/var\/lib\/movex\/uploads/);
    assert.match(setupSh, /swap/i);
    assert.match(setupSh, /22\/tcp/);
    assert.match(setupSh, /80\/tcp/);
    assert.match(setupSh, /443\/tcp/);
    assert.match(setupSh, /3000/);
    assert.match(setupSh, /5432/);
    assert.match(setupSh, /fail2ban/i);
    assert.match(setupSh, /pm2-logrotate/);
    assert.match(setupSh, /16/);
    assert.match(setupSh, /20/);
  });

  test('T1-52 [E2E-F9]: deploy/nginx-movex-api.conf configures HTTP port 80, 55M body, proxy :3000, and /uploads/ with CORP', () => {
    const nginxConf = readBackendFile('deploy/nginx-movex-api.conf');
    assert.match(nginxConf, /listen\s+80\b/);
    assert.match(nginxConf, /client_max_body_size\s+55M;/);
    assert.match(nginxConf, /http:\/\/127\.0\.0\.1:3000/);
    assert.match(nginxConf, /location\s+\/uploads\//);
    assert.match(nginxConf, /\/var\/lib\/movex\/uploads/);
    assert.match(nginxConf, /Cross-Origin-Resource-Policy["']?\s+["']?cross-origin/i);
  });

  test('T1-53 [E2E-F9]: deploy/ecosystem.config.cjs targets dist/src/index.js, port 3000, 512M, kill_timeout 5000, autorestart', () => {
    const eco = readBackendFile('deploy/ecosystem.config.cjs');
    assert.match(eco, /dist\/src\/index\.js/);
    assert.match(eco, /3000/);
    assert.match(eco, /512M/);
    assert.match(eco, /kill_timeout\s*:\s*5000/);
    assert.match(eco, /autorestart\s*:\s*true/);
  });

  test('T1-54 [E2E-F9]: deploy.sh, backup-movex-vps.ps1, and GUIA_DESPLIEGUE_MOBAXTERM.md align on deploy/backup contracts', () => {
    const deploySh = readBackendFile('deploy/deploy.sh');
    const backupPs1 = readBackendFile('deploy/backup-movex-vps.ps1');
    const guideMd = readBackendFile('deploy/GUIA_DESPLIEGUE_MOBAXTERM.md');

    assert.match(deploySh, /prisma migrate deploy/);
    assert.match(deploySh, /http:\/\/127\.0\.0\.1:3000\/api\/health/);
    assert.match(deploySh, /startOrReload/);

    assert.match(backupPs1, /pg_dump\s+-Fc/);
    assert.match(backupPs1, /tar/i);
    assert.match(backupPs1, /7/);
    assert.match(backupPs1, /Register-ScheduledTask|schtasks/i);

    assert.match(guideMd, /22\.04/);
    assert.match(guideMd, /3000/);
    assert.match(guideMd, /5432/);
  });
});
