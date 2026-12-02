import { Router } from 'express';
import { authenticate, requireApprovedDriver } from '../auth/auth.middleware';

const router = Router();

router.get('/', authenticate, requireApprovedDriver, (req, res) => {
  res.json({ message: 'GET trips (operative route)' });
});

router.post('/request', authenticate, requireApprovedDriver, (req, res) => {
  res.json({ message: 'POST request a trip (operative route)' });
});

export default router;
