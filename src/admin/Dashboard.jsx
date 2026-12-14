import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from './AdminContext.js';
import { summarizeDay, pendingTotal } from './cash';
import {
  BedDouble, CreditCard, DollarSign, ListChecks, LogIn, TrendingUp, Users, Wallet,
} from 'lucide-react';
import { FloorList, RoomSummary, RoomTile } from './RoomState.jsx';
import { DashboardHero, EmptyState, Metric, SectionHeading, TodoList } from './ui.jsx';

const roomState = room => room.status === 'mantenimiento' ? 'Fuera de servicio'
  : room.status === 'ocupada' ? 'Ocupada'
    : room.cleanStatus === 'sucia' ? 'Pendiente de aseo' : 'Disponible';

export default function Dashboard() {
  const { rooms, salesHistory } = useAdmin();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const totalRooms = rooms.length;
  const occupied = rooms.filter(r => r.status === 'ocupada');
  const occupiedRooms = occupied.length;
  const availableRooms = rooms.filter(r => r.status === 'disponible' && r.cleanStatus === 'limpia').length;
  const dirtyRooms = rooms.filter(r => r.cleanStatus === 'sucia').length;
  const maintenanceRooms = rooms.filter(r => r.status === 'mantenimiento').length;

  const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;

  // Finanzas de la fecha hotelera actual (America/Bogota); el reloj se refresca para cruzar la medianoche.
  const { date, revenue: totalRevenue, count: todayCount, top: topProducts } = summarizeDay(salesHistory, clock);

  // Cuentas por cobrar: consumos pendientes en habitaciones ocupadas (el hospedaje se paga al ingreso).
  const pendingReceivables = occupied.reduce((sum, room) => sum + pendingTotal(room), 0);
  const owing = occupied.filter(room => pendingTotal(room) > 0).length;

  return (
    <div className="admin-dashboard">
      <DashboardHero date={date} title="Tablero del hotel"
        detail={`${availableRooms} de ${totalRooms} habitaciones listas para ingreso`}
        actions={[
          { to: '/admin/reception', label: 'Registrar llegada', icon: LogIn },
          { to: '/admin/departures', label: 'Ver estadías', icon: Users },
          { to: '/admin/cash', label: 'Ver ingresos del día en Caja', icon: Wallet },
        ]} />

      <dl className="metric-grid" aria-label="Cifras del día">
        <Metric className="is-feature" icon={DollarSign} label="Ingresos del Día"
          value={`$${totalRevenue.toLocaleString('es-CO')}`} note={`COP · ${todayCount} movimientos de caja`} />
        <Metric className="tone-dirty" icon={CreditCard} label="Cuentas por Cobrar (Pendientes)"
          value={`$${pendingReceivables.toLocaleString('es-CO')}`} note="COP · De huéspedes actualmente alojados" />
        <Metric className="tone-occupied" icon={Users} label="Ocupación"
          value={`${occupancyRate}%`} note={`${occupiedRooms} de ${totalRooms} habitaciones`} />
      </dl>

      <RoomSummary states={rooms.map(roomState)} />

      <div className="dash-layout">
        <section className="admin-panel">
          <SectionHeading icon={BedDouble} title="Habitaciones">
            {totalRooms > 0 && <Link className="admin-btn" to="/admin/rooms">Gestionar habitaciones</Link>}
          </SectionHeading>
          {totalRooms === 0 && (
            <EmptyState icon={BedDouble} title="Aún no hay habitaciones">
              <Link className="admin-btn admin-btn-primary" to="/admin/rooms">Gestionar habitaciones</Link>
            </EmptyState>
          )}
          <FloorList rooms={rooms} stateOf={roomState}>
            {room => <RoomTile key={room.id} number={room.id} type={room.type} state={roomState(room)} />}
          </FloorList>
        </section>
        <section className="admin-panel">
          <SectionHeading icon={ListChecks} title="Pendientes" />
          <TodoList items={[
            { to: '/admin/housekeeping', label: 'Aseo pendiente', count: dirtyRooms, detail: 'Habitaciones por limpiar' },
            {
              to: '/admin/departures', label: 'Consumos por cobrar', count: owing,
              detail: owing ? `$${pendingReceivables.toLocaleString('es-CO')} COP en habitaciones ocupadas` : 'Huéspedes alojados al día',
            },
            { to: '/admin/rooms', label: 'En mantenimiento', count: maintenanceRooms, detail: 'Habitaciones fuera de servicio' },
          ]} />
        </section>
      </div>

      <div className="dash-pair">
        <section className="admin-panel">
          <SectionHeading icon={Users} title="Huéspedes Actuales" />
          {occupiedRooms === 0 ? <EmptyState icon={Users} title="No hay huéspedes actuales." /> : (
            <div className="admin-table-scroll" role="region" aria-label="Tabla de huéspedes actuales" tabIndex={0}>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Habitación</th>
                    <th>Huésped</th>
                    <th>Salida</th>
                    <th>Deuda extras</th>
                  </tr>
                </thead>
                <tbody>
                  {occupied.map(room => {
                    const pending = pendingTotal(room);
                    return (
                      <tr key={room.id}>
                        <td><strong>{room.id}</strong></td>
                        <td>{room.guest}</td>
                        <td>{room.checkout}</td>
                        <td>{pending > 0 ? <span className="tag is-warn">${pending.toLocaleString('es-CO')}</span> : <span className="tag is-ok">Al día</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="admin-panel">
          <SectionHeading icon={TrendingUp} title="Top Consumos Hoy" />
          {topProducts.length === 0 ? (
            <EmptyState icon={TrendingUp} title="Aún no hay ventas de productos o servicios registrados hoy." />
          ) : (
            <ol className="rank-list">
              {topProducts.map(([name, qty], idx) => (
                <li key={name}>
                  <span className="rank-number" aria-hidden="true">{idx + 1}</span>
                  <strong>{name}</strong>
                  <span className="tag is-ok">{qty} ventas</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
