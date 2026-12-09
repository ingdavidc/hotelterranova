import { Route, Routes } from 'react-router-dom';
import AdminLayout from './AdminLayout';
import CashDesk from './CashDesk';
import Dashboard from './Dashboard';
import Housekeeping, { Availability, RoomStatus } from './Housekeeping';
import InventoryManager from './InventoryManager';
import Reception from './Reception';
import RoomsManager from './RoomsManager';
import SiteManager from './SiteManager';
import PanelSession from './PanelSession';
import StaffAudit from './StaffAudit';
import StaffDirectory from './StaffDirectory';
import StaffShifts from './StaffShifts';
import StaffAccount from './StaffAccount';
import { MODULES } from './roles.js';

const screens = {
  rooms: <RoomsManager />,
  inventory: <InventoryManager />,
  website: <SiteManager />,
  arrivals: <Reception key="arrivals" view="arrivals" />,
  departures: <Reception key="departures" view="departures" />,
  availability: <Availability />,
  cash: <CashDesk />,
  housekeeping: <Housekeeping />,
  housekeepingRooms: <RoomStatus />,
  staff: <StaffDirectory />,
  shifts: <StaffShifts key="team" />,
  myShifts: <StaffShifts key="personal" personal />,
  audit: <StaffAudit />,
  account: <StaffAccount />,
};

// Las rutas fuera del perfil (o inexistentes) las redirige AdminLayout al inicio del perfil.
export default function AdminRoutes() {
  return (
    <PanelSession>
      {session => <PanelRoutes {...session} />}
    </PanelSession>
  );
}

function PanelRoutes({ user, signOut, signOutError }) {
  return (
    <Routes>
      <Route element={<AdminLayout key={user?.id ?? 'demo'} user={user} signOut={signOut} signOutError={signOutError} />}>
        <Route index element={<Dashboard />} />
        {Object.entries(screens).map(([id, screen]) => (
          <Route
            key={id}
            path={MODULES[id].path.slice(MODULES.dashboard.path.length + 1)}
            element={screen}
          />
        ))}
        <Route path="*" element={null} />
      </Route>
    </Routes>
  );
}
