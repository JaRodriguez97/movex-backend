import { Router, Response } from "express";
import { authenticate, AuthenticatedRequest } from "../auth/auth.middleware";
import { UserRole, ServiceStatus } from "@prisma/client";
import { ServicesService } from "../services/services.service";

const router = Router();

// GET /history - List completed/cancelled services for the user
router.get(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const role = req.user!.role;
      const userId = req.user!.id;
      const { status, serviceType, startDate, endDate } = req.query;

      const filters: any = {
        serviceType: serviceType
          ? (String(serviceType).toUpperCase() as any)
          : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
      };

      // If admin, they can filter by customerId or driverId
      if (role === UserRole.ADMIN) {
        const { customerId, driverId } = req.query;
        if (customerId) filters.customerId = String(customerId);
        if (driverId) filters.driverId = String(driverId);

        // Admin sees all states by default, or specific state if requested
        if (status) {
          filters.status = String(status).toUpperCase() as ServiceStatus;
        }
      } else {
        // Clients and drivers see only COMPLETED or CANCELLED in their history
        if (status) {
          const reqStatus = String(status).toUpperCase() as ServiceStatus;
          if (
            reqStatus === ServiceStatus.COMPLETED ||
            reqStatus === ServiceStatus.CANCELLED
          ) {
            filters.status = reqStatus;
          } else {
            res.status(400).json({
              message:
                "Solo se permite consultar estados COMPLETED o CANCELLED en el historial",
            });
            return;
          }
        } else
          // Default to showing only final states
          filters.status = {
            in: [ServiceStatus.COMPLETED, ServiceStatus.CANCELLED],
          } as any;

        if (role === UserRole.CLIENT) filters.customerId = userId;
        else if (role === UserRole.DRIVER) filters.driverId = userId;
      }

      const services = await ServicesService.listAllServices(filters);
      res.json(services);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// GET /history/:id - Get details of a history item
router.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = String(req.params.id);
      const service = await ServicesService.getServiceById(serviceId);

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

export default router;
