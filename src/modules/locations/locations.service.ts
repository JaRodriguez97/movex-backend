import { prisma } from '../../database';

export class LocationsService {
  /**
   * Get the current stored location for a user.
   * For DRIVER, returns current lat/lng from their profile.
   * For CLIENT, returns null (location is device-side only).
   */
  static async getCurrentLocation(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        driverProfile: {
          select: {
            currentLat: true,
            currentLng: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!user) throw new Error('Usuario no encontrado');

    if (user.role === 'DRIVER' && user.driverProfile) {
      return {
        latitude: user.driverProfile.currentLat,
        longitude: user.driverProfile.currentLng,
        timestamp: user.driverProfile.updatedAt,
      };
    }

    return { latitude: null, longitude: null, timestamp: null };
  }

  /**
   * Save a frequent address for a user.
   */
  static async saveLocation(userId: string, data: {
    type: string;
    alias?: string;
    addressLine?: string;
    latitude: number;
    longitude: number;
    additionalNotes?: string;
    isDefault?: boolean;
  }) {
    const { type, alias, addressLine, latitude, longitude, additionalNotes, isDefault } = data;

    // Validate AddressType enum
    const validTypes = ['HOME', 'WORK', 'FAVORITE', 'OTHER'];
    if (!validTypes.includes(type)) {
      throw new Error(`Tipo de dirección inválido. Use: ${validTypes.join(', ')}`);
    }

    // If marking as default, unset other defaults of same type first
    if (isDefault) {
      await prisma.userAddress.updateMany({
        where: { userId, type: type as any },
        data: { isDefault: false },
      });
    }

    const address = await prisma.userAddress.create({
      data: {
        userId,
        type: type as any,
        alias,
        addressLine,
        latitude,
        longitude,
        additionalNotes,
        isDefault: isDefault ?? false,
      },
    });

    return address;
  }

  /**
   * Get all frequent addresses for a user.
   */
  static async getFrequentLocations(userId: string) {
    const addresses = await prisma.userAddress.findMany({
      where: { userId },
      orderBy: [
        { isDefault: 'desc' },
        { createdAt: 'asc' },
      ],
    });
    return addresses;
  }

  /**
   * Update a frequent address for a user (ownership validated).
   */
  static async updateLocation(userId: string, id: string, data: {
    type?: string;
    alias?: string;
    addressLine?: string;
    latitude?: number;
    longitude?: number;
    additionalNotes?: string;
    isDefault?: boolean;
  }) {
    const existing = await prisma.userAddress.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      throw new Error('Dirección no encontrada o sin acceso');
    }

    // If marking as default, unset other defaults of same type first
    const targetType = data.type ?? existing.type;
    if (data.isDefault && targetType) {
      await prisma.userAddress.updateMany({
        where: { userId, type: targetType as any, id: { not: id } },
        data: { isDefault: false },
      });
    }

    const updated = await prisma.userAddress.update({
      where: { id },
      data: {
        ...(data.type && { type: data.type as any }),
        ...(data.alias !== undefined && { alias: data.alias }),
        ...(data.addressLine !== undefined && { addressLine: data.addressLine }),
        ...(data.latitude !== undefined && { latitude: data.latitude }),
        ...(data.longitude !== undefined && { longitude: data.longitude }),
        ...(data.additionalNotes !== undefined && { additionalNotes: data.additionalNotes }),
        ...(data.isDefault !== undefined && { isDefault: data.isDefault }),
      },
    });

    return updated;
  }

  /**
   * Delete a frequent address for a user (ownership validated).
   */
  static async deleteLocation(userId: string, id: string) {
    const existing = await prisma.userAddress.findFirst({
      where: { id, userId },
    });

    if (!existing) {
      throw new Error('Dirección no encontrada o sin acceso');
    }

    await prisma.userAddress.delete({ where: { id } });
    return { message: 'Dirección eliminada exitosamente' };
  }

  /**
   * Update driver's current position in their profile (used by driver app for real-time tracking).
   */
  static async updateDriverPosition(userId: string, latitude: number, longitude: number) {
    const driverProfile = await prisma.driverProfile.findUnique({
      where: { userId },
    });

    if (!driverProfile) throw new Error('Perfil de conductor no encontrado');

    const updated = await prisma.driverProfile.update({
      where: { userId },
      data: {
        currentLat: latitude,
        currentLng: longitude,
      },
    });

    return {
      latitude: updated.currentLat,
      longitude: updated.currentLng,
      updatedAt: updated.updatedAt,
    };
  }
}
