
/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar.jsx";
import DeliveryMap from "../components/DeliveryMap.jsx";
// import { API_BASE, request } from "../lib/api.js";
import { request } from "../lib/api.js";

// const ORDERS = `${API_BASE}/api/orders`;
const ORDERS = "/api/orders";

const money = (value) => `₹${Number(value || 0).toFixed(2)}`;

const STATUSES = [
  "Placed",
  "Confirmed",
  "Preparing",
  "Out for Delivery",
  "Delivered",
];

// Five predefined delivery destinations in the Ajmer–Pushkar service area.
// These are destination suggestions; pickup remains the backend's Ajmer hub.
const SERVICE_LOCATIONS = [
  {
    id: "ajmer-railway",
    name: "Ajmer Railway Station",
    area: "Ajmer",
    latitude: 26.4581,
    longitude: 74.6390,
  },
  {
    id: "dargah-sharif",
    name: "Dargah Sharif",
    area: "Ajmer",
    latitude: 26.4598,
    longitude: 74.6280,
  },
  {
    id: "ana-sagar",
    name: "Ana Sagar Lake",
    area: "Ajmer",
    latitude: 26.4786,
    longitude: 74.6320,
  },
  {
    id: "pushkar-lake",
    name: "Pushkar Lake",
    area: "Pushkar",
    latitude: 26.4897,
    longitude: 74.5511,
  },
  {
    id: "brahma-temple",
    name: "Brahma Temple",
    area: "Pushkar",
    latitude: 26.4885,
    longitude: 74.5540,
  },
];

function getOrder(data) {
  return data?.order || data?.data?.order || data?.data || data || null;
}

export default function CustomerFlow({ view, theme, onToggleTheme }) {
  const navigate = useNavigate();

  const [order, setOrder] = useState(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [deliveryType, setDeliveryType] = useState("Parcel delivery");

  const [selected, setSelected] = useState(null);
  const [method, setMethod] = useState("UPI");

  const [busy, setBusy] = useState(false);
  const [loadingOrder, setLoadingOrder] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Filter the five available locations using the customer's search.
  const suggestions = useMemo(() => {
    const query = address.trim().toLowerCase();

    if (!query) return SERVICE_LOCATIONS;

    return SERVICE_LOCATIONS.filter((location) =>
      `${location.name} ${location.area}`.toLowerCase().includes(query)
    );
  }, [address]);

  const loadOrder = useCallback(async (id) => {
    if (!id) return null;

    setLoadingOrder(true);

    try {
      const data = await request(`${ORDERS}/${id}`);
      const loadedOrder = getOrder(data);

      if (loadedOrder) {
        setOrder(loadedOrder);
        return loadedOrder;
      }

      throw new Error("Order details were not returned by the server.");
    } finally {
      setLoadingOrder(false);
    }
  }, []);

  // Load the current booking when the customer opens checkout/payment/tracking.
  
  
  useEffect(() => {
  // No need to load an existing order on the new booking page.
  if (view === "order") {
    setError("");
    return;
  }

  const id = sessionStorage.getItem("healtrack_current_order_id");

  if (!id) {
    setOrder(null);
    return;
  }

  loadOrder(id).catch((err) => {
    setError(err.message || "Unable to load order.");

    // Remove an invalid or unavailable saved order reference.
    if (err.status === 404) {
      sessionStorage.removeItem("healtrack_current_order_id");
      setOrder(null);
    }
  });
}, [view, loadOrder]);
  // Refresh the tracking information every three seconds.
  useEffect(() => {
    if (view !== "track" || !order?._id) return undefined;

    let active = true;
    let refreshing = false;

    const refresh = async () => {
      if (refreshing) return;

      refreshing = true;

      try {
        const data = await request(`${ORDERS}/tracking/${order._id}`);

        if (active) {
          const latestOrder = getOrder(data);
          if (latestOrder) setOrder(latestOrder);
          setError("");
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        refreshing = false;
      }
    };

    refresh();

    const timer = setInterval(refresh, 3000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [view, order?._id]);

  function chooseLocation(location) {
    setSelected(location);
    setAddress(location.name);
    setError("");
  }

  function changeAddress(value) {
    setAddress(value);
    setSelected(null);
    setError("");
  }

  async function createOrder(event) {
    event.preventDefault();
    setError("");
    setNotice("");

    if (!name.trim()) {
      setError("Please enter your name.");
      return;
    }

    if (!/^[6-9][0-9]{9}$/.test(phone.trim())) {
      setError("Please enter a valid 10-digit mobile number.");
      return;
    }

    if (!selected) {
      setError("Please select one of the five suggested delivery locations.");
      return;
    }

    setBusy(true);

    try {
      const data = await request(ORDERS, {
        method: "POST",
        body: JSON.stringify({
          customerName: name.trim(),
          customerPhone: phone.trim(),
          deliveryAddress: selected.name,
          deliveryType,
          destinationLatitude: selected.latitude,
          destinationLongitude: selected.longitude,
        }),
      });

      const createdOrder = getOrder(data);

      if (!createdOrder?._id) {
        throw new Error(
          data?.message || "The server did not return a valid order."
        );
      }

      setOrder(createdOrder);

      sessionStorage.setItem(
        "healtrack_current_order_id",
        createdOrder._id
      );

      navigate("/checkout");
    } catch (err) {
      setError(err.message || "Unable to create delivery order.");
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!order?._id) {
      setError("Please create an order first.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const data = await request(`${ORDERS}/${order._id}/payment`, {
        method: "POST",
        body: JSON.stringify({
          paymentMethod: method,
        }),
      });

      const updatedOrder = getOrder(data);

      if (updatedOrder) setOrder(updatedOrder);

      setNotice(data?.message || "Payment selection updated.");
    } catch (err) {
      setError(err.message || "Payment could not be processed.");
    } finally {
      setBusy(false);
    }
  }

  function startTracking() {
    if (!order?._id) {
      setError("No order is available to track.");
      return;
    }

    const paymentAllowed =
      order.paymentStatus === "Paid" ||
      order.paymentMethod === "Cash on Delivery";

    if (!paymentAllowed) {
      setError("Please complete payment or select Cash on Delivery first.");
      return;
    }

    // The customer can view tracking.
    // An authorized delivery operator starts the rider simulation.
    navigate("/track");
  }

  const title = {
    order: "Book a delivery",
    checkout: "Review your delivery",
    payment: "Payment status",
    track: "Track your order",
  }[view] || "HealTrack Delivery";

  const statusIndex = STATUSES.indexOf(order?.status);

  const paymentAllowed =
    order?.paymentStatus === "Paid" ||
    order?.paymentMethod === "Cash on Delivery";

  // const simulationRunning =
  //   Boolean(order?.simulationRunning) ||
  //   Boolean(order?.tracking?.simulationRunning);
  const simulationRunning =
    Boolean(order?.simulationRunning) ||
    Boolean(order?.tracking?.simulationActive) ||
    Boolean(order?.tracking?.simulationRunning);

  // The backend's activeIncident field is authoritative when supplied.
  // A recovered incident must not remain as an active customer notification.
  // Use legacy fields only when the backend has not supplied activeIncident.
  const customerImpact = order?.customerImpact || {};
  const hasActiveIncidentContract = Object.prototype.hasOwnProperty.call(
    customerImpact,
    "activeIncident"
  );
  const activeCustomerEvent = customerImpact.activeIncident || null;
  const isRecoveredIncident = (incident) =>
    String(incident?.status || "").toLowerCase() === "recovered";

  const legacyTrackingIncident = [
    order?.tracking?.incident,
    order?.activeIncident,
  ].find((incident) => incident && !isRecoveredIncident(incident));

  const rawTrackingIncident = hasActiveIncidentContract
    ? (activeCustomerEvent && !isRecoveredIncident(activeCustomerEvent)
        ? activeCustomerEvent
        : null)
    : (legacyTrackingIncident || null);

  const trackingIncident = rawTrackingIncident
    ? {
        ...rawTrackingIncident,
        incidentType:
          rawTrackingIncident.incidentType || rawTrackingIncident.type || "",
        customerMessage:
          rawTrackingIncident.customerMessage || rawTrackingIncident.message || "",
        verification:
          rawTrackingIncident.verification ||
          (rawTrackingIncident.verified
            ? { passed: true }
            : undefined),
      }
    : null;

  const customerEvents = Array.isArray(customerImpact.events)
    ? customerImpact.events
    : [];

  const systemNotice = order?.systemNotice || null;
  const systemNoticeStatus = String(systemNotice?.status || "").toLowerCase();
  // Keep normal service notices, but hide a failure notice after recovery.
  const customerSystemNotice =
    systemNotice && systemNoticeStatus !== "recovered" ? systemNotice : null;

  const routeReliability = order?.routeReliability || {};
  const routeDegraded = routeReliability.degraded === true;
  const incidentTypeLabels = {
    rider_tracking_stale: "Rider tracking",
    external_route_service_failure: "Route service",
    database_operation_failure: "Order data service",
    invalid_tracking_data: "Location data validation",
  };
  const incidentLabel = incidentTypeLabels[trackingIncident?.incidentType || trackingIncident?.type] ||
    trackingIncident?.service || "Delivery service";
  const incidentStatus = String(trackingIncident?.status || "").toLowerCase();
  const incidentInProgress = [
    "detected",
    "diagnosing",
    "awaiting_approval",
    "approved",
    "recovering",
    "verifying",
    "degraded",
    "failed",
  ].includes(incidentStatus);

  return (
    <div className="customer-shell">
      <Navbar theme={theme} onToggleTheme={onToggleTheme} />

      <main className="customer-flow">
        <div className="customer-flow__inner">

          <div className="customer-flow__heading">
            <span className="eyebrow">
              HEALTRACK DELIVERY · AJMER–PUSHKAR
            </span>

            <h1>{title}</h1>

            <p>
              Book your delivery, complete checkout and follow
              your delivery journey.
            </p>
          </div>

          <div className="customer-steps">
            <span className={view === "order" ? "active" : "done"}>
              01 Booking
            </span>

            <span
              className={
                view === "checkout"
                  ? "active"
                  : ["payment", "track"].includes(view)
                    ? "done"
                    : ""
              }
            >
              02 Checkout
            </span>

            <span
              className={
                view === "payment"
                  ? "active"
                  : view === "track"
                    ? "done"
                    : ""
              }
            >
              03 Payment
            </span>

            <span className={view === "track" ? "active" : ""}>
              04 Tracking
            </span>
          </div>

          {error && (
            <div className="customer-alert error" role="alert">
              {error}
            </div>
          )}

          {notice && (
            <div className="customer-alert success" role="status">
              {notice}
            </div>
          )}

          {/* BOOKING */}
          {view === "order" && (
            <section className="customer-card">
              <div className="customer-card__head">
                <div>
                  <h2>Delivery details</h2>
                  <p>
                    Select one of our available Ajmer–Pushkar
                    delivery destinations.
                  </p>
                </div>
                <span>01</span>
              </div>

              <form onSubmit={createOrder} className="customer-form">

                <label>
                  Customer name

                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    minLength={2}
                    placeholder="Enter full name"
                  />
                </label>

                <label>
                  Mobile number

                  <input
                    value={phone}
                    onChange={(e) =>
                      setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
                    }
                    required
                    pattern="[6-9][0-9]{9}"
                    inputMode="numeric"
                    placeholder="10-digit mobile number"
                  />
                </label>

                <label className="wide">
                  Pickup location

                  <input
                    value="Ajmer Delivery Hub"
                    readOnly
                    aria-readonly="true"
                  />

                  <small>
                    Your delivery starts from the configured Ajmer hub.
                  </small>
                </label>

                <label className="wide">
                  Search delivery destination

                  <input
                    value={address}
                    onChange={(e) => changeAddress(e.target.value)}
                    required
                    placeholder="Search Ajmer or Pushkar locations"
                    autoComplete="off"
                  />

                  {!selected && (
                    <div className="customer-suggestions">
                      <p>
                        {address.trim()
                          ? "Matching service locations"
                          : "Choose a suggested destination"}
                      </p>

                      {suggestions.length > 0 ? (
                        suggestions.map((location) => (
                          <button
                            type="button"
                            key={location.id}
                            onClick={() => chooseLocation(location)}
                          >
                            <span>
                              <b>{location.name}</b>
                              <small>{location.area}, Rajasthan</small>
                            </span>

                            <span aria-hidden="true">→</span>
                          </button>
                        ))
                      ) : (
                        <p>
                          No matching location. Try Ajmer Railway Station,
                          Dargah Sharif, Ana Sagar Lake, Pushkar Lake
                          or Brahma Temple.
                        </p>
                      )}
                    </div>
                  )}

                  {selected && (
                    <div className="selected-location">
                      <span>
                        ✓ Selected: <b>{selected.name}</b>
                        {" · "}{selected.area}
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          setSelected(null);
                          setAddress("");
                        }}
                      >
                        Change
                      </button>
                    </div>
                  )}
                </label>

                <label className="wide">
                  Delivery type

                  <select
                    value={deliveryType}
                    onChange={(e) => setDeliveryType(e.target.value)}
                  >
                    <option>Parcel delivery</option>
                    <option>Document delivery</option>
                    <option>Food delivery</option>
                    <option>Grocery delivery</option>
                  </select>
                </label>

                <div className="customer-form__footer">
                  <span>
                    Demo service · No real payment is collected
                  </span>

                  <button
                    className="customer-primary"
                    type="submit"
                    disabled={busy || !selected}
                  >
                    {busy ? "Creating order…" : "Create delivery →"}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* CHECKOUT */}
          {view === "checkout" && (
            <section className="customer-card">
              <div className="customer-card__head">
                <div>
                  <h2>Order summary</h2>
                  <p>
                    Review your delivery before continuing to payment.
                  </p>
                </div>
                <span>02</span>
              </div>

              {loadingOrder ? (
                <p>Loading your order…</p>
              ) : order ? (
                <>
                  {routeDegraded && !trackingIncident && (
                    <section className="customer-alert error customer-incident-alert" role="status" aria-live="polite">
                      <div className="customer-incident-alert__title">
                        <strong>Route service temporarily degraded</strong>
                        <span>FALLBACK ROUTE ACTIVE</span>
                      </div>
                      <p>
                        The route provider is temporarily unavailable. HealTrack is using its available fallback route information while the delivery continues. Your order and last confirmed rider location remain available.
                      </p>
                      {routeReliability.source && <small>Route source: {routeReliability.source}</small>}
                    </section>
                  )}

                  {customerSystemNotice && (
                    <section
                      className={`customer-alert ${customerSystemNotice.status === "recovered" ? "success" : "error"} customer-incident-alert`}
                      role="status"
                      aria-live="polite"
                    >
                      <div className="customer-incident-alert__title">
                        <strong>
                          {customerSystemNotice.status === "recovered"
                            ? "Platform service recovery verified"
                            : "Platform service notice"}
                        </strong>
                        <span>{String(customerSystemNotice.status || "notice").replaceAll("_", " ").toUpperCase()}</span>
                      </div>
                      <p>{customerSystemNotice.message}</p>
                      {customerSystemNotice.detectedAt && (
                        <small>Recorded at {new Date(customerSystemNotice.detectedAt).toLocaleTimeString()}</small>
                      )}
                    </section>
                  )}

                  {trackingIncident && incidentInProgress && (
                    <section
                      className="customer-alert error customer-incident-alert"
                      role="status"
                      aria-live="polite"
                    >
                      <div className="customer-incident-alert__title">
                        <strong>
                          {trackingIncident?.incidentType === "invalid_tracking_data"
                            ? "Location data validation notice"
                            : `${incidentLabel} issue ${incidentStatus === "awaiting_approval" ? "awaiting admin approval" : incidentStatus === "recovering" || incidentStatus === "verifying" ? "being repaired" : "detected"}`}
                        </strong>
                        <span>{String(trackingIncident.status || "").replaceAll("_", " ").toUpperCase()}</span>
                      </div>
                      <p>
                        {trackingIncident.customerMessage || "We have detected a temporary issue affecting your delivery service. Your order is safe; the last confirmed delivery information is shown while our operations team investigates and restores the service."}
                      </p>
                      {trackingIncident.detectedAt && (
                        <small>Detected at {new Date(trackingIncident.detectedAt).toLocaleTimeString()}</small>
                      )}
                    </section>
                  )}

                  <div className="customer-summary">
                    <div>
                      <span>Order reference</span>
                      <b>{order.orderNumber || order._id}</b>
                    </div>

                    <div>
                      <span>Customer</span>
                      <b>{order.customerName}</b>
                    </div>

                    <div>
                      <span>Pickup</span>
                      <b>Ajmer Delivery Hub</b>
                    </div>

                    <div>
                      <span>Delivery address</span>
                      <b>{order.deliveryAddress}</b>
                    </div>

                    <div>
                      <span>Delivery type</span>
                      <b>{order.deliveryType}</b>
                    </div>

                    <div>
                      <span>Estimated route</span>
                      <b>
                        {order.distanceKm ?? "—"} km ·{" "}
                        {order.estimatedDeliveryMinutes ?? "—"} min
                      </b>
                    </div>

                    <div>
                      <span>Delivery fee</span>
                      <b>{money(order.deliveryFee)}</b>
                    </div>

                    <div className="total">
                      <span>Total payable</span>
                      <b>{money(order.totalAmount)}</b>
                    </div>
                  </div>

                  <div className="customer-actions">
                    <Link className="customer-secondary" to="/order">
                      New booking
                    </Link>

                    <Link className="customer-primary" to="/payment">
                      Continue to payment →
                    </Link>
                  </div>
                </>
              ) : (
                <Empty />
              )}
            </section>
          )}

          {/* PAYMENT */}
          {view === "payment" && (
            <section className="customer-card">
              <div className="customer-card__head">
                <div>
                  <h2>
                    {order?.paymentStatus === "Paid"
                      ? "Payment confirmed"
                      : "Choose payment method"}
                  </h2>

                  <p>
                    Payment processing is simulated in this demo.
                  </p>
                </div>

                <span>03</span>
              </div>

              {loadingOrder ? (
                <p>Loading your order…</p>
              ) : order ? (
                <>
                  {order.paymentStatus === "Paid" ? (
                    <div className="payment-success">
                      <strong>✓</strong>
                      <h3>Demo payment successful</h3>
                      <p>
                        {order.orderNumber} · {money(order.totalAmount)}
                        {" · "}{order.paymentMethod}
                      </p>
                    </div>
                  ) : order.paymentMethod === "Cash on Delivery" ? (
                    <div className="payment-success">
                      <strong>✓</strong>
                      <h3>Cash on delivery selected</h3>
                      <p>
                        {order.orderNumber} · Collect{" "}
                        {money(order.totalAmount)} at the doorstep.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="customer-payment-methods">
                        {["UPI", "Card", "Cash on Delivery"].map((value) => (
                          <button
                            type="button"
                            className={method === value ? "selected" : ""}
                            key={value}
                            onClick={() => setMethod(value)}
                          >
                            <b>{value}</b>

                            <span>
                              {value === "UPI"
                                ? "Simulated UPI payment"
                                : value === "Card"
                                  ? "Simulated card payment"
                                  : "Collect at doorstep"}
                            </span>
                          </button>
                        ))}
                      </div>

                      <div className="customer-summary">
                        <div className="total">
                          <span>Amount payable</span>
                          <b>{money(order.totalAmount)}</b>
                        </div>
                      </div>

                      <button
                        className="customer-primary full"
                        type="button"
                        disabled={busy}
                        onClick={pay}
                      >
                        {busy
                          ? "Processing…"
                          : method === "Cash on Delivery"
                            ? "Confirm cash on delivery →"
                            : "Simulate successful payment →"}
                      </button>
                    </>
                  )}

                  {paymentAllowed && (
                    <button
                      className="customer-primary full"
                      type="button"
                      disabled={busy}
                      onClick={startTracking}
                    >
                      Continue to live tracking →
                    </button>
                  )}
                </>
              ) : (
                <Empty />
              )}
            </section>
          )}

          {/* LIVE TRACKING */}
          {view === "track" && (
            <section className="customer-card">
              <div className="customer-card__head">
                <div>
                  <h2>Live delivery progress</h2>
                  <p>
                    Tracking information refreshes from the backend
                    every three seconds.
                  </p>
                </div>

                <span className="live-chip">
                  ● {order?.tracking?.state || "CONNECTING"}
                </span>
              </div>

              {loadingOrder && !order ? (
                <p>Loading tracking information…</p>
              ) : order ? (
                <>
                  {routeDegraded && !trackingIncident && (
                    <section className="customer-alert error customer-incident-alert" role="status" aria-live="polite">
                      <div className="customer-incident-alert__title">
                        <strong>Route service temporarily degraded</strong>
                        <span>FALLBACK ROUTE ACTIVE</span>
                      </div>
                      <p>
                        The route provider is temporarily unavailable. HealTrack is using available fallback route information while delivery continues.
                      </p>
                    </section>
                  )}

                  {customerSystemNotice && (
                    <section
                      className={`customer-alert ${customerSystemNotice.status === "recovered" ? "success" : "error"} customer-incident-alert`}
                      role="status"
                      aria-live="polite"
                    >
                      <div className="customer-incident-alert__title">
                        <strong>{customerSystemNotice.status === "recovered" ? "Platform service recovery verified" : "Platform service notice"}</strong>
                        <span>{String(customerSystemNotice.status || "notice").replaceAll("_", " ").toUpperCase()}</span>
                      </div>
                      <p>{customerSystemNotice.message}</p>
                      {customerSystemNotice.detectedAt && <small>Recorded at {new Date(customerSystemNotice.detectedAt).toLocaleTimeString()}</small>}
                    </section>
                  )}

                  {trackingIncident && incidentInProgress && (
                    <section
                      className="customer-alert error customer-incident-alert"
                      role="status"
                      aria-live="polite"
                    >
                      <div className="customer-incident-alert__title">
                        <strong>
                          {trackingIncident.incidentType === "invalid_tracking_data"
                            ? "Location data validation notice"
                            : `${incidentLabel} issue ${incidentStatus === "awaiting_approval" ? "awaiting admin approval" : ["recovering", "verifying"].includes(incidentStatus) ? "being repaired" : "detected"}`}
                        </strong>
                        <span>{String(trackingIncident.status || "").replaceAll("_", " ").toUpperCase()}</span>
                      </div>
                      <p>{trackingIncident.customerMessage || "A temporary issue is affecting this delivery service. Your last confirmed delivery information is preserved."}</p>
                      {trackingIncident.detectedAt && <small>Detected at {new Date(trackingIncident.detectedAt).toLocaleTimeString()}</small>}
                    </section>
                  )}

                  {customerEvents.length > 0 && (
                    <section className="customer-impact-history" aria-label="Delivery service updates">
                      <div className="customer-impact-history__head">
                        <h3>Delivery service updates</h3>
                        <span>{customerEvents.length} update{customerEvents.length === 1 ? "" : "s"}</span>
                      </div>
                      <ul>
                        {customerEvents.map((event) => {
                          const eventType = event.type || event.incidentType;
                          const eventLabel =
                            incidentTypeLabels[eventType] || "Delivery service";
                          const eventRecovered =
                            event.status === "recovered" && event.verified === true;

                          return (
                            <li key={event.incidentId || `${eventType}-${event.detectedAt}`}>
                              <span className={eventRecovered ? "recovered" : "affected"}>
                                {eventRecovered ? "Recovered" : "Service update"}
                              </span>
                              <div>
                                <strong>{eventLabel}</strong>
                                <p>{event.message || "A delivery service update was recorded."}</p>
                                {event.detectedAt && (
                                  <small>
                                    {new Date(event.detectedAt).toLocaleString()}
                                  </small>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}

                  <div className="customer-summary">
                    <div>
                      <span>Order</span>
                      <b>{order.orderNumber || order._id}</b>
                    </div>

                    <div>
                      <span>Current status</span>
                      <b>{order.status || "Placed"}</b>
                    </div>

                    <div>
                      <span>Payment</span>
                      <b>
                        {order.paymentStatus} ·{" "}
                        {order.paymentMethod || "Not selected"}
                      </b>
                    </div>

                    <div>
                      <span>Rider latitude / longitude</span>
                      <b>
                        {order.location?.latitude?.toFixed?.(5) ?? "—"}
                        {" / "}
                        {order.location?.longitude?.toFixed?.(5) ?? "—"}
                      </b>
                    </div>

                    <div>
                      <span>Route progress</span>
                      <b>
                        {order.routeProgress || 0} /{" "}
                        {order.routeCoordinates?.length || 0} points
                      </b>
                    </div>
                  </div>

                  <div className="customer-live-map">
                    <div className="customer-live-map__head">
                      <div>
                        <h3>Delivery route</h3>
                        <p>
                          Ajmer Delivery Hub → {order.deliveryAddress}
                        </p>
                      </div>

                      <span className="live-chip">
                        ● {simulationRunning ? "RIDER MOVING" : "WAITING FOR RIDER"}
                      </span>
                    </div>

                    <DeliveryMap
                      location={order.location || order.pickupLocation}
                      pickupLocation={order.pickupLocation}
                      destinationLocation={order.destinationLocation}
                      routeCoordinates={order.routeCoordinates || []}
                      routeProgress={order.routeProgress || 0}
                      theme={theme}
                    />

                    {!simulationRunning && order.status !== "Delivered" && (
                      <p className="customer-footnote">
                        Your route is available. Rider movement starts automatically
                        after payment or Cash on Delivery is confirmed. If the rider
                        location is delayed, the last confirmed location remains visible.
                      </p>
                    )}
                  </div>

                  <div className="customer-progress">
                    {STATUSES.map((status, index) => (
                      <span
                        key={status}
                        className={
                          statusIndex >= 0 && index <= statusIndex
                            ? "done"
                            : ""
                        }
                      >
                        {status}
                      </span>
                    ))}
                  </div>

                  <p className="customer-footnote">
                    Tracking state: {order.tracking?.state || "Unavailable"}.
                    Last update:{" "}
                    {order.location?.updatedAt
                      ? new Date(order.location.updatedAt).toLocaleTimeString()
                      : "No location update yet"}.
                  </p>

                  <Link className="customer-secondary" to="/console">
                    View operations console →
                  </Link>
                </>
              ) : (
                <Empty />
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

function Empty() {
  return (
    <div className="customer-empty">
      <h3>No backend order loaded</h3>
      <p>Create a booking first, or return to the order form.</p>
      <Link className="customer-primary" to="/order">
        Book a delivery
      </Link>
    </div>
  );
}

// /* eslint-disable react-hooks/set-state-in-effect */
// import { useCallback, useEffect, useMemo, useState } from "react";
// import { Link, useNavigate } from "react-router-dom";
// import Navbar from "../components/Navbar.jsx";
// import DeliveryMap from "../components/DeliveryMap.jsx";
// // import { API_BASE, request } from "../lib/api.js";
// import { request } from "../lib/api.js";

// // const ORDERS = `${API_BASE}/api/orders`;
// const ORDERS = "/api/orders";

// const money = (value) => `₹${Number(value || 0).toFixed(2)}`;

// const STATUSES = [
//   "Placed",
//   "Confirmed",
//   "Preparing",
//   "Out for Delivery",
//   "Delivered",
// ];

// // Five predefined delivery destinations in the Ajmer–Pushkar service area.
// // These are destination suggestions; pickup remains the backend's Ajmer hub.
// const SERVICE_LOCATIONS = [
//   {
//     id: "ajmer-railway",
//     name: "Ajmer Railway Station",
//     area: "Ajmer",
//     latitude: 26.4581,
//     longitude: 74.6390,
//   },
//   {
//     id: "dargah-sharif",
//     name: "Dargah Sharif",
//     area: "Ajmer",
//     latitude: 26.4598,
//     longitude: 74.6280,
//   },
//   {
//     id: "ana-sagar",
//     name: "Ana Sagar Lake",
//     area: "Ajmer",
//     latitude: 26.4786,
//     longitude: 74.6320,
//   },
//   {
//     id: "pushkar-lake",
//     name: "Pushkar Lake",
//     area: "Pushkar",
//     latitude: 26.4897,
//     longitude: 74.5511,
//   },
//   {
//     id: "brahma-temple",
//     name: "Brahma Temple",
//     area: "Pushkar",
//     latitude: 26.4885,
//     longitude: 74.5540,
//   },
// ];

// function getOrder(data) {
//   return data?.order || data?.data?.order || data?.data || data || null;
// }

// export default function CustomerFlow({ view, theme, onToggleTheme }) {
//   const navigate = useNavigate();

//   const [order, setOrder] = useState(null);

//   const [name, setName] = useState("");
//   const [phone, setPhone] = useState("");
//   const [address, setAddress] = useState("");
//   const [deliveryType, setDeliveryType] = useState("Parcel delivery");

//   const [selected, setSelected] = useState(null);
//   const [method, setMethod] = useState("UPI");

//   const [busy, setBusy] = useState(false);
//   const [loadingOrder, setLoadingOrder] = useState(false);
//   const [error, setError] = useState("");
//   const [notice, setNotice] = useState("");

//   // Filter the five available locations using the customer's search.
//   const suggestions = useMemo(() => {
//     const query = address.trim().toLowerCase();

//     if (!query) return SERVICE_LOCATIONS;

//     return SERVICE_LOCATIONS.filter((location) =>
//       `${location.name} ${location.area}`.toLowerCase().includes(query)
//     );
//   }, [address]);

//   const loadOrder = useCallback(async (id) => {
//     if (!id) return null;

//     setLoadingOrder(true);

//     try {
//       const data = await request(`${ORDERS}/${id}`);
//       const loadedOrder = getOrder(data);

//       if (loadedOrder) {
//         setOrder(loadedOrder);
//         return loadedOrder;
//       }

//       throw new Error("Order details were not returned by the server.");
//     } finally {
//       setLoadingOrder(false);
//     }
//   }, []);

//   // Load the current booking when the customer opens checkout/payment/tracking.
  
  
//   useEffect(() => {
//   // No need to load an existing order on the new booking page.
//   if (view === "order") {
//     setError("");
//     return;
//   }

//   const id = sessionStorage.getItem("healtrack_current_order_id");

//   if (!id) {
//     setOrder(null);
//     return;
//   }

//   loadOrder(id).catch((err) => {
//     setError(err.message || "Unable to load order.");

//     // Remove an invalid or unavailable saved order reference.
//     if (err.status === 404) {
//       sessionStorage.removeItem("healtrack_current_order_id");
//       setOrder(null);
//     }
//   });
// }, [view, loadOrder]);
//   // Refresh the tracking information every three seconds.
//   useEffect(() => {
//     if (view !== "track" || !order?._id) return undefined;

//     let active = true;
//     let refreshing = false;

//     const refresh = async () => {
//       if (refreshing) return;

//       refreshing = true;

//       try {
//         const data = await request(`${ORDERS}/tracking/${order._id}`);

//         if (active) {
//           const latestOrder = getOrder(data);
//           if (latestOrder) setOrder(latestOrder);
//           setError("");
//         }
//       } catch (err) {
//         if (active) setError(err.message);
//       } finally {
//         refreshing = false;
//       }
//     };

//     refresh();

//     const timer = setInterval(refresh, 3000);

//     return () => {
//       active = false;
//       clearInterval(timer);
//     };
//   }, [view, order?._id]);

//   function chooseLocation(location) {
//     setSelected(location);
//     setAddress(location.name);
//     setError("");
//   }

//   function changeAddress(value) {
//     setAddress(value);
//     setSelected(null);
//     setError("");
//   }

//   async function createOrder(event) {
//     event.preventDefault();
//     setError("");
//     setNotice("");

//     if (!name.trim()) {
//       setError("Please enter your name.");
//       return;
//     }

//     if (!/^[6-9][0-9]{9}$/.test(phone.trim())) {
//       setError("Please enter a valid 10-digit mobile number.");
//       return;
//     }

//     if (!selected) {
//       setError("Please select one of the five suggested delivery locations.");
//       return;
//     }

//     setBusy(true);

//     try {
//       const data = await request(ORDERS, {
//         method: "POST",
//         body: JSON.stringify({
//           customerName: name.trim(),
//           customerPhone: phone.trim(),
//           deliveryAddress: selected.name,
//           deliveryType,
//           destinationLatitude: selected.latitude,
//           destinationLongitude: selected.longitude,
//         }),
//       });

//       const createdOrder = getOrder(data);

//       if (!createdOrder?._id) {
//         throw new Error(
//           data?.message || "The server did not return a valid order."
//         );
//       }

//       setOrder(createdOrder);

//       sessionStorage.setItem(
//         "healtrack_current_order_id",
//         createdOrder._id
//       );

//       navigate("/checkout");
//     } catch (err) {
//       setError(err.message || "Unable to create delivery order.");
//     } finally {
//       setBusy(false);
//     }
//   }

//   async function pay() {
//     if (!order?._id) {
//       setError("Please create an order first.");
//       return;
//     }

//     setBusy(true);
//     setError("");
//     setNotice("");

//     try {
//       const data = await request(`${ORDERS}/${order._id}/payment`, {
//         method: "POST",
//         body: JSON.stringify({
//           paymentMethod: method,
//         }),
//       });

//       const updatedOrder = getOrder(data);

//       if (updatedOrder) setOrder(updatedOrder);

//       setNotice(data?.message || "Payment selection updated.");
//     } catch (err) {
//       setError(err.message || "Payment could not be processed.");
//     } finally {
//       setBusy(false);
//     }
//   }

//   function startTracking() {
//     if (!order?._id) {
//       setError("No order is available to track.");
//       return;
//     }

//     const paymentAllowed =
//       order.paymentStatus === "Paid" ||
//       order.paymentMethod === "Cash on Delivery";

//     if (!paymentAllowed) {
//       setError("Please complete payment or select Cash on Delivery first.");
//       return;
//     }

//     // The customer can view tracking.
//     // An authorized delivery operator starts the rider simulation.
//     navigate("/track");
//   }

//   const title = {
//     order: "Book a delivery",
//     checkout: "Review your delivery",
//     payment: "Payment status",
//     track: "Track your order",
//   }[view] || "HealTrack Delivery";

//   const statusIndex = STATUSES.indexOf(order?.status);

//   const paymentAllowed =
//     order?.paymentStatus === "Paid" ||
//     order?.paymentMethod === "Cash on Delivery";

//   // const simulationRunning =
//   //   Boolean(order?.simulationRunning) ||
//   //   Boolean(order?.tracking?.simulationRunning);
//   const simulationRunning =
//     Boolean(order?.simulationRunning) ||
//     Boolean(order?.tracking?.simulationActive) ||
//     Boolean(order?.tracking?.simulationRunning);

//   // The tracking API is polled every three seconds. Render the incident that
//   // the backend attaches to this order so customers see the same lifecycle
//   // that administrators see in Incident Management / Recovery.
//   const trackingIncident = order?.tracking?.incident || order?.activeIncident || null;
//   const systemNotice = order?.systemNotice || null;
//   const routeReliability = order?.routeReliability || {};
//   const routeDegraded = routeReliability.degraded === true;
//   const incidentTypeLabels = {
//     rider_tracking_stale: "Rider tracking",
//     external_route_service_failure: "Route service",
//     database_operation_failure: "Order data service",
//     invalid_tracking_data: "Location data validation",
//   };
//   const incidentLabel = incidentTypeLabels[trackingIncident?.incidentType || trackingIncident?.type] ||
//     trackingIncident?.service || "Delivery service";
//   const incidentStatus = String(trackingIncident?.status || "").toLowerCase();
//   const incidentInProgress = [
//     "detected", "diagnosing", "awaiting_approval", "approved", "recovering", "verifying", "degraded", "failed",
//   ].includes(incidentStatus);
//   const incidentRecovered = incidentStatus === "recovered";

//   return (
//     <div className="customer-shell">
//       <Navbar theme={theme} onToggleTheme={onToggleTheme} />

//       <main className="customer-flow">
//         <div className="customer-flow__inner">

//           <div className="customer-flow__heading">
//             <span className="eyebrow">
//               HEALTRACK DELIVERY · AJMER–PUSHKAR
//             </span>

//             <h1>{title}</h1>

//             <p>
//               Book your delivery, complete checkout and follow
//               your delivery journey.
//             </p>
//           </div>

//           <div className="customer-steps">
//             <span className={view === "order" ? "active" : "done"}>
//               01 Booking
//             </span>

//             <span
//               className={
//                 view === "checkout"
//                   ? "active"
//                   : ["payment", "track"].includes(view)
//                     ? "done"
//                     : ""
//               }
//             >
//               02 Checkout
//             </span>

//             <span
//               className={
//                 view === "payment"
//                   ? "active"
//                   : view === "track"
//                     ? "done"
//                     : ""
//               }
//             >
//               03 Payment
//             </span>

//             <span className={view === "track" ? "active" : ""}>
//               04 Tracking
//             </span>
//           </div>

//           {error && (
//             <div className="customer-alert error" role="alert">
//               {error}
//             </div>
//           )}

//           {notice && (
//             <div className="customer-alert success" role="status">
//               {notice}
//             </div>
//           )}

//           {/* BOOKING */}
//           {view === "order" && (
//             <section className="customer-card">
//               <div className="customer-card__head">
//                 <div>
//                   <h2>Delivery details</h2>
//                   <p>
//                     Select one of our available Ajmer–Pushkar
//                     delivery destinations.
//                   </p>
//                 </div>
//                 <span>01</span>
//               </div>

//               <form onSubmit={createOrder} className="customer-form">

//                 <label>
//                   Customer name

//                   <input
//                     value={name}
//                     onChange={(e) => setName(e.target.value)}
//                     required
//                     minLength={2}
//                     placeholder="Enter full name"
//                   />
//                 </label>

//                 <label>
//                   Mobile number

//                   <input
//                     value={phone}
//                     onChange={(e) =>
//                       setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))
//                     }
//                     required
//                     pattern="[6-9][0-9]{9}"
//                     inputMode="numeric"
//                     placeholder="10-digit mobile number"
//                   />
//                 </label>

//                 <label className="wide">
//                   Pickup location

//                   <input
//                     value="Ajmer Delivery Hub"
//                     readOnly
//                     aria-readonly="true"
//                   />

//                   <small>
//                     Your delivery starts from the configured Ajmer hub.
//                   </small>
//                 </label>

//                 <label className="wide">
//                   Search delivery destination

//                   <input
//                     value={address}
//                     onChange={(e) => changeAddress(e.target.value)}
//                     required
//                     placeholder="Search Ajmer or Pushkar locations"
//                     autoComplete="off"
//                   />

//                   {!selected && (
//                     <div className="customer-suggestions">
//                       <p>
//                         {address.trim()
//                           ? "Matching service locations"
//                           : "Choose a suggested destination"}
//                       </p>

//                       {suggestions.length > 0 ? (
//                         suggestions.map((location) => (
//                           <button
//                             type="button"
//                             key={location.id}
//                             onClick={() => chooseLocation(location)}
//                           >
//                             <span>
//                               <b>{location.name}</b>
//                               <small>{location.area}, Rajasthan</small>
//                             </span>

//                             <span aria-hidden="true">→</span>
//                           </button>
//                         ))
//                       ) : (
//                         <p>
//                           No matching location. Try Ajmer Railway Station,
//                           Dargah Sharif, Ana Sagar Lake, Pushkar Lake
//                           or Brahma Temple.
//                         </p>
//                       )}
//                     </div>
//                   )}

//                   {selected && (
//                     <div className="selected-location">
//                       <span>
//                         ✓ Selected: <b>{selected.name}</b>
//                         {" · "}{selected.area}
//                       </span>

//                       <button
//                         type="button"
//                         onClick={() => {
//                           setSelected(null);
//                           setAddress("");
//                         }}
//                       >
//                         Change
//                       </button>
//                     </div>
//                   )}
//                 </label>

//                 <label className="wide">
//                   Delivery type

//                   <select
//                     value={deliveryType}
//                     onChange={(e) => setDeliveryType(e.target.value)}
//                   >
//                     <option>Parcel delivery</option>
//                     <option>Document delivery</option>
//                     <option>Food delivery</option>
//                     <option>Grocery delivery</option>
//                   </select>
//                 </label>

//                 <div className="customer-form__footer">
//                   <span>
//                     Demo service · No real payment is collected
//                   </span>

//                   <button
//                     className="customer-primary"
//                     type="submit"
//                     disabled={busy || !selected}
//                   >
//                     {busy ? "Creating order…" : "Create delivery →"}
//                   </button>
//                 </div>
//               </form>
//             </section>
//           )}

//           {/* CHECKOUT */}
//           {view === "checkout" && (
//             <section className="customer-card">
//               <div className="customer-card__head">
//                 <div>
//                   <h2>Order summary</h2>
//                   <p>
//                     Review your delivery before continuing to payment.
//                   </p>
//                 </div>
//                 <span>02</span>
//               </div>

//               {loadingOrder ? (
//                 <p>Loading your order…</p>
//               ) : order ? (
//                 <>
//                   {routeDegraded && !trackingIncident && (
//                     <section className="customer-alert error customer-incident-alert" role="status" aria-live="polite">
//                       <div className="customer-incident-alert__title">
//                         <strong>Route service temporarily degraded</strong>
//                         <span>FALLBACK ROUTE ACTIVE</span>
//                       </div>
//                       <p>
//                         The route provider is temporarily unavailable. HealTrack is using its available fallback route information while the delivery continues. Your order and last confirmed rider location remain available.
//                       </p>
//                       {routeReliability.source && <small>Route source: {routeReliability.source}</small>}
//                     </section>
//                   )}

//                   {systemNotice && (
//                     <section
//                       className={`customer-alert ${systemNotice.status === "recovered" ? "success" : "error"} customer-incident-alert`}
//                       role="status"
//                       aria-live="polite"
//                     >
//                       <div className="customer-incident-alert__title">
//                         <strong>
//                           {systemNotice.status === "recovered"
//                             ? "Platform service recovery verified"
//                             : "Platform service notice"}
//                         </strong>
//                         <span>{String(systemNotice.status || "notice").replaceAll("_", " ").toUpperCase()}</span>
//                       </div>
//                       <p>{systemNotice.message}</p>
//                       {systemNotice.detectedAt && (
//                         <small>Recorded at {new Date(systemNotice.detectedAt).toLocaleTimeString()}</small>
//                       )}
//                     </section>
//                   )}

//                   {trackingIncident && (incidentInProgress || incidentRecovered) && (
//                     <section
//                       className={`customer-alert ${incidentRecovered ? "success" : "error"} customer-incident-alert`}
//                       role="status"
//                       aria-live="polite"
//                     >
//                       <div className="customer-incident-alert__title">
//                         <strong>
//                           {incidentRecovered
//                             ? `${incidentLabel} issue recovered`
//                             : trackingIncident?.incidentType === "invalid_tracking_data"
//                               ? "Location data validation notice"
//                               : `${incidentLabel} issue ${incidentStatus === "awaiting_approval" ? "awaiting admin approval" : incidentStatus === "recovering" || incidentStatus === "verifying" ? "being repaired" : "detected"}`}
//                         </strong>
//                         <span>{String(trackingIncident.status || "").replaceAll("_", " ").toUpperCase()}</span>
//                       </div>
//                       <p>
//                         {incidentRecovered
//                           ? (trackingIncident.customerMessage || "The issue has been repaired and verified. Live delivery tracking is available again.")
//                           : (trackingIncident.customerMessage || "We have detected a temporary issue affecting your delivery service. Your order is safe; the last confirmed delivery information is shown while our operations team investigates and restores the service.")}
//                       </p>
//                       {trackingIncident.detectedAt && (
//                         <small>Detected at {new Date(trackingIncident.detectedAt).toLocaleTimeString()}</small>
//                       )}
//                       {incidentRecovered && trackingIncident.recoveredAt && (
//                         <small>Recovered at {new Date(trackingIncident.recoveredAt).toLocaleTimeString()}</small>
//                       )}
//                     </section>
//                   )}

//                   <div className="customer-summary">
//                     <div>
//                       <span>Order reference</span>
//                       <b>{order.orderNumber || order._id}</b>
//                     </div>

//                     <div>
//                       <span>Customer</span>
//                       <b>{order.customerName}</b>
//                     </div>

//                     <div>
//                       <span>Pickup</span>
//                       <b>Ajmer Delivery Hub</b>
//                     </div>

//                     <div>
//                       <span>Delivery address</span>
//                       <b>{order.deliveryAddress}</b>
//                     </div>

//                     <div>
//                       <span>Delivery type</span>
//                       <b>{order.deliveryType}</b>
//                     </div>

//                     <div>
//                       <span>Estimated route</span>
//                       <b>
//                         {order.distanceKm ?? "—"} km ·{" "}
//                         {order.estimatedDeliveryMinutes ?? "—"} min
//                       </b>
//                     </div>

//                     <div>
//                       <span>Delivery fee</span>
//                       <b>{money(order.deliveryFee)}</b>
//                     </div>

//                     <div className="total">
//                       <span>Total payable</span>
//                       <b>{money(order.totalAmount)}</b>
//                     </div>
//                   </div>

//                   <div className="customer-actions">
//                     <Link className="customer-secondary" to="/order">
//                       New booking
//                     </Link>

//                     <Link className="customer-primary" to="/payment">
//                       Continue to payment →
//                     </Link>
//                   </div>
//                 </>
//               ) : (
//                 <Empty />
//               )}
//             </section>
//           )}

//           {/* PAYMENT */}
//           {view === "payment" && (
//             <section className="customer-card">
//               <div className="customer-card__head">
//                 <div>
//                   <h2>
//                     {order?.paymentStatus === "Paid"
//                       ? "Payment confirmed"
//                       : "Choose payment method"}
//                   </h2>

//                   <p>
//                     Payment processing is simulated in this demo.
//                   </p>
//                 </div>

//                 <span>03</span>
//               </div>

//               {loadingOrder ? (
//                 <p>Loading your order…</p>
//               ) : order ? (
//                 <>
//                   {order.paymentStatus === "Paid" ? (
//                     <div className="payment-success">
//                       <strong>✓</strong>
//                       <h3>Demo payment successful</h3>
//                       <p>
//                         {order.orderNumber} · {money(order.totalAmount)}
//                         {" · "}{order.paymentMethod}
//                       </p>
//                     </div>
//                   ) : order.paymentMethod === "Cash on Delivery" ? (
//                     <div className="payment-success">
//                       <strong>✓</strong>
//                       <h3>Cash on delivery selected</h3>
//                       <p>
//                         {order.orderNumber} · Collect{" "}
//                         {money(order.totalAmount)} at the doorstep.
//                       </p>
//                     </div>
//                   ) : (
//                     <>
//                       <div className="customer-payment-methods">
//                         {["UPI", "Card", "Cash on Delivery"].map((value) => (
//                           <button
//                             type="button"
//                             className={method === value ? "selected" : ""}
//                             key={value}
//                             onClick={() => setMethod(value)}
//                           >
//                             <b>{value}</b>

//                             <span>
//                               {value === "UPI"
//                                 ? "Simulated UPI payment"
//                                 : value === "Card"
//                                   ? "Simulated card payment"
//                                   : "Collect at doorstep"}
//                             </span>
//                           </button>
//                         ))}
//                       </div>

//                       <div className="customer-summary">
//                         <div className="total">
//                           <span>Amount payable</span>
//                           <b>{money(order.totalAmount)}</b>
//                         </div>
//                       </div>

//                       <button
//                         className="customer-primary full"
//                         type="button"
//                         disabled={busy}
//                         onClick={pay}
//                       >
//                         {busy
//                           ? "Processing…"
//                           : method === "Cash on Delivery"
//                             ? "Confirm cash on delivery →"
//                             : "Simulate successful payment →"}
//                       </button>
//                     </>
//                   )}

//                   {paymentAllowed && (
//                     <button
//                       className="customer-primary full"
//                       type="button"
//                       disabled={busy}
//                       onClick={startTracking}
//                     >
//                       Continue to live tracking →
//                     </button>
//                   )}
//                 </>
//               ) : (
//                 <Empty />
//               )}
//             </section>
//           )}

//           {/* LIVE TRACKING */}
//           {view === "track" && (
//             <section className="customer-card">
//               <div className="customer-card__head">
//                 <div>
//                   <h2>Live delivery progress</h2>
//                   <p>
//                     Tracking information refreshes from the backend
//                     every three seconds.
//                   </p>
//                 </div>

//                 <span className="live-chip">
//                   ● {order?.tracking?.state || "CONNECTING"}
//                 </span>
//               </div>

//               {loadingOrder && !order ? (
//                 <p>Loading tracking information…</p>
//               ) : order ? (
//                 <>
//                   {routeDegraded && !trackingIncident && (
//                     <section className="customer-alert error customer-incident-alert" role="status" aria-live="polite">
//                       <div className="customer-incident-alert__title">
//                         <strong>Route service temporarily degraded</strong>
//                         <span>FALLBACK ROUTE ACTIVE</span>
//                       </div>
//                       <p>
//                         The route provider is temporarily unavailable. HealTrack is using available fallback route information while delivery continues.
//                       </p>
//                     </section>
//                   )}

//                   {systemNotice && (
//                     <section
//                       className={`customer-alert ${systemNotice.status === "recovered" ? "success" : "error"} customer-incident-alert`}
//                       role="status"
//                       aria-live="polite"
//                     >
//                       <div className="customer-incident-alert__title">
//                         <strong>{systemNotice.status === "recovered" ? "Platform service recovery verified" : "Platform service notice"}</strong>
//                         <span>{String(systemNotice.status || "notice").replaceAll("_", " ").toUpperCase()}</span>
//                       </div>
//                       <p>{systemNotice.message}</p>
//                       {systemNotice.detectedAt && <small>Recorded at {new Date(systemNotice.detectedAt).toLocaleTimeString()}</small>}
//                     </section>
//                   )}

//                   {trackingIncident && (incidentInProgress || incidentRecovered) && (
//                     <section
//                       className={`customer-alert ${incidentRecovered ? "success" : "error"} customer-incident-alert`}
//                       role="status"
//                       aria-live="polite"
//                     >
//                       <div className="customer-incident-alert__title">
//                         <strong>
//                           {incidentRecovered
//                             ? `${incidentLabel} issue recovered`
//                             : trackingIncident.incidentType === "invalid_tracking_data"
//                               ? "Location data validation notice"
//                               : `${incidentLabel} issue ${incidentStatus === "awaiting_approval" ? "awaiting admin approval" : ["recovering", "verifying"].includes(incidentStatus) ? "being repaired" : "detected"}`}
//                         </strong>
//                         <span>{String(trackingIncident.status || "").replaceAll("_", " ").toUpperCase()}</span>
//                       </div>
//                       <p>{trackingIncident.customerMessage || (incidentRecovered ? "The issue has been repaired and verified." : "A temporary issue is affecting this delivery service. Your last confirmed delivery information is preserved.")}</p>
//                       {trackingIncident.detectedAt && <small>Detected at {new Date(trackingIncident.detectedAt).toLocaleTimeString()}</small>}
//                       {incidentRecovered && trackingIncident.recoveredAt && <small>Recovered at {new Date(trackingIncident.recoveredAt).toLocaleTimeString()}</small>}
//                     </section>
//                   )}

//                   <div className="customer-summary">
//                     <div>
//                       <span>Order</span>
//                       <b>{order.orderNumber || order._id}</b>
//                     </div>

//                     <div>
//                       <span>Current status</span>
//                       <b>{order.status || "Placed"}</b>
//                     </div>

//                     <div>
//                       <span>Payment</span>
//                       <b>
//                         {order.paymentStatus} ·{" "}
//                         {order.paymentMethod || "Not selected"}
//                       </b>
//                     </div>

//                     <div>
//                       <span>Rider latitude / longitude</span>
//                       <b>
//                         {order.location?.latitude?.toFixed?.(5) ?? "—"}
//                         {" / "}
//                         {order.location?.longitude?.toFixed?.(5) ?? "—"}
//                       </b>
//                     </div>

//                     <div>
//                       <span>Route progress</span>
//                       <b>
//                         {order.routeProgress || 0} /{" "}
//                         {order.routeCoordinates?.length || 0} points
//                       </b>
//                     </div>
//                   </div>

//                   <div className="customer-live-map">
//                     <div className="customer-live-map__head">
//                       <div>
//                         <h3>Delivery route</h3>
//                         <p>
//                           Ajmer Delivery Hub → {order.deliveryAddress}
//                         </p>
//                       </div>

//                       <span className="live-chip">
//                         ● {simulationRunning ? "RIDER MOVING" : "WAITING FOR RIDER"}
//                       </span>
//                     </div>

//                     <DeliveryMap
//                       location={order.location || order.pickupLocation}
//                       pickupLocation={order.pickupLocation}
//                       destinationLocation={order.destinationLocation}
//                       routeCoordinates={order.routeCoordinates || []}
//                       routeProgress={order.routeProgress || 0}
//                       theme={theme}
//                     />

//                     {!simulationRunning && order.status !== "Delivered" && (
//                       <p className="customer-footnote">
//                         Your route is available. The rider starts moving
//                         after an authorized delivery operator starts the
//                         simulation from the operations console.
//                       </p>
//                     )}
//                   </div>

//                   <div className="customer-progress">
//                     {STATUSES.map((status, index) => (
//                       <span
//                         key={status}
//                         className={
//                           statusIndex >= 0 && index <= statusIndex
//                             ? "done"
//                             : ""
//                         }
//                       >
//                         {status}
//                       </span>
//                     ))}
//                   </div>

//                   <p className="customer-footnote">
//                     Tracking state: {order.tracking?.state || "Unavailable"}.
//                     Last update:{" "}
//                     {order.location?.updatedAt
//                       ? new Date(order.location.updatedAt).toLocaleTimeString()
//                       : "No location update yet"}.
//                   </p>

//                   <Link className="customer-secondary" to="/console">
//                     View operations console →
//                   </Link>
//                 </>
//               ) : (
//                 <Empty />
//               )}
//             </section>
//           )}
//         </div>
//       </main>
//     </div>
//   );
// }

// function Empty() {
//   return (
//     <div className="customer-empty">
//       <h3>No backend order loaded</h3>
//       <p>Create a booking first, or return to the order form.</p>
//       <Link className="customer-primary" to="/order">
//         Book a delivery
//       </Link>
//     </div>
//   );
// }
