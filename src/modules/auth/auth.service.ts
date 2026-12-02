import { prisma } from "../../database";
import { config } from "../../config";
import * as bcrypt from "bcryptjs";
import * as jwt from "jsonwebtoken";
import crypto from "crypto";
import { SignOptions } from "jsonwebtoken";
import {
  UserRole,
  UserStatus,
  DriverStatus,
  VehicleType,
  ServiceType,
  DriverDocumentType,
  DriverDocumentStatus,
} from "@prisma/client";
import fs from "fs";
import path from "path";

export class AuthService {
  // Helper to build JWT sign options with proper typing
  private static getSignOptions(expiresIn: string): SignOptions {
    return { expiresIn } as SignOptions;
  }
  private static generateTokens(user: {
    id: string;
    role: UserRole | null;
    email: string | null;
  }) {
    const accessToken = jwt.sign(
      { sub: user.id, email: user.email ?? "", role: user.role ?? "" },
      config.jwtSecret,
      AuthService.getSignOptions(config.jwtExpiresIn as string),
    );

    const refreshToken = jwt.sign(
      { sub: user.id, email: user.email ?? "", role: user.role ?? "" },
      config.jwtSecret,
      AuthService.getSignOptions(config.jwtRefreshExpiresIn as string),
    );

    return { accessToken, refreshToken };
  }

  static async registerClient(data: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    password: string;
  }) {
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: data.email }, { phone: data.phone }],
      },
    });

    if (existingUser) {
      throw new Error("El correo electrónico o teléfono ya está registrado");
    }

    const passwordHash = await bcrypt.hash(data.password, 10);

    const user = await prisma.user.create({
      data: {
        email: data.email,
        phone: data.phone,
        firstName: data.firstName,
        lastName: data.lastName,
        passwordHash,
        role: UserRole.CLIENT,
        status: UserStatus.PENDING,
      },
    });

    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    };
  }

  static async registerDriver(
    data: {
      firstName: string;
      lastName: string;
      email: string;
      phone: string;
      password: string;
      serviceType: ServiceType;
      vehicleType: VehicleType;
      documentNumber: string;
      licenseNumber: string;
    },
    files: any,
  ) {
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: data.email }, { phone: data.phone }],
      },
    });

    if (existingUser) {
      AuthService.deleteUploadedFiles(files);
      throw new Error("El correo electrónico o teléfono ya está registrado");
    }

    let passwordHash: string;
    try {
      passwordHash = await bcrypt.hash(data.password, 10);
    } catch (e) {
      AuthService.deleteUploadedFiles(files);
      throw e;
    }

    try {
      const documentsList: any[] = [];
      if (files) {
        for (const [key, value] of Object.entries(files)) {
          const fileArr = value as any[];
          if (fileArr && fileArr.length > 0) {
            const safeFilename = path.basename(fileArr[0].filename);
            documentsList.push({
              type: key as DriverDocumentType,
              fileUrl: `/uploads/${safeFilename}`,
              status: DriverDocumentStatus.PENDING,
            });
          }
        }
      }

      const user = await prisma.user.create({
        data: {
          email: data.email,
          phone: data.phone,
          firstName: data.firstName,
          lastName: data.lastName,
          passwordHash,
          role: UserRole.DRIVER,
          status: UserStatus.PENDING,
          driverProfile: {
            create: {
              status: DriverStatus.OFFLINE,
              serviceType: data.serviceType,
              vehicleType: data.vehicleType,
              documentNumber: data.documentNumber,
              licenseNumber: data.licenseNumber,
              isVerified: false,
              documents: {
                create: documentsList,
              },
            },
          },
        },
        include: {
          driverProfile: true,
        },
      });

      return {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
        driverProfileId: user.driverProfile?.id,
      };
    } catch (error) {
      AuthService.deleteUploadedFiles(files);
      throw error;
    }
  }

  private static deleteUploadedFiles(files: any) {
    if (!files) return;
    for (const value of Object.values(files)) {
      const fileArr = value as any[];
      if (fileArr && fileArr.length > 0) {
        const rawName = fileArr[0]?.filename || fileArr[0]?.path;
        if (!rawName) continue;
        const safeName = path.basename(rawName);
        if (!safeName || safeName === "." || safeName === "..") continue;
        const filePath = path.join(config.uploadsDir, safeName);
        try {
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
        } catch (e) {
          console.error("Error deleting files during cleanup:", e);
        }
      }
    }
  }

  static async login(
    email: string,
    password: string,
    allowedRoles: UserRole[],
  ) {
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      throw new Error("Credenciales inválidas");
    }

    if (!allowedRoles.includes(user.role as UserRole)) {
      throw new Error("No tienes permiso para acceder a esta aplicación");
    }

    if (
      user.status === UserStatus.BLOCKED ||
      user.status === UserStatus.SUSPENDED
    ) {
      throw new Error(`Tu cuenta está ${user.status.toLowerCase()}`);
    }

    const isPasswordValid = await bcrypt.compare(
      password,
      user.passwordHash || "",
    );
    if (!isPasswordValid) {
      throw new Error("Credenciales inválidas");
    }

    const tokens = this.generateTokens(user);

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        firstName: user.firstName,
        lastName: user.lastName,
        status: user.status,
      },
      ...tokens,
    };
  }

  static async refreshTokens(refreshToken: string) {
    try {
      const decoded = jwt.verify(refreshToken, config.jwtSecret) as any;
      const user = await prisma.user.findUnique({
        where: { id: decoded.sub },
      });

      if (
        !user ||
        user.status === UserStatus.BLOCKED ||
        user.status === UserStatus.SUSPENDED
      ) {
        throw new Error("Usuario no válido");
      }

      return this.generateTokens(user);
    } catch (error) {
      throw new Error("Token de actualización no válido o expirado");
    }
  }

  static async requestPasswordReset(email: string) {
    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      // Return a simulated success to avoid enumeration
      return {
        message: "Si el correo existe, se ha enviado un token de recuperación.",
      };
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 mins

    await prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        token,
        expiresAt,
      },
    });

    // In a production app we'd send an email. For this demo, we return it so developers/testers can see it when enabled.
    return {
      message: "Token de recuperación generado con éxito.",
      ...(config.allowDemoResetToken ? { demoToken: token } : {}),
    };
  }

  static async resetPassword(token: string, newPassword: string) {
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token },
      include: { user: true },
    });

    if (!resetToken) {
      throw new Error("Token de recuperación no válido");
    }

    if (resetToken.usedAt) {
      throw new Error("Este token ya ha sido utilizado");
    }

    if (resetToken.expiresAt < new Date()) {
      throw new Error("El token ha expirado");
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: resetToken.userId },
        data: { passwordHash },
      }),
      prisma.passwordResetToken.update({
        where: { id: resetToken.id },
        data: { usedAt: new Date() },
      }),
    ]);

    return { message: "Contraseña restablecida con éxito" };
  }

  static async getMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
        status: true,
        profilePhotoUrl: true,
      },
    });

    if (!user) {
      throw new Error("Usuario no encontrado");
    }

    return user;
  }
}
