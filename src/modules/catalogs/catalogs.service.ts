import { Prisma, VehicleType, ServiceType } from '@prisma/client';
import { prisma } from '../../database';

export interface VehicleTypeCatalogItem {
  id: string;
  name: string;
  code: VehicleType;
  description: string;
  icon: string;
  isActive: boolean;
}

export interface ServiceTypeCatalogItem {
  id: string;
  name: string;
  code: ServiceType;
  description: string;
  isActive: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VEHICLE_TYPE_SELECT = {
  id: true,
  name: true,
  code: true,
  description: true,
  icon: true,
  isActive: true,
} as const;

const SERVICE_TYPE_SELECT = {
  id: true,
  name: true,
  code: true,
  description: true,
  isActive: true,
} as const;

function isValidUuid(id: unknown): id is string {
  return typeof id === 'string' && UUID_REGEX.test(id);
}

function getPrismaErrorCode(error: unknown): string | undefined {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: string }).code;
  }
  return undefined;
}

function parseVehicleTypeCode(code: unknown): VehicleType {
  if (typeof code !== 'string') {
    throw new Error('Código de tipo de vehículo no válido');
  }
  const normalized = code.trim().toUpperCase();
  if (!Object.values(VehicleType).includes(normalized as VehicleType)) {
    throw new Error('Código de tipo de vehículo no válido');
  }
  return normalized as VehicleType;
}

function parseServiceTypeCode(code: unknown): ServiceType {
  if (typeof code !== 'string') {
    throw new Error('Código de tipo de servicio no válido');
  }
  const normalized = code.trim().toUpperCase();
  if (!Object.values(ServiceType).includes(normalized as ServiceType)) {
    throw new Error('Código de tipo de servicio no válido');
  }
  return normalized as ServiceType;
}

export class CatalogsService {
  static async getVehicleTypes(
    onlyActive = false,
  ): Promise<VehicleTypeCatalogItem[]> {
    return prisma.vehicleTypeCatalog.findMany({
      where: onlyActive ? { isActive: true } : {},
      select: VEHICLE_TYPE_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  static async createVehicleType(data: any): Promise<VehicleTypeCatalogItem> {
    if (typeof data?.name !== 'string' || data.name.trim().length === 0) {
      throw new Error('El nombre del tipo de vehículo es obligatorio');
    }
    const code = parseVehicleTypeCode(data?.code);

    const existing = await prisma.vehicleTypeCatalog.findUnique({
      where: { code },
      select: { id: true },
    });
    if (existing) {
      throw new Error('Ya existe un tipo de vehículo con ese código');
    }

    try {
      return await prisma.vehicleTypeCatalog.create({
        data: {
          name: data.name.trim(),
          code,
          description:
            typeof data?.description === 'string' ? data.description : '',
          icon:
            typeof data?.icon === 'string' && data.icon.trim().length > 0
              ? data.icon.trim()
              : 'directions_car',
          isActive: true,
        },
        select: VEHICLE_TYPE_SELECT,
      });
    } catch (error) {
      if (getPrismaErrorCode(error) === 'P2002') {
        throw new Error('Ya existe un tipo de vehículo con ese código');
      }
      throw error;
    }
  }

  static async updateVehicleType(
    id: string,
    data: any,
  ): Promise<VehicleTypeCatalogItem> {
    if (!isValidUuid(id)) {
      throw new Error('Tipo de vehículo no encontrado');
    }

    let existing: VehicleTypeCatalogItem | null = null;
    try {
      existing = await prisma.vehicleTypeCatalog.findUnique({
        where: { id },
        select: VEHICLE_TYPE_SELECT,
      });
    } catch (error) {
      if (getPrismaErrorCode(error) === 'P2023') {
        throw new Error('Tipo de vehículo no encontrado');
      }
      throw error;
    }

    if (!existing) {
      throw new Error('Tipo de vehículo no encontrado');
    }

    const updateData: Prisma.VehicleTypeCatalogUpdateInput = {};

    if (data?.name !== undefined) {
      if (typeof data.name !== 'string' || data.name.trim().length === 0) {
        throw new Error('El nombre del tipo de vehículo es obligatorio');
      }
      updateData.name = data.name.trim();
    }

    if (data?.code !== undefined) {
      const nextCode = parseVehicleTypeCode(data.code);
      if (nextCode !== existing.code) {
        const duplicate = await prisma.vehicleTypeCatalog.findUnique({
          where: { code: nextCode },
          select: { id: true },
        });
        if (duplicate) {
          throw new Error('Ya existe un tipo de vehículo con ese código');
        }
      }
      updateData.code = nextCode;
    }

    if (data?.description !== undefined) {
      updateData.description =
        typeof data.description === 'string' ? data.description : '';
    }

    if (data?.icon !== undefined) {
      updateData.icon =
        typeof data.icon === 'string' && data.icon.trim().length > 0
          ? data.icon.trim()
          : 'directions_car';
    }

    if (data?.isActive !== undefined) {
      if (typeof data.isActive !== 'boolean') {
        throw new Error('El estado isActive debe ser booleano');
      }
      updateData.isActive = data.isActive;
    }

    try {
      return await prisma.vehicleTypeCatalog.update({
        where: { id },
        data: updateData,
        select: VEHICLE_TYPE_SELECT,
      });
    } catch (error) {
      const errorCode = getPrismaErrorCode(error);
      if (errorCode === 'P2002') {
        throw new Error('Ya existe un tipo de vehículo con ese código');
      }
      if (errorCode === 'P2023' || errorCode === 'P2025') {
        throw new Error('Tipo de vehículo no encontrado');
      }
      throw error;
    }
  }

  static async deleteVehicleType(id: string): Promise<VehicleTypeCatalogItem> {
    if (!isValidUuid(id)) {
      throw new Error('Tipo de vehículo no encontrado');
    }

    try {
      const existing = await prisma.vehicleTypeCatalog.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existing) {
        throw new Error('Tipo de vehículo no encontrado');
      }

      return await prisma.vehicleTypeCatalog.update({
        where: { id },
        data: { isActive: false },
        select: VEHICLE_TYPE_SELECT,
      });
    } catch (error) {
      const errorCode = getPrismaErrorCode(error);
      if (errorCode === 'P2023' || errorCode === 'P2025') {
        throw new Error('Tipo de vehículo no encontrado');
      }
      throw error;
    }
  }

  static async getServiceTypes(
    onlyActive = false,
  ): Promise<ServiceTypeCatalogItem[]> {
    return prisma.serviceTypeCatalog.findMany({
      where: onlyActive ? { isActive: true } : {},
      select: SERVICE_TYPE_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  static async createServiceType(data: any): Promise<ServiceTypeCatalogItem> {
    if (typeof data?.name !== 'string' || data.name.trim().length === 0) {
      throw new Error('El nombre del tipo de servicio es obligatorio');
    }
    const code = parseServiceTypeCode(data?.code);

    const existing = await prisma.serviceTypeCatalog.findUnique({
      where: { code },
      select: { id: true },
    });
    if (existing) {
      throw new Error('Ya existe un tipo de servicio con ese código');
    }

    try {
      return await prisma.serviceTypeCatalog.create({
        data: {
          name: data.name.trim(),
          code,
          description:
            typeof data?.description === 'string' ? data.description : '',
          isActive: true,
        },
        select: SERVICE_TYPE_SELECT,
      });
    } catch (error) {
      if (getPrismaErrorCode(error) === 'P2002') {
        throw new Error('Ya existe un tipo de servicio con ese código');
      }
      throw error;
    }
  }

  static async updateServiceType(
    id: string,
    data: any,
  ): Promise<ServiceTypeCatalogItem> {
    if (!isValidUuid(id)) {
      throw new Error('Tipo de servicio no encontrado');
    }

    let existing: ServiceTypeCatalogItem | null = null;
    try {
      existing = await prisma.serviceTypeCatalog.findUnique({
        where: { id },
        select: SERVICE_TYPE_SELECT,
      });
    } catch (error) {
      if (getPrismaErrorCode(error) === 'P2023') {
        throw new Error('Tipo de servicio no encontrado');
      }
      throw error;
    }

    if (!existing) {
      throw new Error('Tipo de servicio no encontrado');
    }

    const updateData: Prisma.ServiceTypeCatalogUpdateInput = {};

    if (data?.name !== undefined) {
      if (typeof data.name !== 'string' || data.name.trim().length === 0) {
        throw new Error('El nombre del tipo de servicio es obligatorio');
      }
      updateData.name = data.name.trim();
    }

    if (data?.code !== undefined) {
      const nextCode = parseServiceTypeCode(data.code);
      if (nextCode !== existing.code) {
        const duplicate = await prisma.serviceTypeCatalog.findUnique({
          where: { code: nextCode },
          select: { id: true },
        });
        if (duplicate) {
          throw new Error('Ya existe un tipo de servicio con ese código');
        }
      }
      updateData.code = nextCode;
    }

    if (data?.description !== undefined) {
      updateData.description =
        typeof data.description === 'string' ? data.description : '';
    }

    if (data?.isActive !== undefined) {
      if (typeof data.isActive !== 'boolean') {
        throw new Error('El estado isActive debe ser booleano');
      }
      updateData.isActive = data.isActive;
    }

    try {
      return await prisma.serviceTypeCatalog.update({
        where: { id },
        data: updateData,
        select: SERVICE_TYPE_SELECT,
      });
    } catch (error) {
      const errorCode = getPrismaErrorCode(error);
      if (errorCode === 'P2002') {
        throw new Error('Ya existe un tipo de servicio con ese código');
      }
      if (errorCode === 'P2023' || errorCode === 'P2025') {
        throw new Error('Tipo de servicio no encontrado');
      }
      throw error;
    }
  }

  static async deleteServiceType(id: string): Promise<ServiceTypeCatalogItem> {
    if (!isValidUuid(id)) {
      throw new Error('Tipo de servicio no encontrado');
    }

    try {
      const existing = await prisma.serviceTypeCatalog.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!existing) {
        throw new Error('Tipo de servicio no encontrado');
      }

      return await prisma.serviceTypeCatalog.update({
        where: { id },
        data: { isActive: false },
        select: SERVICE_TYPE_SELECT,
      });
    } catch (error) {
      const errorCode = getPrismaErrorCode(error);
      if (errorCode === 'P2023' || errorCode === 'P2025') {
        throw new Error('Tipo de servicio no encontrado');
      }
      throw error;
    }
  }
}
