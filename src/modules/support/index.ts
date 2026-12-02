import { Router, Response } from "express";
import {
  authenticate,
  requireRole,
  AuthenticatedRequest,
} from "../auth/auth.middleware";
import { UserRole, SupportTicketStatus } from "@prisma/client";
import { SupportService } from "./support.service";

const router = Router();

// GET /support - List support tickets (all for admin, own for users)
router.get(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const role = req.user!.role as UserRole;
      const tickets = await SupportService.getTickets(userId, role);
      res.json(tickets);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// POST /support - Create a new support ticket (Any logged in user)
router.post(
  "/",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const ticket = await SupportService.createTicket(userId, req.body);
      res.status(201).json(ticket);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// GET /support/:id - Get details of a support ticket
router.get(
  "/:id",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const ticketId = req.params.id;
      const userId = req.user!.id;
      const role = req.user!.role as UserRole;
      const ticket = await SupportService.getTicketById(
        ticketId as string,
        userId,
        role,
      );
      res.json(ticket);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// PATCH /support/:id - Update ticket status / observations (Admin only)
router.patch(
  "/:id",
  authenticate,
  requireRole([UserRole.ADMIN]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const ticketId = req.params.id;
      const adminId = req.user!.id;
      const { status, observations } = req.body;

      if (!status) {
        res.status(400).json({ message: "El estado (status) es requerido" });
        return;
      }

      const tStatus = status.toUpperCase() as SupportTicketStatus;
      const updated = await SupportService.updateTicketStatus(
        ticketId as string,
        adminId,
        {
          status: tStatus,
          observations,
        },
      );

      res.json(updated);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

// POST /support/:id/messages - Add message to ticket (Admin or owner user)
router.post(
  "/:id/messages",
  authenticate,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const ticketId = req.params.id;
      const userId = req.user!.id;
      const role = req.user!.role as UserRole;
      const { message } = req.body;

      if (!message || !message.trim()) {
        res.status(400).json({ message: "El mensaje es requerido" });
        return;
      }

      const created = await SupportService.addMessage(
        ticketId as string,
        userId,
        role,
        message,
      );

      res.status(201).json(created);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
    }
  },
);

export default router;
