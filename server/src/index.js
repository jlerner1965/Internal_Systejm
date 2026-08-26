// Entry point: builds the app (schema + seed + routes live in app.js so tests
// can boot the same stack on an ephemeral port) and listens.
const { isNew, DB_PATH } = require('./db');
const { app, seeded } = require('./app');

if (seeded?.mode === 'demo') {
  console.log('Fresh database detected — seeded demo data for the Stockton operation.');
  console.log('Demo logins: admin/admin123 · donald/donald123 · amit/amit123 (admins) · shane/shane123 · nick/nick123 (managers) · andrew/andrew123 (staff)');
  console.log('Change every password after first sign-in.');
} else if (seeded?.mode === 'real') {
  console.log('Fresh database — go-live master data seeded (SEED_MODE=real): accounts, products, warehouses, sites, GEO, equipment, budgets. No stock or transactions.');
  console.log('Temporary logins are <name>123 — change every password immediately; enter opening stock from a physical count.');
} else if (seeded?.mode === 'clean') {
  console.log('Fresh database — clean start (SEED_DEMO=0), no demo data.');
  console.log(
    seeded.generatedPassword
      ? `Admin account created: admin / ${seeded.generatedPassword}  — sign in and change it immediately.`
      : 'Admin account created with the password from ADMIN_PASSWORD.'
  );
}

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Aragocor Minerals internal system — http://localhost:${PORT} (db: ${DB_PATH}${isNew ? ', new' : ''})`);
});
