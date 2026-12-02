import { Router, Response } from "express";
import {
  authenticate,
  requireRole,
  requireApprovedDriver,
  AuthenticatedRequest,
} from "../auth/auth.middleware";
import { UserRole, ServiceStatus, ServiceType } from "@prisma/client";
import { ServicesService } from "./services.service";

const router = Router();

// 1. Create a service (Only CLIENTs can request services)
router.post(
  "/",
  authenticate,
  requireRole([UserRole.CLIENT]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const customerId = req.user!.id;
      const {
        serviceType,
        pickupAddress,
        pickupLat,
        pickupLng,
        destinationAddress,
        destinationLat,
        destinationLng,
        referenceNotes,
        estimatedPrice,
      } = req.body;

      // Validate inputs
      if (!serviceType || !pickupAddress || !destinationAddress) {
        res
          .status(400)
          .json({
            message: "Tipo de servicio, origen y destino son requeridos",
          });
        return;
      }

      if (
        pickupLat === undefined ||
        pickupLng === undefined ||
        destinationLat === undefined ||
        destinationLng === undefined
      ) {
        res
          .status(400)
          .json({ message: "Coordenadas de origen y destino son requeridas" });
        return;
      }

      // Check valid service type
      const sType = serviceType.toUpperCase();
      if (sType !== ServiceType.TRANSPORT && sType !== ServiceType.DELIVERY) {
        res
          .status(400)
          .json({
            message:
              "Tipo de servicio no válido (debe ser TRANSPORT o DELIVERY)",
          });
        return;
      }

      const service = await ServicesService.createService(customerId, {
        serviceType: sType as ServiceType,
        pickupAddress,
        pickupLat: Number(pickupLat),
        pickupLng: Number(pickupLng),
        destinationAddress,
        destinationLat: Number(destinationLat),
        destinationLng: Number(destinationLng),
        referenceNotes,
        estimatedPrice: estimatedPrice ? Number(estimatedPrice) : undefined,
      });

      res.status(201).json(service);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 2. Get active service (returns the currently active service for the user, if any)
router.get(
  "/active",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const role = req.user!.role;
      const activeService = await ServicesService.getActiveServiceForUser(
        userId,
        role,
      );
      if (!activeService) {
        res.status(200).json(null);
        return;
      }
      res.json(activeService);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 3. Get list of services (Filterable for Admins, lists personal services for clients/drivers)
router.get(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const role = req.user!.role;
      const userId = req.user!.id;

      if (role === UserRole.ADMIN) {
        // Admin sees all filtered services
        const {
          status,
          serviceType,
          customerId,
          driverId,
          startDate,
          endDate,
        } = req.query;
        const filters: any = {
          status: status
            ? (String(status).toUpperCase() as ServiceStatus)
            : undefined,
          serviceType: serviceType
            ? (String(serviceType).toUpperCase() as ServiceType)
            : undefined,
          customerId: customerId ? String(customerId) : undefined,
          driverId: driverId ? String(driverId) : undefined,
          startDate: startDate ? String(startDate) : undefined,
          endDate: endDate ? String(endDate) : undefined,
        };

        const services = await ServicesService.listAllServices(filters);
        res.json(services);
      } else {
        // Client/Driver sees their own history
        const filters: any = {};
        if (role === UserRole.CLIENT) {
          filters.customerId = userId;
        } else if (role === UserRole.DRIVER) {
          filters.driverId = userId;
        }

        const services = await ServicesService.listAllServices(filters);
        res.json(services);
      }
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 4. Get available services for drivers (Only PENDING and APPROVED/ACTIVE drivers)
router.get(
  "/available",
  authenticate,
  requireRole([UserRole.DRIVER]),
  requireApprovedDriver,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const driverId = req.user!.id;
      const services = await ServicesService.getAvailableServices(driverId);
      res.json(services);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 5. Get a specific service by ID
router.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const service = await ServicesService.getServiceById(serviceId);

      // Authorization check: only admin, or the customer/driver associated with the service can view it
      const userId = req.user!.id;
      const role = req.user!.role;
      if (
        role !== UserRole.ADMIN &&
        service.customerId !== userId &&
        service.driverId !== userId
      ) {
        res
          .status(403)
          .json({ message: "No tienes permisos para ver este servicio" });
        return;
      }

      res.json(service);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 6. Driver accepts a service (Only APPROVED drivers, role DRIVER)
router.patch(
  "/:id/accept",
  authenticate,
  requireRole([UserRole.DRIVER]),
  requireApprovedDriver,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const driverId = req.user!.id;

      const service = await ServicesService.acceptService(serviceId, driverId);
      res.json({ message: "Servicio aceptado correctamente", service });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 7. Update service status (Client can cancel, driver/admin can advance status)
router.patch(
  "/:id/status",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const userId = req.user!.id;
      const role = req.user!.role;
      const { status } = req.body;

      if (!status) {
        res.status(400).json({ message: "El estado es requerido" });
        return;
      }

      const newStatus = status.toUpperCase() as ServiceStatus;
      const service = await ServicesService.getServiceById(serviceId);

      // Validate permission to change status
      if (role === UserRole.CLIENT) {
        // Client can only cancel their own service
        if (service.customerId !== userId) {
          res
            .status(403)
            .json({
              message: "No tienes permisos para modificar este servicio",
            });
          return;
        }
        if (newStatus !== ServiceStatus.CANCELLED) {
          res
            .status(400)
            .json({ message: "Los clientes solo pueden cancelar el servicio" });
          return;
        }
        if (
          service.status !== ServiceStatus.PENDING &&
          service.status !== ServiceStatus.ACCEPTED
        ) {
          res
            .status(400)
            .json({
              message: "No se puede cancelar un servicio en curso o finalizado",
            });
          return;
        }
      } else if (role === UserRole.DRIVER) {
        // Driver can only update status of a service assigned to them
        if (service.driverId !== userId) {
          res
            .status(403)
            .json({
              message: "No tienes permisos para modificar este servicio",
            });
          return;
        }
        // Driver updates: ACCEPTED -> IN_PROGRESS -> COMPLETED, or CANCELLED
        const allowedDriverStatuses: ServiceStatus[] = [
          ServiceStatus.IN_PROGRESS,
          ServiceStatus.COMPLETED,
          ServiceStatus.CANCELLED,
        ];
        if (!allowedDriverStatuses.includes(newStatus)) {
          res
            .status(400)
            .json({
              message: `Estado de transición no permitido para conductores: ${newStatus}`,
            });
          return;
        }
      } else if (role !== UserRole.ADMIN) {
        res
          .status(403)
          .json({ message: "Rol no autorizado para cambiar el estado" });
        return;
      }

      const updatedService = await ServicesService.updateServiceStatus(
        serviceId,
        userId,
        newStatus,
      );
      res.json({
        message: "Estado actualizado correctamente",
        service: updatedService,
      });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 8. Semantic tracking endpoint — returns driver location, service status, route info and avg rating
router.get(
  "/:id/tracking",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const userId = req.user!.id;
      const role = req.user!.role;
      const tracking = await ServicesService.getServiceTracking(
        serviceId,
        userId,
        role,
      );
      res.json(tracking);
    } catch (error: any) {
      const status = error.message.includes("permisos") ? 403 : 400;
      res.status(status).json({ message: error.message });
    }
  },
);

// 9. Semantic alias: Driver starts the trip (ACCEPTED → IN_PROGRESS)
router.patch(
  "/:id/start",
  authenticate,
  requireRole([UserRole.DRIVER]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const driverId = req.user!.id;

      // Verify driver is assigned to this service
      const service = await ServicesService.getServiceById(serviceId);
      if (service.driverId !== driverId) {
        res
          .status(403)
          .json({
            message: "Solo el conductor asignado puede iniciar el servicio",
          });
        return;
      }
      if (service.status !== ServiceStatus.ACCEPTED) {
        res
          .status(400)
          .json({
            message: `No se puede iniciar un servicio en estado ${service.status}`,
          });
        return;
      }

      const updated = await ServicesService.updateServiceStatus(
        serviceId,
        driverId,
        ServiceStatus.IN_PROGRESS,
      );
      res.json({
        message: "Servicio iniciado correctamente",
        service: updated,
      });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 10. Semantic alias: Driver completes the trip (IN_PROGRESS → COMPLETED)
router.patch(
  "/:id/complete",
  authenticate,
  requireRole([UserRole.DRIVER]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const driverId = req.user!.id;
      const { finalPrice } = req.body;

      // Verify driver is assigned to this service
      const service = await ServicesService.getServiceById(serviceId);
      if (service.driverId !== driverId) {
        res
          .status(403)
          .json({
            message: "Solo el conductor asignado puede finalizar el servicio",
          });
        return;
      }
      if (service.status !== ServiceStatus.IN_PROGRESS) {
        res
          .status(400)
          .json({
            message: `No se puede completar un servicio en estado ${service.status}`,
          });
        return;
      }

      const priceNum =
        finalPrice !== undefined ? Number(finalPrice) : undefined;
      const updated = await ServicesService.updateServiceStatus(
        serviceId,
        driverId,
        ServiceStatus.COMPLETED,
        priceNum,
      );
      res.json({
        message: "Servicio completado correctamente",
        service: updated,
      });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 11. Rate a completed service (Client rates driver or Driver rates client)
router.post(
  "/:id/rate",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const fromUserId = req.user!.id;
      const { rating, comment } = req.body;

      if (!rating) {
        res
          .status(400)
          .json({ message: "La calificación (rating 1-5) es requerida" });
        return;
      }

      const result = await ServicesService.rateService(
        serviceId,
        fromUserId,
        Number(rating),
        comment,
      );
      res
        .status(201)
        .json({
          message: "Calificación registrada correctamente",
          rating: result,
        });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// 12. Get ratings for a service
router.get(
  "/:id/ratings",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const ratings = await ServicesService.getServiceRatings(serviceId);
      res.json(ratings);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

export default router;
