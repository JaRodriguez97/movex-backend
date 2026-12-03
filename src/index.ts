import "dotenv/config";
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'fs';
import http from 'http';
import path from 'path';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { errorHandler } from './common';
import { connectDatabase, disconnectDatabase } from './database';

// Import modules
import authRouter from './modules/auth';
import usersRouter from './modules/users';
import driversRouter from './modules/drivers';
import servicesRouter from './modules/services';
import tripsRouter from './modules/trips';
import adminRouter from './modules/admin';
import walletRouter from './modules/wallet';
import rechargesRouter from './modules/wallet/recharges.router';
import notificationsRouter from './modules/notifications';
import locationsRouter from './modules/locations';
import historyRouter from './modules/history';
import routesRouter from './modules/routes';
import catalogsRouter from './modules/catalogs';
import supportRouter from './modules/support';
import paymentMethodsRouter from './modules/payment-methods';

const app = express();
app.set("trust proxy", 1);

// Rate limiting setup
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  limit: config.rateLimit.globalLimit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Demasiadas peticiones desde esta IP, por favor inténtalo de nuevo más tarde.' }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 mins
  limit: config.rateLimit.authLimit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Demasiados intentos de inicio de sesión o registro, por favor inténtalo de nuevo más tarde.' }
});

// Security and utility middlewares
app.use(helmet());

const allowedMobileOrigins = new Set([
  'capacitor://localhost',
  'http://localhost',
  'https://localhost',
]);

if (config.corsOrigins.length === 0 || config.corsOrigins.includes('*')) {
  app.use(cors());
} else {
  app.use(
    cors({
      origin: (origin, callback) => {
        if (
          !origin ||
          allowedMobileOrigins.has(origin) ||
          config.corsOrigins.includes(origin)
        ) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
    }),
  );
}

app.use(morgan(config.env === 'production' ? 'combined' : 'dev'));
app.use(express.json());

// Permitir acceso cross-origin únicamente para las imágenes/archivos subidos
fs.mkdirSync(config.uploadsDir, { recursive: true });
app.use(
  '/uploads',
  (req, res, next) => {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
  },
  express.static(config.uploadsDir)
);
app.use(globalLimiter);

// GoDaddy SSL PKI Domain Control Validation
const pkiValidationDir = path.join(process.cwd(), '.well-known', 'pki-validation');
app.use('/.well-known/pki-validation', express.static(pkiValidationDir, { dotfiles: 'allow' }));
app.get('/.well-known/pki-validation/godaddy.html', (_req, res) => {
  const filePath = path.join(pkiValidationDir, 'godaddy.html');
  if (fs.existsSync(filePath)) {
    res.type('text/html; charset=utf-8').send(fs.readFileSync(filePath, 'utf8').trim());
    return;
  }
  res.type('text/html; charset=utf-8').send('ugd8pr0rc3vnrd6k4oprmivd4q');
});

// Base health endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'UP',
    timestamp: new Date().toISOString(),
    nodeVersion: process.version
  });
});

// Setup modules API routes
app.use(`${config.apiPrefix}/auth`, authLimiter, authRouter);
app.use(`${config.apiPrefix}/users`, usersRouter);
app.use(`${config.apiPrefix}/drivers`, driversRouter);
app.use(`${config.apiPrefix}/services`, servicesRouter);
app.use(`${config.apiPrefix}/trips`, tripsRouter);
app.use(`${config.apiPrefix}/wallet`, walletRouter);
app.use(`${config.apiPrefix}/recharges`, rechargesRouter);
app.use(`${config.apiPrefix}/admin`, adminRouter);
app.use(`${config.apiPrefix}/notifications`, notificationsRouter);
app.use(`${config.apiPrefix}/locations`, locationsRouter);
app.use(`${config.apiPrefix}/history`, historyRouter);
app.use(`${config.apiPrefix}/routes`, routesRouter);
app.use(`${config.apiPrefix}/support`, supportRouter);
app.use(`${config.apiPrefix}/payment-methods`, paymentMethodsRouter);
app.use(`${config.apiPrefix}`, catalogsRouter);

// Global Error Handler Middleware
app.use(errorHandler);

// Start server function
let server: http.Server | null = null;
let isShuttingDown = false;

const startServer = async () => {
  try {
    await connectDatabase();
    server = app.listen(Number(config.port), config.host, () => {
      console.log(`Servidor inicializado correctamente en http://${config.host}:${config.port} en modo ${config.env} con conexión a la base de datos PostgreSQL`);
    });
  } catch (error) {
    console.error('Error starting the server:', error);
    process.exit(1);
  }
};

const shutdown = async (signal: string) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Received ${signal}. Shutting down gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server!.close((err) => {
          if (err) return reject(err);
          resolve();
        });
      });
    }
    await disconnectDatabase();
    clearTimeout(forceExitTimer);
    process.exit(0);
  } catch (error) {
    console.error('Error during graceful shutdown:', error);
    clearTimeout(forceExitTimer);
    process.exit(1);
  }
};

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

startServer();
