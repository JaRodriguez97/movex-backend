import { prisma } from "../../database";
import { RechargeStatus, WalletTransactionType } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";
import { WalletService } from "./wallet.service";
import { config } from "../../config";
import fs from "fs";
import path from "path";
import sharp from "sharp";

/**
 * Helper to compress image if it is larger than 10MB using sharp (if installed).
 * Safely falls back if sharp is not available.
 */
export async function compressImageIfLarge(filePath: string): Promise<string> {
  let tempCompressedPath: string | null = null;
  try {
    if (!fs.existsSync(filePath)) {
      return filePath;
    }

    const stats = fs.statSync(filePath);
    const sizeInMB = stats.size / (1024 * 1024);

    // Solo comprimir si es mayor a 10MB
    if (sizeInMB <= 10) {
      return filePath;
    }

    const rawExt = path.extname(filePath);
    const ext = rawExt.toLowerCase();
    const isImage = [".jpg", ".jpeg", ".png", ".webp"].includes(ext);

    if (!isImage) {
      return filePath;
    }

    const dirName = path.dirname(filePath);
    const baseName = path.basename(filePath, rawExt);
    tempCompressedPath = path.join(
      dirName,
      `${baseName}-temp-compressed${ext}`,
    );

    let pipeline = sharp(filePath);
    if (ext === ".jpg" || ext === ".jpeg") {
      pipeline = pipeline.jpeg({ quality: 75 });
    } else if (ext === ".png") {
      pipeline = pipeline.png({ compressionLevel: 8 });
    } else if (ext === ".webp") {
      pipeline = pipeline.webp({ quality: 75 });
    }

    await pipeline.toFile(tempCompressedPath);

    // Remplazar el archivo original
    fs.unlinkSync(filePath);
    fs.renameSync(tempCompressedPath, filePath);

    console.log(
      `[Compression] Compressed image from ${sizeInMB.toFixed(2)}MB to ${(fs.statSync(filePath).size / (1024 * 1024)).toFixed(2)}MB`,
    );
    return filePath;
  } catch (error: any) {
    if (tempCompressedPath) {
      try {
        if (fs.existsSync(tempCompressedPath)) {
          fs.unlinkSync(tempCompressedPath);
        }
      } catch (cleanupError) {
        console.error(
          "[Compression Cleanup Error] Failed to remove temp file:",
          cleanupError,
        );
      }
    }
    console.warn(
      `[Compression Warning] Image compression skipped: ${error.message}`,
    );
    return filePath;
  }
}

export class RechargesService {
  /**
   * Crea una solicitud de recarga para un conductor.
   */
  static async createRecharge(
    userId: string,
    data: {
      amount: number;
      paymentMethodId: string;
      paymentReference?: string;
      transferDate: string;
      driverNotes?: string;
    },
    receiptFileUrl: string,
  ) {
    // Validar monto
    const amount = Number(data.amount);
    if (isNaN(amount) || amount <= 0) {
      throw new Error(
        "El valor transferido debe ser un número positivo mayor a cero",
      );
    }

    // Validar conductor
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { driverProfile: true },
    });

    if (!user || user.role !== "DRIVER" || !user.driverProfile) {
      throw new Error(
        "Solo los conductores verificados pueden solicitar recargas",
      );
    }

    const driverProfileId = user.driverProfile.id;

    // Validar medio de pago
    const paymentMethod = await prisma.rechargePaymentMethod.findUnique({
      where: { id: data.paymentMethodId },
    });

    if (!paymentMethod || !paymentMethod.isActive) {
      throw new Error(
        "El medio de pago seleccionado no es válido o está inactivo",
      );
    }

    // Intentar comprimir el soporte si es una imagen grande
    if (receiptFileUrl) {
      const safeFilename = path.basename(receiptFileUrl);
      if (safeFilename && safeFilename !== "." && safeFilename !== "..") {
        const absoluteFilePath = path.join(config.uploadsDir, safeFilename);
        await compressImageIfLarge(absoluteFilePath);
      }
    }

    // Crear la solicitud en estado PENDING
    const recharge = await prisma.driverRecharge.create({
      data: {
        driverProfileId,
        amount: new Decimal(amount),
        paymentMethodId: data.paymentMethodId,
        paymentReference: data.paymentReference || null,
        receiptFileUrl,
        status: RechargeStatus.PENDING,
        driverNotes: data.driverNotes || null,
        transferDate: new Date(data.transferDate),
      },
      include: {
        paymentMethod: true,
      },
    });

    return recharge;
  }

  /**
   * Lista las solicitudes de recarga.
   * Si es conductor, solo lista las suyas.
   * Si es admin, permite filtrar por estado, conductor y ordenar.
   */
  static async listRecharges(
    filters: {
      status?: RechargeStatus;
      driverId?: string;
      search?: string;
      sortBy?: "createdAt" | "transferDate" | "amount";
      sortOrder?: "asc" | "desc";
    },
    userContext: { id: string; role: string },
  ) {
    const where: any = {};

    // Si es conductor, forzar filtro por su perfil
    if (userContext.role === "DRIVER") {
      const user = await prisma.user.findUnique({
        where: { id: userContext.id },
        include: { driverProfile: true },
      });
      if (!user || !user.driverProfile) {
        throw new Error("Conductor no encontrado");
      }
      where.driverProfileId = user.driverProfile.id;
    } else {
      // Admin: aplicar filtros
      if (filters.status) {
        where.status = filters.status;
      }
      if (filters.driverId) {
        where.driverProfileId = filters.driverId;
      }
      if (filters.search) {
        where.driverProfile = {
          user: {
            OR: [
              { firstName: { contains: filters.search, mode: "insensitive" } },
              { lastName: { contains: filters.search, mode: "insensitive" } },
              { email: { contains: filters.search, mode: "insensitive" } },
              { phone: { contains: filters.search, mode: "insensitive" } },
            ],
          },
        };
      }
    }

    const sortBy = filters.sortBy || "createdAt";
    const sortOrder = filters.sortOrder || "desc";

    const recharges = await prisma.driverRecharge.findMany({
      where,
      orderBy: {
        [sortBy]: sortOrder,
      },
      include: {
        paymentMethod: true,
        driverProfile: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true,
                profilePhotoUrl: true,
              },
            },
            vehicles: {
              take: 1,
            },
          },
        },
      },
    });

    return recharges.map((rec) => ({
      ...rec,
      amount: Number(rec.amount),
    }));
  }

  /**
   * Obtiene una recarga por ID con validación de rol.
   */
  static async getRecharge(
    id: string,
    userContext: { id: string; role: string },
  ) {
    const recharge = await prisma.driverRecharge.findUnique({
      where: { id },
      include: {
        paymentMethod: true,
        driverProfile: {
          include: {
            user: true,
            vehicles: true,
          },
        },
      },
    });

    if (!recharge) {
      throw new Error("Solicitud de recarga no encontrada");
    }

    // Validación de seguridad
    if (userContext.role === "DRIVER") {
      const user = await prisma.user.findUnique({
        where: { id: userContext.id },
        include: { driverProfile: true },
      });
      if (
        !user ||
        !user.driverProfile ||
        recharge.driverProfileId !== user.driverProfile.id
      ) {
        throw new Error("No tienes permisos para ver esta recarga");
      }
    }

    return {
      ...recharge,
      amount: Number(recharge.amount),
    };
  }

  /**
   * Aprueba una solicitud de recarga incrementando el saldo de forma atómica.
   */
  static async approveRecharge(rechargeId: string, adminUserId: string) {
    // Validar admin
    const adminUser = await prisma.user.findUnique({
      where: { id: adminUserId },
    });
    if (!adminUser || adminUser.role !== "ADMIN") {
      throw new Error("Solo los administradores pueden aprobar recargas");
    }

    // Transacción atómica
    return await prisma.$transaction(async (tx) => {
      const recharge = await tx.driverRecharge.findUnique({
        where: { id: rechargeId },
        include: {
          driverProfile: {
            include: {
              wallet: true,
            },
          },
        },
      });

      if (!recharge) {
        throw new Error("Solicitud de recarga no encontrada");
      }

      if (recharge.status !== RechargeStatus.PENDING) {
        throw new Error(
          `La recarga no se puede aprobar porque ya está en estado ${recharge.status}`,
        );
      }

      const driverProfile = recharge.driverProfile;
      if (!driverProfile) {
        throw new Error("Perfil del conductor no encontrado");
      }

      // Obtener o crear billetera
      const wallet = await WalletService.getOrCreateWallet(
        driverProfile.id,
        tx,
      );
      const amount = Number(recharge.amount);

      // Actualizar estado de la recarga
      let updatedRecharge;
      try {
        updatedRecharge = await tx.driverRecharge.update({
          where: { 
            id: rechargeId,
            status: RechargeStatus.PENDING
          },
          data: {
            status: RechargeStatus.APPROVED,
            reviewedByUserId: adminUserId,
            reviewedAt: new Date(),
          },
        });
      } catch (e) {
        throw new Error("La recarga no se pudo aprobar. Es posible que ya haya sido procesada.");
      }

      // Registrar movimiento e incrementar saldo
      await WalletService.recordTransaction(
        wallet.id,
        WalletTransactionType.RECHARGE,
        amount,
        `Recarga aprobada manualmente. Ref: ${recharge.paymentReference || "N/A"}`,
        adminUserId,
        null,
        tx,
      );

      return updatedRecharge;
    });
  }

  /**
   * Rechaza una solicitud de recarga registrando el motivo.
   */
  static async rejectRecharge(
    rechargeId: string,
    adminUserId: string,
    reason: string,
  ) {
    if (!reason || reason.trim() === "") {
      throw new Error("Se debe especificar un motivo de rechazo");
    }

    // Validar admin
    const adminUser = await prisma.user.findUnique({
      where: { id: adminUserId },
    });
    if (!adminUser || adminUser.role !== "ADMIN") {
      throw new Error("Solo los administradores pueden rechazar recargas");
    }

    const recharge = await prisma.driverRecharge.findUnique({
      where: { id: rechargeId },
    });

    if (!recharge) {
      throw new Error("Solicitud de recarga no encontrada");
    }

    if (recharge.status !== RechargeStatus.PENDING) {
      throw new Error(
        `La recarga no se puede rechazar porque ya está en estado ${recharge.status}`,
      );
    }

    // Actualizar estado a REJECTED sin tocar saldo
    let updatedRecharge;
    try {
      updatedRecharge = await prisma.driverRecharge.update({
        where: { 
          id: rechargeId,
          status: RechargeStatus.PENDING
        },
        data: {
          status: RechargeStatus.REJECTED,
          adminNotes: reason,
          reviewedByUserId: adminUserId,
          reviewedAt: new Date(),
        },
      });
    } catch (e) {
      throw new Error("La recarga no se pudo rechazar. Es posible que ya haya sido procesada.");
    }

    return updatedRecharge;
  }

  /**
   * Obtiene todos los movimientos contables de la billetera del conductor.
   */
  static async getWalletMovements(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { driverProfile: true },
    });

    if (!user || user.role !== "DRIVER" || !user.driverProfile) {
      throw new Error("Perfil de conductor no encontrado");
    }

    const wallet = await WalletService.getOrCreateWallet(user.driverProfile.id);

    const transactions = await prisma.walletTransaction.findMany({
      where: {
        walletId: wallet.id,
      },
      orderBy: {
        createdAt: "desc",
      },
      include: {
        createdByUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
      },
    });

    return transactions.map((tx) => ({
      ...tx,
      amount: Number(tx.amount),
      previousBalance: Number(tx.previousBalance),
      newBalance: Number(tx.newBalance),
    }));
  }
}
