import { Router, Response } from "express";
import { authenticate, AuthenticatedRequest } from "../auth/auth.middleware";
import { UserRole } from "@prisma/client";
import { RoutesService } from "./routes.service";

const router = Router();

// GET /routes - List routes for completed services
router.get(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const role = req.user!.role as UserRole;
      const routes = await RoutesService.getRoutes(userId, role);
      res.json(routes);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// GET /routes/:id - Get details of a completed service's route (with GPS coordinate log)
router.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const serviceId = req.params.id;
      const userId = req.user!.id;
      const role = req.user!.role as UserRole;
      const route = await RoutesService.getRouteById(
        serviceId as string,
        userId,
        role,
      );
      res.json(route);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

export default router;
