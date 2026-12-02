import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "http";
import * as jwt from "jsonwebtoken";
import { ServiceType, UserRole, VehicleType } from "@prisma/client";

const mockPrisma = vi.hoisted(() => ({
  vehicleTypeCatalog: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  serviceTypeCatalog: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  user: {
    findUnique: vi.fn(),
  },
}));

vi.mock("../../src/database", () => ({
  prisma: mockPrisma,
  connectDatabase: vi.fn(),
  disconnectDatabase: vi.fn(),
}));

import { CatalogsService } from "../../src/modules/catalogs/catalogs.service";
import catalogsRouter from "../../src/modules/catalogs";
import { config } from "../../src/config";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";

const EXPECTED_VEHICLE_SELECT = {
  id: true,
  name: true,
  code: true,
  description: true,
  icon: true,
  isActive: true,
};

const EXPECTED_SERVICE_SELECT = {
  id: true,
  name: true,
  code: true,
  description: true,
  isActive: true,
};

function signToken(role: UserRole, sub = VALID_UUID_1): string {
  return jwt.sign(
    { sub, email: `${role.toLowerCase()}@movex.test`, role },
    config.jwtSecret,
    { expiresIn: "1h" },
  );
}

describe("CatalogsService (mocked Prisma)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Vehicle Types", () => {
    it("getVehicleTypes(false) queries all records ordered by createdAt asc with exact 6-key select", async () => {
      const sample = [
        {
          id: VALID_UUID_1,
          name: "Motocicleta",
          code: VehicleType.MOTORCYCLE,
          description: "Rápido y económico",
          icon: "two_wheeler",
          isActive: true,
        },
        {
          id: VALID_UUID_2,
          name: "Van",
          code: VehicleType.VAN,
          description: "Inactivo",
          icon: "airport_shuttle",
          isActive: false,
        },
      ];
      mockPrisma.vehicleTypeCatalog.findMany.mockResolvedValue(sample);

      const result = await CatalogsService.getVehicleTypes(false);

      expect(mockPrisma.vehicleTypeCatalog.findMany).toHaveBeenCalledWith({
        where: {},
        select: EXPECTED_VEHICLE_SELECT,
        orderBy: { createdAt: "asc" },
      });
      expect(result).toEqual(sample);
      expect(Object.keys(result[0]).sort()).toEqual([
        "code",
        "description",
        "icon",
        "id",
        "isActive",
        "name",
      ]);
    });

    it("getVehicleTypes(true) filters strictly by isActive: true", async () => {
      mockPrisma.vehicleTypeCatalog.findMany.mockResolvedValue([]);

      await CatalogsService.getVehicleTypes(true);

      expect(mockPrisma.vehicleTypeCatalog.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        select: EXPECTED_VEHICLE_SELECT,
        orderBy: { createdAt: "asc" },
      });
    });

    it("createVehicleType normalizes code, applies defaults, and strips timestamps via select", async () => {
      const created = {
        id: VALID_UUID_1,
        name: "Van Ejecutiva",
        code: VehicleType.VAN,
        description: "",
        icon: "directions_car",
        isActive: true,
      };
      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValue(null);
      mockPrisma.vehicleTypeCatalog.create.mockResolvedValue(created);

      const result = await CatalogsService.createVehicleType({
        name: "  Van Ejecutiva  ",
        code: " van ",
      });

      expect(mockPrisma.vehicleTypeCatalog.findUnique).toHaveBeenCalledWith({
        where: { code: VehicleType.VAN },
        select: { id: true },
      });
      expect(mockPrisma.vehicleTypeCatalog.create).toHaveBeenCalledWith({
        data: {
          name: "Van Ejecutiva",
          code: VehicleType.VAN,
          description: "",
          icon: "directions_car",
          isActive: true,
        },
        select: EXPECTED_VEHICLE_SELECT,
      });
      expect(result).toEqual(created);
    });

    it("createVehicleType rejects blank/missing name and invalid enum code", async () => {
      await expect(
        CatalogsService.createVehicleType({ name: "   ", code: "CAR" }),
      ).rejects.toThrow("El nombre del tipo de vehículo es obligatorio");

      await expect(
        CatalogsService.createVehicleType({ name: "Barco", code: "BOAT" }),
      ).rejects.toThrow("Código de tipo de vehículo no válido");

      expect(mockPrisma.vehicleTypeCatalog.create).not.toHaveBeenCalled();
    });

    it("createVehicleType rejects duplicate code via pre-check and P2002", async () => {
      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce({
        id: VALID_UUID_1,
      });

      await expect(
        CatalogsService.createVehicleType({ name: "Auto", code: "CAR" }),
      ).rejects.toThrow("Ya existe un tipo de vehículo con ese código");

      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce(null);
      mockPrisma.vehicleTypeCatalog.create.mockRejectedValueOnce({
        code: "P2002",
      });

      await expect(
        CatalogsService.createVehicleType({ name: "Auto", code: "CAR" }),
      ).rejects.toThrow("Ya existe un tipo de vehículo con ese código");
    });

    it("updateVehicleType throws exact Spanish error on invalid UUID or missing record", async () => {
      await expect(
        CatalogsService.updateVehicleType("999", { name: "Test" }),
      ).rejects.toThrow("Tipo de vehículo no encontrado");
      expect(mockPrisma.vehicleTypeCatalog.findUnique).not.toHaveBeenCalled();

      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce(null);
      await expect(
        CatalogsService.updateVehicleType(VALID_UUID_1, { name: "Test" }),
      ).rejects.toThrow("Tipo de vehículo no encontrado");
      expect(mockPrisma.vehicleTypeCatalog.update).not.toHaveBeenCalled();
    });

    it("updateVehicleType whitelists fields (never mutates id) and maps P2025", async () => {
      const existing = {
        id: VALID_UUID_1,
        name: "Automóvil",
        code: VehicleType.CAR,
        description: "Cómodo",
        icon: "directions_car",
        isActive: true,
      };
      const updated = { ...existing, name: "Auto Premium", isActive: false };

      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce(existing);
      mockPrisma.vehicleTypeCatalog.update.mockResolvedValueOnce(updated);

      const res = await CatalogsService.updateVehicleType(VALID_UUID_1, {
        id: VALID_UUID_2,
        name: " Auto Premium ",
        isActive: false,
        extraField: "ignored",
      });

      expect(mockPrisma.vehicleTypeCatalog.update).toHaveBeenCalledWith({
        where: { id: VALID_UUID_1 },
        data: { name: "Auto Premium", isActive: false },
        select: EXPECTED_VEHICLE_SELECT,
      });
      expect(res).toEqual(updated);

      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce(existing);
      mockPrisma.vehicleTypeCatalog.update.mockRejectedValueOnce({
        code: "P2025",
      });

      await expect(
        CatalogsService.updateVehicleType(VALID_UUID_1, { name: "Auto" }),
      ).rejects.toThrow("Tipo de vehículo no encontrado");
    });

    it("deleteVehicleType validates UUID/existence and soft-deletes with isActive: false", async () => {
      await expect(CatalogsService.deleteVehicleType("not-a-uuid")).rejects.toThrow(
        "Tipo de vehículo no encontrado",
      );

      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce(null);
      await expect(
        CatalogsService.deleteVehicleType(VALID_UUID_1),
      ).rejects.toThrow("Tipo de vehículo no encontrado");

      const softDeleted = {
        id: VALID_UUID_1,
        name: "Taxi",
        code: VehicleType.TAXI,
        description: "Taxi convencional",
        icon: "local_taxi",
        isActive: false,
      };
      mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce({
        id: VALID_UUID_1,
      });
      mockPrisma.vehicleTypeCatalog.update.mockResolvedValueOnce(softDeleted);

      const result = await CatalogsService.deleteVehicleType(VALID_UUID_1);

      expect(mockPrisma.vehicleTypeCatalog.update).toHaveBeenCalledWith({
        where: { id: VALID_UUID_1 },
        data: { isActive: false },
        select: EXPECTED_VEHICLE_SELECT,
      });
      expect(result).toEqual(softDeleted);
    });
  });

  describe("Service Types", () => {
    it("getServiceTypes uses exact 5-key select, orderBy createdAt asc, and onlyActive filter", async () => {
      const sample = [
        {
          id: VALID_UUID_1,
          name: "Transporte",
          code: ServiceType.TRANSPORT,
          description: "Viajes para pasajeros",
          isActive: true,
        },
      ];
      mockPrisma.serviceTypeCatalog.findMany.mockResolvedValue(sample);

      const res = await CatalogsService.getServiceTypes(true);

      expect(mockPrisma.serviceTypeCatalog.findMany).toHaveBeenCalledWith({
        where: { isActive: true },
        select: EXPECTED_SERVICE_SELECT,
        orderBy: { createdAt: "asc" },
      });
      expect(Object.keys(res[0]).sort()).toEqual([
        "code",
        "description",
        "id",
        "isActive",
        "name",
      ]);
    });

    it("createServiceType validates name, enum code, and duplicate P2002", async () => {
      await expect(
        CatalogsService.createServiceType({ name: "", code: "TRANSPORT" }),
      ).rejects.toThrow("El nombre del tipo de servicio es obligatorio");

      await expect(
        CatalogsService.createServiceType({ name: "Otro", code: "INVALID" }),
      ).rejects.toThrow("Código de tipo de servicio no válido");

      mockPrisma.serviceTypeCatalog.findUnique.mockResolvedValueOnce(null);
      mockPrisma.serviceTypeCatalog.create.mockRejectedValueOnce({
        code: "P2002",
      });
      await expect(
        CatalogsService.createServiceType({
          name: "Domicilio",
          code: "delivery",
        }),
      ).rejects.toThrow("Ya existe un tipo de servicio con ese código");
    });

    it("updateServiceType and deleteServiceType handle invalid/missing UUIDs and soft delete", async () => {
      await expect(
        CatalogsService.updateServiceType("123", { name: "Nuevo" }),
      ).rejects.toThrow("Tipo de servicio no encontrado");

      await expect(
        CatalogsService.deleteServiceType("123"),
      ).rejects.toThrow("Tipo de servicio no encontrado");

      mockPrisma.serviceTypeCatalog.findUnique.mockResolvedValueOnce({
        id: VALID_UUID_2,
      });
      const deleted = {
        id: VALID_UUID_2,
        name: "Domicilio",
        code: ServiceType.DELIVERY,
        description: "Envío de paquetes y comida",
        isActive: false,
      };
      mockPrisma.serviceTypeCatalog.update.mockResolvedValueOnce(deleted);

      const res = await CatalogsService.deleteServiceType(VALID_UUID_2);
      expect(mockPrisma.serviceTypeCatalog.update).toHaveBeenCalledWith({
        where: { id: VALID_UUID_2 },
        data: { isActive: false },
        select: EXPECTED_SERVICE_SELECT,
      });
      expect(res).toEqual(deleted);
    });
  });
});

describe("Catalogs Router HTTP Contracts", () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api", catalogsRouter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind ephemeral test server");
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when Authorization header is missing or token is invalid", async () => {
    const noAuth = await fetch(`${baseUrl}/api/vehicle-types`);
    expect(noAuth.status).toBe(401);

    const badAuth = await fetch(`${baseUrl}/api/service-types`, {
      headers: { Authorization: "Bearer invalid.jwt.token" },
    });
    expect(badAuth.status).toBe(401);
  });

  it("returns 403 when CLIENT or DRIVER attempts POST/PUT/DELETE", async () => {
    const clientToken = signToken(UserRole.CLIENT);
    const driverToken = signToken(UserRole.DRIVER);

    const postRes = await fetch(`${baseUrl}/api/vehicle-types`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${clientToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Auto", code: "CAR" }),
    });
    expect(postRes.status).toBe(403);

    const putRes = await fetch(`${baseUrl}/api/service-types/${VALID_UUID_1}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${driverToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Transporte" }),
    });
    expect(putRes.status).toBe(403);

    const delRes = await fetch(`${baseUrl}/api/vehicle-types/${VALID_UUID_1}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    expect(delRes.status).toBe(403);
  });

  it("GET /api/vehicle-types and /api/service-types apply onlyActive based on role", async () => {
    const adminToken = signToken(UserRole.ADMIN);
    const clientToken = signToken(UserRole.CLIENT);

    const vehicleItem = {
      id: VALID_UUID_1,
      name: "Motocicleta",
      code: VehicleType.MOTORCYCLE,
      description: "Rápido y económico",
      icon: "two_wheeler",
      isActive: true,
    };
    const serviceItem = {
      id: VALID_UUID_2,
      name: "Transporte",
      code: ServiceType.TRANSPORT,
      description: "Viajes para pasajeros",
      isActive: true,
    };

    mockPrisma.vehicleTypeCatalog.findMany.mockResolvedValue([vehicleItem]);
    mockPrisma.serviceTypeCatalog.findMany.mockResolvedValue([serviceItem]);

    const adminVehicleRes = await fetch(`${baseUrl}/api/vehicle-types`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminVehicleRes.status).toBe(200);
    expect(await adminVehicleRes.json()).toEqual([vehicleItem]);
    expect(mockPrisma.vehicleTypeCatalog.findMany).toHaveBeenLastCalledWith({
      where: {},
      select: EXPECTED_VEHICLE_SELECT,
      orderBy: { createdAt: "asc" },
    });

    const clientVehicleRes = await fetch(`${baseUrl}/api/vehicle-types`, {
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    expect(clientVehicleRes.status).toBe(200);
    expect(mockPrisma.vehicleTypeCatalog.findMany).toHaveBeenLastCalledWith({
      where: { isActive: true },
      select: EXPECTED_VEHICLE_SELECT,
      orderBy: { createdAt: "asc" },
    });

    const clientServiceRes = await fetch(`${baseUrl}/api/service-types`, {
      headers: { Authorization: `Bearer ${clientToken}` },
    });
    expect(clientServiceRes.status).toBe(200);
    expect(await clientServiceRes.json()).toEqual([serviceItem]);
    expect(mockPrisma.serviceTypeCatalog.findMany).toHaveBeenLastCalledWith({
      where: { isActive: true },
      select: EXPECTED_SERVICE_SELECT,
      orderBy: { createdAt: "asc" },
    });
  });

  it("POST /api/vehicle-types returns 201 on valid payload and 400 on invalid input", async () => {
    const adminToken = signToken(UserRole.ADMIN);
    const created = {
      id: VALID_UUID_1,
      name: "Camión",
      code: VehicleType.TRUCK,
      description: "Carga pesada",
      icon: "local_shipping",
      isActive: true,
    };
    mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce(null);
    mockPrisma.vehicleTypeCatalog.create.mockResolvedValueOnce(created);

    const okRes = await fetch(`${baseUrl}/api/vehicle-types`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: "Camión",
        code: "TRUCK",
        description: "Carga pesada",
        icon: "local_shipping",
      }),
    });
    expect(okRes.status).toBe(201);
    expect(await okRes.json()).toEqual(created);

    const badRes = await fetch(`${baseUrl}/api/vehicle-types`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "", code: "TRUCK" }),
    });
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as { message: string };
    expect(badBody.message).toBeTruthy();
  });

  it("PUT & DELETE return 200 raw item and 400 with exact Spanish not-found messages", async () => {
    const adminToken = signToken(UserRole.ADMIN);

    const badVehiclePut = await fetch(`${baseUrl}/api/vehicle-types/999`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: "Nuevo" }),
    });
    expect(badVehiclePut.status).toBe(400);
    expect(await badVehiclePut.json()).toEqual({
      message: "Tipo de vehículo no encontrado",
    });

    const badServiceDel = await fetch(`${baseUrl}/api/service-types/999`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(badServiceDel.status).toBe(400);
    expect(await badServiceDel.json()).toEqual({
      message: "Tipo de servicio no encontrado",
    });

    const softDeletedVehicle = {
      id: VALID_UUID_1,
      name: "Taxi",
      code: VehicleType.TAXI,
      description: "Taxi convencional",
      icon: "local_taxi",
      isActive: false,
    };
    mockPrisma.vehicleTypeCatalog.findUnique.mockResolvedValueOnce({
      id: VALID_UUID_1,
    });
    mockPrisma.vehicleTypeCatalog.update.mockResolvedValueOnce(
      softDeletedVehicle,
    );

    const delRes = await fetch(
      `${baseUrl}/api/vehicle-types/${VALID_UUID_1}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      },
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as Record<string, unknown>;
    expect(delBody).toEqual(softDeletedVehicle);
    expect(Object.keys(delBody).sort()).toEqual([
      "code",
      "description",
      "icon",
      "id",
      "isActive",
      "name",
    ]);
  });
});
