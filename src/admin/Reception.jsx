import { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAdmin } from './AdminContext.js';
import { Printer, Plus, ShoppingCart, CheckCircle, Smartphone, X } from 'lucide-react';
import { parseCopAmount } from './extraCharges';
import { accommodationPaid, pendingTotal, pendingExtras } from './cash';
import AdminDialog from './AdminDialog';
import { MODULES } from './roles.js';

// view: 'arrivals' (formulario de ingreso) o 'departures' (estadías, consumos, comprobante y salida).
export default function Reception({ view = 'arrivals' }) {
  const { rooms, checkIn, checkOut, addExtraCharges, inventoryItems } = useAdmin();
  
  // Estados para Check-In (Hospedaje y Cobro)
  const [selectedRoom, setSelectedRoom] = useState('');
  const [guestName, setGuestName] = useState('');
  const [checkoutDate, setCheckoutDate] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Efectivo');
  const [transactionCode, setTransactionCode] = useState('');
  
  // Estados para TRA (Datos Legales Colombia) y Contacto
  const [guestIdType, setGuestIdType] = useState('CC');
  const [guestIdNumber, setGuestIdNumber] = useState('');
  const [guestOrigin, setGuestOrigin] = useState('');
  const [guestTravelReason, setGuestTravelReason] = useState('Turismo');
  const [guestPhoneCode, setGuestPhoneCode] = useState('+57');
  const [guestPhone, setGuestPhone] = useState('');
  const [companions, setCompanions] = useState([]); // [{name: '', idType: 'CC', idNumber: ''}]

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
  const [extraCart, setExtraCart] = useState([]);
  const [extraError, setExtraError] = useState('');
  const [notice, setNotice] = useState('');
  const nextCartLineId = useRef(0);
  const savedCart = useRef(null);

  // Estados para Ventana de Liquidación (Check-Out)
  const [checkoutRoom, setCheckoutRoom] = useState(null);
  const [retTV, setRetTV] = useState(false);
  const [retAC, setRetAC] = useState(false);
  const [retKeys, setRetKeys] = useState(false);

  const [coDays, setCoDays] = useState(1);
  const [coPaymentMethod, setCoPaymentMethod] = useState('Efectivo');
  const [coReference, setCoReference] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [checkinError, setCheckinError] = useState('');

  const coAccommodationTotal = accommodationPaid(checkoutRoom);
  const coPending = pendingTotal(checkoutRoom);

  const openCheckout = (room) => {
    const days = room.checkinDate
      ? Math.ceil(Math.abs(Date.now() - new Date(room.checkinDate)) / (1000 * 60 * 60 * 24)) || 1
      : 1;
    setCoDays(days);
    setCoPaymentMethod('Efectivo');
    setCoReference('');
    setCheckoutError('');
    setRetTV(false); setRetAC(false); setRetKeys(false);
    setCheckoutRoom(room);
  };

  const closeCheckout = () => {
    setCheckoutRoom(null); setCheckoutError('');
    setRetTV(false); setRetAC(false); setRetKeys(false);
  };

  const handleCheckIn = (e) => {
    e.preventDefault();
    if(selectedRoom && guestName && checkoutDate && amount && guestIdNumber && guestOrigin && guestPhone) {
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

      const result = checkIn({
        roomId: parseInt(selectedRoom), guestName, checkoutDate, amount, paymentMethod, transactionCode, inventory: inventoryData, guestDetails,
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
      setNotice(`Ingreso registrado en la habitación ${selectedRoom}.`);
    } else {
      setCheckinError('Complete los campos obligatorios del registro, contacto y hospedaje.');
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
    const amountValue = parseCopAmount(catalogItem ? catalogItem.price : extraAmount);
    const descValue = (catalogItem ? catalogItem.name : extraDesc).trim();
    if (!descValue || amountValue === null) {
      setExtraError('Ingrese una descripción y un valor entero positivo en COP (ej. 3000 o 3.000).');
      return;
    }
    setExtraError('');
    const line = {
      id: ++nextCartLineId.current,
      itemId: catalogItem ? catalogItem.id : null,
      desc: descValue,
      amount: amountValue,
      isPaid: extraIsPaid
    };
    setExtraCart(current => [...current, line]);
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
    if (extraRoomId && extraCart.length > 0 && savedCart.current !== extraCart) {
      const result = addExtraCharges(extraRoomId, extraCart);
      if (!result.ok) {
        setExtraError(result.error);
        return;
      }
      savedCart.current = extraCart;
      setExtraError('');
      setExtraRoomId(null);
      setExtraCart([]);
      setExtraIsPaid(false);
      setNotice(`Se registraron ${extraCart.length} consumos en la habitación ${extraRoomId}.`);
    }
  };

  const handleCancelExtra = () => {
    setExtraError('');
    setExtraRoomId(null);
    setExtraCart([]);
    setExtraItemId('');
    setExtraDesc('');
    setExtraAmount('');
    setExtraIsPaid(false);
  };

  const confirmCheckOut = () => {
    if (!checkoutRoom) return;
    
    // Verificar si el inventario fue entregado y no se ha devuelto
    if (checkoutRoom.inventory?.tv && !retTV) return setCheckoutError('Confirme la devolución del control de TV.');
    if (checkoutRoom.inventory?.ac && !retAC) return setCheckoutError('Confirme la devolución del control de aire acondicionado.');
    if (checkoutRoom.inventory?.keys > 0 && !retKeys) return setCheckoutError('Confirme la devolución de las llaves.');

    const result = checkOut(
      checkoutRoom.id,
      { checkinDate: checkoutRoom.checkinDate ?? null, pendingTotal: coPending, pendingCount: pendingExtras(checkoutRoom).length },
      { method: coPaymentMethod, reference: coReference },
    );
    if (!result.ok) {
      setCheckoutError(result.error);
      return;
    }
    setNotice(`Salida registrada. La habitación ${checkoutRoom.id} queda pendiente de aseo.`);
    closeCheckout();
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
            <p><strong>Total:</strong> {printData.amountPaid}</p>
            <p><strong>Pago:</strong> {printData.paymentMethod}</p>
            {printData.transactionCode && <p><strong>Ref:</strong> {printData.transactionCode}</p>}
            <div className="wifi-box">
              <p>WIFI: <strong>Terranova_Guest</strong></p>
              <div className="wifi-pin" style={{ color: '#000', fontSize: '24px', fontWeight: 'bold', margin: '10px 0' }}>
                {printData.wifiPin}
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
                  {checkoutRoom.inventory?.other && (
                    <p className="text-sm">Otros entregados: {checkoutRoom.inventory.other}</p>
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
                        <span>{ex.description} {ex.isPaid ? <span style={{color: 'green', fontSize: '10px'}}>(PAGADO)</span> : ''}</span>
                        <strong>{ex.amount}</strong>
                      </li>
                    ))}
                  </ul>
                )}

              </div>
            </div>

            <hr className="my-4"/>
            <div className="bg-gray-100 p-4 rounded" style={{ backgroundColor: '#f8f9fa', border: '1px solid #ddd' }}>
              <h3 className="mb-3 font-bold text-lg" style={{ color: '#2f3640' }}>Resumen de Cuenta</h3>
              <div className="grid-2-cols" style={{ gap: '20px' }}>
                <div>
                  <div className="flex justify-between mb-2">
                    <span className="text-sm">Días Hospedado:</span>
                    <strong className="text-sm">{coDays} días</strong>
                  </div>
                  <div className="flex justify-between mb-2">
                    <span className="text-sm">Alojamiento (ya pagado):</span>
                    <strong className="text-sm">$ {coAccommodationTotal.toLocaleString()}</strong>
                  </div>
                  <div className="flex justify-between mb-2">
                    <span className="text-sm">Consumos Pendientes:</span>
                    <strong className="text-sm">$ {coPending.toLocaleString()}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div className="flex justify-between mb-2 text-xl font-bold" style={{ color: 'var(--color-primary)', borderBottom: '2px solid var(--color-primary)', paddingBottom: '10px' }}>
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
              <button className="admin-btn admin-btn-danger" onClick={confirmCheckOut}>Confirmar Check-Out y Liberar</button>
              <button className="admin-btn" style={{backgroundColor: '#ccc'}} onClick={closeCheckout}>Cancelar</button>
            </div>
        </AdminDialog>
      )}

      {/* MODAL DE CONSUMOS EXTRAS */}
      {extraRoomId && (
        <AdminDialog title={`Añadir consumos · Hab. ${extraRoomId}`} onCancel={handleCancelExtra}>
            
            <form onSubmit={handleAddExtraToCart} className="mt-4" style={{ backgroundColor: '#f8f9fa', padding: '15px', borderRadius: '8px', border: '1px solid #eee' }}>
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
                <div style={{display: 'flex', gap: '15px', marginTop: '5px', fontSize: '0.85rem'}}>
                  <label style={{display: 'flex', alignItems: 'center', gap: '5px'}}>
                    <input type="radio" name="payStatus" checked={!extraIsPaid} onChange={() => setExtraIsPaid(false)} />
                    Cargar a habitación
                  </label>
                  <label style={{display: 'flex', alignItems: 'center', gap: '5px'}}>
                    <input type="radio" name="payStatus" checked={extraIsPaid} onChange={() => setExtraIsPaid(true)} />
                    Pago Inmediato
                  </label>
                </div>
              </div>

              <button type="submit" className="admin-btn admin-btn-primary mt-2">
                <Plus size={16} style={{display: 'inline', marginRight: '5px'}}/> Añadir a la lista
              </button>
            </form>

            <div className="mt-4">
              <h4 className="mb-2 text-sm text-gray">2. Lista de consumos a registrar ({extraCart.length})</h4>
              {extraCart.length === 0 ? (
                <p className="text-sm text-gray italic text-center p-4 bg-gray-50 border rounded">No hay productos en la lista</p>
              ) : (
                <ul className="text-sm border rounded">
                  {extraCart.map(item => (
                    <li key={item.id} className="flex justify-between items-center p-2 border-b">
                      <div>
                        <strong>{item.desc}</strong>
                        <div style={{ fontSize: '0.75rem', color: '#666' }}>
                          Monto: ${item.amount} | Estado: {item.isPaid ? 'Pagado' : 'Pendiente'}
                        </div>
                      </div>
                      <button type="button" aria-label={`Quitar ${item.desc}`} onClick={() => handleRemoveFromCart(item.id)} className="text-red hover:underline p-1" style={{color: '#e74c3c'}}><X size={16}/></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {extraError && (
              <p role="alert" className="text-sm mt-2 text-red">{extraError}</p>
            )}

            <div className="admin-dialog-actions">
              <button
                className="admin-btn admin-btn-primary"
                onClick={handleSaveAllExtras}
                disabled={extraCart.length === 0}
              >
                Guardar Todo en Habitación
              </button>
              <button className="admin-btn" style={{backgroundColor: '#eee', color: '#333'}} onClick={handleCancelExtra}>Cancelar</button>
            </div>
        </AdminDialog>
      )}

      {/* INTERFAZ NORMAL */}
      <div role="status" className="text-green no-print">{notice}</div>
      <div className="no-print">
        {view === 'arrivals' && <div className="admin-panel">
          <div className="admin-panel-header">
            <h2>Llegadas</h2>
            <Link className="admin-text-link text-sm" to={MODULES.departures.path}>Ver estadías y salidas ({occupiedRooms.length})</Link>
          </div>
          <form className="admin-form" onSubmit={handleCheckIn}>
            <div className="form-group">
              <label htmlFor="checkin-room">Habitación disponible (limpia)</label>
              <select 
                id="checkin-room"
                value={selectedRoom} 
                onChange={(e) => setSelectedRoom(e.target.value)}
                required
                className="admin-input"
              >
                <option value="">Seleccione una habitación...</option>
                {availableRooms.map(r => (
                  <option key={r.id} value={r.id}>{r.id} - {r.type}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="checkin-date">Fecha de salida prevista</label>
              <input 
                id="checkin-date"
                type="date" 
                className="admin-input" 
                value={checkoutDate}
                onChange={(e) => setCheckoutDate(e.target.value)}
                required
              />
            </div>

            {/* DATOS TRA (MINCIT) Y CONTACTO */}
            <div className="bg-gray-100 p-3 rounded mt-3 mb-3 border border-gray-200" style={{backgroundColor: '#f8f9fa'}}>
              <h4 className="text-sm mb-2" style={{color: '#2f3640', fontWeight: 'bold'}}>Datos de Registro (MinCIT - TRA)</h4>
              
              <div className="form-group mb-2">
                <label htmlFor="checkin-guest">Nombres y apellidos del titular</label>
                <input id="checkin-guest" type="text" className="admin-input" value={guestName} onChange={(e) => setGuestName(e.target.value)} required placeholder="Ej. Carlos Martínez" />
              </div>

              <div className="flex gap-2 mb-2">
                <div className="form-group" style={{flex: 1}}>
                  <label htmlFor="checkin-id-type">Tipo de documento</label>
                  <select id="checkin-id-type" className="admin-select" value={guestIdType} onChange={e=>setGuestIdType(e.target.value)}>
                    <option value="CC">Cédula de Ciudadanía</option>
                    <option value="CE">Cédula de Extranjería</option>
                    <option value="PA">Pasaporte</option>
                    <option value="PEP">Permiso Especial de Permanencia</option>
                  </select>
                </div>
                <div className="form-group" style={{flex: 2}}>
                  <label htmlFor="checkin-id">Número de documento</label>
                  <input id="checkin-id" type="text" className="admin-input" required value={guestIdNumber} onChange={e=>setGuestIdNumber(e.target.value)} />
                </div>
              </div>

              <div className="flex gap-2 mb-2">
                <div className="form-group" style={{flex: 1}}>
                  <label htmlFor="checkin-origin">País o ciudad de procedencia</label>
                  <input id="checkin-origin" type="text" className="admin-input" placeholder="Ej. Colombia, Bogotá" required value={guestOrigin} onChange={e=>setGuestOrigin(e.target.value)} />
                </div>
                <div className="form-group" style={{flex: 1}}>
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
              <div className="flex gap-2 mb-2">
                <div className="form-group" style={{flex: 1}}>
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
                <div className="form-group" style={{flex: 2}}>
                  <label htmlFor="checkin-phone">Número de WhatsApp</label>
                  <input id="checkin-phone" type="tel" className="admin-input" required placeholder="Ej. 3001234567" value={guestPhone} onChange={e=>setGuestPhone(e.target.value)} />
                </div>
              </div>

              {/* SECCIÓN ACOMPAÑANTES */}
              <div style={{marginTop: '15px', borderTop: '1px solid #dcdde1', paddingTop: '10px'}}>
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px'}}>
                  <label style={{fontWeight: 'bold', fontSize: '0.85rem'}}>Acompañantes</label>
                  <button 
                    type="button" 
                    className="admin-btn" 
                    style={{padding: '5px 10px', fontSize: '0.8rem', display: 'flex', gap: '5px', alignItems: 'center'}}
                    onClick={() => setCompanions([...companions, {name: '', idType: 'CC', idNumber: ''}])}
                  >
                    <Plus size={14}/> Añadir Acompañante
                  </button>
                </div>
                
                {companions.map((comp, index) => (
                  <div key={index} className="flex gap-2 mb-2 items-center" style={{backgroundColor: '#fff', padding: '10px', borderRadius: '4px', border: '1px solid #e1e1e1'}}>
                    <div className="form-group" style={{flex: 2, marginBottom: 0}}>
                      <input type="text" className="admin-input" placeholder="Nombres" value={comp.name} required
                        onChange={e => {
                          const newComps = [...companions];
                          newComps[index].name = e.target.value;
                          setCompanions(newComps);
                        }} 
                      />
                    </div>
                    <div className="form-group" style={{flex: 1, marginBottom: 0}}>
                      <select className="admin-select" value={comp.idType}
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
                    <div className="form-group" style={{flex: 1.5, marginBottom: 0}}>
                      <input type="text" className="admin-input" placeholder="Documento" value={comp.idNumber} required
                        onChange={e => {
                          const newComps = [...companions];
                          newComps[index].idNumber = e.target.value;
                          setCompanions(newComps);
                        }} 
                      />
                    </div>
                    <button type="button" style={{color: '#c23616', background: 'none', border: 'none', cursor: 'pointer', padding: '5px'}}
                      onClick={() => setCompanions(companions.filter((_, i) => i !== index))}>
                      ✖
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* SECCIÓN INVENTARIO */}
            <div className="bg-gray-100 p-3 rounded mt-3 mb-3 border border-gray-200" style={{backgroundColor: '#f8f9fa'}}>
              <h4 className="text-sm mb-2" style={{color: '#7f8fa6'}}>Inventario Entregado</h4>
              <div className="flex items-center gap-4 text-sm flex-wrap">
                <label className="flex items-center gap-1"><input type="checkbox" checked={invTV} onChange={e=>setInvTV(e.target.checked)}/> Control TV</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={invAC} onChange={e=>setInvAC(e.target.checked)}/> Control Aire</label>
                <label className="flex items-center gap-1">Llaves: <input type="number" min="0" max="5" value={invKeys} onChange={e=>setInvKeys(e.target.value)} style={{width:'40px'}}/></label>
              </div>
              <div className="mt-2 text-sm">
                <label>Otros:</label>
                <input type="text" className="admin-input p-1" style={{height:'30px', fontSize:'0.8rem'}} placeholder="Ej. Secador..." value={invOther} onChange={e=>setInvOther(e.target.value)} />
              </div>
            </div>

            <hr className="my-4 border-t border-gray-200" style={{ margin: '20px 0', borderColor: '#f1f2f6'}} />

            {/* COBRO HOSPEDAJE */}
            <div className="form-group">
              <label htmlFor="checkin-amount">Monto del hospedaje</label>
              <input 
                id="checkin-amount"
                type="text" 
                className="admin-input" 
                placeholder="$0 COP" 
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>
            
            <div className="form-group">
              <label htmlFor="checkin-payment">Método de pago al ingresar</label>
              <select 
                id="checkin-payment"
                value={paymentMethod} 
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="admin-select"
              >
                <option value="Efectivo">Efectivo</option>
                <option value="Nequi">Nequi</option>
                <option value="Daviplata">Daviplata</option>
                <option value="Bancolombia">Transferencia Bancolombia</option>
                <option value="PSE">PSE</option>
                <option value="Tarjeta">Tarjeta de Crédito / Débito</option>
              </select>
            </div>

            {paymentMethod !== 'Efectivo' && (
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
            <button type="submit" className="admin-btn admin-btn-primary" style={{marginTop: '15px'}}>Registrar Ingreso (Check-In)</button>
          </form>
        </div>}

        {view === 'departures' && <div className="admin-panel">
          <div className="admin-panel-header">
            <h2>Estadías y salidas</h2>
            <Link className="admin-text-link text-sm" to={MODULES.arrivals.path}>Nueva llegada</Link>
          </div>
          <div className="checkout-list">
            {occupiedRooms.length === 0 ? (
              <p className="text-muted">No hay habitaciones ocupadas en este momento.</p>
            ) : (
              occupiedRooms.map(room => (
                <div key={room.id} className="checkout-card" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                  <div className="checkout-info" style={{ width: '100%', display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
                    <div>
                      <h4>Hab. {room.id} - {room.guest}</h4>
                      <p>Salida: {room.checkout}</p>
                      <p style={{fontSize: '0.8rem', color: '#166534', marginTop: '5px'}}>PIN WiFi: {room.wifiPin}</p>
                      {room.extras && room.extras.length > 0 && (
                        <p style={{fontSize: '0.8rem', color: '#c23616', fontWeight: 'bold'}}>{pendingExtras(room).length} Consumos Pendientes</p>
                      )}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <p style={{ fontWeight: 'bold' }}>Hospedaje: {accommodationPaid(room).toLocaleString()}</p>
                      <p style={{ fontSize: '0.8rem' }}>{room.paymentMethod}</p>
                    </div>
                  </div>
                  
                  <div style={{ display: 'flex', gap: '5px', width: '100%', flexWrap: 'wrap' }}>
                    <button 
                      className="admin-btn"
                      style={{ flex: '1 1 45%', backgroundColor: '#f1f2f6', color: '#2f3640', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '5px', fontSize: '0.75rem', padding: '6px' }}
                      onClick={() => printVoucher(room)}
                    >
                      <Printer size={14} /> Imprimir
                    </button>
                    <a 
                      href={room.guestDetails?.phone ? `https://wa.me/${room.guestDetails.phoneCode.replace('+', '')}${room.guestDetails.phone.replace(/\\D/g, '')}?text=${encodeURIComponent(`¡Hola ${room.guest}! Bienvenido al Hotel Terranova. Nos alegra tenerte aquí. Tu habitación es la ${room.id}.\n\nComo beneficio exclusivo, aquí tienes tu PIN para WiFi Ilimitado: *${room.wifiPin}*\n\n¡Disfruta tu estadía!`)}` : '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="admin-btn"
                      style={{ flex: '1 1 45%', backgroundColor: '#166534', color: '#fff', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '5px', fontSize: '0.75rem', padding: '6px', textDecoration: 'none' }}
                      onClick={(e) => {
                        if (!room.guestDetails || !room.guestDetails.phone) {
                          e.preventDefault();
                          alert('No hay un número de teléfono registrado para este huésped.');
                        }
                      }}
                    >
                      <Smartphone size={14} /> WhatsApp
                    </a>
                    <button 
                      className="admin-btn"
                      style={{ flex: '1 1 45%', backgroundColor: '#fff9e6', color: '#e1b12c', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '5px', fontSize: '0.75rem', padding: '6px', border: '1px solid #e1b12c' }}
                      onClick={() => {
                        setNotice('');
                        setExtraRoomId(room.id);
                      }}
                    >
                      <Plus size={14} /> Consumo
                    </button>
                    <button 
                      className="admin-btn admin-btn-danger"
                      style={{ flex: '1 1 45%', fontSize: '0.75rem', padding: '6px' }}
                      onClick={() => openCheckout(room)}
                    >
                      Check-Out
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>}
      </div>
    </div>
  );
}
