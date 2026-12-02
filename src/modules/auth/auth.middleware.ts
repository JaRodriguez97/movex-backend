import { Request, Response, NextFunction } from 'express';
import * as jwt from 'jsonwebtoken';
import { config } from '../../config';
import { UserRole } from '@prisma/client';
import { prisma } from '../../database';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: UserRole;
  };
}

export const authenticate = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Token de autenticación no proporcionado' });
    return;
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as any;
    req.user = {
      id: decoded.sub,
      email: decoded.email,
      role: decoded.role as UserRole,
    };
    next();
  } catch (error) {
    res.status(401).json({ message: 'Token de autenticación no válido o expirado' });
    return;
  }
};

export const requireRole = (roles: UserRole[]) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({ message: 'No tienes los permisos necesarios para realizar esta acción' });
      return;
    }

    next();
  };
};

export const requireApprovedDriver = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user) {
    res.status(401).json({ message: 'No autenticado' });
    return;
  }

  if (req.user.role === UserRole.DRIVER) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        include: { driverProfile: true },
      });

      if (!user || user.status !== 'ACTIVE' || !user.driverProfile || !user.driverProfile.isVerified) {
        res.status(403).json({
          message: 'Tu cuenta de conductor está pendiente, suspendida o rechazada.',
          status: user?.status || 'PENDING',
          isVerified: user?.driverProfile?.isVerified || false,
        });
        return;
      }
    } catch (err) {
      res.status(500).json({ message: 'Error interno al validar el estado del conductor' });
      return;
    }
  }

  next();
};

