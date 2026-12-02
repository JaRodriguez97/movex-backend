import { prisma } from "../../database";
import {
  SupportTicketStatus,
  SupportTicketPriority,
  UserRole,
} from "@prisma/client";

export class SupportService {
  static async createTicket(
    userId: string,
    payload: { subject: string; description: string; serviceId?: string },
  ) {
    if (!payload.subject || !payload.description) {
      throw new Error("Asunto y descripción son obligatorios");
    }

    if (payload.serviceId) {
      const service = await prisma.service.findUnique({
        where: { id: payload.serviceId },
        select: { id: true, customerId: true, driverId: true },
      });

      if (!service) {
        throw new Error("El servicio relacionado no existe");
      }

      if (service.customerId !== userId && service.driverId !== userId) {
        throw new Error(
          "No puedes reportar un ticket para un servicio que no te pertenece",
        );
      }
    }

    return await prisma.supportTicket.create({
      data: {
        userId,
        serviceId: payload.serviceId || null,
        subject: payload.subject,
        description: payload.description,
        status: SupportTicketStatus.OPEN,
        priority: SupportTicketPriority.MEDIUM,
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            phone: true,
          },
        },
      },
    });
  }

  static async getTickets(userId: string, role: UserRole) {
    const whereClause: any = {};

    // Non-admin users can only view their own support tickets
    if (role !== UserRole.ADMIN) {
      whereClause.userId = userId;
    }

    return await prisma.supportTicket.findMany({
      where: whereClause,
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            phone: true,
          },
        },
        service: {
          select: {
            id: true,
            serviceType: true,
            status: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });
  }

  static async getTicketById(ticketId: string, userId: string, role: UserRole) {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            phone: true,
          },
        },
        service: {
          select: {
            id: true,
            serviceType: true,
            status: true,
          },
        },
        messages: {
          include: {
            senderUser: {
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
            createdAt: "asc",
          },
        },
      },
    });

    if (!ticket) {
      throw new Error("Ticket no encontrado");
    }

    if (role !== UserRole.ADMIN && ticket.userId !== userId) {
      throw new Error("No tienes permisos para ver este ticket");
    }

    return ticket;
  }

  static async updateTicketStatus(
    ticketId: string,
    adminId: string,
    payload: { status: SupportTicketStatus; observations?: string },
  ) {
    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
    });

    if (!ticket) {
      throw new Error("Ticket no encontrado");
    }

    const allowedTransitions: Record<
      SupportTicketStatus,
      SupportTicketStatus[]
    > = {
      OPEN: [SupportTicketStatus.IN_PROGRESS, SupportTicketStatus.CLOSED],
      IN_PROGRESS: [SupportTicketStatus.CLOSED],
      RESOLVED: [SupportTicketStatus.CLOSED],
      CLOSED: [],
    };

    if (
      !allowedTransitions[ticket.status as SupportTicketStatus]?.includes(
        payload.status,
      )
    ) {
      throw new Error(
        "Transición de estado no permitida para el ticket de soporte",
      );
    }

    const updated = await prisma.supportTicket.update({
      where: { id: ticketId },
      data: {
        status: payload.status,
        assignedAdminId: adminId,
        resolvedAt:
          payload.status === SupportTicketStatus.CLOSED
            ? new Date()
            : undefined,
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            phone: true,
          },
        },
      },
    });

    // Optionally create a support message/audit comment to log the update if observations are provided
    if (payload.observations) {
      await prisma.supportMessage.create({
        data: {
          ticketId,
          senderUserId: adminId,
          senderType: "ADMIN",
          message: `[Observación administrativa] Estado cambiado a ${payload.status}: ${payload.observations}`,
        },
      });
    }

    return updated;
  }

  static async addMessage(
    ticketId: string,
    senderUserId: string,
    role: UserRole,
    messageText: string,
  ) {
    if (!messageText || !messageText.trim()) {
      throw new Error("El mensaje no puede estar vacío");
    }

    const ticket = await prisma.supportTicket.findUnique({
      where: { id: ticketId },
    });

    if (!ticket) {
      throw new Error("Ticket no encontrado");
    }

    if (role !== UserRole.ADMIN && ticket.userId !== senderUserId) {
      throw new Error("No tienes permisos para responder a este ticket");
    }

    if (ticket.status === SupportTicketStatus.CLOSED) {
      throw new Error("No se pueden enviar mensajes a un ticket cerrado");
    }

    const senderType = role === UserRole.ADMIN ? "ADMIN" : "USER";

    const created = await prisma.supportMessage.create({
      data: {
        ticketId,
        senderUserId,
        senderType,
        message: messageText.trim(),
      },
      include: {
        senderUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            profilePhotoUrl: true,
          },
        },
      },
    });

    // If admin replies and ticket is OPEN, transition to IN_PROGRESS
    if (role === UserRole.ADMIN && ticket.status === SupportTicketStatus.OPEN) {
      await prisma.supportTicket.update({
        where: { id: ticketId },
        data: {
          status: SupportTicketStatus.IN_PROGRESS,
          assignedAdminId: senderUserId,
        },
      });
    }

    return created;
  }
}
