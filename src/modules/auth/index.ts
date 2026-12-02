import { Router, Response } from 'express';
import { AuthService } from './auth.service';
import { authenticate, AuthenticatedRequest } from './auth.middleware';
import { UserRole } from '@prisma/client';
import { upload } from './upload.middleware';

const router = Router();

// 1. Admin Login (exclusive for ADMIN role)
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(email, password, [UserRole.ADMIN]);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 2. Client Login
router.post('/client/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(email, password, [UserRole.CLIENT]);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 3. Driver Login
router.post('/driver/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const result = await AuthService.login(email, password, [UserRole.DRIVER]);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 4. Client Registration
router.post('/register', async (req, res, next) => {
  try {
    const result = await AuthService.registerClient(req.body);
    res.status(201).json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 5. Driver Registration
router.post('/register/driver', upload, async (req, res, next) => {
  try {
    const result = await AuthService.registerDriver(req.body, req.files);
    res.status(201).json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 6. Refresh Token
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      res.status(400).json({ message: 'Refresh token es requerido' });
      return;
    }
    const result = await AuthService.refreshTokens(refreshToken);
    res.json(result);
  } catch (error: any) {
    res.status(401).json({ message: error.message });
  }
});

// 7. Request Password Reset
router.post('/forgot-password', async (req, res, next) => {
  try {
    const { email } = req.body;
    const result = await AuthService.requestPasswordReset(email);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 8. Reset Password
router.post('/reset-password', async (req, res, next) => {
  try {
    const { token, newPassword } = req.body;
    const result = await AuthService.resetPassword(token, newPassword);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

// 9. Get Me (Protected)
router.get('/me', authenticate, async (req: AuthenticatedRequest, res: Response, next) => {
  try {
    if (!req.user) {
      res.status(401).json({ message: 'No autenticado' });
      return;
    }
    const result = await AuthService.getMe(req.user.id);
    res.json(result);
  } catch (error: any) {
    res.status(400).json({ message: error.message });
  }
});

export default router;
