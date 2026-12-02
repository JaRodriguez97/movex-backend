import { prisma } from '../../database';
import { UserStatus, DriverStatus, DriverDocumentStatus } from '@prisma/client';

export class AdminService {
  static async listDrivers(status?: string) {
    let whereClause: any = {
      role: 'DRIVER',
    };

    if (status) {
      const upperStatus = status.toUpperCase();
      if (upperStatus === 'PENDING') {
        whereClause = {
          role: 'DRIVER',
          status: UserStatus.PENDING,
          driverProfile: {
            isVerified: false,
            rejectionReason: null,
          },
        };
      } else if (upperStatus === 'APPROVED' || upperStatus === 'ACTIVE') {
        whereClause = {
          role: 'DRIVER',
          status: UserStatus.ACTIVE,
          driverProfile: {
            isVerified: true,
          },
        };
      } else if (upperStatus === 'REJECTED') {
        whereClause = {
          role: 'DRIVER',
          status: UserStatus.PENDING,
          driverProfile: {
            isVerified: false,
            rejectionReason: {
              not: null,
            },
          },
        };
      } else if (upperStatus === 'SUSPENDED') {
        whereClause = {
          role: 'DRIVER',
          status: UserStatus.SUSPENDED,
        };
      }
    }

    const users = await prisma.user.findMany({
      where: whereClause,
      include: {
        driverProfile: {
          include: {
            documents: true,
            vehicles: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    return users.map(user => {
      const profile = user.driverProfile;
      return {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        status: user.status,
        createdAt: user.createdAt,
        driverProfile: profile ? {
          id: profile.id,
          status: profile.status,
          serviceType: profile.serviceType,
          vehicleType: profile.vehicleType,
          documentNumber: profile.documentNumber,
          licenseNumber: profile.licenseNumber,
          isVerified: profile.isVerified,
          rejectionReason: profile.rejectionReason,
          suspendedAt: profile.suspendedAt,
          adminObservations: profile.adminObservations,
          approvedAt: profile.approvedAt,
          approvedByAdminId: profile.approvedByAdminId,
          rejectedAt: profile.rejectedAt,
          rejectedByAdminId: profile.rejectedByAdminId,
          documents: profile.documents,
          vehicles: profile.vehicles,
        } : null,
      };
    });
  }

  static async getDriverDetail(driverId: string) {
    const user = await prisma.user.findFirst({
      where: {
        id: driverId,
        role: 'DRIVER',
      },
      include: {
        driverProfile: {
          include: {
            documents: true,
            vehicles: true,
          },
        },
      },
    });

    if (!user) {
      throw new Error('Conductor no encontrado');
    }

    return user;
  }

  static async approveDriver(driverId: string, adminId: string, plate?: string, color?: string) {
    if (!plate || !plate.trim()) {
      throw new Error('Se requiere ingresar la placa del vehículo.');
    }
    if (!color || !color.trim()) {
      throw new Error('Se requiere ingresar el color del vehículo.');
    }

    const user = await prisma.user.findFirst({
      where: { id: driverId, role: 'DRIVER' },
      include: { driverProfile: true },
    });

    if (!user || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    // Begin transaction to approve driver, their documents, and save vehicle details
    const result = await prisma.$transaction(async (tx) => {
      // 1. Update user status to ACTIVE
      const updatedUser = await tx.user.update({
        where: { id: driverId },
        data: { status: UserStatus.ACTIVE },
      });

      // 2. Update driver profile state & audit fields
      const updatedProfile = await tx.driverProfile.update({
        where: { id: user.driverProfile!.id },
        data: {
          isVerified: true,
          status: DriverStatus.OFFLINE,
          rejectionReason: null,
          approvedAt: new Date(),
          approvedByAdminId: adminId,
          rejectedAt: null,
          rejectedByAdminId: null,
        },
      });

      // 3. Approve all pending documents automatically
      await tx.driverDocument.updateMany({
        where: {
          driverProfileId: user.driverProfile!.id,
          status: DriverDocumentStatus.PENDING,
        },
        data: {
          status: DriverDocumentStatus.APPROVED,
          reviewedAt: new Date(),
          reviewedByUserId: adminId,
        },
      });

      // 4. Create or update the vehicle record
      const existingVehicle = await tx.vehicle.findFirst({
        where: { driverProfileId: user.driverProfile!.id }
      });

      if (existingVehicle) {
        await tx.vehicle.update({
          where: { id: existingVehicle.id },
          data: {
            plate: plate.trim().toUpperCase(),
            color: color.trim(),
            vehicleType: user.driverProfile!.vehicleType,
            isActive: true,
          }
        });
      } else {
        await tx.vehicle.create({
          data: {
            driverProfileId: user.driverProfile!.id,
            vehicleType: user.driverProfile!.vehicleType,
            plate: plate.trim().toUpperCase(),
            color: color.trim(),
            isActive: true,
          }
        });
      }

      return { updatedUser, updatedProfile };
    });

    return result;
  }

  static async rejectDriver(driverId: string, adminId: string, reason: string) {
    if (!reason || reason.trim() === '') {
      throw new Error('Debe proporcionar un motivo de rechazo');
    }

    const user = await prisma.user.findFirst({
      where: { id: driverId, role: 'DRIVER' },
      include: { driverProfile: true },
    });

    if (!user || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Keep status PENDING
      const updatedUser = await tx.user.update({
        where: { id: driverId },
        data: { status: UserStatus.PENDING },
      });

      // 2. Reject profile & write audit logs
      const updatedProfile = await tx.driverProfile.update({
        where: { id: user.driverProfile!.id },
        data: {
          isVerified: false,
          rejectionReason: reason,
          rejectedAt: new Date(),
          rejectedByAdminId: adminId,
          approvedAt: null,
          approvedByAdminId: null,
        },
      });

      // 3. Reject documents that were pending/not approved
      await tx.driverDocument.updateMany({
        where: {
          driverProfileId: user.driverProfile!.id,
          status: DriverDocumentStatus.PENDING,
        },
        data: {
          status: DriverDocumentStatus.REJECTED,
          rejectionReason: reason,
          reviewedAt: new Date(),
          reviewedByUserId: adminId,
        },
      });

      return { updatedUser, updatedProfile };
    });

    return result;
  }

  static async suspendDriver(driverId: string, adminId: string, observations: string) {
    const user = await prisma.user.findFirst({
      where: { id: driverId, role: 'DRIVER' },
      include: { driverProfile: true },
    });

    if (!user || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    const updatedUser = await prisma.user.update({
      where: { id: driverId },
      data: { status: UserStatus.SUSPENDED },
    });

    const updatedProfile = await prisma.driverProfile.update({
      where: { id: user.driverProfile.id },
      data: {
        status: DriverStatus.SUSPENDED,
        suspendedAt: new Date(),
        suspendedByAdminId: adminId,
        adminObservations: observations || 'Suspendido por administración.',
      },
    });

    return { updatedUser, updatedProfile };
  }

  static async reactivateDriver(driverId: string, adminId: string) {
    const user = await prisma.user.findFirst({
      where: { id: driverId, role: 'DRIVER' },
      include: { driverProfile: true },
    });

    if (!user || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    const updatedUser = await prisma.user.update({
      where: { id: driverId },
      data: { status: UserStatus.ACTIVE },
    });

    const updatedProfile = await prisma.driverProfile.update({
      where: { id: user.driverProfile.id },
      data: {
        status: DriverStatus.OFFLINE,
        isVerified: true,
        suspendedAt: null,
        suspendedByAdminId: null,
        adminObservations: `Reactivado por el administrador el ${new Date().toLocaleDateString()}`,
      },
    });

    return { updatedUser, updatedProfile };
  }

  static async getDashboardStats() {
    const pendingCount = await prisma.user.count({
      where: {
        role: 'DRIVER',
        status: UserStatus.PENDING,
        driverProfile: {
          isVerified: false,
          rejectionReason: null,
        },
      },
    });

    const activeCount = await prisma.user.count({
      where: {
        role: 'DRIVER',
        status: UserStatus.ACTIVE,
        driverProfile: {
          isVerified: true,
        },
      },
    });

    const rejectedCount = await prisma.user.count({
      where: {
        role: 'DRIVER',
        status: UserStatus.PENDING,
        driverProfile: {
          isVerified: false,
          rejectionReason: {
            not: null,
          },
        },
      },
    });

    const suspendedCount = await prisma.user.count({
      where: {
        role: 'DRIVER',
        status: UserStatus.SUSPENDED,
      },
    });

    const totalDrivers = await prisma.user.count({
      where: {
        role: 'DRIVER',
      },
    });

    const totalClients = await prisma.user.count({
      where: {
        role: 'CLIENT',
      },
    });

    const totalServices = await prisma.service.count();
    const completedServices = await prisma.service.count({
      where: {
        status: 'COMPLETED',
      },
    });

    return {
      drivers: {
        total: totalDrivers,
        pending: pendingCount,
        active: activeCount,
        rejected: rejectedCount,
        suspended: suspendedCount,
      },
      clients: {
        total: totalClients,
      },
      services: {
        total: totalServices,
        completed: completedServices,
      },
    };
  }
  static async getActiveDriversWithLocation() {
    const profiles = await prisma.driverProfile.findMany({
      where: {
        isVerified: true,
        status: { in: ['AVAILABLE', 'BUSY'] },
        currentLat: { not: null },
        currentLng: { not: null },
      },
      select: {
        id: true,
        userId: true,
        vehicleType: true,
        status: true,
        currentLat: true,
        currentLng: true,
        updatedAt: true,
        user: {
          select: { firstName: true, lastName: true },
        },
      },
    });

    return profiles.map(p => ({
      driverProfileId: p.id,
      userId: p.userId,
      firstName: p.user.firstName,
      lastName: p.user.lastName,
      vehicleType: p.vehicleType,
      status: p.status,
      currentLat: p.currentLat ? Number(p.currentLat) : null,
      currentLng: p.currentLng ? Number(p.currentLng) : null,
      updatedAt: p.updatedAt,
    }));
  }
}
