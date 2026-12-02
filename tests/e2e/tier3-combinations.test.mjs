import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  acquireSuiteLock,
  createTempClientAndLogin,
  httpJson,
  httpRequest,
  loginAs,
  SEED_CREDENTIALS,
  startTestServer,
} from './helpers/e2e-harness.mjs';
import {
  cleanupPasswordResetTokensForEmail,
  cleanupServiceById,
  cleanupUserByEmail,
  disconnectCleanupPrisma,
} from './helpers/db-cleanup.mjs';

describe('Tier 3 — Cross-Feature Pairwise Combinations', () => {
  let suiteLock;
  let server;
  let adminToken;
  let clientToken;
  let driverToken;
  let carItem;
  let deliveryItem;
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

    const [vehiclesRes, servicesRes] = await Promise.all([
      httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken }),
      httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken }),
    ]);
    carItem = vehiclesRes.json.find((v) => v.code === 'CAR');
    deliveryItem = servicesRes.json.find((s) => s.code === 'DELIVERY');
    assert.ok(carItem, 'CAR must exist in seeded vehicle types');
    assert.ok(deliveryItem, 'DELIVERY must exist in seeded service types');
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
  // Dimension 1: Role × Catalog × isActive: false (6 tests)
  // ===========================================================================
  test('T3-01: Role(ADMIN) × Catalog(vehicle-types) × State(isActive: false) shows soft-deleted CAR', async () => {
    await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${carItem.id}`, { token: adminToken });
    try {
      const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken });
      assert.equal(res.status, 200);
      const found = res.json.find((v) => v.code === 'CAR');
      assert.ok(found);
      assert.equal(found.isActive, false);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${carItem.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T3-02: Role(CLIENT) × Catalog(vehicle-types) × State(isActive: false) hides soft-deleted CAR', async () => {
    await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${carItem.id}`, { token: adminToken });
    try {
      const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: clientToken });
      assert.equal(res.status, 200);
      assert.equal(res.json.some((v) => v.code === 'CAR'), false);
      assert.ok(res.json.every((v) => v.isActive === true));
      assert.equal(res.json.length, 4);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${carItem.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T3-03: Role(DRIVER) × Catalog(vehicle-types) × State(isActive: false) hides soft-deleted CAR', async () => {
    await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${carItem.id}`, { token: adminToken });
    try {
      const res = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: driverToken });
      assert.equal(res.status, 200);
      assert.equal(res.json.some((v) => v.code === 'CAR'), false);
      assert.ok(res.json.every((v) => v.isActive === true));
      assert.equal(res.json.length, 4);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${carItem.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T3-04: Role(ADMIN) × Catalog(service-types) × State(isActive: false) shows soft-deleted DELIVERY', async () => {
    await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${deliveryItem.id}`, { token: adminToken });
    try {
      const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: adminToken });
      assert.equal(res.status, 200);
      const found = res.json.find((s) => s.code === 'DELIVERY');
      assert.ok(found);
      assert.equal(found.isActive, false);
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/service-types/${deliveryItem.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T3-05: Role(CLIENT) × Catalog(service-types) × State(isActive: false) hides soft-deleted DELIVERY', async () => {
    await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${deliveryItem.id}`, { token: adminToken });
    try {
      const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: clientToken });
      assert.equal(res.status, 200);
      assert.equal(res.json.some((s) => s.code === 'DELIVERY'), false);
      assert.equal(res.json.length, 1);
      assert.equal(res.json[0].code, 'TRANSPORT');
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/service-types/${deliveryItem.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  test('T3-06: Role(DRIVER) × Catalog(service-types) × State(isActive: false) hides soft-deleted DELIVERY', async () => {
    await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${deliveryItem.id}`, { token: adminToken });
    try {
      const res = await httpJson(server.baseUrl, 'GET', '/api/service-types', { token: driverToken });
      assert.equal(res.status, 200);
      assert.equal(res.json.some((s) => s.code === 'DELIVERY'), false);
      assert.equal(res.json.length, 1);
      assert.equal(res.json[0].code, 'TRANSPORT');
    } finally {
      await httpJson(server.baseUrl, 'PUT', `/api/service-types/${deliveryItem.id}`, {
        token: adminToken,
        body: { isActive: true },
      });
    }
  });

  // ===========================================================================
  // Dimension 2: NODE_ENV × ALLOW_DEMO_RESET_TOKEN (3 tests)
  // ===========================================================================
  test('T3-07: NODE_ENV(production) × ALLOW_DEMO_RESET_TOKEN(unset) omits demoToken', async () => {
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

  test('T3-08: NODE_ENV(production) × ALLOW_DEMO_RESET_TOKEN(true) includes demoToken', async () => {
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

  test('T3-09: NODE_ENV(development) × ALLOW_DEMO_RESET_TOKEN(unset) includes demoToken', async () => {
    const res = await httpJson(server.baseUrl, 'POST', '/api/auth/forgot-password', {
      body: { email: SEED_CREDENTIALS.CLIENT.email },
    });
    assert.equal(res.status, 200);
    assert.match(res.json.demoToken, /^[0-9a-f]{64}$/);
  });

  // ===========================================================================
  // Dimension 3: CORS_ORIGINS × Origin (3 tests)
  // ===========================================================================
  test('T3-10: CORS_ORIGINS(restricted) × Origin(https://panel.movex.example) allows web panel origin', async () => {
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

  test('T3-11: CORS_ORIGINS(restricted) × Origin(capacitor://localhost) allows movex-app origin', async () => {
    const corsServer = await startTestServer({
      NODE_ENV: 'production',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
      CORS_ORIGINS: 'https://panel.movex.example',
    });
    try {
      const res = await httpRequest(corsServer.baseUrl, '/api/health', {
        headers: { Origin: 'capacitor://localhost' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), 'capacitor://localhost');
    } finally {
      await corsServer.stop();
    }
  });

  test('T3-12: CORS_ORIGINS(restricted) × Origin(absent) permits native/server-to-server request', async () => {
    const corsServer = await startTestServer({
      NODE_ENV: 'production',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
      CORS_ORIGINS: 'https://panel.movex.example',
    });
    try {
      const res = await httpRequest(corsServer.baseUrl, '/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.json.status, 'UP');
    } finally {
      await corsServer.stop();
    }
  });

  // ===========================================================================
  // Dimension 4: ServiceType × GET /api/services?serviceType=... Filter (2 tests)
  // ===========================================================================
  test('T3-13: ServiceType(TRANSPORT) × Admin Filter includes service in TRANSPORT and excludes in DELIVERY', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-pair-tr');
    let createdId = null;
    try {
      const createRes = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'TRANSPORT',
          pickupAddress: 'Pairwise Origin TR',
          pickupLat: 4.65,
          pickupLng: -74.06,
          destinationAddress: 'Pairwise Dest TR',
          destinationLat: 4.68,
          destinationLng: -74.05,
        },
      });
      assert.equal(createRes.status, 201);
      createdId = createRes.json.id;

      const [trList, dlList] = await Promise.all([
        httpJson(server.baseUrl, 'GET', '/api/services?serviceType=TRANSPORT', { token: adminToken }),
        httpJson(server.baseUrl, 'GET', '/api/services?serviceType=DELIVERY', { token: adminToken }),
      ]);
      assert.equal(trList.status, 200);
      assert.equal(dlList.status, 200);
      assert.equal(trList.json.some((s) => s.id === createdId), true);
      assert.equal(dlList.json.some((s) => s.id === createdId), false);
    } finally {
      if (createdId) await cleanupServiceById(createdId);
      await cleanupUserByEmail(tempClient.email);
    }
  });

  test('T3-14: ServiceType(DELIVERY) × Admin Filter includes service in DELIVERY and excludes in TRANSPORT', async () => {
    const tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-pair-dl');
    let createdId = null;
    try {
      const createRes = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'DELIVERY',
          pickupAddress: 'Pairwise Origin DL',
          pickupLat: 4.63,
          pickupLng: -74.08,
          destinationAddress: 'Pairwise Dest DL',
          destinationLat: 4.64,
          destinationLng: -74.07,
        },
      });
      assert.equal(createRes.status, 201);
      createdId = createRes.json.id;

      const [dlList, trList] = await Promise.all([
        httpJson(server.baseUrl, 'GET', '/api/services?serviceType=DELIVERY', { token: adminToken }),
        httpJson(server.baseUrl, 'GET', '/api/services?serviceType=TRANSPORT', { token: adminToken }),
      ]);
      assert.equal(dlList.status, 200);
      assert.equal(trList.status, 200);
      assert.equal(dlList.json.some((s) => s.id === createdId), true);
      assert.equal(trList.json.some((s) => s.id === createdId), false);
    } finally {
      if (createdId) await cleanupServiceById(createdId);
      await cleanupUserByEmail(tempClient.email);
    }
  });
});
