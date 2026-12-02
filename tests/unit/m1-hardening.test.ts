import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";

describe("M1 Hardening — Config, Password Reset Gating & Upload Path Safety", () => {
  const originalEnv = { ...process.env };
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.doUnmock("../../src/database");
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("F2: config & validateConfig", () => {
    it("provides safe defaults and allows NODE_ENV=test without production secrets", async () => {
      process.env.NODE_ENV = "test";
      delete process.env.PORT;
      delete process.env.HOST;
      delete process.env.UPLOADS_DIR;
      delete process.env.CORS_ORIGINS;
      delete process.env.ALLOW_DEMO_RESET_TOKEN;
      delete process.env.DATABASE_URL;
      delete process.env.JWT_SECRET;

      const { config } = await import("../../src/config");

      expect(config.env).toBe("test");
      expect(config.host).toBe("0.0.0.0");
      expect(config.port).toBe(3000);
      expect(config.uploadsDir).toBe(path.resolve(process.cwd(), "uploads"));
      expect(config.corsOrigins).toEqual([]);
      expect(config.allowDemoResetToken).toBe(true);
    });

    it("parses CORS_ORIGINS, HOST, PORT, and custom UPLOADS_DIR", async () => {
      process.env.NODE_ENV = "test";
      process.env.HOST = "127.0.0.1";
      process.env.PORT = "4200";
      process.env.UPLOADS_DIR = "custom-uploads";
      process.env.CORS_ORIGINS =
        " https://movex.example.com , , https://admin.movex.example.com ";

      const { config } = await import("../../src/config");

      expect(config.host).toBe("127.0.0.1");
      expect(config.port).toBe("4200");
      expect(config.uploadsDir).toBe(
        path.resolve(process.cwd(), "custom-uploads"),
      );
      expect(config.corsOrigins).toEqual([
        "https://movex.example.com",
        "https://admin.movex.example.com",
      ]);
    });

    it("rejects missing DATABASE_URL in production", async () => {
      process.env.NODE_ENV = "production";
      delete process.env.DATABASE_URL;
      process.env.JWT_SECRET = "a_secure_production_jwt_secret_key_32chars";

      await expect(import("../../src/config")).rejects.toThrow(
        "DATABASE_URL is required in production.",
      );
    });

    it("rejects default or empty JWT_SECRET in production", async () => {
      process.env.NODE_ENV = "production";
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/movex";
      process.env.JWT_SECRET =
        "super_secret_key_change_in_production_min32chars";

      await expect(import("../../src/config")).rejects.toThrow(
        "JWT_SECRET must be set to a secure non-default value in production.",
      );

      vi.resetModules();
      process.env.JWT_SECRET = "   ";

      await expect(import("../../src/config")).rejects.toThrow(
        "JWT_SECRET must be set to a secure non-default value in production.",
      );
    });

    it("accepts valid production secrets and disables allowDemoResetToken by default", async () => {
      process.env.NODE_ENV = "production";
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/movex";
      process.env.JWT_SECRET = "prod_secret_at_least_32_characters_long_1234";
      delete process.env.ALLOW_DEMO_RESET_TOKEN;

      const { config, validateConfig } = await import("../../src/config");

      expect(() => validateConfig(config)).not.toThrow();
      expect(config.allowDemoResetToken).toBe(false);
    });

    it("enables allowDemoResetToken in production only when ALLOW_DEMO_RESET_TOKEN is 'true'", async () => {
      process.env.NODE_ENV = "production";
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/movex";
      process.env.JWT_SECRET = "prod_secret_at_least_32_characters_long_1234";
      process.env.ALLOW_DEMO_RESET_TOKEN = "true";

      const { config } = await import("../../src/config");

      expect(config.allowDemoResetToken).toBe(true);
    });
  });

  describe("F5: AuthService.requestPasswordReset demoToken gating", () => {
    it("returns demoToken when allowDemoResetToken is true", async () => {
      process.env.NODE_ENV = "test";
      delete process.env.ALLOW_DEMO_RESET_TOKEN;

      const findUnique = vi.fn().mockResolvedValue({
        id: "user-1",
        email: "driver@movex.test",
      });
      const createToken = vi.fn().mockResolvedValue({ id: "token-1" });

      vi.doMock("../../src/database", () => ({
        prisma: {
          user: { findUnique },
          passwordResetToken: { create: createToken },
        },
      }));

      const { AuthService } = await import(
        "../../src/modules/auth/auth.service"
      );
      const result = await AuthService.requestPasswordReset("driver@movex.test");

      expect(result.message).toBe("Token de recuperación generado con éxito.");
      expect(result.demoToken).toMatch(/^[a-f0-9]{64}$/);
      expect(createToken).toHaveBeenCalledTimes(1);
    });

    it("omits demoToken property when allowDemoResetToken is false", async () => {
      process.env.NODE_ENV = "production";
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/movex";
      process.env.JWT_SECRET = "prod_secret_at_least_32_characters_long_1234";
      delete process.env.ALLOW_DEMO_RESET_TOKEN;

      const findUnique = vi.fn().mockResolvedValue({
        id: "user-1",
        email: "driver@movex.test",
      });
      const createToken = vi.fn().mockResolvedValue({ id: "token-1" });

      vi.doMock("../../src/database", () => ({
        prisma: {
          user: { findUnique },
          passwordResetToken: { create: createToken },
        },
      }));

      const { AuthService } = await import(
        "../../src/modules/auth/auth.service"
      );
      const result = await AuthService.requestPasswordReset("driver@movex.test");

      expect(result).toEqual({
        message: "Token de recuperación generado con éxito.",
      });
      expect(Object.prototype.hasOwnProperty.call(result, "demoToken")).toBe(
        false,
      );
      expect(createToken).toHaveBeenCalledTimes(1);
    });

    it("preserves unknown-email response without creating token or returning demoToken", async () => {
      process.env.NODE_ENV = "test";
      const findUnique = vi.fn().mockResolvedValue(null);
      const createToken = vi.fn();

      vi.doMock("../../src/database", () => ({
        prisma: {
          user: { findUnique },
          passwordResetToken: { create: createToken },
        },
      }));

      const { AuthService } = await import(
        "../../src/modules/auth/auth.service"
      );
      const result = await AuthService.requestPasswordReset(
        "unknown@movex.test",
      );

      expect(result).toEqual({
        message:
          "Si el correo existe, se ha enviado un token de recuperación.",
      });
      expect(Object.prototype.hasOwnProperty.call(result, "demoToken")).toBe(
        false,
      );
      expect(createToken).not.toHaveBeenCalled();
    });
  });

  describe("F3: RechargesService & upload path safety", () => {
    it("resolves createRecharge receipt path inside config.uploadsDir via path.basename", async () => {
      const tempRoot = fs.mkdtempSync(
        path.join(process.cwd(), "tests/unit/.tmp-m1-"),
      );
      tempDirs.push(tempRoot);
      const uploadsDir = path.join(tempRoot, "uploads");
      fs.mkdirSync(uploadsDir, { recursive: true });

      // Place a >10MB dummy file OUTSIDE uploadsDir to prove traversal does NOT hit it,
      // and do NOT place it inside uploadsDir. If traversal leaked outside uploadsDir,
      // compressImageIfLarge would warn on sharp parse failure.
      const outsideTraversalFile = path.join(tempRoot, "secret.JPG");
      fs.writeFileSync(outsideTraversalFile, Buffer.alloc(10 * 1024 * 1024 + 512));

      process.env.NODE_ENV = "test";
      process.env.UPLOADS_DIR = uploadsDir;

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const userFindUnique = vi.fn().mockResolvedValue({
        id: "driver-user-1",
        role: "DRIVER",
        driverProfile: { id: "driver-profile-1" },
      });
      const pmFindUnique = vi.fn().mockResolvedValue({
        id: "pm-1",
        isActive: true,
      });
      const rechargeCreate = vi.fn().mockResolvedValue({
        id: "recharge-1",
        receiptFileUrl: "/uploads/../secret.JPG",
      });

      vi.doMock("../../src/database", () => ({
        prisma: {
          user: { findUnique: userFindUnique },
          rechargePaymentMethod: { findUnique: pmFindUnique },
          driverRecharge: { create: rechargeCreate },
        },
      }));

      const { RechargesService } = await import(
        "../../src/modules/wallet/recharges.service"
      );

      await RechargesService.createRecharge(
        "driver-user-1",
        {
          amount: 50000,
          paymentMethodId: "pm-1",
          transferDate: "2026-01-01",
        },
        "/uploads/../secret.JPG",
      );

      // Because path.basename strips "../", absoluteFilePath is "<uploadsDir>/secret.JPG"
      // (which does not exist), so outsideTraversalFile was never touched and no sharp warning fired.
      expect(warnSpy).not.toHaveBeenCalled();

      // Now place the >10MB file inside uploadsDir and confirm uppercase .JPG is processed
      // inside config.uploadsDir and any partial temp compressed file is cleaned up on error.
      const insideFile = path.join(uploadsDir, "secret.JPG");
      fs.writeFileSync(insideFile, Buffer.alloc(10 * 1024 * 1024 + 512));

      await RechargesService.createRecharge(
        "driver-user-1",
        {
          amount: 50000,
          paymentMethodId: "pm-1",
          transferDate: "2026-01-01",
        },
        "/uploads/../secret.JPG",
      );

      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(fs.readdirSync(uploadsDir)).toEqual(["secret.JPG"]);
    });
  });
});
