// import { useEffect, useState } from "react";
// import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
// import { AuthProvider } from "./auth/AuthContext.jsx";
// import ProtectedRoute from "./auth/ProtectedRoute.jsx";
// import Landing from "./pages/Landing.jsx";
// import DeliveryConsole from "./pages/DeliveryConsole.jsx";
// import CustomerFlow from "./pages/CustomerFlow.jsx";
// import Login from "./pages/Login.jsx";
// import Register from "./pages/Register.jsx";
// import Workspace from "./pages/Workspace.jsx";
// import HealingDashboard from "./pages/healing/HealingDashboard.jsx";
// import HealingWorkflow from "./pages/healing/HealingWorkflow.jsx";
// import ChaosLab from "./pages/ChaosLab.jsx";

// function AppRoutes() {
//   const [theme, setTheme] = useState(() => localStorage.getItem("healtrack-theme") || "light");
//   useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("healtrack-theme", theme); }, [theme]);
//   const toggleTheme = () => setTheme(current => current === "light" ? "dark" : "light");
//   const customer = element => <ProtectedRoute>{element}</ProtectedRoute>;
//   const admin = element => <ProtectedRoute roles={["admin"]}>{element}</ProtectedRoute>;
//   return <Routes>
//     <Route path="/" element={<Landing theme={theme} onToggleTheme={toggleTheme} />} />
//     <Route path="/login" element={<Login />} />
//     <Route path="/register" element={<Register />} />
//     <Route path="/app" element={customer(<Workspace />)} />
//     <Route path="/order" element={customer(<CustomerFlow view="order" theme={theme} onToggleTheme={toggleTheme} />)} />
//     <Route path="/checkout" element={customer(<CustomerFlow view="checkout" theme={theme} onToggleTheme={toggleTheme} />)} />
//     <Route path="/payment" element={customer(<CustomerFlow view="payment" theme={theme} onToggleTheme={toggleTheme} />)} />
//     <Route path="/track" element={customer(<CustomerFlow view="track" theme={theme} onToggleTheme={toggleTheme} />)} />
//     <Route path="/console" element={admin(<DeliveryConsole theme={theme} onToggleTheme={toggleTheme} />)} />
//     <Route path="/admin" element={<Navigate to="/console" replace />} />
//     <Route path="/healing" element={admin(<HealingDashboard panel="overview" />)} />
//     <Route path="/healing/tracking" element={admin(<HealingDashboard panel="tracking" />)} />
//     <Route path="/healing/incidents" element={admin(<HealingDashboard panel="incidents" />)} />
//     <Route path="/healing/diagnosis" element={admin(<HealingWorkflow panel="diagnosis" />)} />
//     <Route path="/healing/recovery" element={admin(<HealingWorkflow panel="recovery" />)} />
//     <Route path="/healing/reports" element={admin(<HealingWorkflow panel="reports" />)} />
//     <Route path="/reliability" element={<Navigate to="/healing" replace />} />
//     <Route path="/dashboard" element={<Navigate to="/healing" replace />} />
//     <Route path="/chaos" element={admin(<ChaosLab />)} />
//     <Route path="*" element={<Navigate to="/" replace />} />
//   </Routes>;
// }

// export default function App() {
//   return <BrowserRouter><AuthProvider><AppRoutes /></AuthProvider></BrowserRouter>;
// }
import { useEffect, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";

import { AuthProvider } from "./auth/AuthContext.jsx";
import ProtectedRoute from "./auth/ProtectedRoute.jsx";

import Landing from "./pages/Landing.jsx";
import DeliveryConsole from "./pages/DeliveryConsole.jsx";
import CustomerFlow from "./pages/CustomerFlow.jsx";
import Login from "./pages/Login.jsx";
import Register from "./pages/Register.jsx";
import Workspace from "./pages/Workspace.jsx";

import HealingDashboard from "./pages/healing/HealingDashboard.jsx";
import HealingWorkflow from "./pages/healing/HealingWorkflow.jsx";
import ChaosLab from "./pages/ChaosLab.jsx";

import ApiHealthMonitor from "./components/ApiHealthMonitor.jsx";

function AppRoutes() {
  const [theme, setTheme] = useState(
    () => localStorage.getItem("healtrack-theme") || "light"
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("healtrack-theme", theme);
  }, [theme]);

  const toggleTheme = () =>
    setTheme((current) =>
      current === "light" ? "dark" : "light"
    );

  const customer = (element) => (
    <ProtectedRoute>
      {element}
    </ProtectedRoute>
  );

  const admin = (element) => (
    <ProtectedRoute roles={["admin"]}>
      {element}
    </ProtectedRoute>
  );

  return (
    <>
      <ApiHealthMonitor />

      <Routes>
        <Route
          path="/"
          element={
            <Landing
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          }
        />

        <Route path="/login" element={<Login />} />

        <Route path="/register" element={<Register />} />

        <Route
          path="/app"
          element={customer(<Workspace />)}
        />

        <Route
          path="/order"
          element={customer(
            <CustomerFlow
              view="order"
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          )}
        />

        <Route
          path="/checkout"
          element={customer(
            <CustomerFlow
              view="checkout"
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          )}
        />

        <Route
          path="/payment"
          element={customer(
            <CustomerFlow
              view="payment"
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          )}
        />

        <Route
          path="/track"
          element={customer(
            <CustomerFlow
              view="track"
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          )}
        />

        <Route
          path="/console"
          element={admin(
            <DeliveryConsole
              theme={theme}
              onToggleTheme={toggleTheme}
            />
          )}
        />

        <Route
          path="/admin"
          element={<Navigate to="/console" replace />}
        />

        <Route
          path="/healing"
          element={admin(
            <HealingDashboard panel="overview" />
          )}
        />

        <Route
          path="/healing/tracking"
          element={admin(
            <HealingDashboard panel="tracking" />
          )}
        />

        <Route
          path="/healing/incidents"
          element={admin(
            <HealingDashboard panel="incidents" />
          )}
        />

        <Route
          path="/healing/diagnosis"
          element={admin(
            <HealingWorkflow panel="diagnosis" />
          )}
        />

        <Route
          path="/healing/recovery"
          element={admin(
            <HealingWorkflow panel="recovery" />
          )}
        />

        <Route
          path="/healing/reports"
          element={admin(
            <HealingWorkflow panel="reports" />
          )}
        />

        <Route
          path="/reliability"
          element={<Navigate to="/healing" replace />}
        />

        <Route
          path="/dashboard"
          element={<Navigate to="/healing" replace />}
        />

        <Route
          path="/chaos"
          element={admin(<ChaosLab />)}
        />

        <Route
          path="*"
          element={<Navigate to="/" replace />}
        />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}