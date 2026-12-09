import { useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { AccountForm } from './PanelSession.jsx';
import { PROFILES } from './roles.js';

export default function StaffAccount() {
  const { user } = useOutletContext();
  const [notice, setNotice] = useState('');

  return (
    <section className="admin-panel">
      <div className="admin-panel-header"><h2>Mi cuenta</h2></div>
      <div className="staff-account">
        <strong>{user.name}</strong>
        <p className="text-gray mb-3">{user.username} · {PROFILES[user.role].label}</p>
        <h3 className="mb-2">Cambiar contraseña</h3>
        <AccountForm changing onComplete={() => setNotice('Tu contraseña se guardó correctamente.')} />
        <p className="text-green mt-2" role="status">{notice}</p>
      </div>
    </section>
  );
}
