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
  runBashSyntaxCheck,
  runSeedScript,
  SEED_CREDENTIALS,
  SEED_PAYMENT_METHOD_IDS,
  spawnExpectStartupFailure,
  startTestServer,
  UUID_RE,
  VALID_1X1_PNG_BYTES,
} from './helpers/e2e-harness.mjs';
import {
  cleanupPasswordResetTokensForEmail,
  cleanupRechargeById,
  cleanupServiceById,
  cleanupUserByEmail,
  disconnectCleanupPrisma,
  getBaselineCounts,
  withVehicleTypeSnapshot,
} from './helpers/db-cleanup.mjs';

describe('Tier 4 — Real-World End-to-End Application Scenarios', () => {
  let suiteLock;
  const testStart = new Date();

  before(async () => {
    suiteLock = await acquireSuiteLock();
  });

  after(async () => {
    try {
      try {
        await cleanupPasswordResetTokensForEmail(SEED_CREDENTIALS.CLIENT.email, testStart);
      } catch {
        // Ignore cleanup error on teardown
      }
      await disconnectCleanupPrisma().catch(() => {});
    } finally {
      await suiteLock?.release();
    }
  });

  test('T4-01: Full Vehicle Catalog Admin Lifecycle + Client Visibility + Seed Idempotency', async () => {
    const server = await startTestServer();

    try {
      await withVehicleTypeSnapshot('VAN', async () => {
        const [adminAuth, clientAuth] = await Promise.all([
          loginAs(server.baseUrl, 'ADMIN'),
          loginAs(server.baseUrl, 'CLIENT'),
        ]);
        const adminToken = adminAuth.accessToken;
        const clientToken = clientAuth.accessToken;

        // 1. Admin creates VAN (201)
        const createRes = await httpJson(server.baseUrl, 'POST', '/api/vehicle-types', {
          token: adminToken,
          body: { name: 'Furgoneta', code: 'VAN', description: 'Carga liviana', icon: 'airport_shuttle' },
        });
        assert.equal(createRes.status, 201);
        const vanId = createRes.json.id;
        assert.match(vanId, UUID_RE);

        // 2. Client now sees 6 active vehicle types including VAN
        const clientVisible = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', {
          token: clientToken,
        });
        assert.equal(clientVisible.status, 200);
        assert.equal(clientVisible.json.length, 6);
        assert.equal(clientVisible.json.some((v) => v.code === 'VAN'), true);

        // 3. Admin updates VAN name (200)
        const updateRes = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${vanId}`, {
          token: adminToken,
          body: { name: 'Van Comercial E2E' },
        });
        assert.equal(updateRes.status, 200);
        assert.equal(updateRes.json.name, 'Van Comercial E2E');

        // 4. Admin soft-deletes VAN (200 raw item)
        const deleteRes = await httpJson(server.baseUrl, 'DELETE', `/api/vehicle-types/${vanId}`, {
          token: adminToken,
        });
        assert.equal(deleteRes.status, 200);
        assert.equal(deleteRes.json.isActive, false);
        assert.equal(deleteRes.json.message, undefined);

        // 5. Client sees 5 active types (VAN hidden); Admin sees 6 including inactive VAN
        const [clientHidden, adminAll] = await Promise.all([
          httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: clientToken }),
          httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: adminToken }),
        ]);
        assert.equal(clientHidden.json.length, 5);
        assert.equal(clientHidden.json.some((v) => v.code === 'VAN'), false);
        assert.equal(adminAll.json.length, 6);
        assert.equal(adminAll.json.find((v) => v.id === vanId).isActive, false);

        // 6. Admin re-activates VAN
        const reactivateRes = await httpJson(server.baseUrl, 'PUT', `/api/vehicle-types/${vanId}`, {
          token: adminToken,
          body: { isActive: true },
        });
        assert.equal(reactivateRes.status, 200);
        assert.equal(reactivateRes.json.isActive, true);

        // 7. Run seed idempotently and confirm counts and custom VAN name remain intact
        const beforeSeed = await getBaselineCounts();
        const seedRun = runSeedScript();
        assert.equal(seedRun.exitCode, 0, seedRun.stderr);
        const afterSeed = await getBaselineCounts();
        assert.deepEqual(afterSeed, beforeSeed);

        const postSeedList = await httpJson(server.baseUrl, 'GET', '/api/vehicle-types', {
          token: adminToken,
        });
        assert.equal(postSeedList.json.find((v) => v.id === vanId).name, 'Van Comercial E2E');
      });
    } finally {
      await server.stop();
    }
  });

  test('T4-02: Service Type Soft-Delete, Re-activation & Client Service Creation/Cancellation Flow', async () => {
    const server = await startTestServer();
    let deliveryId = null;
    let adminToken = null;
    let tempClient = null;
    let createdServiceId = null;

    try {
      const [adminAuth, clientAuth] = await Promise.all([
        loginAs(server.baseUrl, 'ADMIN'),
        loginAs(server.baseUrl, 'CLIENT'),
      ]);
      adminToken = adminAuth.accessToken;

      const listRes = await httpJson(server.baseUrl, 'GET', '/api/service-types', {
        token: adminToken,
      });
      const delivery = listRes.json.find((s) => s.code === 'DELIVERY');
      assert.ok(delivery);
      deliveryId = delivery.id;

      // 1. Admin soft-deletes DELIVERY
      const delRes = await httpJson(server.baseUrl, 'DELETE', `/api/service-types/${deliveryId}`, {
        token: adminToken,
      });
      assert.equal(delRes.status, 200);
      assert.equal(delRes.json.isActive, false);

      // 2. Client sees only TRANSPORT
      const clientOnlyTransport = await httpJson(server.baseUrl, 'GET', '/api/service-types', {
        token: clientAuth.accessToken,
      });
      assert.equal(clientOnlyTransport.status, 200);
      assert.deepEqual(
        clientOnlyTransport.json.map((s) => s.code),
        ['TRANSPORT'],
      );

      // 3. Admin re-activates DELIVERY
      const reactivateRes = await httpJson(server.baseUrl, 'PUT', `/api/service-types/${deliveryId}`, {
        token: adminToken,
        body: { isActive: true },
      });
      assert.equal(reactivateRes.status, 200);
      assert.equal(reactivateRes.json.isActive, true);

      // 4. Client sees both TRANSPORT and DELIVERY
      const clientBoth = await httpJson(server.baseUrl, 'GET', '/api/service-types', {
        token: clientAuth.accessToken,
      });
      assert.equal(clientBoth.status, 200);
      assert.deepEqual(
        clientBoth.json.map((s) => s.code).sort(),
        ['TRANSPORT', 'DELIVERY'].sort(),
      );

      // 5. Temp client creates a DELIVERY service and cancels it cleanly
      tempClient = await createTempClientAndLogin(server.baseUrl, 'e2e-t4-svc');
      const createSvc = await httpJson(server.baseUrl, 'POST', '/api/services', {
        token: tempClient.accessToken,
        body: {
          serviceType: 'DELIVERY',
          pickupAddress: 'Calle 72 # 10-34',
          pickupLat: 4.656,
          pickupLng: -74.059,
          destinationAddress: 'Calle 93 # 13-45',
          destinationLat: 4.677,
          destinationLng: -74.052,
          referenceNotes: 'Paquete pequeño E2E',
        },
      });
      assert.equal(createSvc.status, 201, createSvc.text);
      createdServiceId = createSvc.json.id;
      assert.equal(createSvc.json.status, 'PENDING');

      const cancelRes = await httpJson(
        server.baseUrl,
        'PATCH',
        `/api/services/${createdServiceId}/status`,
        {
          token: tempClient.accessToken,
          body: { status: 'CANCELLED' },
        },
      );
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.json.service.status, 'CANCELLED');
    } finally {
      if (deliveryId && adminToken) {
        await httpJson(server.baseUrl, 'PUT', `/api/service-types/${deliveryId}`, {
          token: adminToken,
          body: { isActive: true },
        });
      }
      if (createdServiceId) {
        await cleanupServiceById(createdServiceId);
      }
      if (tempClient) {
        await cleanupUserByEmail(tempClient.email);
      }
      await server.stop();
    }
  });

  test('T4-03: Driver Registration Upload (UPLOADS_DIR) + Catalog Compatibility + Public /uploads/ + CORP + Cleanup', async () => {
    const server = await startTestServer();
    const email = generateUniqueEmail('e2e-t4-drv');
    const phone = generateUniquePhone();
    const beforeRepoUploads = listDirSafe(path.join(BACKEND_ROOT, 'uploads'));

    try {
      const clientAuth = await loginAs(server.baseUrl, 'CLIENT');
      const [vehiclesRes, servicesRes] = await Promise.all([
        httpJson(server.baseUrl, 'GET', '/api/vehicle-types', { token: clientAuth.accessToken }),
        httpJson(server.baseUrl, 'GET', '/api/service-types', { token: clientAuth.accessToken }),
      ]);

      const chosenVehicle = vehiclesRes.json.find((v) => v.code === 'MOTORCYCLE');
      const chosenService = servicesRes.json.find((s) => s.code === 'DELIVERY');
      assert.ok(chosenVehicle);
      assert.ok(chosenService);

      const regRes = await httpMultipart(server.baseUrl, 'POST', '/api/auth/register/driver', {
        fields: {
          firstName: 'Mariana',
          lastName: 'Rojas',
          email,
          phone,
          password: 'DriverPassword2024!',
          serviceType: chosenService.code,
          vehicleType: chosenVehicle.code,
          documentNumber: `CC-${Date.now()}`,
          licenseNumber: `LIC-${Date.now()}`,
        },
        files: [
          {
            fieldName: 'ID_DOCUMENT',
            filename: 'cedula.png',
            contentType: 'image/png',
            buffer: VALID_1X1_PNG_BYTES,
          },
        ],
      });

      assert.equal(regRes.status, 201, regRes.text);
      assert.equal(regRes.json.role, 'DRIVER');
      assert.equal(regRes.json.status, 'PENDING');
      assert.match(regRes.json.driverProfileId, UUID_RE);

      const uploadedFiles = listDirSafe(server.uploadsDir).filter((f) => f.startsWith('ID_DOCUMENT-'));
      assert.equal(uploadedFiles.length, 1);

      const afterRepoUploads = listDirSafe(path.join(BACKEND_ROOT, 'uploads'));
      assert.deepEqual(afterRepoUploads, beforeRepoUploads, 'backend/uploads/ must stay clean');

      const fetchUpload = await httpRequest(server.baseUrl, `/uploads/${uploadedFiles[0]}`);
      assert.equal(fetchUpload.status, 200);
      assert.equal(fetchUpload.headers.get('cross-origin-resource-policy'), 'cross-origin');
      assert.equal(Buffer.compare(fetchUpload.buffer, VALID_1X1_PNG_BYTES), 0);
    } finally {
      await cleanupUserByEmail(email);
      await server.stop();
    }
  });

  test('T4-04: Production Hardening Lifecycle (Fail Missing DB/Default JWT, Boot Prod, CORS, No demoToken, SIGTERM)', async () => {
    // 1. Negative prod startup checks
    const failMissingDb = await spawnExpectStartupFailure({
      DATABASE_URL: '',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
    });
    assert.notEqual(failMissingDb.exitCode, 0);

    const failDefaultJwt = await spawnExpectStartupFailure({
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/movex',
      JWT_SECRET: 'super_secret_key_change_in_production_min32chars',
    });
    assert.notEqual(failDefaultJwt.exitCode, 0);

    // 2. Boot valid hardened production server
    const prodServer = await startTestServer({
      NODE_ENV: 'production',
      ALLOW_DEMO_RESET_TOKEN: 'false',
      JWT_SECRET: 'e2e_strong_test_jwt_secret_key_for_prod_123456',
      CORS_ORIGINS: 'https://movex.example',
    });

    try {
      // 3. Health check
      const health = await httpRequest(prodServer.baseUrl, '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.json.status, 'UP');

      // 4. forgot-password omits demoToken
      const forgot = await httpJson(prodServer.baseUrl, 'POST', '/api/auth/forgot-password', {
        body: { email: SEED_CREDENTIALS.CLIENT.email },
      });
      assert.equal(forgot.status, 200);
      assert.equal('demoToken' in forgot.json, false);

      // 5. CORS allow & reject
      const allowedOrigin = await httpRequest(prodServer.baseUrl, '/api/health', {
        headers: { Origin: 'https://movex.example' },
      });
      const rejectedOrigin = await httpRequest(prodServer.baseUrl, '/api/health', {
        headers: { Origin: 'https://malicious.example' },
      });
      assert.equal(allowedOrigin.headers.get('access-control-allow-origin'), 'https://movex.example');
      assert.equal(rejectedOrigin.headers.get('access-control-allow-origin'), null);
    } finally {
      // 6. Graceful SIGTERM shutdown
      const stopResult = await prodServer.stop();
      assert.ok(
        stopResult.exitCode === 0 || stopResult.signalCode === 'SIGTERM',
        `Expected clean SIGTERM shutdown, got code=${stopResult.exitCode}, signal=${stopResult.signalCode}`,
      );
    }
  });

  test('T4-05: Driver Wallet Recharge Upload Validation (Unlink on 400) + Valid Upload + Static Serving + Cleanup', async () => {
    const server = await startTestServer();
    let createdRechargeId = null;

    try {
      const driverAuth = await loginAs(server.baseUrl, 'DRIVER');
      const driverToken = driverAuth.accessToken;

      const methodsRes = await httpJson(server.baseUrl, 'GET', '/api/payment-methods', {
        token: driverToken,
      });
      assert.equal(methodsRes.status, 200);
      assert.ok(Array.isArray(methodsRes.json) && methodsRes.json.length >= 1);
      const paymentMethodId = methodsRes.json[0].id || SEED_PAYMENT_METHOD_IDS.NEQUI;

      // 1. Invalid upload (missing amount) must fail 400 and unlink uploaded receipt file
      const badUpload = await httpMultipart(server.baseUrl, 'POST', '/api/recharges', {
        token: driverToken,
        fields: {
          paymentMethodId,
          transferDate: new Date().toISOString(),
        },
        files: [
          {
            fieldName: 'receipt',
            filename: 'bad-receipt.png',
            contentType: 'image/png',
            buffer: VALID_1X1_PNG_BYTES,
          },
        ],
      });
      assert.equal(badUpload.status, 400);
      assert.deepEqual(listDirSafe(server.uploadsDir), [], 'Invalid recharge upload must leave 0 files');

      // 2. Valid upload creates PENDING recharge and serves receipt publicly with CORP
      const validUpload = await httpMultipart(server.baseUrl, 'POST', '/api/recharges', {
        token: driverToken,
        fields: {
          amount: '35000',
          paymentMethodId,
          paymentReference: `E2E-REC-${Date.now()}`,
          transferDate: new Date().toISOString(),
          driverNotes: 'Recarga E2E T4-05',
        },
        files: [
          {
            fieldName: 'receipt',
            filename: 'valid-receipt.png',
            contentType: 'image/png',
            buffer: VALID_1X1_PNG_BYTES,
          },
        ],
      });

      assert.equal(validUpload.status, 201, validUpload.text);
      createdRechargeId = validUpload.json.id;
      assert.equal(validUpload.json.status, 'PENDING');
      assert.match(validUpload.json.receiptFileUrl, /^\/uploads\/receipt-/);

      const receiptRes = await httpRequest(server.baseUrl, validUpload.json.receiptFileUrl);
      assert.equal(receiptRes.status, 200);
      assert.equal(receiptRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
      assert.equal(Buffer.compare(receiptRes.buffer, VALID_1X1_PNG_BYTES), 0);
    } finally {
      if (createdRechargeId) {
        await cleanupRechargeById(createdRechargeId);
      }
      await server.stop();
    }
  });

  test('T4-06: Cross-Artifact VPS Deployment Consistency Audit', () => {
    const required = [
      'package.json',
      '.env.example',
      'deploy/setup-vps.sh',
      'deploy/nginx-movex-api.conf',
      'deploy/ecosystem.config.cjs',
      'deploy/deploy.sh',
      'deploy/backup-movex-vps.ps1',
      'deploy/GUIA_DESPLIEGUE_MOBAXTERM.md',
    ];
    for (const file of required) {
      assert.ok(backendFileExists(file), `Missing artifact: ${file}`);
    }

    const pkg = JSON.parse(readBackendFile('package.json'));
    const envEx = readBackendFile('.env.example');
    const setupSh = readBackendFile('deploy/setup-vps.sh');
    const nginxConf = readBackendFile('deploy/nginx-movex-api.conf');
    const eco = readBackendFile('deploy/ecosystem.config.cjs');
    const deploySh = readBackendFile('deploy/deploy.sh');
    const backupPs1 = readBackendFile('deploy/backup-movex-vps.ps1');
    const guideMd = readBackendFile('deploy/GUIA_DESPLIEGUE_MOBAXTERM.md');

    // Cross-consistent entrypoint & port 3000
    assert.equal(pkg.main, 'dist/src/index.js');
    assert.match(eco, /dist\/src\/index\.js/);
    assert.match(envEx, /^PORT=3000\r?$/m);
    assert.match(eco, /3000/);
    assert.match(nginxConf, /http:\/\/127\.0\.0\.1:3000/);
    assert.match(deploySh, /http:\/\/127\.0\.0\.1:3000\/api\/health/);
    assert.match(guideMd, /3000/);

    // Cross-consistent uploads path & 55M upload limit
    assert.match(setupSh, /\/var\/lib\/movex\/uploads/);
    assert.match(nginxConf, /\/var\/lib\/movex\/uploads/);
    assert.match(nginxConf, /client_max_body_size\s+55M;/);
    assert.match(nginxConf, /Cross-Origin-Resource-Policy["']?\s+["']?cross-origin/i);
    assert.match(backupPs1, /\/var\/lib\/movex\/uploads/);

    // Shell syntax check
    const bashCheck = runBashSyntaxCheck(['deploy/setup-vps.sh', 'deploy/deploy.sh']);
    assert.equal(bashCheck.exitCode, 0, bashCheck.stderr);
  });
});
