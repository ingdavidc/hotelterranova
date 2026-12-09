// Uso: node server/bootstrap-admin.js <usuario> <nombre completo...>   (contraseña por stdin)
import { createFirstAdmin, openDb } from './db.js';

const [username, ...nameParts] = process.argv.slice(2);
if (!username || nameParts.length === 0) {
  console.error('Uso: node server/bootstrap-admin.js <usuario> <nombre completo>  (contraseña por stdin)');
  process.exit(2);
}
if (process.stdin.isTTY) {
  console.error('Envía la contraseña por stdin (por ejemplo, con una tubería); no se acepta como argumento.');
  process.exit(2);
}

let input = '';
for await (const chunk of process.stdin) {
  input += chunk;
  if (input.length > 1024) break;
}
const password = input.replace(/\r?\n$/, '');

let db;
try {
  db = openDb();
  createFirstAdmin(db, { username, name: nameParts.join(' '), password });
  console.log(`Administrador creado: ${username.trim().toLowerCase()}`);
} catch (error) {
  console.error(`No se creó el administrador: ${error.message}`);
  process.exitCode = 1;
} finally {
  db?.close();
}
