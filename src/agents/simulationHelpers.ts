import { SwarmStateSnapshot } from '../shared/types';

export interface CompletedDeliveryInfo {
  orderId: string;
  vehicleCallsign: string;
  destinationName: string;
}

/**
 * Advances all active EN_ROUTE / REROUTED vehicles by `minutesStep` minutes,
 * interpolating geographic coordinates and marking delivered orders cleanly.
 */
export function advanceVehiclesInTransit(
  state: SwarmStateSnapshot,
  minutesStep: number
): CompletedDeliveryInfo[] {
  const zonesById = new Map(state.zones.map((z) => [z.id, z]));
  const deliveries: CompletedDeliveryInfo[] = [];

  for (const vehicle of state.vehicles) {
    if (vehicle.status !== 'EN_ROUTE' && vehicle.status !== 'REROUTED') continue;
    vehicle.remainingMinutes = Math.max(0, vehicle.remainingMinutes - minutesStep);

    const path = vehicle.activeRouteZoneIds;
    if (path.length >= 2 && vehicle.totalRouteMinutes > 0) {
      const progress = 1 - vehicle.remainingMinutes / vehicle.totalRouteMinutes;
      const clamped = Math.min(1, Math.max(0, progress));
      const segmentCount = path.length - 1;
      const scaled = clamped * segmentCount;
      const segIdx = Math.min(segmentCount - 1, Math.floor(scaled));
      const localT = scaled - segIdx;

      const fromZoneId = path[segIdx];
      const toZoneId = path[segIdx + 1];
      const fromZone = fromZoneId ? zonesById.get(fromZoneId) : undefined;
      const toZone = toZoneId ? zonesById.get(toZoneId) : undefined;
      if (fromZone && toZone) {
        vehicle.position = {
          lat: fromZone.position.lat + (toZone.position.lat - fromZone.position.lat) * localT,
          lng: fromZone.position.lng + (toZone.position.lng - fromZone.position.lng) * localT,
          x: Math.round(fromZone.position.x + (toZone.position.x - fromZone.position.x) * localT),
          y: Math.round(fromZone.position.y + (toZone.position.y - fromZone.position.y) * localT),
        };
        vehicle.currentZoneId = localT >= 0.5 ? toZone.id : fromZone.id;
      }
    }

    if (vehicle.remainingMinutes === 0) {
      const destinationId = path[path.length - 1];
      const destZone = destinationId ? zonesById.get(destinationId) : undefined;
      if (destZone) {
        vehicle.currentZoneId = destZone.id;
        vehicle.position = { ...destZone.position };
      }

      const order = state.orders.find((o) => o.id === vehicle.assignedOrderId);
      vehicle.status = 'IDLE';
      vehicle.activeRouteZoneIds = [];
      vehicle.activeRouteEdgeIds = [];
      vehicle.totalRouteMinutes = 0;

      if (order) {
        const otherActive = state.vehicles.some(
          (v) => v.assignedOrderId === order.id && v.id !== vehicle.id && v.status !== 'IDLE'
        );
        if (!otherActive && (order.status === 'DISPATCHED' || order.status === 'PARTIAL_DISPATCH')) {
          order.status = 'DELIVERED';
        }
        deliveries.push({
          orderId: order.id,
          vehicleCallsign: vehicle.callsign,
          destinationName: destZone?.name ?? destinationId ?? 'Destination',
        });
      }
      vehicle.assignedOrderId = undefined;
    }
  }

  return deliveries;
}
