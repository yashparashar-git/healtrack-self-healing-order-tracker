import { useEffect, useRef, useState } from "react";
import { API_BASE } from "../lib/api";
import "./ApiHealthMonitor.css";

const CHECK_INTERVAL_MS = 2000;
const REQUEST_TIMEOUT_MS = 3000;
const RECOVERY_NOTICE_MS = 15000;

export default function ApiHealthMonitor() {
  const [status, setStatus] = useState("checking");

  const previousHealth = useRef(null);
  const wasUnavailable = useRef(false);
  const recoveredUntil = useRef(0);

  useEffect(() => {
    let disposed = false;
    let timer = null;
    let controller = null;

    async function checkHealth() {
      if (disposed) return;

      controller = new AbortController();

      const timeout = setTimeout(
        () => controller.abort(),
        REQUEST_TIMEOUT_MS
      );

      try {
        const response = await fetch(
          `${API_BASE}/api/health`,
          {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error("API unavailable");
        }

        const health = await response.json();

        if (
          health.success !== true ||
          health.status !== "healthy" ||
          health.database !== "connected"
        ) {
          throw new Error("System unhealthy");
        }

        if (disposed) return;

        const previous = previousHealth.current;

        const pidChanged =
          previous !== null &&
          previous.pid != null &&
          health.pid != null &&
          previous.pid !== health.pid;

        const uptimeReset =
          previous !== null &&
          typeof previous.uptime === "number" &&
          typeof health.uptime === "number" &&
          health.uptime + 1 < previous.uptime;

        const processRestarted =
          pidChanged || uptimeReset;

        if (
          wasUnavailable.current ||
          processRestarted
        ) {
          recoveredUntil.current =
            Date.now() + RECOVERY_NOTICE_MS;

          wasUnavailable.current = false;
        }

        previousHealth.current = {
          pid: health.pid,
          uptime: health.uptime,
        };

        if (
          Date.now() < recoveredUntil.current
        ) {
          setStatus("recovered");
        } else {
          setStatus("healthy");
        }
      } catch {
        if (!disposed) {
          wasUnavailable.current = true;
          recoveredUntil.current = 0;
          setStatus("unavailable");
        }
      } finally {
        clearTimeout(timeout);

        if (!disposed) {
          timer = setTimeout(
            checkHealth,
            CHECK_INTERVAL_MS
          );
        }
      }
    }

    checkHealth();

    return () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  if (
    status === "healthy" ||
    status === "checking"
  ) {
    return null;
  }

  const recovered = status === "recovered";

  return (
    <div
      className={`api-health-banner ${
        recovered
          ? "api-health-recovered"
          : "api-health-unavailable"
      }`}
      role={recovered ? "status" : "alert"}
      aria-live={recovered ? "polite" : "assertive"}
    >
      <div className="api-health-icon">
        {recovered ? "✓" : "!"}
      </div>

      <div className="api-health-content">
        <strong>
          {recovered
            ? "Service successfully restored"
            : "Temporary service interruption"}
        </strong>

        <p>
          {recovered
            ? "HealTrack services are available again. You can continue your activity."
            : "We are unable to connect to our services. Reconnecting automatically. Please wait before submitting an order or payment."}
        </p>
      </div>

      {!recovered && (
        <span
          className="api-health-spinner"
          aria-hidden="true"
        />
      )}
    </div>
  );
}