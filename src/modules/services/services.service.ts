import { prisma } from "../../database";
import {
  ServiceStatus,
  ServiceType,
  UserRole,
  VehicleType,
  LocationTrackingType,
} from "@prisma/client";
import { WalletService } from "../wallet/wallet.service";

export interface CreateServicePayload {
  serviceType: ServiceType;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  destinationAddress: string;
  destinationLat: number;
  destinationLng: number;
  referenceNotes?: string;
  estimatedPrice?: number;
}

export class ServicesService {
  private static getCompatibleVehicleTypes(
    serviceType: ServiceType,
  ): VehicleType[] {
    if (serviceType === ServiceType.DELIVERY) {
      return [VehicleType.BICYCLE, VehicleType.MOTORCYCLE, VehicleType.TRUCK];
    }

    return [VehicleType.CAR, VehicleType.TAXI, VehicleType.MOTORCYCLE];
  }

  private static async createRoutePoints(tx: any, service: any) {
    const routePoints: Array<{
      serviceId: string;
      userId: string | null;
      trackingType: LocationTrackingType;
      latitude: number;
      longitude: number;
      recordedAt: Date;
    }> = [];

    if (service.pickupLat != null && service.pickupLng != null) {
      routePoints.push({
        serviceId: service.id,
        userId: service.customerId,
        trackingType: LocationTrackingType.CUSTOMER_SERVICE,
        latitude: Number(service.pickupLat),
        longitude: Number(service.pickupLng),
        recordedAt: new Date(),
      });
    }

    if (service.destinationLat != null && service.destinationLng != null) {
      routePoints.push({
        serviceId: service.id,
        userId: service.driverId,
        trackingType: LocationTrackingType.DRIVER_SERVICE,
        latitude: Number(service.destinationLat),
        longitude: Number(service.destinationLng),
        recordedAt: new Date(),
      });
    }

    if (routePoints.length > 0) {
      await tx.serviceLocationHistory.createMany({
        data: routePoints,
      });
    }
  }

  static async createService(
    customerId: string,
    payload: CreateServicePayload,
  ) {
    const customer = await prisma.user.findUnique({
      where: { id: customerId },
    });

    if (!customer || customer.role !== UserRole.CLIENT) {
      throw new Error("Solo los clientes pueden crear solicitudes de servicio");
    }

    const activeService = await this.getActiveServiceForUser(
      customerId,
      UserRole.CLIENT,
    );
    if (activeService) {
      throw new Error("Ya tienes un servicio activo en curso");
    }

    const price = payload.estimatedPrice || 10000;

    return await prisma.$transaction(async (tx) => {
      // Create the service
      const service = await tx.service.create({
        data: {
          customerId,
          serviceType: payload.serviceType,
          status: ServiceStatus.PENDING,
          pickupAddress: payload.pickupAddress,
          pickupLat: payload.pickupLat,
          pickupLng: payload.pickupLng,
          destinationAddress: payload.destinationAddress,
          destinationLat: payload.destinationLat,
          destinationLng: payload.destinationLng,
          referenceNotes: payload.referenceNotes || "",
          estimatedPrice: price,
          finalPrice: price,
        },
      });

      // Log status history
      await tx.serviceStatusHistory.create({
        data: {
          serviceId: service.id,
          previousStatus: null,
          newStatus: ServiceStatus.PENDING,
          changedByUserId: customerId,
          notes: "Servicio creado por el cliente",
        },
      });

      return service;
    });
  }

  static async getAvailableServices(driverId?: string) {
    // Only return services that are PENDING and have no driver assigned
    const services = await prisma.service.findMany({
      where: {
        status: ServiceStatus.PENDING,
        driverId: null,
      },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    if (!driverId) {
      return services;
    }

    const driver = await prisma.user.findUnique({
      where: { id: driverId },
      include: {
        driverProfile: {
          include: {
            wallet: true,
          },
        },
      },
    });

    if (!driver || !driver.driverProfile) {
      return services;
    }

    // Si la wallet no existe, la inicializamos
    let balance = 0;
    if (driver.driverProfile.wallet) {
      balance = Number(driver.driverProfile.wallet.balance ?? 0);
    } else {
      const wallet = await WalletService.getOrCreateWallet(
        driver.driverProfile.id,
      );
      balance = Number(wallet.balance ?? 0);
    }

    // Filtrar viajes donde la comisión estimada (10% de estimatedPrice) sea menor o igual al saldo
    return services.filter((service) => {
      const estimatedPrice = Number(service.estimatedPrice ?? 0);
      const commission = estimatedPrice * 0.1;
      return balance >= commission;
    });
  }

  static async getServiceById(serviceId: string) {
    const service = await prisma.service.findUnique({
      where: { id: serviceId },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            profilePhotoUrl: true,
          },
        },
        driver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            profilePhotoUrl: true,
            driverProfile: {
              include: {
                vehicles: true,
              },
            },
          },
        },
        statusHistory: {
          orderBy: {
            createdAt: "desc",
          },
        },
      },
    });

    if (!service) {
      throw new Error("Servicio no encontrado");
    }

    return service;
  }

  /**
   * Get tracking-focused view of a service.
   * Returns driver info, current location, origin, destination, and average rating.
   * Prepared to be replaced by WebSocket push in future iterations.
   */
  static async getServiceTracking(
    serviceId: string,
    requesterId: string,
    requesterRole: UserRole,
  ) {
    const service = await prisma.service.findUnique({
      where: { id: serviceId },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            profilePhotoUrl: true,
          },
        },
        driver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            profilePhotoUrl: true,
            driverProfile: {
              select: {
                currentLat: true,
                currentLng: true,
                updatedAt: true,
                vehicleType: true,
                vehicles: {
                  where: { isActive: true },
                  take: 1,
                  select: {
                    brand: true,
                    model: true,
                    plate: true,
                    color: true,
                    vehicleType: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!service) {
      throw new Error("Servicio no encontrado");
    }

    // Authorization: only admin, the customer, or the assigned driver can see tracking
    if (
      requesterRole !== UserRole.ADMIN &&
      service.customerId !== requesterId &&
      service.driverId !== requesterId
    ) {
      throw new Error(
        "No tienes permisos para ver el seguimiento de este servicio",
      );
    }

    // Calculate average rating for the driver if assigned
    let driverAverageRating: number | null = null;
    if (service.driverId) {
      const ratingAgg = await prisma.serviceRating.aggregate({
        where: { toUserId: service.driverId },
        _avg: { rating: true },
        _count: { rating: true },
      });
      if (ratingAgg._count.rating > 0) {
        driverAverageRating = Number((ratingAgg._avg.rating ?? 0).toFixed(1));
      }
    }

    return {
      id: service.id,
      status: service.status,
      serviceType: service.serviceType,
      pickupAddress: service.pickupAddress,
      pickupLat: service.pickupLat,
      pickupLng: service.pickupLng,
      destinationAddress: service.destinationAddress,
      destinationLat: service.destinationLat,
      destinationLng: service.destinationLng,
      estimatedPrice: service.estimatedPrice,
      acceptedAt: service.acceptedAt,
      startedAt: service.startedAt,
      completedAt: service.completedAt,
      customer: service.customer,
      driver: service.driver
        ? {
            ...service.driver,
            averageRating: driverAverageRating,
          }
        : null,
      // Convenience fields for quick map rendering
      driverLocation: service.driver?.driverProfile
        ? {
            latitude: service.driver.driverProfile.currentLat,
            longitude: service.driver.driverProfile.currentLng,
            updatedAt: service.driver.driverProfile.updatedAt,
          }
        : null,
    };
  }

  static async getActiveServiceForUser(userId: string, role: UserRole) {
    const whereClause: any = {};
    if (role === UserRole.CLIENT) whereClause.customerId = userId;
    else if (role === UserRole.DRIVER) whereClause.driverId = userId;

    // Active means PENDING (for client looking for match), ACCEPTED, or IN_PROGRESS
    whereClause.status = {
      in: [
        ServiceStatus.PENDING,
        ServiceStatus.ACCEPTED,
        ServiceStatus.IN_PROGRESS,
      ],
    };

    return await prisma.service.findFirst({
      where: whereClause,
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            profilePhotoUrl: true,
          },
        },
        driver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
            profilePhotoUrl: true,
            driverProfile: {
              include: {
                vehicles: true,
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
  }

  static async acceptService(serviceId: string, driverId: string) {
    const driver = await prisma.user.findUnique({
      where: { id: driverId },
      include: { driverProfile: true },
    });

    if (!driver || driver.role !== UserRole.DRIVER) {
      throw new Error("El usuario no es un conductor");
    }

    if (
      driver.status !== "ACTIVE" ||
      !driver.driverProfile ||
      !driver.driverProfile.isVerified
    ) {
      throw new Error(
        "El conductor no está verificado ni aprobado por la administración",
      );
    }

    const activeAssignedService = await prisma.service.findFirst({
      where: {
        driverId,
        status: {
          in: [ServiceStatus.ACCEPTED, ServiceStatus.IN_PROGRESS],
        },
      },
      select: { id: true },
    });

    if (activeAssignedService) {
      throw new Error("Ya tienes un servicio activo asignado");
    }

    return await prisma.$transaction(async (tx) => {
      const service = await tx.service.findUnique({
        where: { id: serviceId },
      });

      if (!service) {
        throw new Error("Servicio no encontrado");
      }

      if (service.status !== ServiceStatus.PENDING || service.driverId) {
        throw new Error("Este servicio ya ha sido tomado por otro conductor");
      }

      // Validar saldo para cubrir la comisión estimada (10% del precio estimado)
      const wallet = await WalletService.getOrCreateWallet(
        driver.driverProfile!.id,
        tx,
      );
      const balance = Number(wallet.balance ?? 0);
      const estimatedPrice = Number(service.estimatedPrice ?? 0);
      const estimatedCommission = estimatedPrice * 0.1;

      if (balance < estimatedCommission) {
        throw new Error(
          `Saldo insuficiente en tu billetera. Para aceptar este viaje necesitas al menos $${estimatedCommission.toLocaleString()} de saldo para la comisión. Tu saldo actual es $${balance.toLocaleString()}.`,
        );
      }

      const compatibleVehicleTypes = this.getCompatibleVehicleTypes(
        service.serviceType as ServiceType,
      );
      const driverVehicleType = driver.driverProfile?.vehicleType;

      if (
        driverVehicleType &&
        !compatibleVehicleTypes.includes(driverVehicleType as VehicleType)
      ) {
        throw new Error(
          "El tipo de vehículo del conductor no es compatible con este tipo de servicio",
        );
      }

      const updatedService = await tx.service.update({
        where: { id: serviceId },
        data: {
          driverId,
          status: ServiceStatus.ACCEPTED,
          acceptedAt: new Date(),
        },
      });

      // Log status history
      await tx.serviceStatusHistory.create({
        data: {
          serviceId,
          previousStatus: ServiceStatus.PENDING,
          newStatus: ServiceStatus.ACCEPTED,
          changedByUserId: driverId,
          notes: "Servicio aceptado por el conductor",
        },
      });

      return updatedService;
    });
  }

  static async updateServiceStatus(
    serviceId: string,
    userId: string,
    newStatus: ServiceStatus,
    customFinalPrice?: number,
  ) {
    return await prisma.$transaction(async (tx) => {
      const service = await tx.service.findUnique({
        where: { id: serviceId },
      });

      if (!service) {
        throw new Error("Servicio no encontrado");
      }

      const updateData: any = { status: newStatus };
      if (newStatus === ServiceStatus.IN_PROGRESS) {
        updateData.startedAt = new Date();
      } else if (newStatus === ServiceStatus.COMPLETED) {
        updateData.completedAt = new Date();
        const priceToSet =
          customFinalPrice !== undefined &&
          !isNaN(customFinalPrice) &&
          customFinalPrice > 0
            ? customFinalPrice
            : (service.finalPrice ?? service.estimatedPrice ?? 0);
        updateData.finalPrice = priceToSet;
      } else if (newStatus === ServiceStatus.CANCELLED) {
        updateData.cancelledAt = new Date();
      }

      const updatedService = await tx.service.update({
        where: { id: serviceId },
        data: updateData,
      });

      await tx.serviceStatusHistory.create({
        data: {
          serviceId,
          previousStatus: service.status,
          newStatus,
          changedByUserId: userId,
          notes: `Estado cambiado a ${newStatus}`,
        },
      });

      if (newStatus === ServiceStatus.COMPLETED) {
        // Descontar la comisión de la billetera del conductor (10%)
        const price = Number(
          updatedService.finalPrice ?? updatedService.estimatedPrice ?? 0,
        );
        if (price > 0 && updatedService.driverId) {
          const driver = await tx.user.findUnique({
            where: { id: updatedService.driverId },
            include: { driverProfile: true },
          });

          if (driver && driver.driverProfile) {
            const driverProfileId = driver.driverProfile.id;
            const wallet = await WalletService.getOrCreateWallet(
              driverProfileId,
              tx,
            );
            const commissionAmount = price * 0.1;

            const description = `Comisión 10% por viaje finalizado (Servicio #${updatedService.id.substring(0, 8)})`;
            await WalletService.recordTransaction(
              wallet.id,
              "COMMISSION_DISCOUNT",
              commissionAmount,
              description,
              userId,
              updatedService.id,
              tx,
            );

            // Registrar en service_commissions para reporte
            await tx.serviceCommission.create({
              data: {
                serviceId: updatedService.id,
                driverProfileId,
                commissionAmount: commissionAmount,
                isDiscounted: true,
                discountedAt: new Date(),
              },
            });
          }
        }

        const existingRoutePoints = await tx.serviceLocationHistory.count({
          where: { serviceId },
        });

        if (existingRoutePoints === 0) {
          await this.createRoutePoints(tx, {
            id: service.id,
            customerId: service.customerId,
            driverId: service.driverId,
            pickupLat: service.pickupLat,
            pickupLng: service.pickupLng,
            destinationLat: service.destinationLat,
            destinationLng: service.destinationLng,
          });
        }
      }

      return updatedService;
    });
  }

  static async listAllServices(filters: {
    status?: ServiceStatus;
    serviceType?: ServiceType;
    customerId?: string;
    driverId?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const whereClause: any = {};

    if (filters.status) {
      whereClause.status = filters.status;
    }
    if (filters.serviceType) {
      whereClause.serviceType = filters.serviceType;
    }
    if (filters.customerId) {
      whereClause.customerId = filters.customerId;
    }
    if (filters.driverId) {
      whereClause.driverId = filters.driverId;
    }

    if (filters.startDate || filters.endDate) {
      const dateField =
        filters.status === ServiceStatus.COMPLETED
          ? "completedAt"
          : filters.status === ServiceStatus.CANCELLED
            ? "cancelledAt"
            : "createdAt";

      whereClause[dateField] = {};
      if (filters.startDate) {
        whereClause[dateField].gte = new Date(filters.startDate);
      }
      if (filters.endDate) {
        whereClause[dateField].lte = new Date(filters.endDate);
      }
    }

    return await prisma.service.findMany({
      where: whereClause,
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
          },
        },
        driver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            driverProfile: {
              select: {
                vehicles: {
                  where: { isActive: true },
                  take: 1,
                },
              },
            },
          },
        },
        commissions: {
          select: {
            commissionAmount: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
  }

  static async rateService(
    serviceId: string,
    fromUserId: string,
    rating: number,
    comment?: string,
  ) {
    if (!rating || rating < 1 || rating > 5) {
      throw new Error("La calificación debe ser entre 1 y 5");
    }

    const service = await prisma.service.findUnique({
      where: { id: serviceId },
    });

    if (!service) {
      throw new Error("Servicio no encontrado");
    }

    if (service.status !== ServiceStatus.COMPLETED) {
      throw new Error("Solo se pueden calificar servicios completados");
    }

    let toUserId: string | null = null;
    if (fromUserId === service.customerId) {
      toUserId = service.driverId;
    } else if (fromUserId === service.driverId) {
      toUserId = service.customerId;
    } else {
      throw new Error("No tienes permisos para calificar este servicio");
    }

    if (!toUserId) {
      throw new Error("No se pudo determinar el usuario a calificar");
    }

    // Check if rating already exists from this user for this service
    const existingRating = await prisma.serviceRating.findFirst({
      where: {
        serviceId,
        fromUserId,
      },
    });

    if (existingRating) {
      return await prisma.serviceRating.update({
        where: { id: existingRating.id },
        data: {
          rating: Math.round(rating),
          comment: comment || null,
        },
      });
    }

    return await prisma.serviceRating.create({
      data: {
        serviceId,
        fromUserId,
        toUserId,
        rating: Math.round(rating),
        comment: comment || null,
      },
    });
  }

  static async getServiceRatings(serviceId: string) {
    return await prisma.serviceRating.findMany({
      where: { serviceId },
      include: {
        fromUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            profilePhotoUrl: true,
          },
        },
        toUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            profilePhotoUrl: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
  }
}
