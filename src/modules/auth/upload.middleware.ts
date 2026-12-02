import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { config } from '../../config';

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(config.uploadsDir, { recursive: true });
    cb(null, config.uploadsDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname);
    cb(null, `${file.fieldname}-${uniqueSuffix}${ext}`);
  }
});

const fileFilter = (req: any, file: any, cb: any) => {
  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (allowedMimeTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Formato de archivo no válido. Solo se permiten imágenes (JPG, PNG, WebP) o PDFs.'), false);
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB
  }
}).fields([
  { name: 'ID_DOCUMENT', maxCount: 1 },
  { name: 'DRIVER_LICENSE', maxCount: 1 },
  { name: 'VEHICLE_CARD', maxCount: 1 },
  { name: 'SOAT', maxCount: 1 },
  { name: 'TECHNICAL_REVIEW', maxCount: 1 },
  { name: 'BICYCLE_SERIAL', maxCount: 1 },
  { name: 'TAXI_LICENSE', maxCount: 1 }
]);
