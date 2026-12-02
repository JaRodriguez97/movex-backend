import { prisma } from "../../database";
import { ServiceStatus, UserRole } from "@prisma/client";

export class RoutesService {
  static async getRoutes(userId: string, role: UserRole) {
    const whereClause: any = {
      status: ServiceStatus.COMPLETED,
    };

    // If client or driver, restrict to their own completed services
    if (role === UserRole.CLIENT) whereClause.customerId = userId;
    else if (role === UserRole.DRIVER) whereClause.driverId = userId;

    const services = await prisma.service.findMany({
      where: whereClause,
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
        driver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
      },
      orderBy: {
        completedAt: "desc",
      },
    });

    return services.map((s) => ({
      id: s.id,
      pickupAddress: s.pickupAddress,
      pickupLat: s.pickupLat ? Number(s.pickupLat) : null,
      pickupLng: s.pickupLng ? Number(s.pickupLng) : null,
      destinationAddress: s.destinationAddress,
      destinationLat: s.destinationLat ? Number(s.destinationLat) : null,
      destinationLng: s.destinationLng ? Number(s.destinationLng) : null,
      driver: s.driver,
      customer: s.customer,
      startedAt: s.startedAt,
      completedAt: s.completedAt,
      estimatedPrice: s.estimatedPrice ? Number(s.estimatedPrice) : 0,
      finalPrice: s.finalPrice ? Number(s.finalPrice) : 0,
      createdAt: s.createdAt,
    }));
  }

  static async getRouteById(serviceId: string, userId: string, role: UserRole) {
    const service = await prisma.service.findUnique({
      where: { id: serviceId },
      include: {
        customer: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
        driver: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            phone: true,
          },
        },
        locationHistory: {
          orderBy: {
            recordedAt: "asc",
          },
        },
      },
    });

    if (!service) throw new Error("Servicio no encontrado");

    // Check authorization: only admin, or the customer/driver of the service can see the route
    if (
      role !== UserRole.ADMIN &&
      service.customerId !== userId &&
      service.driverId !== userId
    )
      throw new Error("No tienes permisos para ver esta ruta");

    return {
      id: service.id,
      pickupAddress: service.pickupAddress,
      pickupLat: service.pickupLat ? Number(service.pickupLat) : null,
      pickupLng: service.pickupLng ? Number(service.pickupLng) : null,
      destinationAddress: service.destinationAddress,
      destinationLat: service.destinationLat
        ? Number(service.destinationLat)
        : null,
      destinationLng: service.destinationLng
        ? Number(service.destinationLng)
        : null,
      driver: service.driver,
      customer: service.customer,
      startedAt: service.startedAt,
      completedAt: service.completedAt,
      createdAt: service.createdAt,
      coordinates:
        service.locationHistory.length > 0
          ? service.locationHistory.map((loc) => ({
              latitude: loc.latitude ? Number(loc.latitude) : null,
              longitude: loc.longitude ? Number(loc.longitude) : null,
              recordedAt: loc.recordedAt,
            }))
          : [
              {
                latitude: service.pickupLat ? Number(service.pickupLat) : null,
                longitude: service.pickupLng ? Number(service.pickupLng) : null,
                recordedAt:
                  service.startedAt || service.completedAt || service.createdAt,
              },
              {
                latitude: service.destinationLat
                  ? Number(service.destinationLat)
                  : null,
                longitude: service.destinationLng
                  ? Number(service.destinationLng)
                  : null,
                recordedAt:
                  service.completedAt || service.updatedAt || service.createdAt,
              },
            ],
    };
  }
}
