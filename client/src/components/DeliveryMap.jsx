
/* eslint-disable react-hooks/exhaustive-deps */
import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";

const riderIcon = L.divIcon({
  className: "healtrack-map-icon",
  html: `<div style="
    width:40px;height:40px;display:grid;place-items:center;
    border:3px solid white;border-radius:50%;
    background:#2864e8;color:white;font-size:20px;
    box-shadow:0 3px 14px #102b5260;">🏍️</div>`,
  iconSize: [40, 40],
  iconAnchor: [20, 20],
});

const pickupIcon = L.divIcon({
  className: "healtrack-map-icon",
  html: `<div style="
    width:32px;height:32px;display:grid;place-items:center;
    border:3px solid white;border-radius:50%;
    background:#12a78b;color:white;font-weight:900;
    box-shadow:0 2px 12px #0004;">P</div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});

const destinationIcon = L.divIcon({
  className: "healtrack-map-icon",
  html: `<div style="
    width:32px;height:32px;display:grid;place-items:center;
    border:3px solid white;border-radius:50%;
    background:#e34b58;color:white;font-weight:900;
    box-shadow:0 2px 12px #0004;">D</div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});

function validPoint(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

// Fit the complete route when its endpoints or markers change.
function FitRoute({ points }) {
  const map = useMap();
  const firstFit = useRef(true);

  useEffect(() => {
    if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), {
        padding: [45, 45],
        maxZoom: 15,
      });
    } else if (points.length === 1) {
      map.setView(points[0], 14);
    }

    firstFit.current = false;
  }, [map, points]);

  return null;
}

// Do not pan on the first render; follow the rider on later updates.
function FollowRider({ position }) {
  const map = useMap();
  const previousPosition = useRef(null);

  useEffect(() => {
    if (!position) return;

    const changed =
      !previousPosition.current ||
      previousPosition.current[0] !== position[0] ||
      previousPosition.current[1] !== position[1];

    if (changed && previousPosition.current) {
      map.panTo(position, {
        animate: true,
        duration: 0.7,
      });
    }

    previousPosition.current = position;
  }, [position?.[0], position?.[1], map]);

  return null;
}

export default function DeliveryMap({
  location,
  pickupLocation,
  destinationLocation,
  routeCoordinates = [],
  routeProgress = 0,
  theme = "light",
}) {
  const lat = Number(location?.latitude);
  const lng = Number(location?.longitude);

  const riderValid =
    location?.latitude != null &&
    location?.longitude != null &&
    validPoint(lat, lng);

  const riderPosition = riderValid ? [lat, lng] : null;

  const pickupLat = Number(pickupLocation?.latitude);
  const pickupLng = Number(pickupLocation?.longitude);

  const destinationLat = Number(destinationLocation?.latitude);
  const destinationLng = Number(destinationLocation?.longitude);

  const pickupPosition = validPoint(pickupLat, pickupLng)
    ? [pickupLat, pickupLng]
    : null;

  const destinationPosition = validPoint(
    destinationLat,
    destinationLng
  )
    ? [destinationLat, destinationLng]
    : null;

  // Backend route coordinates are [longitude, latitude].
  const routePositions = useMemo(() => {
    if (!Array.isArray(routeCoordinates)) return [];

    return routeCoordinates
      .filter(
        (point) =>
          Array.isArray(point) &&
          point.length >= 2 &&
          validPoint(Number(point[1]), Number(point[0]))
      )
      .map((point) => [
        Number(point[1]),
        Number(point[0]),
      ]);
  }, [routeCoordinates]);

  const safeProgress = Math.max(
    0,
    Math.min(
      routePositions.length - 1,
      Number.isFinite(Number(routeProgress))
        ? Math.floor(Number(routeProgress))
        : 0
    )
  );

  const completedRoute = routePositions.slice(
    0,
    safeProgress + 1
  );

  const remainingRoute = routePositions.slice(safeProgress);

  // const fitPoints = [
  //   ...routePositions,
  //   ...(pickupPosition ? [pickupPosition] : []),
  //   ...(destinationPosition ? [destinationPosition] : []),
  // ];
  const fitPoints = useMemo(
  () => [
    ...routePositions,
    ...(pickupPosition ? [pickupPosition] : []),
    ...(destinationPosition ? [destinationPosition] : []),
  ],
  [
    routePositions,
    pickupPosition?.[0],
    pickupPosition?.[1],
    destinationPosition?.[0],
    destinationPosition?.[1],
  ]
);

  const center =
    pickupPosition ||
    destinationPosition ||
    riderPosition ||
    [26.4499, 74.6399];

  // const tileUrl =
  //   theme === "dark"
  //     ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
  //     : "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
  // Use OpenStreetMap tiles in both themes.
// This avoids the Carto API-key error.
const tileUrl = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

  return (
    <div className="healtrack-map-wrap">
      <MapContainer
        center={center}
        zoom={13}
        scrollWheelZoom={true}
        style={{
          height: "400px",
          width: "100%",
          borderRadius: "14px",
          background: "#e8edf2",
        }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url={tileUrl}
        />

        <FitRoute points={fitPoints} />

        {routePositions.length > 1 && (
          <Polyline
            positions={remainingRoute}
            pathOptions={{
              color: "#2864e8",
              weight: 5,
              opacity: 0.85,
              dashArray: "8 7",
            }}
          />
        )}

        {completedRoute.length > 1 && (
          <Polyline
            positions={completedRoute}
            pathOptions={{
              color: "#12a78b",
              weight: 6,
              opacity: 0.95,
            }}
          />
        )}

        {pickupPosition && (
          <Marker position={pickupPosition} icon={pickupIcon}>
            <Popup>
              <b>Pickup point</b>
              <br />
              {pickupLocation?.name || "Starting point"}
            </Popup>
          </Marker>
        )}

        {destinationPosition && (
          <Marker
            position={destinationPosition}
            icon={destinationIcon}
          >
            <Popup>
              <b>Delivery destination</b>
              <br />
              {destinationLocation?.name || "Destination"}
            </Popup>
          </Marker>
        )}

        {riderPosition && (
          <>
            <Marker position={riderPosition} icon={riderIcon}>
              <Popup>
                <b>HealTrack delivery rider</b>
                <br />
                Live rider position
              </Popup>
            </Marker>

            <FollowRider position={riderPosition} />
          </>
        )}
      </MapContainer>

      {!routePositions.length && (
        <div className="map-waiting-note">
          Route is not available yet. Waiting for route coordinates.
        </div>
      )}

      {!riderValid && (
        <div className="map-waiting-note">
          Rider is waiting for the delivery operator to start tracking.
        </div>
      )}

      <div className="map-legend">
        <span>
          <i className="map-dot map-dot--pickup" /> Pickup
        </span>
        <span>
          <i className="map-dot map-dot--rider" /> Rider
        </span>
        <span>
          <i className="map-dot map-dot--destination" /> Destination
        </span>
        <span>
          <i className="map-line" /> Route
        </span>
      </div>
    </div>
  );
}
