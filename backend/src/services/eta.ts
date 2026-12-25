export function toRadians(degrees: number) {
  return (degrees * Math.PI) / 180;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371; // earth radius in km
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export interface EtaInputs {
  prepMinutes: number;
  restaurantLat: number;
  restaurantLng: number;
  addressLat: number;
  addressLng: number;
  travelSpeedKmh: number;
}

export function calculateETA(inputs: EtaInputs) {
  const distanceKm = haversineKm(
    inputs.restaurantLat,
    inputs.restaurantLng,
    inputs.addressLat,
    inputs.addressLng
  );
  const travelMinutes = (distanceKm / inputs.travelSpeedKmh) * 60;
  const etaMinutes = Math.ceil(inputs.prepMinutes + travelMinutes);
  return {
    etaMinutes,
    prepMinutes: inputs.prepMinutes,
    travelMinutes: Math.ceil(travelMinutes),
    distanceKm: Math.round(distanceKm * 100) / 100,
    estimate: true,
  };
}
