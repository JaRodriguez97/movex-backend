import { Router, Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { authenticate, AuthenticatedRequest } from "./auth.middleware";
import { UserRole } from "@prisma/client";
import { upload } from "./upload.middleware";

const router = Router();

const handleAuthRouteError = (
  req: Request,
  res: Response,
  error: any,
  clientStatus = 400,
) => {
  const errName = error?.name || "";
  const errCode = error?.code || "";
  const isInternalError =
    errName.startsWith("Prisma") ||
    errCode.startsWith("P") ||
    errCode === "ECONNREFUSED" ||
    error?.status >= 500;

  const safeEmail =
    typeof req.body?.email === "string" ? req.body.email : "N/A";

  console.error(
    `[AUTH ERROR] ${new Date().toISOString()} ${req.method} ${req.originalUrl} email=${safeEmail} code=${errCode || "NONE"} name=${errName || "Error"} message=${error?.message}`,
    isInternalError ? error?.stack || error : "",
  );

  if (isInternalError) {
    res.status(500).json({
      message:
        "Error en el servidor al procesar la solicitud. Por favor intenta más tarde.",
    });
    return;
  }

  res.status(clientStatus).json({
    message: error?.message || "Error al procesar la solicitud.",
  });
};

const handleDriverUpload = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  upload(req, res, (err: any) => {
    if (!err) {
      next();
      return;
    }

    let message = err?.message || "Error al procesar los documentos adjuntos.";
    if (err?.code === "LIMIT_FILE_SIZE") {
      message =
        "Uno de los documentos supera el tamaño máximo permitido de 10 MB.";
    } else if (err?.code === "LIMIT_UNEXPECTED_FILE") {
      message = `Campo de documento no reconocido (${err?.field || "desconocido"}).`;
    }

    console.warn(
      `[AUTH UPLOAD WARN] ${new Date().toISOString()} ${req.method} ${req.originalUrl} code=${err?.code || "UPLOAD_ERR"} message=${message}`,
    );
    res.status(400).json({ message });
  });
};

// 1. Admin Login (exclusive for ADMIN role)
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(email, password, [UserRole.ADMIN]);
    res.json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 2. Client Login
router.post("/client/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(email, password, [UserRole.CLIENT]);
    res.json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 3. Driver Login
router.post("/driver/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(email, password, [UserRole.DRIVER]);
    res.json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 4. Client Registration
router.post("/register", async (req, res) => {
  try {
    const result = await AuthService.registerClient(req.body);
    res.status(201).json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 5. Driver Registration
router.post("/register/driver", handleDriverUpload, async (req, res) => {
  try {
    const result = await AuthService.registerDriver(req.body, req.files);
    res.status(201).json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 6. Refresh Token
router.post("/refresh", async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      res.status(400).json({ message: "Refresh token es requerido" });
      return;
    }
    const result = await AuthService.refreshTokens(refreshToken);
    res.json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 401);
  }
});

// 7. Request Password Reset
router.post("/forgot-password", async (req, res) => {
  try {
    const { email } = req.body;
    const result = await AuthService.requestPasswordReset(email);
    res.json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 8. Reset Password
router.post("/reset-password", async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    const result = await AuthService.resetPassword(token, newPassword);
    res.json(result);
  } catch (error: any) {
    handleAuthRouteError(req, res, error, 400);
  }
});

// 9. Get Me (Protected)
router.get(
  "/me",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.user) {
        res.status(401).json({ message: "No autenticado" });
        return;
      }
      const result = await AuthService.getMe(req.user.id);
      res.json(result);
    } catch (error: any) {
      handleAuthRouteError(req, res, error, 400);
    }
  },
);

export default router;
