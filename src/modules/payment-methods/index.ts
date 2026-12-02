import { Router, Response } from 'express';
import { authenticate, requireRole, AuthenticatedRequest } from '../auth/auth.middleware';
import { UserRole } from '@prisma/client';
import { PaymentMethodsService } from './payment-methods.service';

const router = Router();

// GET /payment-methods - List payment methods
router.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const role = req.user!.role;
    // El conductor solo ve los activos. El administrador ve todos.
    const onlyActive = role !== UserRole.ADMIN;
    const methods = await PaymentMethodsService.getPaymentMethods(onlyActive);
    res.json(methods);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// GET /payment-methods/:id - Get details of a payment method
router.get('/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const method = await PaymentMethodsService.getPaymentMethodById(req.params.id as string);
    res.json(method);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// POST /payment-methods - Create a new payment method (Admin only)
router.post('/', authenticate, requireRole([UserRole.ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const method = await PaymentMethodsService.createPaymentMethod(req.body);
    res.status(201).json(method);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// PUT /payment-methods/:id - Update an existing payment method (Admin only)
router.put('/:id', authenticate, requireRole([UserRole.ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const method = await PaymentMethodsService.updatePaymentMethod(req.params.id as string, req.body);
    res.json(method);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// DELETE /payment-methods/:id - Soft delete a payment method (Admin only)
router.delete('/:id', authenticate, requireRole([UserRole.ADMIN]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const method = await PaymentMethodsService.deletePaymentMethod(req.params.id as string);
    res.json({ message: 'Medio de pago inhabilitado correctamente', method });
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

export default router;
