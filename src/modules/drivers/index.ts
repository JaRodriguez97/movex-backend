import { Router, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { config } from '../../config';
import { authenticate, AuthenticatedRequest } from '../auth/auth.middleware';
import { upload } from '../auth/upload.middleware';
import { DriversService } from './drivers.service';

const router = Router();

const deleteUploadedDriverFiles = (files: any) => {
  if (!files) return;
  for (const value of Object.values(files)) {
    const fileArr = value as any[];
    if (fileArr && fileArr.length > 0) {
      const rawName = fileArr[0]?.filename || fileArr[0]?.path;
      if (!rawName) continue;
      const safeName = path.basename(rawName);
      if (!safeName || safeName === '.' || safeName === '..') continue;
      const filePath = path.join(config.uploadsDir, safeName);
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (e) {
        console.error('Error deleting driver document during cleanup:', e);
      }
    }
  }
};

// Retrieve logged-in driver's verification status
router.get('/me/status', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }
    const status = await DriversService.getDriverStatus(req.user.id);
    res.json(status);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Retrieve logged-in driver's profile
router.get('/me/profile', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }
    const profile = await DriversService.getDriverProfile(req.user.id);
    res.json(profile);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Retrieve logged-in driver's statistics
router.get('/me/stats', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }
    const stats = await DriversService.getDriverStats(req.user.id);
    res.json(stats);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Update logged-in driver's status (OFFLINE / AVAILABLE)
router.patch('/me/status', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }
    const { status } = req.body;
    if (!status || !['OFFLINE', 'AVAILABLE'].includes(status)) {
      res.status(400).json({ message: 'Status inválido. Debe ser OFFLINE o AVAILABLE.' });
      return;
    }
    const result = await DriversService.updateDriverStatus(req.user.id, status);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});


// Driver uploads or updates a document
router.post('/me/documents', authenticate, upload, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }

    const files = req.files as any;
    if (!files || Object.keys(files).length === 0) {
      res.status(400).json({ message: 'No se subieron archivos' });
      return;
    }

    const uploadedDocs = [];
    for (const [key, value] of Object.entries(files)) {
      const fileArr = value as any[];
      if (fileArr && fileArr.length > 0) {
        const safeFilename = path.basename(fileArr[0].filename);
        const fileUrl = `/uploads/${safeFilename}`;
        const doc = await DriversService.uploadOrUpdateDocument(req.user.id, key, fileUrl);
        uploadedDocs.push(doc);
      }
    }

    res.json({ message: 'Documento(s) cargado(s) correctamente', documents: uploadedDocs });
  } catch (error: any) {
    deleteUploadedDriverFiles(req.files);
    res.status(400).json({ message: error.message });
  }
});

// Semantic alias: Driver updates their current location (PATCH /drivers/location)
// Only APPROVED drivers (with active user status) can update their position
router.patch('/location', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    if (req.user.role !== 'DRIVER') {
      res.status(403).json({ message: 'Solo conductores pueden actualizar su posición' });
      return;
    }

    const { latitude, longitude, timestamp } = req.body;
    if (latitude === undefined || longitude === undefined) {
      res.status(400).json({ message: 'Se requieren latitude y longitude' });
      return;
    }

    // Delegate to LocationsService — reuses existing updateDriverPosition logic
    const { LocationsService } = await import('../locations/locations.service');
    const result = await LocationsService.updateDriverPosition(req.user.id, parseFloat(latitude), parseFloat(longitude));
    res.json({ ...result, timestamp: timestamp ?? result.updatedAt });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// Get location of a specific driver (accessible to ADMIN and clients with active service with that driver)
router.get('/:id/location', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    const driverUserId = String(req.params.id);
    const location = await DriversService.getDriverLocation(driverUserId, req.user.id, req.user.role as string);
    res.json(location);
  } catch (error: any) {
    const status = error.message.includes('permisos') || error.message.includes('activo') ? 403 : 400;
    res.status(status).json({ message: error.message });
  }
});

export default router;
