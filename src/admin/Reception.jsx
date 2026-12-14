import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from './AdminContext.js';
import {
  ArrowLeftRight, CalendarPlus, Printer, Plus, ShoppingCart, CheckCircle, Smartphone, X,
  BedDouble, IdCard, KeyRound, LogIn, SprayCan, Users, Wallet,
} from 'lucide-react';
import { EmptyState, Metric, SectionHeading } from './ui.jsx';
import { parseCopAmount } from './extraCharges';
import { accommodationPaid, pendingTotal, pendingExtras } from './cash';
import AdminDialog from './AdminDialog';
import CompanionDialog from './CompanionDialog.jsx';
import StayChangeDialog from './StayChangeDialog.jsx';
import { staffRequest } from './staffApi.js';
import ExtrasPicker from './ExtrasPicker.jsx';
import { companionsTotal, extraLinesText, quoteExtras } from './amenities.js';
import { money } from './cashLedger.js';
import { MODULES } from './roles.js';
import { FloorList, FloorOptions } from './RoomState.jsx';

function GuestRecord({ record: { holder, companions, inventory, deliveredName } }) {
  const delivered = [inventory.tv && 'Control TV', inventory.ac && 'Control Aire', inventory.keys > 0 && `${inventory.keys} llave(s)`, inventory.other]
    .filter(Boolean).join(', ');
  return (
    <details className="text-sm mb-2">
      <summary>Ficha del huésped</summary>
      <p>{holder.name} · {holder.idType} {holder.idNumber}</p>
      <p>Procedencia: {holder.origin} · Motivo: {holder.travelReason}</p>
      <p>WhatsApp: {holder.phoneCode} {holder.phone}</p>
      {companions.map((person, index) => <p key={index}>Acompañante: {person.name} · {person.idType} {person.idNumber}</p>)}
      <p>Entregado por {deliveredName}: {delivered || 'sin elementos'}</p>
    </details>
  );
}

const clock = new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });

// view: 'arrivals' (formulario de ingreso) o 'departures' (estadías, consumos, comprobante y salida).
// Sin `hotel` trabaja con el prototipo en memoria; con `hotel` (ver receptionHotel.js), con la operación persistente.
export default function Reception({ view = 'arrivals', hotel, initialReservationId = '' }) {
  const demo = useAdmin();
  const { rooms, checkIn, checkOut, addExtraCharges, inventoryItems } = hotel ?? demo;
  const live = Boolean(hotel);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Evita envíos dobles mientras el servidor responde.
  const once = async (task) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await task(); } finally { busyRef.current = false; setBusy(false); }
  };

  // Llegada desde una reserva existente (solo operación persistente).
  const findReservation = (id) => hotel?.reservations.find(item => String(item.id) === id);
  const [reservationId, setReservationId] = useState(initialReservationId);
  const reservation = findReservation(reservationId);

  // Estados para Check-In (Hospedaje y Cobro)
  const [selectedRoom, setSelectedRoom] = useState('');
  const [guestName, setGuestName] = useState(() => findReservation(initialReservationId)?.guestName ?? '');
  const [pickedDate, setCheckoutDate] = useState('');
  // Rato de 3 horas: precio fijo del hotel. Ocupa la noche de hoy por si se convierte en estadía completa.
  const [wantsShort, setWantsShort] = useState(false);
  const shortPrice = hotel?.prices.short_stay ?? 0;
  const shortStay = live && !reservation && wantsShort && shortPrice > 0;
  const checkoutDate = shortStay ? hotel.firstCheckOut : pickedDate;
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Efectivo');
  const [transactionCode, setTransactionCode] = useState('');
  // En la operación persistente una reserva conserva su tarifa; la llegada directa sugiere
  // la del catálogo y admite escribir el total acordado.
  const directRoom = live ? rooms.find(r => String(r.id) === selectedRoom) : null;
  const nights = live && checkoutDate ? Math.round((Date.parse(checkoutDate) - Date.parse(hotel.arrivalDate)) / 86400000) : 0;
  const suggested = directRoom && nights > 0 ? (shortStay ? shortPrice : directRoom.nightlyRate * nights) : 0;
  const [agreedText, setAgreedText] = useState(null); // null: usar el sugerido
  const agreed = shortStay || agreedText === null ? suggested : parseCopAmount(agreedText) ?? 0;
  const [selectedExtras, setSelectedExtras] = useState([]);
  const [companions, setCompanions] = useState([]); // [{name: '', idType: 'CC', idNumber: ''}]
  // Con reserva se suman solo las personas que superan las que ya se cotizaron.
  const addedCompanions = reservation
    ? companionsTotal(hotel.prices, 1 + companions.length - (reservation.guests - 1), hotel.nightsLeft(reservation.checkOut, reservation.checkIn)) : 0;
  const due = reservation ? reservation.due + addedCompanions : (suggested && agreed <= 90000000000 ? agreed : 0);
  const editableAmount = !live || (!reservation && !shortStay && suggested > 0);
  // Adicionales de la llegada directa. Una reserva ya trae los suyos dentro de su saldo.
  const extraQuote = quoteExtras(!reservation && nights > 0 ? directRoom?.extraPrices : null,
    selectedExtras, 1 + companions.length, nights);
  const directCompanions = reservation ? 0 : companionsTotal(directRoom?.extraPrices, 1 + companions.length, nights);
  const totalDue = due && due + extraQuote.expectedExtrasTotal;
  // Caja admite hasta 1.000.000.000 por pago; valores mayores se abonan allí.
  const canPayNow = !live || (hotel.canPay && totalDue > 0 && totalDue <= 1000000000);
  const method = canPayNow ? paymentMethod : 'Pendiente';

  // Estados para TRA (Datos Legales Colombia) y Contacto
  const [guestIdType, setGuestIdType] = useState('CC');
  const [guestIdNumber, setGuestIdNumber] = useState('');
  const [guestOrigin, setGuestOrigin] = useState('');
  const [guestTravelReason, setGuestTravelReason] = useState('Turismo');
  const [guestPhoneCode, setGuestPhoneCode] = useState('+57');
  const [guestPhone, setGuestPhone] = useState('');

  // Estado de Inventario Entregado
  const [invTV, setInvTV] = useState(true);
  const [invAC, setInvAC] = useState(true);
  const [invKeys, setInvKeys] = useState(1);
  const [invOther, setInvOther] = useState('');

  // Estado para impresión
  const [printData, setPrintData] = useState(null);

  // Estados para Modal de Consumos Adicionales
  const [extraRoomId, setExtraRoomId] = useState(null);
  const [extraItemId, setExtraItemId] = useState('');
  const [extraDesc, setExtraDesc] = useState('');
  const [extraAmount, setExtraAmount] = useState('');
  const [extraIsPaid, setExtraIsPaid] = useState(false);
  const [extraQuantity, setExtraQuantity] = useState('1');
  const [extraMethod, setExtraMethod] = useState('Efectivo');
  const [extraReference, setExtraReference] = useState('');
  const [extraCart, setExtraCart] = useState([]);
  const [extraError, setExtraError] = useState('');
  const [notice, setNotice] = useState('');
  const nextCartLineId = useRef(0);
  const savedCart = useRef(null);

  // Estados para Ventana de Liquidación (Check-Out)
  const [openedRoom, setCheckoutRoom] = useState(null);
  // En la operación persistente el diálogo sigue el saldo vigente, no el de cuando se abrió.
  const checkoutRoom = live && openedRoom ? rooms.find(room => room.stayId === openedRoom.stayId) ?? openedRoom : openedRoom;
  const [companionRoom, setCompanionRoom] = useState(null);
  const [stayChange, setStayChange] = useState(null); // { kind: 'extend' | 'move', room }
  const [retTV, setRetTV] = useState(false);
  const [retAC, setRetAC] = useState(false);
  const [retKeys, setRetKeys] = useState(false);
  const [retOther, setRetOther] = useState(false);
  const [waiveLate, setWaiveLate] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');

  const [coDays, setCoDays] = useState(1);
  const [coPaymentMethod, setCoPaymentMethod] = useState('Efectivo');
  const [coReference, setCoReference] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [checkinError, setCheckinError] = useState('');

  const coAccommodationTotal = accommodationPaid(checkoutRoom);
  const coPending = checkoutRoom?.account ? (waiveLate ? checkoutRoom.dueWithoutLate : checkoutRoom.due) : pendingTotal(checkoutRoom);

  const openCheckout = (room, now) => {
    const days = room.checkinDate
      ? Math.ceil(Math.abs(now - new Date(room.checkinDate)) / (1000 * 60 * 60 * 24)) || 1
      : 1;
    setCoDays(days);
    setCoPaymentMethod('Efectivo');
    setCoReference('');
    setCheckoutError('');
    setRetTV(false); setRetAC(false); setRetKeys(false); setRetOther(false); setWaiveLate(false); setWaiveReason('');
    setCheckoutRoom(room);
    // El servidor decide en este momento si el rato ya venció.
    if (room.shortStay) hotel.refresh();
  };

  const closeCheckout = () => {
    setCheckoutRoom(null); setCheckoutError('');
    setRetTV(false); setRetAC(false); setRetKeys(false); setRetOther(false); setWaiveLate(false); setWaiveReason('');
  };

  const handleCheckIn = (e) => {
    e.preventDefault();
    const stayReady = reservation || (selectedRoom && checkoutDate && (live ? due > 0 : amount));
    if(stayReady && guestName && guestIdNumber && guestOrigin && guestPhone) once(async () => {
      const inventoryData = { tv: invTV, ac: invAC, keys: invKeys, other: invOther };
      const guestDetails = { 
        idType: guestIdType, 
        idNumber: guestIdNumber, 
        origin: guestOrigin, 
        travelReason: guestTravelReason,
        phoneCode: guestPhoneCode,
        phone: guestPhone,
        companions: companions 
      };

      const result = await checkIn({
        roomId: parseInt(selectedRoom), guestName, checkoutDate, amount: live ? due : amount, paymentMethod: method, transactionCode, inventory: inventoryData, guestDetails,
        reservationId: reservation?.id, nightlyRate: directRoom?.nightlyRate, extras: extraQuote, shortStay,
      });
      if (!result.ok) {
        setCheckinError(result.error);
        return;
      }
      setCheckinError('');

      // Reset Form
      setSelectedRoom(''); setGuestName(''); setCheckoutDate(''); setAmount('');
      setPaymentMethod('Efectivo'); setTransactionCode('');
      setGuestIdType('CC'); setGuestIdNumber(''); setGuestOrigin(''); setGuestTravelReason('Turismo');
      setGuestPhoneCode('+57'); setGuestPhone('');
      setCompanions([]);
      setInvTV(true); setInvAC(true); setInvKeys(1); setInvOther('');
      setReservationId(''); setAgreedText(null); setSelectedExtras([]); setWantsShort(false);
      const roomName = reservation?.roomCode ?? directRoom?.code ?? selectedRoom;
      setNotice(`Ingreso registrado en la habitación ${roomName}.${live ? ' El PIN WiFi y el comprobante están en Estadías y salidas.' : ''}`);
    });
    else {
      setCheckinError(live && !reservation && suggested && !due
        ? 'El monto del hospedaje debe ser un entero positivo en COP (ej. 120000 o 120.000).'
        : 'Complete los campos obligatorios del registro, contacto y hospedaje.');
    }
  };

  const printVoucher = (room) => {
    setPrintData(room);
    setTimeout(() => {
      window.print();
    }, 100);
  };



  const handleAddExtraToCart = (e) => {
    e.preventDefault();
    const catalogItem = extraItemId ? inventoryItems.find(i => i.id === parseInt(extraItemId)) : null;
    if (extraItemId && !catalogItem) {
      setExtraError('El ítem seleccionado ya no está disponible.');
      return;
    }
    const quantity = live && catalogItem ? Number(extraQuantity) : 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      setExtraError('La cantidad debe estar entre 1 y 1000.');
      return;
    }
    const unitPrice = parseCopAmount(catalogItem ? catalogItem.price : extraAmount);
    const amountValue = unitPrice === null ? null : unitPrice * quantity;
    const descValue = (catalogItem ? catalogItem.name : extraDesc).trim();
    if (!descValue || (live && descValue.length < 3 && !catalogItem) || amountValue === null) {
      setExtraError('Ingrese una descripción y un valor entero positivo en COP (ej. 3000 o 3.000).');
      return;
    }
    setExtraError('');
    const line = {
      id: ++nextCartLineId.current,
      itemId: catalogItem ? catalogItem.id : null,
      desc: quantity > 1 ? `${quantity} x ${descValue}` : descValue,
      amount: amountValue,
      quantity,
      unitPrice,
      isPaid: extraIsPaid
    };
    setExtraCart(current => [...current, line]);
    setExtraQuantity('1');
    setExtraItemId('');
    setExtraDesc('');
    setExtraAmount('');
    // Mantener el estado de pago por si quieren agregar más con el mismo estado
  };

  const handleRemoveFromCart = (id) => {
    setExtraError('');
    setExtraCart(current => current.filter(item => item.id !== id));
  };

  const handleSaveAllExtras = () => {
    if (extraRoomId && extraCart.length > 0 && savedCart.current !== extraCart) once(async () => {
      const result = await addExtraCharges(extraRoomId, extraCart, { method: extraMethod, reference: extraReference });
      if (!result.ok) {
        setExtraError(result.error);
        return;
      }
      savedCart.current = extraCart;
      setExtraError('');
      setExtraRoomId(null);
      setExtraCart([]);
      setExtraIsPaid(false);
      setExtraReference('');
      setNotice(`Se registraron ${extraCart.length} consumos en la habitación ${extraRoomId}.`);
    });
  };

  const handleCancelExtra = () => {
    setExtraError('');
    setExtraRoomId(null);
    setExtraCart([]);
    setExtraItemId('');
    setExtraDesc('');
    setExtraAmount('');
    setExtraIsPaid(false);
    setExtraQuantity('1');
    setExtraReference('');
  };

  const confirmCheckOut = () => {
    if (!checkoutRoom) return;
    
    // Verificar si el inventario fue entregado y no se ha devuelto
    if (checkoutRoom.inventory?.tv && !retTV) return setCheckoutError('Confirme la devolución del control de TV.');
    if (checkoutRoom.inventory?.ac && !retAC) return setCheckoutError('Confirme la devolución del control de aire acondicionado.');
    if (checkoutRoom.inventory?.keys > 0 && !retKeys) return setCheckoutError('Confirme la devolución de las llaves.');

    if (live && checkoutRoom.inventory?.other && !retOther) return setCheckoutError('Confirme la devolución de los otros elementos entregados.');
    if (waiveLate && checkoutRoom.lateDue > 0 && waiveReason.trim().length < 5) return setCheckoutError('Escriba el motivo para no cobrar el día de más.');

    once(async () => {
      const result = await checkOut(
        checkoutRoom.id,
        { checkinDate: checkoutRoom.checkinDate ?? null, pendingTotal: coPending, pendingCount: pendingExtras(checkoutRoom).length },
        { method: coPaymentMethod, reference: coReference },
        { tv: retTV, ac: retAC, keys: retKeys, other: retOther },
        waiveLate && checkoutRoom.lateDue > 0 ? waiveReason.trim() : null,
      );
      if (!result.ok) {
        setCheckoutError(result.error);
        if (live) hotel.refresh();
        return;
      }
      setNotice(`Salida registrada. La habitación ${checkoutRoom.id} queda pendiente de aseo.`);
      closeCheckout();
    });
  };

  const saveStayChange = async (write, message) => {
    let failure = '';
    await once(async () => {
      const result = await write();
      if (!result.ok) { failure = result.error; return; }
      setStayChange(null);
      setNotice(message);
    });
    return failure;
  };

  const availableRooms = rooms.filter(r => r.status === 'disponible' && r.cleanStatus === 'limpia');
  const occupiedRooms = rooms.filter(r => r.status === 'ocupada');

  return (
    <div className="admin-reception relative">
      {/* SECCIÓN OCULTA SOLO VISIBLE EN MODO IMPRESIÓN */}
      {printData && (
        <div className="print-voucher">
          <div className="voucher-header">
            <img src="/logo.png" alt="Hotel Terranova" className="voucher-logo" />
            <p>VOUCHER DE INGRESO</p>
          </div>
          <div className="voucher-body">
            <p><strong>Huésped:</strong> {printData.guest}</p>
            <p><strong>Habitación:</strong> {printData.id}</p>
            <p><strong>Check-out:</strong> {printData.checkout}</p>
            <div className="voucher-divider"></div>
            <p><strong>{live ? 'Pagado' : 'Total'}:</strong> {printData.amountPaid}</p>
            <p><strong>Pago:</strong> {printData.paymentMethod}</p>
            {printData.transactionCode && <p><strong>Ref:</strong> {printData.transactionCode}</p>}
            <div className="wifi-box">
              <p>WIFI: <strong>HOTEL TERRANOVA</strong></p>
              <div className="wifi-pin" style={{ color: '#000', fontSize: '24px', fontWeight: 'bold', margin: '10px 0' }}>
                {printData.wifiPin ?? 'PIN no entregado'}
              </div>
            </div>
          </div>
          <div className="voucher-footer">
            <p>¡Disfruta tu estadía!</p>
          </div>
        </div>
      )}

      {/* MODAL DE LIQUIDACIÓN DE CHECK-OUT */}
      {checkoutRoom && (
        <AdminDialog title={`Liquidación de salida · Hab. ${checkoutRoom.id}`} onCancel={closeCheckout}>
            <p>Huésped: <strong>{checkoutRoom.guest}</strong></p>
            <hr className="my-4"/>
            
            <div className="grid-2-cols">
              <div>
                <h4 className="flex items-center gap-2"><CheckCircle size={16}/> Auditoría de Inventario</h4>
                <p className="text-sm text-gray mb-2">Marque los elementos devueltos:</p>
                <div className="flex flex-col gap-2">
                  {checkoutRoom.inventory?.tv && (
                    <label className="flex items-center gap-2"><input type="checkbox" checked={retTV} onChange={e=>setRetTV(e.target.checked)}/> Control de TV</label>
                  )}
                  {checkoutRoom.inventory?.ac && (
                    <label className="flex items-center gap-2"><input type="checkbox" checked={retAC} onChange={e=>setRetAC(e.target.checked)}/> Control de AC</label>
                  )}
                  {checkoutRoom.inventory?.keys > 0 && (
                    <label className="flex items-center gap-2"><input type="checkbox" checked={retKeys} onChange={e=>setRetKeys(e.target.checked)}/> {checkoutRoom.inventory.keys} Llaves</label>
                  )}
                  {checkoutRoom.inventory?.other && (live
                    ? <label className="flex items-center gap-2"><input type="checkbox" checked={retOther} onChange={e=>setRetOther(e.target.checked)}/> Otros: {checkoutRoom.inventory.other}</label>
                    : <p className="text-sm">Otros entregados: {checkoutRoom.inventory.other}</p>
                  )}
                  {live && !checkoutRoom.inventory && (
                    <p className="text-sm">Estadía sin ficha de ingreso: no se registró inventario entregado.</p>
                  )}
                </div>
              </div>
              
              <div>
                <h4 className="flex items-center gap-2"><ShoppingCart size={16}/> Consumos</h4>
                {(!checkoutRoom.extras || checkoutRoom.extras.length === 0) ? (
                  <p className="text-sm text-gray">No hay cargos adicionales.</p>
                ) : (
                  <ul className="text-sm">
                    {checkoutRoom.extras.map(ex => (
                      <li key={ex.id} className="flex justify-between border-b border-gray py-1">
                        <span>{ex.description} {ex.isPaid ? <span style={{color: 'green', fontSize: '10px'}}>{live ? '(COBRADO AL REGISTRAR)' : '(PAGADO)'}</span> : ''}</span>
                        <strong>{ex.amount}</strong>
                      </li>
                    ))}
                  </ul>
                )}

              </div>
            </div>

            <hr className="my-4"/>
            <div className="modal-block">
              <h3><Wallet size={18} aria-hidden="true" /> Resumen de Cuenta</h3>
              <div className="grid-2-cols">
                <div>
                  <div className="flex justify-between mb-2">
                    <span className="text-sm">Días Hospedado:</span>
                    <strong className="text-sm">{coDays} días</strong>
                  </div>
                  <div className="flex justify-between mb-2">
                    <span className="text-sm">{live ? 'Cargos (hospedaje y consumos):' : 'Alojamiento (ya pagado):'}</span>
                    <strong className="text-sm">$ {(live ? checkoutRoom.account.charged : coAccommodationTotal).toLocaleString()}</strong>
                  </div>
                  <div className="flex justify-between mb-2">
                    <span className="text-sm">{live ? 'Pagado:' : 'Consumos Pendientes:'}</span>
                    <strong className="text-sm">$ {(live ? checkoutRoom.account.paid : coPending).toLocaleString()}</strong>
                  </div>
                  {checkoutRoom.shortStay?.overstayDue > 0 && (
                    <div className="flex justify-between mb-2">
                      <span className="text-sm">Superó las 3 horas, estadía completa:</span>
                      <strong className="text-sm">+ {money(checkoutRoom.shortStay.overstayDue)}</strong>
                    </div>
                  )}
                  {checkoutRoom.lateDue > 0 && (
                    <>
                      <div className="flex justify-between mb-2">
                        <span className="text-sm">Salida después de la 1 p. m. del {checkoutRoom.checkout}, {checkoutRoom.lateNights} día(s) más:</span>
                        <strong className="text-sm">{waiveLate ? 'No se cobra' : '+ ' + money(checkoutRoom.lateDue)}</strong>
                      </div>
                      <label className="flex items-center gap-2 mb-2 text-sm">
                        <input type="checkbox" checked={waiveLate} onChange={e => setWaiveLate(e.target.checked)} /> <span>No cobrar el día de más</span>
                      </label>
                      {waiveLate && (
                        <div className="form-group mb-2">
                          <label htmlFor="checkout-waive" style={{ fontSize: '0.8rem' }}>Motivo (lo verá Administración)</label>
                          <input id="checkout-waive" type="text" className="admin-input" maxLength={120} placeholder="Ej. salió a tiempo y no se había registrado" value={waiveReason} onChange={e => setWaiveReason(e.target.value)} />
                        </div>
                      )}
                    </>
                  )}
                  {live && checkoutRoom.lateNights > 0 && !checkoutRoom.lateDue && (
                    <p className="text-sm text-red" role="note">La salida era el {checkoutRoom.checkout}. El saldo no incluye {checkoutRoom.lateNights} noche(s) de más: si va a cobrarlas, ciérrelo y agréguelas en Consumo.</p>
                  )}
                  {live && checkoutRoom.account.balance < 0 && <p className="text-sm text-red">Hay saldo a favor: gestione la devolución en Caja antes de la salida.</p>}
                  {live && coPending > 0 && !hotel.canPay && <p className="text-sm text-red">Para cobrar, abra su turno en Caja.</p>}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div className="total-due">
                    <span>Saldo a Cobrar:</span>
                    <span>$ {coPending.toLocaleString()}</span>
                  </div>
                  {coPending > 0 && (
                    <>
                      <div className="form-group mb-0">
                        <label htmlFor="checkout-payment" style={{ fontSize: '0.8rem' }}>Método de pago al salir</label>
                        <select
                          id="checkout-payment"
                          className="admin-select"
                          value={coPaymentMethod}
                          onChange={e => setCoPaymentMethod(e.target.value)}
                          style={{ padding: '8px', fontSize: '0.9rem' }}
                        >
                          <option value="Efectivo">Efectivo</option>
                          <option value="Tarjeta de Crédito">Tarjeta de Crédito</option>
                          <option value="Tarjeta de Débito">Tarjeta de Débito</option>
                          <option value="Transferencia">Transferencia</option>
                        </select>
                      </div>
                      {coPaymentMethod !== 'Efectivo' && (
                        <div className="form-group mb-0">
                          <label htmlFor="checkout-reference" style={{ fontSize: '0.8rem' }}>Referencia del pago al salir</label>
                          <input id="checkout-reference" type="text" className="admin-input" value={coReference} onChange={e => setCoReference(e.target.value)} />
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>

            {checkoutError && <p role="alert" className="text-sm mt-2 text-red">{checkoutError}</p>}
            <div className="admin-dialog-actions">
              <button className="admin-btn admin-btn-danger" onClick={confirmCheckOut} disabled={busy}>Confirmar Check-Out y Liberar</button>
              <button className="admin-btn" onClick={closeCheckout}>Cancelar</button>
            </div>
        </AdminDialog>
      )}

      {companionRoom && (
        <CompanionDialog room={companionRoom} price={hotel.prices.companion} busy={busy} onCancel={() => setCompanionRoom(null)}
          onSave={async person => {
            let failure = '';
            await once(async () => {
              const result = await hotel.addCompanion(companionRoom.id, person);
              if (!result.ok) { failure = result.error; return; }
              setCompanionRoom(null);
              setNotice(`${person.name} quedó en la habitación ${companionRoom.id}. Su valor se sumó a la cuenta para cobrarlo en la salida.`);
            });
            return failure;
          }} />
      )}

      {stayChange && (
        <StayChangeDialog kind={stayChange.kind} room={stayChange.room} busy={busy} onCancel={() => setStayChange(null)}
          loadOptions={(stayId, signal) => staffRequest('/reception?stayId=' + stayId, { signal })}
          onExtend={change => saveStayChange(() => hotel.extendStay(stayChange.room.stayId, change),
            `La habitación ${stayChange.room.id} queda hasta el ${change.checkOut}. Se sumaron ${money(change.expectedAmount)} a la cuenta.`)}
          onMove={(change, code) => saveStayChange(() => hotel.moveStay(stayChange.room.stayId, change),
            `${stayChange.room.guest} pasó de la habitación ${stayChange.room.id} a la ${code}. La ${stayChange.room.id} queda pendiente de aseo.`)} />
      )}

      {/* MODAL DE CONSUMOS EXTRAS */}
      {extraRoomId && (
        <AdminDialog title={`Añadir consumos · Hab. ${extraRoomId}`} onCancel={handleCancelExtra}>
            
            <form onSubmit={handleAddExtraToCart} className="modal-block">
              <h4 className="mb-2 text-sm text-gray">1. Agregar producto a la lista</h4>
              <div className="form-group mb-2">
                <label htmlFor="extra-catalog-item" style={{ fontSize: '0.8rem' }}>Seleccionar Inventario</label>
                <select 
                  id="extra-catalog-item"
                  className="admin-select"
                  value={extraItemId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setExtraItemId(id);
                    if(id) {
                      const item = inventoryItems.find(i => i.id === parseInt(id));
                      if (item) {
                        setExtraDesc(item.name);
                        setExtraAmount(item.price);
                      }
                    } else {
                      setExtraDesc('');
                      setExtraAmount('');
                    }
                  }}
                >
                  <option value="">-- Manual --</option>
                  {inventoryItems.map(item => (
                    <option key={item.id} value={item.id} disabled={item.type === 'product' && item.stock <= 0}>
                      {item.name} (${item.price.toLocaleString()} COP) {item.type === 'product' ? `[Stock: ${item.stock}]` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid-2-cols gap-2 mb-2">
                <div className="form-group mb-0">
                  <label htmlFor="extra-description" style={{ fontSize: '0.8rem' }}>Descripción</label>
                  <input id="extra-description" type="text" required className="admin-input" placeholder="Ej. Minibar" value={extraDesc} readOnly={Boolean(extraItemId)} onChange={e=>setExtraDesc(e.target.value)} />
                </div>
                <div className="form-group mb-0">
                  <label htmlFor="extra-amount" style={{ fontSize: '0.8rem' }}>Valor (COP)</label>
                  <input id="extra-amount" type="text" required className="admin-input" placeholder="$0" value={extraAmount} readOnly={Boolean(extraItemId)} title={extraItemId ? 'Precio vigente del catálogo' : undefined} onChange={e=>setExtraAmount(e.target.value)} />
                </div>
              </div>

              <div className="form-group mb-2">
                <label style={{ fontSize: '0.8rem' }}>Estado del Pago</label>
                <div className="radio-row">
                  <label className="check-line">
                    <input type="radio" name="payStatus" checked={!extraIsPaid} onChange={() => setExtraIsPaid(false)} />
                    Cargar a habitación
                  </label>
                  <label className="check-line">
                    <input type="radio" name="payStatus" checked={extraIsPaid} disabled={live && !hotel.canPay} onChange={() => setExtraIsPaid(true)} />
                    Pago Inmediato
                  </label>
                </div>
              </div>

              {live && extraItemId && (
                <div className="form-group mb-2">
                  <label htmlFor="extra-quantity" style={{ fontSize: '0.8rem' }}>Cantidad</label>
                  <input id="extra-quantity" type="number" min="1" max="1000" required className="admin-input" value={extraQuantity} onChange={e=>setExtraQuantity(e.target.value)} />
                </div>
              )}

              <button type="submit" className="admin-btn admin-btn-primary mt-2">
                <Plus size={16} style={{display: 'inline', marginRight: '5px'}}/> Añadir a la lista
              </button>
            </form>

            <div className="mt-4">
              <h4 className="mb-2 text-sm text-gray">2. Lista de consumos a registrar ({extraCart.length})</h4>
              {extraCart.length === 0 ? (
                <p className="text-sm text-gray italic text-center p-4 bg-gray-50 border rounded">No hay productos en la lista</p>
              ) : (
                <ul className="text-sm cart-list">
                  {extraCart.map(item => (
                    <li key={item.id} className="flex justify-between items-center p-2 border-b">
                      <div>
                        <strong>{item.desc}</strong>
                        <div style={{ fontSize: '0.75rem', color: '#666' }}>
                          Monto: ${item.amount} | Estado: {item.isPaid ? 'Pagado' : 'Pendiente'}
                        </div>
                      </div>
                      <button type="button" aria-label={`Quitar ${item.desc}`} onClick={() => handleRemoveFromCart(item.id)} className="icon-btn"><X size={18} aria-hidden="true" /></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {live && extraCart.some(item => item.isPaid) && (
              <div className="mt-3">
                <div className="form-group mb-2">
                  <label htmlFor="extra-method">Medio del pago inmediato</label>
                  <select id="extra-method" className="admin-select" value={extraMethod} onChange={e=>setExtraMethod(e.target.value)}>
                    {['Efectivo', 'Nequi', 'Daviplata', 'Bancolombia', 'PSE', 'Tarjeta'].map(name => <option key={name}>{name}</option>)}
                  </select>
                </div>
                {extraMethod !== 'Efectivo' && (
                  <div className="form-group mb-0">
                    <label htmlFor="extra-reference">Referencia del pago inmediato</label>
                    <input id="extra-reference" className="admin-input" maxLength={45} value={extraReference} onChange={e=>setExtraReference(e.target.value)} />
                  </div>
                )}
              </div>
            )}

            {extraError && (
              <p role="alert" className="text-sm mt-2 text-red">{extraError}</p>
            )}

            <div className="admin-dialog-actions">
              <button
                className="admin-btn admin-btn-primary"
                onClick={handleSaveAllExtras}
                disabled={extraCart.length === 0 || busy}
              >
                Guardar Todo en Habitación
              </button>
              <button className="admin-btn" onClick={handleCancelExtra}>Cancelar</button>
            </div>
        </AdminDialog>
      )}

      {/* INTERFAZ NORMAL */}
      <div role="status" className="notice-line no-print">{notice}</div>
      <div className="no-print">
        {/* En la operación persistente el resumen lo dibuja Llegadas. */}
        {view === 'arrivals' && !live && (
          <dl className="metric-grid" aria-label="Resumen de llegadas">
            <Metric className="is-feature" icon={LogIn} label="Habitaciones listas" value={availableRooms.length} />
            <Metric className="tone-occupied" icon={BedDouble} label="Ocupadas" value={occupiedRooms.length} />
            <Metric className="tone-dirty" icon={SprayCan} label="Pendientes de aseo"
              value={rooms.filter(r => r.cleanStatus === 'sucia').length} />
          </dl>
        )}
        {view === 'arrivals' && <div className="admin-panel">
          <SectionHeading icon={LogIn} title="Registro de ingreso">
            <Link className="admin-btn" to={MODULES.departures.path}>Ver estadías y salidas ({occupiedRooms.length})</Link>
          </SectionHeading>
          <form className="admin-form arrival-form" onSubmit={handleCheckIn}>
            <div className="arrival-main">
            <section className="form-block">
            <h3><BedDouble size={18} aria-hidden="true" /> Habitación y fechas</h3>
            <div className="field-grid">
            {live && (
              <div className="form-group field-wide">
                <label htmlFor="checkin-reservation">Tipo de llegada</label>
                <select id="checkin-reservation" className="admin-input" value={reservationId}
                  onChange={e => { setReservationId(e.target.value); setGuestName(findReservation(e.target.value)?.guestName ?? ''); }}>
                  <option value="">Llegada directa (sin reserva)</option>
                  {hotel.reservations.map(item => (
                    <option key={item.id} value={item.id}>Reserva · Hab. {item.roomCode} · {item.guestName}</option>
                  ))}
                </select>
              </div>
            )}
            {reservation ? (
              <p className="mb-3 field-wide">Hab. <strong>{reservation.roomCode}</strong> · salida prevista {reservation.checkOut} · reservada para {reservation.guests} persona(s)</p>
            ) : <>
            <div className="form-group">
              <label htmlFor="checkin-room">Habitación disponible (limpia)</label>
              <select 
                id="checkin-room"
                value={selectedRoom} 
                onChange={(e) => { setSelectedRoom(e.target.value); setAgreedText(null); setSelectedExtras([]); }}
                required
                className="admin-input"
              >
                <option value="">Seleccione una habitación...</option>
                <FloorOptions rooms={availableRooms}>
                  {r => <option key={r.id} value={r.id}>{r.code ?? r.id} - {r.type}</option>}
                </FloorOptions>
              </select>
            </div>
            {live && (
              <div className="form-group admin-choices field-wide">
                <label>
                  <input type="checkbox" checked={shortStay} disabled={!shortPrice} onChange={e => { setWantsShort(e.target.checked); setAgreedText(null); }} />
                  Rato de 3 horas{shortPrice ? ` · ${money(shortPrice)}` : ''}
                </label>
                <p className="text-sm text-gray">{shortPrice
                  ? 'Si se pasa de 3 horas, la salida cobra la estadía completa.'
                  : 'Administración debe definir su valor en Precios.'}</p>
              </div>
            )}
            <div className="form-group">
              <label htmlFor="checkin-date">Fecha de salida prevista</label>
              <input 
                id="checkin-date"
                type="date" 
                className="admin-input" 
                value={checkoutDate}
                onChange={(e) => { setCheckoutDate(e.target.value); setAgreedText(null); }}
                min={hotel?.firstCheckOut}
                disabled={shortStay}
                required
              />
              {live && !shortStay && hotel.arrivalDate < hotel.today && (
                <p className="text-sm text-gray">Llegada de madrugada: cuenta la noche en curso. Por una noche, sale hoy a la 1 p. m.</p>
              )}
            </div>
            <ExtrasPicker prices={directRoom?.extraPrices} selected={selectedExtras} onChange={setSelectedExtras} />
            </>}
            </div>
            </section>

            {/* DATOS TRA (MINCIT) Y CONTACTO */}
            <section className="form-block">
              <h3><IdCard size={18} aria-hidden="true" /> Datos de Registro (MinCIT - TRA)</h3>

              <div className="form-group">
                <label htmlFor="checkin-guest">Nombres y apellidos del titular</label>
                <input id="checkin-guest" type="text" className="admin-input" value={guestName} onChange={(e) => setGuestName(e.target.value)} required placeholder="Ej. Carlos Martínez" />
              </div>

              <div className="field-grid">
                <div className="form-group">
                  <label htmlFor="checkin-id-type">Tipo de documento</label>
                  <select id="checkin-id-type" className="admin-select" value={guestIdType} onChange={e=>setGuestIdType(e.target.value)}>
                    <option value="CC">Cédula de Ciudadanía</option>
                    <option value="CE">Cédula de Extranjería</option>
                    <option value="PA">Pasaporte</option>
                    <option value="PEP">Permiso Especial de Permanencia</option>
                  </select>
                </div>
                <div className="form-group">
                  <label htmlFor="checkin-id">Número de documento</label>
                  <input id="checkin-id" type="text" className="admin-input" required value={guestIdNumber} onChange={e=>setGuestIdNumber(e.target.value)} />
                </div>
                <div className="form-group">
                  <label htmlFor="checkin-origin">País o ciudad de procedencia</label>
                  <input id="checkin-origin" type="text" className="admin-input" placeholder="Ej. Colombia, Bogotá" required value={guestOrigin} onChange={e=>setGuestOrigin(e.target.value)} />
                </div>
                <div className="form-group">
                  <label htmlFor="checkin-purpose">Motivo del viaje</label>
                  <select id="checkin-purpose" className="admin-select" value={guestTravelReason} onChange={e=>setGuestTravelReason(e.target.value)}>
                    <option value="Turismo">Turismo / Ocio</option>
                    <option value="Negocios">Negocios / Trabajo</option>
                    <option value="Salud">Salud</option>
                    <option value="Eventos">Eventos / Congresos</option>
                    <option value="Otro">Otro</option>
                  </select>
                </div>
              </div>

              {/* WHATSAPP DEL HUÉSPED */}
              <div className="phone-grid">
                <div className="form-group">
                  <label htmlFor="checkin-country-code">Cód. país</label>
                  <input 
                    id="checkin-country-code"
                    type="text" 
                    list="countryCodes" 
                    className="admin-input" 
                    value={guestPhoneCode} 
                    onChange={e=>setGuestPhoneCode(e.target.value)} 
                    placeholder="+57"
                    required 
                  />
                  <datalist id="countryCodes">
                    <option value="+57">Colombia (+57)</option>
                    <option value="+1">EE.UU / Canadá (+1)</option>
                    <option value="+58">Venezuela (+58)</option>
                    <option value="+52">México (+52)</option>
                    <option value="+34">España (+34)</option>
                    <option value="+51">Perú (+51)</option>
                    <option value="+56">Chile (+56)</option>
                    <option value="+54">Argentina (+54)</option>
                    <option value="+593">Ecuador (+593)</option>
                  </datalist>
                </div>
                <div className="form-group">
                  <label htmlFor="checkin-phone">Número de WhatsApp</label>
                  <input id="checkin-phone" type="tel" className="admin-input" required placeholder="Ej. 3001234567" value={guestPhone} onChange={e=>setGuestPhone(e.target.value)} />
                </div>
              </div>
            </section>

              {/* SECCIÓN ACOMPAÑANTES */}
              <section className="form-block">
                <div className="block-heading">
                  <h3><Users size={18} aria-hidden="true" /> Acompañantes</h3>
                  <button
                    type="button"
                    className="admin-btn"
                    onClick={() => setCompanions([...companions, {name: '', idType: 'CC', idNumber: ''}])}
                  >
                    <Plus size={14} aria-hidden="true"/> Añadir Acompañante
                  </button>
                </div>

                {companions.map((comp, index) => (
                  <div key={index} className="companion-row">
                    <div>
                      <input type="text" className="admin-input" placeholder="Nombres" aria-label={`Nombres del acompañante ${index + 1}`} value={comp.name} required
                        onChange={e => {
                          const newComps = [...companions];
                          newComps[index].name = e.target.value;
                          setCompanions(newComps);
                        }} 
                      />
                    </div>
                    <div>
                      <select className="admin-select" aria-label={`Tipo de documento del acompañante ${index + 1}`} value={comp.idType}
                        onChange={e => {
                          const newComps = [...companions];
                          newComps[index].idType = e.target.value;
                          setCompanions(newComps);
                        }}>
                        <option value="CC">CC</option>
                        <option value="CE">CE</option>
                        <option value="PA">PA</option>
                        <option value="TI">TI</option>
                      </select>
                    </div>
                    <div>
                      <input type="text" className="admin-input" placeholder="Documento" aria-label={`Documento del acompañante ${index + 1}`} value={comp.idNumber} required
                        onChange={e => {
                          const newComps = [...companions];
                          newComps[index].idNumber = e.target.value;
                          setCompanions(newComps);
                        }} 
                      />
                    </div>
                    <button type="button" className="icon-btn" aria-label={`Quitar acompañante ${index + 1}`}
                      onClick={() => setCompanions(companions.filter((_, i) => i !== index))}>
                      <X size={18} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </section>

            {/* SECCIÓN INVENTARIO */}
            <section className="form-block">
              <h3><KeyRound size={18} aria-hidden="true" /> Inventario Entregado</h3>
              <div className="delivery-row">
                <label><input type="checkbox" checked={invTV} onChange={e=>setInvTV(e.target.checked)}/> Control TV</label>
                <label><input type="checkbox" checked={invAC} onChange={e=>setInvAC(e.target.checked)}/> Control Aire</label>
                <label>Llaves: <input type="number" min="0" max="5" value={invKeys} onChange={e=>setInvKeys(e.target.value)}/></label>
              </div>
              <div className="form-group">
                <label htmlFor="checkin-other">Otros:</label>
                <input id="checkin-other" type="text" className="admin-input" placeholder="Ej. Secador..." value={invOther} onChange={e=>setInvOther(e.target.value)} />
              </div>
            </section>
            </div>

            {/* COBRO HOSPEDAJE */}
            <section className="arrival-payment" aria-label="Pago y resumen">
            <h3>Pago y resumen</h3>
            <dl className="arrival-summary">
              <div><dt>Habitación</dt><dd>{reservation?.roomCode ?? availableRooms.find(r => String(r.id) === selectedRoom)?.code ?? (selectedRoom || 'Sin elegir')}</dd></div>
              <div><dt>Salida prevista</dt><dd>{shortStay ? 'A las 3 horas del ingreso' : (reservation ? reservation.checkOut : checkoutDate) || 'Sin fecha'}</dd></div>
              <div><dt>Titular</dt><dd>{guestName || 'Sin nombre'}</dd></div>
              <div><dt>Acompañantes</dt><dd>{companions.length}{addedCompanions + directCompanions > 0 && ` · ${money(addedCompanions + directCompanions)}`}</dd></div>
              {reservation?.extrasTotal > 0 && (
                <div><dt>Adicionales reservados</dt><dd>{extraLinesText(reservation.extras)} · {money(reservation.extrasTotal)}</dd></div>
              )}
              {extraQuote.expectedExtrasTotal > 0 && <>
                {extraQuote.expectedExtrasTotal > directCompanions && <div><dt>Adicionales</dt><dd>{money(extraQuote.expectedExtrasTotal - directCompanions)}</dd></div>}
                <div><dt>Total a cobrar</dt><dd>{money(totalDue)}</dd></div>
              </>}
            </dl>
            <div className="form-group">
              <label htmlFor="checkin-amount">{reservation ? 'Saldo a cobrar' : 'Monto del hospedaje'}</label>
              <input 
                id="checkin-amount"
                type="text" 
                className="admin-input" 
                placeholder="$0 COP" 
                value={!live ? amount : !reservation && agreedText !== null ? agreedText : `$ ${due.toLocaleString('es-CO')}`}
                readOnly={!editableAmount}
                onChange={(e) => (live ? setAgreedText(e.target.value) : setAmount(e.target.value))}
                required
              />
              {live && <p className="text-sm text-gray">{reservation ? 'Saldo de hospedaje y adicionales después de anticipos.'
                : shortStay && suggested ? `Valor del rato. La estadía completa vale ${money(directRoom.nightlyRate)}.`
                : suggested ? `Total acordado por la estadía. Sugerido por catálogo: $ ${suggested.toLocaleString('es-CO')} (${nights} noche(s)).`
                : 'Elija habitación y fecha de salida para ver el precio sugerido.'}</p>}
            </div>
            
            <div className="form-group">
              <label htmlFor="checkin-payment">Método de pago al ingresar</label>
              <select 
                id="checkin-payment"
                value={method}
                onChange={(e) => setPaymentMethod(e.target.value)}
                disabled={!canPayNow}
                className="admin-select"
              >
                {live && <option value="Pendiente">Queda pendiente en la cuenta</option>}
                <option value="Efectivo">Efectivo</option>
                <option value="Nequi">Nequi</option>
                <option value="Daviplata">Daviplata</option>
                <option value="Bancolombia">Transferencia Bancolombia</option>
                <option value="PSE">PSE</option>
                <option value="Tarjeta">Tarjeta de Crédito / Débito</option>
              </select>
            </div>

            {method !== 'Efectivo' && method !== 'Pendiente' && (
              <div className="form-group">
                <label htmlFor="checkin-reference">Código de aprobación o referencia</label>
                <input 
                  id="checkin-reference"
                  type="text" 
                  className="admin-input" 
                  placeholder="Ej. 12345678" 
                  value={transactionCode}
                  onChange={(e) => setTransactionCode(e.target.value)}
                />
              </div>
            )}

            {checkinError && <p role="alert" className="text-sm mt-2 text-red">{checkinError}</p>}
            <button type="submit" className="admin-btn admin-btn-primary" disabled={busy}>Registrar Ingreso (Check-In)</button>
            </section>
          </form>
        </div>}

        {view === 'departures' && <div className="admin-panel">
          <SectionHeading icon={Users} title={`Habitaciones ocupadas (${occupiedRooms.length})`}>
            <Link className="admin-btn" to={MODULES.arrivals.path}>Nueva llegada</Link>
          </SectionHeading>
            {occupiedRooms.length === 0 ? (
              <EmptyState icon={BedDouble} title="No hay habitaciones ocupadas en este momento." />
            ) : (
              <FloorList as="div" className="stay-list" rooms={occupiedRooms}>{room => (
                <div key={room.id} className="stay-card">
                  <div className="stay-head">
                    <span className="stay-room" aria-hidden="true">{room.id}</span>
                    <div>
                      <h3>Hab. {room.id} - {room.guest}</h3>
                      {room.shortStay ? (
                        <p><span className={room.shortStay.msLeft > 0 ? 'tag is-info' : 'tag is-bad'}>
                          {room.shortStay.msLeft > 0 ? `Rato hasta las ${clock.format(new Date(room.shortStay.endsAt))}` : 'Superó las 3 horas: estadía completa'}
                        </span></p>
                      ) : <p>Salida: {room.checkout}{room.lateNights > 0 && <> <span className="tag is-bad">Vencida · {room.lateNights} día(s) de más</span></>}</p>}
                      <p className="stay-wifi">
                        {room.wifiPin ? `PIN WiFi: ${room.wifiPin}` : 'Sin ficha de ingreso: datos, inventario y PIN no entregados.'}
                      </p>
                      {!live && room.extras && room.extras.length > 0 && (
                        <p className="stay-pending">{pendingExtras(room).length} Consumos Pendientes</p>
                      )}
                    </div>
                  </div>
                  <div className={`stay-money ${(live ? room.due : pendingTotal(room)) > 0 ? 'is-due' : ''}`}>
                    {live ? <>
                      <strong>Saldo: $ {(room.due || room.account.balance).toLocaleString('es-CO')}</strong>
                      <Link className="admin-text-link text-sm" to={`/admin/cash?cuenta=${room.account.id}`}>Cuenta {room.account.reference}</Link>
                    </> : <strong>Hospedaje: {accommodationPaid(room).toLocaleString()}</strong>}
                    <span>{room.paymentMethod}</span>
                  </div>
                  {live && room.record && <GuestRecord record={room.record} />}

                  <div className="stay-actions">
                    <button
                      type="button"
                      className="admin-btn"
                      onClick={() => {
                        setNotice('');
                        setExtraRoomId(room.id);
                      }}
                    >
                      <Plus size={16} aria-hidden="true" /> Consumo
                    </button>
                    {live && (
                      <button type="button" className="admin-btn" onClick={() => { setNotice(''); setCompanionRoom(room); }}>
                        <Users size={16} aria-hidden="true" /> Acompañante
                      </button>
                    )}
                    {room.canChange && <>
                      <button type="button" className="admin-btn" onClick={() => { setNotice(''); setStayChange({ kind: 'extend', room }); }}>
                        <CalendarPlus size={16} aria-hidden="true" /> Extender
                      </button>
                      <button type="button" className="admin-btn" onClick={() => { setNotice(''); setStayChange({ kind: 'move', room }); }}>
                        <ArrowLeftRight size={16} aria-hidden="true" /> Cambiar hab.
                      </button>
                    </>}
                    <button
                      type="button"
                      className="admin-btn admin-btn-primary"
                      onClick={() => openCheckout(room, Date.now())}
                    >
                      Check-Out
                    </button>
                  </div>
                  <div className="stay-actions-minor">
                    <button
                      type="button"
                      className="admin-btn"
                      onClick={() => printVoucher(room)}
                    >
                      <Printer size={16} aria-hidden="true" /> Imprimir
                    </button>
                    <a
                      href={room.guestDetails?.phone ? `https://wa.me/${(room.guestDetails.phoneCode || '').replace(/\D/g, '')}${room.guestDetails.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`¡Hola ${room.guest}! Bienvenido al Hotel Terranova. Nos alegra tenerte aquí. Tu habitación es la ${room.id}.\n\nComo beneficio exclusivo, aquí tienes tu PIN para WiFi Ilimitado: *${room.wifiPin}*\n\n¡Disfruta tu estadía!`)}` : '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="admin-btn stay-whatsapp"
                      onClick={(e) => {
                        if (!room.guestDetails || !room.guestDetails.phone) {
                          e.preventDefault();
                          alert('No hay un número de teléfono registrado para este huésped.');
                        }
                      }}
                    >
                      <Smartphone size={16} aria-hidden="true" /> WhatsApp
                    </a>
                  </div>
                </div>
              )}</FloorList>
            )}
        </div>}
      </div>
    </div>
  );
}
