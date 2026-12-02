import { prisma } from '../../database';
import { UserStatus, DriverStatus } from '@prisma/client';

export class DriversService {
  static async getDriverStatus(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        driverProfile: {
          include: {
            documents: true,
          },
        },
      },
    });

    if (!user) {
      throw new Error('Conductor no encontrado');
    }

    if (user.role !== 'DRIVER') {
      throw new Error('El usuario no es un conductor');
    }

    const profile = user.driverProfile;
    if (!profile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    return {
      userId: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      userStatus: user.status, // PENDING, ACTIVE, SUSPENDED, BLOCKED
      driverStatus: profile.status, // OFFLINE, AVAILABLE, BUSY, SUSPENDED
      isVerified: profile.isVerified,
      rejectionReason: profile.rejectionReason,
      suspendedAt: profile.suspendedAt,
      adminObservations: profile.adminObservations,
      documents: profile.documents.map(doc => ({
        id: doc.id,
        type: doc.type,
        fileUrl: doc.fileUrl,
        status: doc.status, // PENDING, APPROVED, REJECTED
        rejectionReason: doc.rejectionReason,
      })),
    };
  }

  static async getDriverProfile(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        driverProfile: {
          include: {
            vehicles: true,
            wallet: true,
          },
        },
      },
    });

    if (!user || user.role !== 'DRIVER' || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    return {
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phone: user.phone,
        profilePhotoUrl: user.profilePhotoUrl,
        status: user.status,
      },
      profile: user.driverProfile,
    };
  }

  static async uploadOrUpdateDocument(userId: string, type: any, fileUrl: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { driverProfile: true },
    });

    if (!user || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    const driverProfileId = user.driverProfile.id;

    // Check if document of this type already exists
    const existingDoc = await prisma.driverDocument.findFirst({
      where: {
        driverProfileId,
        type,
      },
    });

    // Clear the rejectionReason on the driver profile since they are updating documents
    await prisma.driverProfile.update({
      where: { id: driverProfileId },
      data: { rejectionReason: null },
    });

    if (existingDoc) {
      return await prisma.driverDocument.update({
        where: { id: existingDoc.id },
        data: {
          fileUrl,
          status: 'PENDING',
          rejectionReason: null,
          reviewedAt: null,
          reviewedByUserId: null,
        },
      });
    } else {
      return await prisma.driverDocument.create({
        data: {
          driverProfileId,
          type,
          fileUrl,
          status: 'PENDING',
        },
      });
    }
  }

  /**
   * Get the current location of a specific driver.
   * Authorization: ADMIN always allowed. CLIENT only if they have an active service with that driver.
   * Prepared to be replaced by WebSocket push in future iterations.
   */
  static async getDriverLocation(driverUserId: string, requesterId: string, requesterRole: string) {
    // Build the driver profile query
    const driverProfile = await prisma.driverProfile.findUnique({
      where: { userId: driverUserId },
      select: {
        currentLat: true,
        currentLng: true,
        updatedAt: true,
        status: true,
        user: {
          select: { id: true, firstName: true, lastName: true, role: true },
        },
      },
    });

    if (!driverProfile || driverProfile.user.role !== 'DRIVER') {
      throw new Error('Conductor no encontrado');
    }

    // ADMIN: always has access
    if (requesterRole === 'ADMIN') {
      return {
        driverUserId,
        latitude: driverProfile.currentLat,
        longitude: driverProfile.currentLng,
        updatedAt: driverProfile.updatedAt,
      };
    }

    // CLIENT: only if they have an active service with this driver assigned
    if (requesterRole === 'CLIENT') {
      const activeService = await prisma.service.findFirst({
        where: {
          customerId: requesterId,
          driverId: driverUserId,
          status: { in: ['ACCEPTED', 'IN_PROGRESS'] },
        },
      });

      if (!activeService) {
        throw new Error('No tienes un servicio activo con este conductor');
      }

      return {
        driverUserId,
        latitude: driverProfile.currentLat,
        longitude: driverProfile.currentLng,
        updatedAt: driverProfile.updatedAt,
      };
    }

    // DRIVER: only their own location
    if (requesterRole === 'DRIVER' && requesterId === driverUserId) {
      return {
        driverUserId,
        latitude: driverProfile.currentLat,
        longitude: driverProfile.currentLng,
        updatedAt: driverProfile.updatedAt,
      };
    }

    throw new Error('No tienes permisos para ver la ubicación de este conductor');
  }

  static async updateDriverStatus(userId: string, status: DriverStatus) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { driverProfile: true }
    });

    if (!user || !user.driverProfile) {
      throw new Error('Perfil de conductor no encontrado');
    }

    const updatedProfile = await prisma.driverProfile.update({
      where: { id: user.driverProfile.id },
      data: { status }
    });

    return {
      userId,
      driverStatus: updatedProfile.status
    };
  }

  static async getDriverStats(userId: string) {
    // 1. Count completed trips
    const completedTrips = await prisma.service.count({
      where: {
        driverId: userId,
        status: 'COMPLETED'
      }
    });

    // 2. Calculate average rating
    const ratingAgg = await prisma.serviceRating.aggregate({
      where: {
        toUserId: userId
      },
      _avg: {
        rating: true
      }
    });

    const averageRating = ratingAgg._avg.rating ? Number(ratingAgg._avg.rating.toFixed(1)) : 5.0;

    // 3. Calculate today's earnings (commission-discounted)
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const completedToday = await prisma.service.findMany({
      where: {
        driverId: userId,
        status: 'COMPLETED',
        completedAt: {
          gte: startOfToday
        }
      },
      select: {
        finalPrice: true,
        estimatedPrice: true,
        commissions: {
          select: {
            commissionAmount: true
          }
        }
      }
    });

    const todayEarnings = completedToday.reduce((sum, service) => {
      const price = Number(service.finalPrice ?? service.estimatedPrice ?? 0);
      const commission = service.commissions.reduce((cSum, comm) => cSum + Number(comm.commissionAmount ?? 0), 0);
      return sum + (price - commission);
    }, 0);

    return {
      completedTrips,
      averageRating,
      todayEarnings
    };
  }
}
