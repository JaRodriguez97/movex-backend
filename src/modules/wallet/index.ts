import { Router, Response } from 'express';
import { authenticate, requireRole, AuthenticatedRequest } from '../auth/auth.middleware';
import { UserRole } from '@prisma/client';
import { WalletService } from './wallet.service';
import { RechargesService } from './recharges.service';

const router = Router();

// GET /wallet - Obtener saldo, total de recargas y última recarga del conductor
router.get('/', authenticate, requireRole([UserRole.DRIVER]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const wallet = await WalletService.getWallet(userId);
    res.json(wallet);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// GET /wallet/movements - Obtener historial de movimientos del conductor
router.get('/movements', authenticate, requireRole([UserRole.DRIVER]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const userId = req.user!.id;
    const movements = await RechargesService.getWalletMovements(userId);
    res.json(movements);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

export default router;
