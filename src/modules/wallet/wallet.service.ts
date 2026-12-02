import { prisma } from "../../database";
import { WalletTransactionType } from "@prisma/client";
import { Decimal } from "@prisma/client/runtime/library";

export class WalletService {
  /**
   * Obtiene o crea la billetera para un perfil de conductor específico.
   * Por defecto se inicializa con un saldo de $0.
   */
  static async getOrCreateWallet(driverProfileId: string, tx: any = prisma) {
    let wallet = await tx.driverWallet.findUnique({
      where: { driverProfileId },
    });

    if (!wallet) {
      wallet = await tx.driverWallet.create({
        data: {
          driverProfileId,
          balance: new Decimal(0),
        },
      });
    }

    return wallet;
  }

  /**
   * Obtiene el resumen del saldo e información del conductor.
   */
  static async getWallet(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        driverProfile: {
          include: {
            wallet: true,
          },
        },
      },
    });

    if (!user || user.role !== "DRIVER" || !user.driverProfile) {
      throw new Error("Perfil de conductor no encontrado");
    }

    const driverProfileId = user.driverProfile.id;
    const wallet = await this.getOrCreateWallet(driverProfileId);

    // Calcular estadísticas
    // 1. Total de recargas (suma de recargas aprobadas)
    const rechargesAgg = await prisma.driverRecharge.aggregate({
      where: {
        driverProfileId,
        status: "APPROVED",
      },
      _sum: {
        amount: true,
      },
    });
    const totalRecharges = rechargesAgg._sum.amount
      ? Number(rechargesAgg._sum.amount)
      : 0;

    // 2. Última recarga aprobada
    const lastRecharge = await prisma.driverRecharge.findFirst({
      where: {
        driverProfileId,
        status: "APPROVED",
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return {
      balance: wallet.balance ? Number(wallet.balance) : 0,
      totalRecharges,
      lastRecharge: lastRecharge
        ? {
            amount: lastRecharge.amount ? Number(lastRecharge.amount) : 0,
            date: lastRecharge.createdAt,
            reference: lastRecharge.paymentReference,
          }
        : null,
    };
  }

  /**
   * Registra una transacción y actualiza el saldo de la billetera.
   * DEBE ejecutarse de manera atómica (por ejemplo, dentro de una transacción de Prisma si es parte de un flujo mayor).
   */
  static async recordTransaction(
    walletId: string,
    type: WalletTransactionType,
    amount: number,
    description: string,
    createdByUserId: string,
    serviceId?: string | null,
    tx: any = prisma,
  ) {
    if (amount <= 0 && type !== "MANUAL_ADJUSTMENT") {
      throw new Error("El monto de la transacción debe ser mayor a cero");
    }

    // Obtener billetera actual para calcular saldos
    const wallet = await tx.driverWallet.findUnique({
      where: { id: walletId },
    });

    if (!wallet) {
      throw new Error("Billetera no encontrada");
    }

    const currentBalance = wallet.balance ? Number(wallet.balance) : 0;
    let newBalance = currentBalance;

    if (type === "RECHARGE") {
      newBalance = currentBalance + amount;
    } else if (type === "COMMISSION_DISCOUNT") {
      newBalance = currentBalance - amount;
    } else if (type === "MANUAL_ADJUSTMENT") {
      // Para ajuste manual, el amount puede ser positivo o negativo
      newBalance = currentBalance + amount;
    }

    if (newBalance < 0 && type !== "COMMISSION_DISCOUNT") {
      throw new Error("El saldo final de la billetera no puede ser negativo");
    }

    // Actualizar saldo de la billetera
    await tx.driverWallet.update({
      where: { id: walletId },
      data: {
        balance: new Decimal(newBalance),
      },
    });

    // Registrar la transacción
    const transaction = await tx.walletTransaction.create({
      data: {
        walletId,
        type,
        amount: new Decimal(amount),
        previousBalance: new Decimal(currentBalance),
        newBalance: new Decimal(newBalance),
        description,
        createdByUserId,
        serviceId: serviceId || null,
      },
    });

    return transaction;
  }
}
