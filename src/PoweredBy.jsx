/** Crédito del desarrollador. `tone` es el fondo donde se ubica: cada versión del logo tiene su contraste. */
export default function PoweredBy({ tone = 'light', className = '' }) {
  return (
    <a className={`powered-by is-${tone} ${className}`.trim()} href="https://www.dctelematica.com" target="_blank" rel="noopener noreferrer"
      aria-label="Powered by DC Telemática (abre en una pestaña nueva)">
      <span>Powered by</span>
      <img src={`/dc-telematica-${tone}.png`} alt="" width="58" height="40" loading="lazy" />
    </a>
  );
}
