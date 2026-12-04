import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ProtectedRoute from "./auth/ProtectedRoute";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
import SystemHealth from "./pages/SystemHealth";
import Reliability from "./pages/Reliability";
import ChaosLab from "./pages/ChaosLab";
import Incidents from "./pages/Incidents";
import Diagnosis from "./pages/Diagnosis";
import Recovery from "./pages/Recovery";
import History from "./pages/History";
export default function App() {
  return <Routes>
    <Route path="/login" element={<Login/>}/>
    <Route element={<ProtectedRoute/>}><Route element={<Layout/>}>
      <Route index element={<Overview/>}/><Route path="health" element={<SystemHealth/>}/>
      <Route path="reliability" element={<Reliability/>}/><Route path="chaos-lab" element={<ChaosLab/>}/>
      <Route path="incidents" element={<Incidents/>}/><Route path="diagnosis" element={<Diagnosis/>}/>
      <Route path="recovery" element={<Recovery/>}/><Route path="history" element={<History/>}/>
    </Route></Route>
    <Route path="*" element={<Navigate to="/" replace/>}/>
  </Routes>;
}
