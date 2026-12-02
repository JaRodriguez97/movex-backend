import path from "path";

const parseCorsOrigins = (raw?: string): string[] => {
  if (!raw) return [];
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
};

const env = process.env.NODE_ENV || "development";

export const config = {
  host: process.env.HOST || "0.0.0.0",
  port: process.env.PORT || 3000,
  env,
  apiPrefix: "/api",
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret:
    process.env.JWT_SECRET ||
    "super_secret_key_change_in_production_min32chars",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "1h",
  jwtRefreshExpiresIn: "7d",
  uploadsDir: path.resolve(process.cwd(), process.env.UPLOADS_DIR || "uploads"),
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
  allowDemoResetToken:
    process.env.ALLOW_DEMO_RESET_TOKEN === "true" || env !== "production",
  rateLimit: {
    globalLimit: process.env.RATE_LIMIT_GLOBAL
      ? parseInt(process.env.RATE_LIMIT_GLOBAL, 10)
      : env === "production"
        ? 500
        : 100000,
    authLimit: process.env.RATE_LIMIT_AUTH
      ? parseInt(process.env.RATE_LIMIT_AUTH, 10)
      : env === "production"
        ? 30
        : 1000,
  },
};

export const validateConfig = (cfg = config): void => {
  if (cfg.env === "production") {
    if (!cfg.databaseUrl || !cfg.databaseUrl.trim()) {
      throw new Error("DATABASE_URL is required in production.");
    }
    if (
      !cfg.jwtSecret ||
      !cfg.jwtSecret.trim() ||
      cfg.jwtSecret === "super_secret_key_change_in_production_min32chars"
    ) {
      throw new Error(
        "JWT_SECRET must be set to a secure non-default value in production.",
      );
    }
  }
};

validateConfig();
