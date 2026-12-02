import { Router, Response } from "express";
import { authenticate, AuthenticatedRequest } from "../auth/auth.middleware";
import { prisma } from "../../database";

const router = Router();

// Update current user's profile
router.patch(
  "/me",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.user) {
        res.status(401).json({ message: "No autenticado" });
        return;
      }

      const { firstName, lastName, phone, profilePhotoUrl } = req.body;
      const data: any = {};
      if (firstName !== undefined) data.firstName = firstName.trim();
      if (lastName !== undefined) data.lastName = lastName.trim();
      if (phone !== undefined) data.phone = phone.trim();
      if (profilePhotoUrl !== undefined) data.profilePhotoUrl = profilePhotoUrl;

      const updated = await prisma.user.update({
        where: { id: req.user.id },
        data,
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

      res.json({ message: "Perfil actualizado correctamente", user: updated });
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// Get current user profile
router.get(
  "/me",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.user) {
        res.status(401).json({ message: "No autenticado" });
        return;
      }
      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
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
      res.json(user);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

router.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: String(req.params.id) },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          role: true,
          profilePhotoUrl: true,
        },
      });
      if (!user) {
        res.status(404).json({ message: "Usuario no encontrado" });
        return;
      }
      res.json(user);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

export default router;
