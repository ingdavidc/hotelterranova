# Hotel Terranova: PIN de wifi del ingreso a la salida (RouterOS 6.49 o posterior).
# Crea usuarios del hotspot con la marca "auto-terranova" y solo borra los que tengan esa marca.
# Si internet falla o la respuesta llega cortada, no cambia nada.
# CLAVE_DEL_ROUTER se reemplaza al instalar. Nunca se guarda en el repositorio.
:if ([:len [/system script job find where script="terranova-pines"]] <= 1) do={
  :local datos ""
  :do {
    :set datos ([/tool fetch url="https://hotelterranova.pages.dev/api/wifi/pins" http-header-field="Authorization: Bearer CLAVE_DEL_ROUTER" output=user as-value]->"data")
  } on-error={ :set datos "" }
  :local largo [:len $datos]
  :if (($largo >= 8) && ([:pick $datos 0 5] = "TNV1;") && ([:pick $datos ($largo - 4) $largo] = ";FIN")) do={
    :local pos 5
    :while (($pos + 7) <= ($largo - 3)) do={
      :local nuevo [:pick $datos $pos ($pos + 6)]
      :if (([:typeof [:tonum $nuevo]] = "num") && ([:len [/ip hotspot user find where name=$nuevo]] = 0)) do={
        /ip hotspot user add name=$nuevo password=$nuevo profile=Huespedes server=hotspot-principal comment="auto-terranova"
      }
      :set pos ($pos + 7)
    }
    :foreach u in=[/ip hotspot user find where comment="auto-terranova"] do={
      :local viejo [/ip hotspot user get $u name]
      :if ([:typeof [:find $datos (";" . $viejo . ";")]] = "nil") do={
        /ip hotspot user remove $u
        /ip hotspot cookie remove [find where user=$viejo]
        /ip hotspot active remove [find where user=$viejo]
      }
    }
  }
}
