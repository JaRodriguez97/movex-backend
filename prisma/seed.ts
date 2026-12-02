import {
  PrismaClient,
  UserRole,
  UserStatus,
  DriverStatus,
  VehicleType,
  ServiceType,
} from "@prisma/client";
import * as bcrypt from "bcryptjs";
// Removed redundant import; 'process' is globally available in Node.

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding database...");

  // Admin
  const adminPassword = bcrypt.hashSync("Admin2024!", 10);
  const admin = await prisma.user.upsert({
    where: { email: "admin@gmail.com" },
    update: {},
    create: {
      email: "admin@gmail.com",
      firstName: "Admin",
      lastName: "Movex",
      phone: "3001234567",
      passwordHash: adminPassword,
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
    },
  });
  console.log("Admin seeded:", admin.email);

  // Client
  const clientPassword = bcrypt.hashSync("Cliente2024!", 10);
  const client = await prisma.user.upsert({
    where: { email: "cliente@gmail.com" },
    update: {},
    create: {
      email: "cliente@gmail.com",
      firstName: "Juan",
      lastName: "Perez",
      phone: "3007654321",
      passwordHash: clientPassword,
      role: UserRole.CLIENT,
      status: UserStatus.ACTIVE,
    },
  });
  console.log("Client seeded:", client.email);

  // Driver
  const driverPassword = bcrypt.hashSync("Conductor2024!", 10);
  const driver = await prisma.user.upsert({
    where: { email: "conductor@gmail.com" },
    update: {},
    create: {
      email: "conductor@gmail.com",
      firstName: "Carlos",
      lastName: "Gomez",
      phone: "3009998888",
      passwordHash: driverPassword,
      role: UserRole.DRIVER,
      status: UserStatus.ACTIVE,
      driverProfile: {
        create: {
          status: DriverStatus.OFFLINE,
          isVerified: true,
          licenseNumber: "LIC-123456",
          documentNumber: "DOC-789012",
          vehicles: {
            create: [
              {
                vehicleType: VehicleType.MOTORCYCLE,
                brand: "Yamaha",
                model: "FZ-25",
                plate: "MVX-882",
                color: "Negro",
                isActive: true,
              },
            ],
          },
        },
      },
    },
  });
  console.log("Driver seeded:", driver.email);

  // Mock Payment Methods
  console.log("Seeding mock payment methods...");
  const nequi = await prisma.rechargePaymentMethod.upsert({
    where: { id: "a58b97d0-101a-4ab5-950c-7b447477c77c" },
    update: {},
    create: {
      id: "a58b97d0-101a-4ab5-950c-7b447477c77c",
      name: "Nequi Movex (Ejemplo)",
      entity: "Nequi",
      accountNumber: "3009998888",
      accountType: "Depósito de bajo monto",
      holderName: "Movex SAS",
      holderDocumentType: "NIT",
      holderDocumentNumber: "900.123.456-7",
      instructions:
        "Realiza la transferencia desde la app Nequi al número indicado.",
      isActive: true,
    },
  });
  console.log("Payment method Nequi seeded:", nequi.name);

  const bancolombia = await prisma.rechargePaymentMethod.upsert({
    where: { id: "b58b97d0-202b-4ab5-950c-7b447477c77c" },
    update: {},
    create: {
      id: "b58b97d0-202b-4ab5-950c-7b447477c77c",
      name: "Bancolombia Movex (Ejemplo)",
      entity: "Bancolombia",
      accountNumber: "034-556789-21",
      accountType: "Cuenta de Ahorros",
      holderName: "Movex SAS",
      holderDocumentType: "NIT",
      holderDocumentNumber: "900.123.456-7",
      instructions:
        "Realiza transferencia electrónica o corresponsal bancario a la cuenta indicada.",
      isActive: true,
    },
  });
  console.log("Payment method Bancolombia seeded:", bancolombia.name);

  // Vehicle Type Catalog
  console.log("Seeding vehicle type catalog...");
  const vehicleTypeSeeds = [
    {
      name: "Motocicleta",
      code: VehicleType.MOTORCYCLE,
      description: "Rápido y económico",
      icon: "two_wheeler",
      isActive: true,
    },
    {
      name: "Automóvil",
      code: VehicleType.CAR,
      description: "Cómodo y seguro",
      icon: "directions_car",
      isActive: true,
    },
    {
      name: "Bicicleta",
      code: VehicleType.BICYCLE,
      description: "Envíos ecológicos",
      icon: "pedal_bike",
      isActive: true,
    },
    {
      name: "Camión",
      code: VehicleType.TRUCK,
      description: "Carga pesada",
      icon: "local_shipping",
      isActive: true,
    },
    {
      name: "Taxi",
      code: VehicleType.TAXI,
      description: "Taxi convencional",
      icon: "local_taxi",
      isActive: true,
    },
  ];

  for (const item of vehicleTypeSeeds) {
    const seededVehicleType = await prisma.vehicleTypeCatalog.upsert({
      where: { code: item.code },
      update: {},
      create: item,
    });
    console.log("Vehicle type seeded:", seededVehicleType.code);
  }

  // Service Type Catalog
  console.log("Seeding service type catalog...");
  const serviceTypeSeeds = [
    {
      name: "Transporte",
      code: ServiceType.TRANSPORT,
      description: "Viajes para pasajeros",
      isActive: true,
    },
    {
      name: "Domicilio",
      code: ServiceType.DELIVERY,
      description: "Envío de paquetes y comida",
      isActive: true,
    },
  ];

  for (const item of serviceTypeSeeds) {
    const seededServiceType = await prisma.serviceTypeCatalog.upsert({
      where: { code: item.code },
      update: {},
      create: item,
    });
    console.log("Service type seeded:", seededServiceType.code);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
