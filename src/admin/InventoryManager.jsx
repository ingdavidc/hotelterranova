import { useState } from 'react';
import { useAdmin } from './AdminContext.js';
import { Package, PackageX, Plus, Trash2, ShoppingBag } from 'lucide-react';
import { EmptyState, Metric, SectionHeading } from './ui.jsx';

export default function InventoryManager() {
  const { inventoryItems, addInventoryItem, updateInventoryItem, deleteInventoryItem } = useAdmin();
  
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemStock, setNewItemStock] = useState('');
  const [newItemType, setNewItemType] = useState('product');

  const handleAddItem = (e) => {
    e.preventDefault();
    if (!newItemName || !newItemPrice) return;
    
    addInventoryItem({
      name: newItemName,
      price: parseInt(newItemPrice.replace(/[^0-9]/g, '')),
      stock: newItemType === 'product' ? parseInt(newItemStock) || 0 : null,
      type: newItemType
    });
    
    setNewItemName('');
    setNewItemPrice('');
    setNewItemStock('');
  };

  const handleAddStock = (id, currentStock) => {
    const qty = parseInt(prompt(`Stock actual: ${currentStock}. ¿Cuántas unidades nuevas vas a añadir?`, "0"));
    if (qty && !isNaN(qty)) {
      updateInventoryItem(id, { stock: currentStock + qty });
    }
  };

  const products = inventoryItems.filter(i => i.type === 'product');
  const services = inventoryItems.filter(i => i.type === 'service');

  const remove = item => (
    <button type="button" className="admin-btn admin-btn-remove" aria-label={`Eliminar ${item.name}`}
      onClick={() => deleteInventoryItem(item.id)}>
      <Trash2 size={16} aria-hidden="true" /> Eliminar
    </button>
  );

  return (
    <div className="admin-inventory-manager">
      <dl className="metric-grid" aria-label="Resumen de inventario">
        <Metric className="tone-available" icon={Package} label="Productos" value={products.length} />
        <Metric className="tone-occupied" icon={ShoppingBag} label="Servicios" value={services.length} />
        <Metric className="tone-off" icon={PackageX} label="Productos agotados" value={products.filter(item => item.stock <= 0).length} />
      </dl>

      <section className="admin-panel create-panel">
        <SectionHeading icon={Plus} title="Registrar Nuevo Ítem" />
        <form className="admin-form" onSubmit={handleAddItem}>
          <div className="field-row">
            <div className="form-group">
              <label htmlFor="new-item-type">Tipo de Ítem</label>
              <select id="new-item-type" className="admin-select" value={newItemType} onChange={e=>setNewItemType(e.target.value)}>
                <option value="product">Producto Físico (Requiere Stock)</option>
                <option value="service">Servicio Extra (Stock Ilimitado)</option>
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="new-item-name">Nombre</label>
              <input id="new-item-name" type="text" className="admin-input" required placeholder="Ej. Botella de Agua" value={newItemName} onChange={e=>setNewItemName(e.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="new-item-price">Precio de Venta (COP)</label>
              <input id="new-item-price" type="text" className="admin-input" required placeholder="Ej. 3000" value={newItemPrice} onChange={e=>setNewItemPrice(e.target.value)} />
            </div>
            {newItemType === 'product' && (
              <div className="form-group">
                <label htmlFor="new-item-stock">Stock Inicial</label>
                <input id="new-item-stock" type="number" className="admin-input" required min="0" placeholder="Ej. 24" value={newItemStock} onChange={e=>setNewItemStock(e.target.value)} />
              </div>
            )}
          </div>
          <button type="submit" className="admin-btn admin-btn-primary">Guardar Ítem</button>
        </form>
      </section>

      <section className="admin-panel">
        <SectionHeading icon={Package} title="Productos Físicos" />
        {products.length === 0 && <EmptyState icon={Package} title="No hay productos registrados." />}
        <ul className="staff-grid">
          {products.map(item => (
            <li key={item.id} className={`staff-card ${item.stock <= 5 ? 'is-alert' : ''}`}>
              <div className="card-top">
                <h3>{item.name}</h3>
                <span className={`tag ${item.stock <= 0 ? 'is-bad' : item.stock <= 5 ? 'is-warn' : 'is-ok'}`}>
                  {item.stock <= 0 ? 'Agotado' : item.stock <= 5 ? 'Pocas unidades' : 'Con existencias'}
                </span>
              </div>
              <p className="card-figure">${item.price.toLocaleString('es-CO')} <small>COP</small></p>
              <p>Stock: <strong>{item.stock} uds.</strong></p>
              <div className="staff-controls">
                <button type="button" className="admin-btn" onClick={() => handleAddStock(item.id, item.stock)}>
                  + Stock
                </button>
                {remove(item)}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="admin-panel">
        <SectionHeading icon={ShoppingBag} title="Servicios Extras" />
        {services.length === 0 && <EmptyState icon={ShoppingBag} title="No hay servicios registrados." />}
        <ul className="staff-grid">
          {services.map(item => (
            <li key={item.id} className="staff-card">
              <div className="card-top">
                <h3>{item.name}</h3>
                <span className="tag is-info">Servicio</span>
              </div>
              <p className="card-figure">${item.price.toLocaleString('es-CO')} <small>COP</small></p>
              <div className="staff-controls">{remove(item)}</div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
