export const services = [
  { name: "Node.js Backend", detail: "Order and API services", status: "Healthy", latency: "42 ms", icon: "server" },
  { name: "MongoDB", detail: "Order and incident database", status: "Healthy", latency: "18 ms", icon: "database" },
  { name: "Rider Tracking", detail: "Location update worker", status: "Degraded", latency: "—", icon: "map" },
  { name: "OSRM Routing", detail: "External route provider", status: "Healthy", latency: "286 ms", icon: "route" },
  { name: "Python Diagnosis", detail: "FastAPI diagnosis service", status: "Unknown", latency: "—", icon: "brain" },
  { name: "Payment Gateway", detail: "Payment provider connection", status: "Not configured", latency: "—", icon: "credit-card" }
];

export const incidents = [
  { id: "INC-1042", title: "Rider location updates are stale", service: "Rider Tracking", severity: "High", status: "Awaiting admin", age: "4 min ago", source: "Monitoring" },
  { id: "INC-1041", title: "OSRM response time increased", service: "OSRM Routing", severity: "Medium", status: "Monitoring", age: "22 min ago", source: "Monitoring" },
  { id: "INC-1039", title: "Invalid destination coordinates", service: "Order Data", severity: "Low", status: "Recovered", age: "1 hr ago", source: "Chaos Lab" }
];

export const recoveryHistory = [
  { id: "REC-208", incident: "INC-1039", action: "Validated destination coordinates", result: "Verified", by: "Admin", time: "Today, 10:42 AM" },
  { id: "REC-207", incident: "INC-1036", action: "Restarted test tracking worker", result: "Verified", by: "Admin", time: "Yesterday, 4:18 PM" },
  { id: "REC-206", incident: "INC-1032", action: "Rechecked routing provider", result: "Failed", by: "Admin", time: "Yesterday, 1:05 PM" }
];