import { Router, Response } from 'express';
import { authenticate, requireRole, AuthenticatedRequest } from '../auth/auth.middleware';
import { UserRole } from '@prisma/client';
import { AdminService } from './admin.service';

const router = Router();

// Middleware helper to ensure user is admin
const adminAuth = [authenticate, requireRole([UserRole.ADMIN])];

// Get dashboard statistics
router.get('/stats', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const stats = await AdminService.getDashboardStats();
    res.json(stats);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// List drivers (all or filtered by status)
router.get('/drivers', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { status } = req.query;
    const drivers = await AdminService.listDrivers(status as string);
    res.json(drivers);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Get active drivers with their current GPS position (for live tracking map)
router.get('/drivers/active-locations', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const drivers = await AdminService.getActiveDriversWithLocation();
    res.json(drivers);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Get driver details
router.get('/drivers/:id', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const driverId = req.params.id as string;
    const driver = await AdminService.getDriverDetail(driverId);
    res.json(driver);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Approve a driver
router.post('/drivers/:id/approve', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const driverId = req.params.id as string;
    const adminId = req.user!.id;
    const { plate, color } = req.body;
    const result = await AdminService.approveDriver(driverId, adminId, plate, color);
    res.json({ message: 'Conductor aprobado correctamente', ...result });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Reject a driver
router.post('/drivers/:id/reject', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const driverId = req.params.id as string;
    const adminId = req.user!.id;
    const { reason } = req.body;
    const result = await AdminService.rejectDriver(driverId, adminId, reason);
    res.json({ message: 'Conductor rechazado correctamente', ...result });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Suspend a driver
router.post('/drivers/:id/suspend', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const driverId = req.params.id as string;
    const adminId = req.user!.id;
    const { observations } = req.body;
    const result = await AdminService.suspendDriver(driverId, adminId, observations);
    res.json({ message: 'Conductor suspendido correctamente', ...result });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Reactivate a driver
router.post('/drivers/:id/reactivate', adminAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const driverId = req.params.id as string;
    const adminId = req.user!.id;
    const result = await AdminService.reactivateDriver(driverId, adminId);
    res.json({ message: 'Conductor reactivado correctamente', ...result });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

export default router;
