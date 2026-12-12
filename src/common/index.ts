import { Request, Response, NextFunction } from "express";

export const errorHandler = (
  err: any,
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const status = err.status || err.statusCode || 500;
  const message =
    status >= 500
      ? "Error en el servidor al procesar la solicitud."
      : err.message || "Solicitud no válida";

  console.error(
    `[ERROR] ${new Date().toISOString()} ${req.method} ${req.originalUrl} status=${status} message=${err?.message || message}`,
    err?.stack || err,
  );

  res.status(status).json({
    message,
    error: {
      message,
      status,
    },
  });
};
