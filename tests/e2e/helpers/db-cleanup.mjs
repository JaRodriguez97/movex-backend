let prismaInstance = null;

async function getPrisma() {
  if (prismaInstance) {
    return prismaInstance;
  }

  if (!process.env.DATABASE_URL) {
    try {
      await import('dotenv/config');
    } catch {
      // Allow environments where DATABASE_URL is already injected
    }
  }

  const { PrismaClient } = await import('@prisma/client');
  prismaInstance = new PrismaClient();
  return prismaInstance;
}

export async function disconnectCleanupPrisma() {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}

export async function hasVehicleType(code) {
  const prisma = await getPrisma();
  const count = await prisma.vehicleTypeCatalog.count({ where: { code } });
  return count > 0;
}

export async function cleanupVehicleType(code) {
  const prisma = await getPrisma();
  await prisma.vehicleTypeCatalog.deleteMany({ where: { code } });
}

export async function snapshotVehicleType(code) {
  const prisma = await getPrisma();
  return prisma.vehicleTypeCatalog.findUnique({ where: { code } });
}

export async function restoreVehicleTypeSnapshot(snapshot) {
  if (!snapshot) return;
  const prisma = await getPrisma();
  await prisma.vehicleTypeCatalog.upsert({
    where: { code: snapshot.code },
    update: {
      name: snapshot.name,
      description: snapshot.description,
      icon: snapshot.icon,
      isActive: snapshot.isActive,
    },
    create: {
      id: snapshot.id,
      name: snapshot.name,
      code: snapshot.code,
      description: snapshot.description,
      icon: snapshot.icon,
      isActive: snapshot.isActive,
      createdAt: snapshot.createdAt,
    },
  });
}

export async function withVehicleTypeSnapshot(code, fn) {
  const prisma = await getPrisma();
  const snapshot = await prisma.vehicleTypeCatalog.findUnique({ where: { code } });

  if (snapshot) {
    await prisma.vehicleTypeCatalog.delete({ where: { code } });
  }

  try {
    return await fn(snapshot);
  } finally {
    await prisma.vehicleTypeCatalog.deleteMany({ where: { code } });
    if (snapshot) {
      await prisma.vehicleTypeCatalog.create({
        data: {
          id: snapshot.id,
          name: snapshot.name,
          code: snapshot.code,
          description: snapshot.description,
          icon: snapshot.icon,
          isActive: snapshot.isActive,
          createdAt: snapshot.createdAt,
        },
      });
    }
  }
}

export async function withServiceTypeSnapshot(code, fn) {
  const prisma = await getPrisma();
  const snapshot = await prisma.serviceTypeCatalog.findUnique({ where: { code } });

  if (snapshot) {
    await prisma.serviceTypeCatalog.delete({ where: { code } });
  }

  try {
    return await fn(snapshot);
  } finally {
    await prisma.serviceTypeCatalog.deleteMany({ where: { code } });
    if (snapshot) {
      await prisma.serviceTypeCatalog.create({
        data: {
          id: snapshot.id,
          name: snapshot.name,
          code: snapshot.code,
          description: snapshot.description,
          isActive: snapshot.isActive,
          createdAt: snapshot.createdAt,
        },
      });
    }
  }
}

export async function cleanupPasswordResetTokensForEmail(email, sinceDate) {
  const prisma = await getPrisma();
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (!user) return;

  await prisma.passwordResetToken.deleteMany({
    where: {
      userId: user.id,
      createdAt: { gte: sinceDate },
    },
  });
}

export async function cleanupUserByEmail(email) {
  if (!email) return;
  const prisma = await getPrisma();
  await prisma.user.deleteMany({ where: { email } });
}

export async function cleanupUsersByEmailPrefix(prefix) {
  if (!prefix) return;
  const prisma = await getPrisma();
  await prisma.user.deleteMany({
    where: {
      email: { startsWith: prefix },
    },
  });
}

export async function cleanupServiceById(serviceId) {
  if (!serviceId) return;
  const prisma = await getPrisma();
  await prisma.service.deleteMany({ where: { id: serviceId } });
}

export async function cleanupRechargeById(rechargeId) {
  if (!rechargeId) return;
  const prisma = await getPrisma();
  await prisma.driverRecharge.deleteMany({ where: { id: rechargeId } });
}

export async function getBaselineCounts() {
  const prisma = await getPrisma();
  const [users, vehicleTypes, serviceTypes, paymentMethods] = await Promise.all([
    prisma.user.count(),
    prisma.vehicleTypeCatalog.count(),
    prisma.serviceTypeCatalog.count(),
    prisma.rechargePaymentMethod.count(),
  ]);
  return { users, vehicleTypes, serviceTypes, paymentMethods };
}
