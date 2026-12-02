import { Router } from 'express';

const router = Router();

router.post('/send', (req, res) => {
  res.json({ message: 'POST send notification' });
});

export default router;
