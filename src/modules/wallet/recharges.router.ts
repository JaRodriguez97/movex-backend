import { Router, Response } from "express";
import {
  authenticate,
  requireRole,
  AuthenticatedRequest,
} from "../auth/auth.middleware";
import { UserRole, RechargeStatus } from "@prisma/client";
import { RechargesService } from "./recharges.service";
import multer from "multer";
import path from "path";
import fs from "fs";
import { config } from "../../config";

const router = Router();

const cleanupUploadedFile = (file?: Express.Multer.File) => {
  if (!file) return;
  const rawName = file.filename || file.path;
  if (!rawName) return;
  const safeName = path.basename(rawName);
  if (!safeName || safeName === "." || safeName === "..") return;
  const filePath = path.join(config.uploadsDir, safeName);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (e) {
    console.error("Error deleting uploaded recharge receipt:", e);
  }
};

// Configuración de Multer para subir el comprobante de recarga
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(config.uploadsDir, { recursive: true });
    cb(null, config.uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, `receipt-${uniqueSuffix}${ext}`);
  },
});

const fileFilter = (req: any, file: any, cb: any) => {
  const allowedMimeTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf",
  ];
  if (allowedMimeTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        "Formato de archivo no válido. Solo se permiten imágenes (JPG, PNG, WebP) o PDFs.",
      ),
      false,
    );
  }
};

const uploadReceipt = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB max upload limit
  },
}).single("receipt");

// POST /recharges - Solicitar una recarga (Solo conductores)
router.post(
  "/",
  authenticate,
  requireRole([UserRole.DRIVER]),
  (req: AuthenticatedRequest, res: Response) => {
    uploadReceipt(req, res, async (err: any) => {
      if (err) {
        return res.status(400).json({ message: err.message });
      }

      try {
        if (!req.file) {
          return res
            .status(400)
            .json({
              message: "Se requiere subir un comprobante de transferencia",
            });
        }

        const receiptFileUrl = `/uploads/${path.basename(req.file.filename)}`;
        const {
          amount,
          paymentMethodId,
          paymentReference,
          transferDate,
          driverNotes,
        } = req.body;

        if (!amount || !paymentMethodId || !transferDate) {
          // Eliminar el archivo subido si falla la validación inicial de campos
          cleanupUploadedFile(req.file);
          return res
            .status(400)
            .json({
              message: "Se requieren amount, paymentMethodId y transferDate",
            });
        }

        const recharge = await RechargesService.createRecharge(
          req.user!.id,
          {
            amount: parseFloat(amount),
            paymentMethodId,
            paymentReference,
            transferDate,
            driverNotes,
          },
          receiptFileUrl,
        );

        res.status(201).json(recharge);
      } catch (error: any) {
        // Eliminar el archivo subido si falla la creación
        cleanupUploadedFile(req.file);
        res.status(400).json({ message: error.message });
      }
    });
  },
);

// GET /recharges - Listar recargas (Conductores ven las suyas, Admin ve todas con filtros)
router.get(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { status, driverId, search, sortBy, sortOrder } = req.query;

      const filters = {
        status: status as RechargeStatus,
        driverId: driverId as string,
        search: search as string,
        sortBy: sortBy as "createdAt" | "transferDate" | "amount",
        sortOrder: sortOrder as "asc" | "desc",
      };

      const recharges = await RechargesService.listRecharges(filters, {
        id: req.user!.id,
        role: req.user!.role,
      });

      res.json(recharges);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// GET /recharges/:id - Obtener detalle de una recarga específica
router.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const recharge = await RechargesService.getRecharge(
        req.params.id as string,
        {
          id: req.user!.id,
          role: req.user!.role,
        },
      );
      res.json(recharge);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// PATCH /recharges/:id/approve - Aprobar recarga (Solo admin)
router.patch(
  "/:id/approve",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const recharge = await RechargesService.approveRecharge(
        req.params.id as string,
        req.user!.id,
      );
      res.json({ message: "Recarga aprobada correctamente", recharge });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// PATCH /recharges/:id/reject - Rechazar recarga (Solo admin)
router.patch(
  "/:id/reject",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { reason } = req.body;
      const recharge = await RechargesService.rejectRecharge(
        req.params.id as string,
        req.user!.id,
        reason,
      );
      res.json({ message: "Recarga rechazada correctamente", recharge });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

export default router;
