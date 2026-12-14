import { Route, Routes } from 'react-router-dom';
import AdminLayout from './AdminLayout';
import CashDesk from './CashDesk';
import Dashboard from './Dashboard';
import GuestReports from './GuestReports';
import Housekeeping, { Availability, RoomStatus } from './Housekeeping';
import Managed from './HotelOperations';
import InventoryManager from './InventoryManager';
import Reception from './Reception';
import RoomsManager from './RoomsManager';
import SiteManager from './SiteManager';
import AssistantSettings from './AssistantSettings';
import Inbox from './Inbox';
import WhatsAppLink from './WhatsAppLink';
import PanelSession from './PanelSession';
import StaffAudit from './StaffAudit';
import StaffDirectory from './StaffDirectory';
import StaffShifts from './StaffShifts';
import StaffAccount from './StaffAccount';
import { MODULES } from './roles.js';

const screens = {
  rooms: <Managed view="rooms" demo={<RoomsManager />} />,
  prices: <Managed view="prices" demo={<p role="alert">Los precios del hotel se administran en el panel en línea.</p>} />,
  inventory: <Managed view="inventory" demo={<InventoryManager />} />,
  website: <SiteManager />,
  assistant: <AssistantSettings />,
  whatsapp: <WhatsAppLink />,
  inbox: <Inbox />,
  arrivals: <Managed view="arrivals" demo={<Reception key="arrivals" view="arrivals" />} />,
  departures: <Managed view="departures" demo={<Reception key="departures" view="departures" />} />,
  guestReports: <GuestReports />,
  availability: <Managed view="availability" demo={<Availability />} />,
  cash: <CashDesk />,
  housekeeping: <Managed view="housekeeping" demo={<Housekeeping />} />,
  housekeepingRooms: <Managed view="housekeepingRooms" demo={<RoomStatus />} />,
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

function PanelRoutes({ user, signOut, signOutError, ...cashSession }) {
  return (
    <Routes>
      <Route element={<AdminLayout key={user?.id ?? 'demo'} user={user} signOut={signOut} signOutError={signOutError} cashSession={cashSession} />}>
        <Route index element={<Managed view="dashboard" demo={<Dashboard />} />} />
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
