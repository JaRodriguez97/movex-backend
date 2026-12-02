import { Router, Response } from 'express';
import { authenticate, AuthenticatedRequest } from '../auth/auth.middleware';
import { LocationsService } from './locations.service';

const router = Router();

// GET /api/locations/current
// Returns the stored current location for the authenticated user
router.get('/current', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    const location = await LocationsService.getCurrentLocation(req.user.id);
    res.json(location);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// POST /api/locations/save
// Save a new frequent address for the authenticated user
router.post('/save', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    const { type, alias, addressLine, latitude, longitude, additionalNotes, isDefault } = req.body;
    if (!type || latitude === undefined || longitude === undefined) {
      res.status(400).json({ message: 'Campos requeridos: type, latitude, longitude' });
      return;
    }
    const address = await LocationsService.saveLocation(req.user.id, {
      type, alias, addressLine, latitude: parseFloat(latitude), longitude: parseFloat(longitude),
      additionalNotes, isDefault,
    });
    res.status(201).json(address);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// GET /api/locations/frequent
// Get all saved addresses for the authenticated user
router.get('/frequent', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    const addresses = await LocationsService.getFrequentLocations(req.user.id);
    res.json(addresses);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// PUT /api/locations/:id
// Update a saved address (ownership validated in service)
router.put('/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    const id = req.params['id'] as string;
    const data = req.body;
    if (data.latitude !== undefined) data.latitude = parseFloat(data.latitude);
    if (data.longitude !== undefined) data.longitude = parseFloat(data.longitude);
    const updated = await LocationsService.updateLocation(req.user.id, id, data);
    res.json(updated);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// DELETE /api/locations/:id
// Delete a saved address (ownership validated in service)
router.delete('/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    const id = req.params['id'] as string;
    const result = await LocationsService.deleteLocation(req.user.id, id);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// POST /api/locations/driver/position
// Update driver's current position (DRIVER role only)
router.post('/driver/position', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    if (!req.user) { res.status(401).json({ message: 'No autenticado' }); return; }
    if (req.user.role !== 'DRIVER') { res.status(403).json({ message: 'Solo conductores pueden actualizar posición' }); return; }
    const { latitude, longitude } = req.body;
    if (latitude === undefined || longitude === undefined) {
      res.status(400).json({ message: 'Se requieren latitude y longitude' });
      return;
    }
    const result = await LocationsService.updateDriverPosition(req.user.id, parseFloat(latitude), parseFloat(longitude));
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

export default router;
