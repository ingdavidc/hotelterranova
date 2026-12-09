import { createContext, useContext, useRef, useState } from 'react';
import { applyExtraCharges, createRecordId } from './extraCharges';
import { applyCheckIn, applyCheckOut } from './cash';

const AdminContext = createContext();

const initialState = {
  rooms: [
    { id: 101, type: 'Estándar', status: 'disponible', cleanStatus: 'limpia', isOnline: true },
    { id: 102, type: 'Estándar', status: 'ocupada', cleanStatus: 'sucia', isOnline: true, guest: 'Juan Pérez', checkout: 'Mañana' },
    { id: 103, type: 'Estándar', status: 'mantenimiento', cleanStatus: 'limpia', isOnline: false },
    { id: 201, type: 'Doble Superior', status: 'disponible', cleanStatus: 'limpia', isOnline: true },
    { id: 202, type: 'Doble Superior', status: 'ocupada', cleanStatus: 'limpia', isOnline: true, guest: 'María Gómez', checkout: 'Hoy' },
    { id: 301, type: 'Suite Terranova', status: 'disponible', cleanStatus: 'limpia', isOnline: true },
  ],
  inventoryItems: [
    { id: 1, name: 'Agua en Botella', price: 3000, stock: 50, type: 'product' },
    { id: 2, name: 'Gaseosa Cola', price: 4000, stock: 30, type: 'product' },
    { id: 3, name: 'Servicio de Lavandería', price: 15000, stock: null, type: 'service' },
  ],
  salesHistory: [],
};

export const useAdmin = () => useContext(AdminContext);

export const AdminProvider = ({ children }) => {
  const [state, setState] = useState(initialState);
  const latestState = useRef(initialState);

  // Los comandos se encadenan en el orden en que llegan, aun antes del siguiente render.
  const publish = (nextState) => {
    latestState.current = nextState;
    setState(nextState);
  };

  const updateInventory = (update) => {
    const current = latestState.current;
    publish({ ...current, inventoryItems: update(current.inventoryItems) });
  };

  const addInventoryItem = (item) => {
    updateInventory(items => [...items, { ...item, id: createRecordId(items)() }]);
  };

  const updateInventoryItem = (id, updatedItem) => {
    updateInventory(items => items.map(item => item.id === id ? { ...item, ...updatedItem } : item));
  };

  const deleteInventoryItem = (id) => {
    updateInventory(items => items.filter(item => item.id !== id));
  };

  const updateRooms = (update) => {
    const current = latestState.current;
    publish({ ...current, rooms: update(current.rooms) });
  };

  const addPhysicalRoom = (newRoom) => {
    const id = parseInt(newRoom.id);
    if (latestState.current.rooms.some(room => room.id === id)) {
      alert('Ya existe una habitación con ese número.');
      return false;
    }
    updateRooms(rooms => [...rooms, {
      id,
      type: newRoom.type,
      status: 'disponible',
      cleanStatus: 'limpia',
      isOnline: true,
    }]);
    return true;
  };

  const editPhysicalRoom = (roomId, updatedData) => {
    updateRooms(rooms => rooms.map(room => room.id === roomId ? { ...room, ...updatedData } : room));
  };

  const deletePhysicalRoom = (roomId) => {
    const room = latestState.current.rooms.find(room => room.id === roomId);
    if (room?.status === 'ocupada') {
      alert('No puedes eliminar una habitación que está actualmente ocupada.');
      return false;
    }
    updateRooms(rooms => rooms.filter(room => room.id !== roomId));
    return true;
  };

  const updateRoomStatus = (roomId, status) => editPhysicalRoom(roomId, { status });
  const updateCleanStatus = (roomId, cleanStatus) => editPhysicalRoom(roomId, { cleanStatus });

  const toggleOnlineStatus = (roomId) => {
    updateRooms(rooms => rooms.map(room => room.id === roomId ? { ...room, isOnline: !room.isOnline } : room));
  };

  const checkIn = (input) => {
    const wifiPin = Math.floor(100000 + Math.random() * 900000).toString();
    const result = applyCheckIn(latestState.current, input, { wifiPin });
    if (result.ok) publish(result.state);
    return result;
  };

  const addExtraCharges = (roomId, lines) => {
    const result = applyExtraCharges(latestState.current, roomId, lines);
    if (result.ok) publish(result.state);
    return result;
  };

  const checkOut = (roomId, expected, payment) => {
    const result = applyCheckOut(latestState.current, roomId, expected, payment);
    if (result.ok) publish(result.state);
    return result;
  };

  return (
    <AdminContext.Provider value={{
      ...state,
      updateRoomStatus,
      updateCleanStatus,
      toggleOnlineStatus,
      addPhysicalRoom,
      editPhysicalRoom,
      deletePhysicalRoom,
      checkIn,
      addExtraCharges,
      checkOut,
      addInventoryItem,
      updateInventoryItem,
      deleteInventoryItem,
    }}>
      {children}
    </AdminContext.Provider>
  );
};
