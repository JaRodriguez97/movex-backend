import { prisma } from "../../database";

export class PaymentMethodsService {
  static async getPaymentMethods(onlyActive = false) {
    return await prisma.rechargePaymentMethod.findMany({
      where: onlyActive ? { isActive: true } : {},
      orderBy: { name: "asc" },
    });
  }

  static async getPaymentMethodById(id: string) {
    const method = await prisma.rechargePaymentMethod.findUnique({
      where: { id },
    });
    if (!method) {
      throw new Error("Medio de pago no encontrado");
    }
    return method;
  }

  static async createPaymentMethod(data: {
    name: string;
    entity: string;
    accountNumber: string;
    accountType: string;
    holderName: string;
    holderDocumentType?: string;
    holderDocumentNumber?: string;
    instructions?: string;
  }) {
    if (
      !data.name ||
      !data.entity ||
      !data.accountNumber ||
      !data.accountType ||
      !data.holderName
    ) {
      throw new Error("Todos los campos obligatorios deben ser completados");
    }

    return await prisma.rechargePaymentMethod.create({
      data: {
        name: data.name,
        entity: data.entity,
        accountNumber: data.accountNumber,
        accountType: data.accountType,
        holderName: data.holderName,
        holderDocumentType: data.holderDocumentType || null,
        holderDocumentNumber: data.holderDocumentNumber || null,
        instructions: data.instructions || null,
        isActive: true,
      },
    });
  }

  static async updatePaymentMethod(id: string, data: any) {
    const existing = await prisma.rechargePaymentMethod.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new Error("Medio de pago no encontrado");
    }

    return await prisma.rechargePaymentMethod.update({
      where: { id },
      data: {
        name: data.name !== undefined ? data.name : existing.name,
        entity: data.entity !== undefined ? data.entity : existing.entity,
        accountNumber:
          data.accountNumber !== undefined
            ? data.accountNumber
            : existing.accountNumber,
        accountType:
          data.accountType !== undefined
            ? data.accountType
            : existing.accountType,
        holderName:
          data.holderName !== undefined ? data.holderName : existing.holderName,
        holderDocumentType:
          data.holderDocumentType !== undefined
            ? data.holderDocumentType
            : existing.holderDocumentType,
        holderDocumentNumber:
          data.holderDocumentNumber !== undefined
            ? data.holderDocumentNumber
            : existing.holderDocumentNumber,
        instructions:
          data.instructions !== undefined
            ? data.instructions
            : existing.instructions,
        isActive:
          data.isActive !== undefined ? data.isActive : existing.isActive,
      },
    });
  }

  static async deletePaymentMethod(id: string) {
    const existing = await prisma.rechargePaymentMethod.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new Error("Medio de pago no encontrado");
    }

    // Soft delete to avoid breaking historical recharges referencing it
    return await prisma.rechargePaymentMethod.update({
      where: { id },
      data: { isActive: false },
    });
  }
}
