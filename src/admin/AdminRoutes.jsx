import { Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from './AdminLayout';
import Dashboard from './Dashboard';
import InventoryManager from './InventoryManager';
import Reception from './Reception';
import RoomsManager from './RoomsManager';
import SiteManager from './SiteManager';

export default function AdminRoutes() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="reception" element={<Reception />} />
        <Route path="rooms" element={<RoomsManager />} />
        <Route path="inventory" element={<InventoryManager />} />
        <Route path="website" element={<SiteManager />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  );
}
