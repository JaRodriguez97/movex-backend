import { Router, Response } from "express";
import {
  authenticate,
  requireRole,
  AuthenticatedRequest,
} from "../auth/auth.middleware";
import { UserRole } from "@prisma/client";
import { CatalogsService } from "./catalogs.service";

const router = Router();

// ==========================================
// VEHICLE TYPES ENDPOINTS
// ==========================================

// GET /vehicle-types - List vehicle types
router.get(
  "/vehicle-types",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const role = req.user!.role;
      // Clients and drivers only see active vehicle types
      const onlyActive = role !== UserRole.ADMIN;
      const types = await CatalogsService.getVehicleTypes(onlyActive);
      res.json(types);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// POST /vehicle-types - Create vehicle type (Admin only)
router.post(
  "/vehicle-types",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const newItem = await CatalogsService.createVehicleType(req.body);
      res.status(201).json(newItem);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// PUT /vehicle-types/:id - Update vehicle type (Admin only)
router.put(
  "/vehicle-types/:id",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const updated = await CatalogsService.updateVehicleType(
        req.params.id as string,
        req.body,
      );
      res.json(updated);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// DELETE /vehicle-types/:id - Soft delete vehicle type (Admin only)
router.delete(
  "/vehicle-types/:id",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const deleted = await CatalogsService.deleteVehicleType(
        req.params.id as string,
      );
      res.json(deleted);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// ==========================================
// SERVICE TYPES ENDPOINTS
// ==========================================

// GET /service-types - List service types
router.get(
  "/service-types",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const role = req.user!.role;
      // Clients and drivers only see active service types
      const onlyActive = role !== UserRole.ADMIN;
      const types = await CatalogsService.getServiceTypes(onlyActive);
      res.json(types);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// POST /service-types - Create service type (Admin only)
router.post(
  "/service-types",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const newItem = await CatalogsService.createServiceType(req.body);
      res.status(201).json(newItem);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// PUT /service-types/:id - Update service type (Admin only)
router.put(
  "/service-types/:id",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const updated = await CatalogsService.updateServiceType(
        req.params.id as string,
        req.body,
      );
      res.json(updated);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// DELETE /service-types/:id - Soft delete service type (Admin only)
router.delete(
  "/service-types/:id",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const deleted = await CatalogsService.deleteServiceType(
        req.params.id as string,
      );
      res.json(deleted);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

export default router;
