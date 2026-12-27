import { getKnownCityCoordinates } from "../utils/cities.js";

const EARTH_RADIUS_KM = 6371;
// Simple deterministic urban courier speed assumption: ~20 km/h (3 min/km), min 5 min travel buffer.
const MINUTES_PER_KM = 3;
const MIN_TRAVEL_MINUTES = 5;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export interface EtaResult {
  etaAvailable: boolean;
  etaMinutes: number | null;
  prepMinutes: number | null;
  travelMinutes: number | null;
  distanceKm: number | null;
  message: string | null;
}

/**
 * Computes deterministic delivery ETA from dish prep time and distance-based travel time.
 * If the user's city is not one of the 6 dataset cities (e.g. "Jabalpur"), or does not match
 * the restaurant's city, we NEVER fabricate a delivery ETA.
 */
export function computeDeliveryEta(params: {
  userCity: string;
  restaurantCity: string;
  restaurantLat: number;
  restaurantLng: number;
  maxPrepMinutes: number;
}): EtaResult {
  const userCoords = getKnownCityCoordinates(params.userCity);
  if (!userCoords) {
    return {
      etaAvailable: false,
      etaMinutes: null,
      prepMinutes: params.maxPrepMinutes,
      travelMinutes: null,
      distanceKm: null,
      message: `Accurate delivery ETA is unavailable for '${params.userCity}' because location coordinates are not available for this city.`,
    };
  }

  if (params.userCity.trim().toLowerCase() !== params.restaurantCity.trim().toLowerCase()) {
    return {
      etaAvailable: false,
      etaMinutes: null,
      prepMinutes: params.maxPrepMinutes,
      travelMinutes: null,
      distanceKm: null,
      message: `Accurate delivery ETA is unavailable because restaurant is in ${params.restaurantCity} while profile city is ${params.userCity}.`,
    };
  }

  const distanceKm = Number(
    haversineDistanceKm(
      params.restaurantLat,
      params.restaurantLng,
      userCoords.lat,
      userCoords.lng,
    ).toFixed(2),
  );
  const travelMinutes = Math.max(MIN_TRAVEL_MINUTES, Math.round(distanceKm * MINUTES_PER_KM));
  const etaMinutes = params.maxPrepMinutes + travelMinutes;

  return {
    etaAvailable: true,
    etaMinutes,
    prepMinutes: params.maxPrepMinutes,
    travelMinutes,
    distanceKm,
    message: null,
  };
}
