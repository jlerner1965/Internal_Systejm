// Demo seed modeled on the AragoCor Minerals Stockton, CA operation:
// marine aragonite cargo discharged at the Port of Stockton, dried and screened
// on site, sold in bulk (GEO offtake), super sacks and 50 lb bags. Figures are
// drawn from the April–July 2026 payment schedules; personnel logins are demo
// accounts — change every password after first sign-in.
const { get, run, N } = require('./db');
const { hashPassword } = require('./auth');
const svc = require('./services');

function isoDaysFromToday(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}
const daysAgo = (n) => isoDaysFromToday(-n);
const daysAhead = (n) => isoDaysFromToday(n);

function monthOffset(n) {
  const d = new Date();
  const m = new Date(d.getFullYear(), d.getMonth() + n, 1);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}`;
}

function seedDemoData() {
  // ---- users ----------------------------------------------------------------
  const addUser = (username, password, fullName, role) =>
    Number(
      run(
        'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
        username, hashPassword(password), fullName, role
      ).lastInsertRowid
    );
  addUser('admin', 'admin123', 'System Administrator', 'admin');
  const uDonald = { id: addUser('donald', 'donald123', 'Donald (Executive)', 'admin'), role: 'admin' };
  const uAmit = { id: addUser('amit', 'amit123', 'Amit (Executive)', 'admin'), role: 'admin' };
  const uShane = { id: addUser('shane', 'shane123', 'Shane (Site Lead — Stockton)', 'manager'), role: 'manager' };
  const uNick = { id: addUser('nick', 'nick123', 'Nick (Finance)', 'manager'), role: 'manager' };
  const uAndrew = { id: addUser('andrew', 'andrew123', 'Andrew (Marketing)', 'staff'), role: 'staff' };

  // ---- products -------------------------------------------------------------
  const addMineral = (name, code, grade, unit, price, minStock, description) =>
    Number(
      run(
        'INSERT INTO minerals (name, code, grade, unit, price_per_unit, min_stock, description) VALUES (?, ?, ?, ?, ?, ?, ?)',
        name, code, grade, unit, price, minStock, description
      ).lastInsertRowid
    );
  const pRaw = addMineral('Aragonite — Raw Cargo', 'ARG-RAW', 'As-discharged, moist', 't', 161.94, 1000,
    'Marine oolitic aragonite as discharged from vessel. Valued at landed cost: $5,319,323 obligation over 32,850 t = $161.94/t (operating model, Site Inputs E).');
  const pBulk = addMineral('Aragonite — Bulk', 'ARG-B', 'Dried & screened, oolitic', 't', 260, 500,
    'Processed bulk aragonite. Current offtake: GEO at 1,500 T/month.');
  const pSack = addMineral('Aragonite — Super Sacks', 'ARG-SS', 'Dried & screened, ~1 t sacks', 't', 280, 200,
    'Bulk product filled into super sacks (LSI filling line, $10/t).');
  const pBag = addMineral('Aragonite — 50 lb Bags', 'ARG-50', 'Retail-grade, 50 lb poly bags', 'bag', 7.5, 2000,
    'Launch SKU for aquarium / landscape / ag channels. 40 bags = 1 short ton. PRICE UNVERIFIED — $7.50/bag equals the operating model\'s $300/t upside case; no quoted bag price exists yet.');
  const pFines = addMineral('Aragonite — Fines', 'ARG-F', 'Screening byproduct', 't', 45, 0,
    'Fine fraction from screening — soil amendment market (OMRI application filed).');

  // ---- warehouses -----------------------------------------------------------
  const addWarehouse = (name, location, capacity, notes) =>
    Number(run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)', name, location, capacity, N(notes)).lastInsertRowid);
  const whPad = addWarehouse('Port of Stockton — Pad', 'Concrete pad & laydown, Port of Stockton, CA', 20000, 'Leased from LSI (Transhold)');
  const whPlant = addWarehouse('Stockton Plant Warehouse', 'Leased warehouse — dryer & screening line', 6000, null);
  const whBagged = addWarehouse('Bagged Goods Store', 'Finished super sacks and 50 lb bags', 2500, null);

  // ---- sites ----------------------------------------------------------------
  const addSite = (name, location, status, manager, notes) =>
    Number(run('INSERT INTO mine_sites (name, location, status, manager_name, notes) VALUES (?, ?, ?, ?, ?)', name, location, status, N(manager), N(notes)).lastInsertRowid);
  const siteStockton = addSite('Stockton Processing Facility', 'Port of Stockton, California', 'active', 'Shane',
    'Dryer + portable Powerscreen line. Current ~1,500 t/mo; target 3,000 t/mo.');
  addSite('Ocean Source — Marine Aragonite', 'Offshore dredge source (cargo by bulk vessel)', 'active', null,
    'Raw material source. Landed obligation $5,319,323 (FOB $3,077,040 + ocean freight $2,242,283) over ~32,850 t; $150,000 paid to date. Paid down monthly.');
  addSite('Site 2 — U.S. Expansion (planned)', 'To be selected — transferable site model', 'paused', null,
    'Second processing & sales site replicating the Stockton model.');

  // ---- customers ------------------------------------------------------------
  const addCustomer = (name, contact, email, phone, country, notes) =>
    Number(
      run(
        'INSERT INTO customers (name, contact_name, email, phone, country, notes) VALUES (?, ?, ?, ?, ?, ?)',
        name, N(contact), N(email), N(phone), N(country), N(notes)
      ).lastInsertRowid
    );
  const cGeo = addCustomer('GEO', null, null, null, 'USA', 'Bulk offtake partner — 1,500 T/month, $260/t (was $240/t in April).');
  const cAqua = addCustomer('Pacific Aquascape Distribution', 'Dana Whitfield', 'orders@pacificaquascape.example', '+1 510 555 0142', 'USA — CA',
    'Aquarium & reef substrate distributor — 50 lb bag pilot customer.');
  const cOrganics = addCustomer('Golden State Organics', 'Ray Calloway', 'buying@gsorganics.example', '+1 209 555 0187', 'USA — CA',
    'Soil amendment blender — waiting on OMRI listing.');
  const cWater = addCustomer('ClearFlow Water Treatment', 'Priya Raman', 'supply@clearflow.example', '+1 916 555 0173', 'USA — CA',
    'Water treatment media — super sack buyer.');
  addCustomer('Western Landscape Supply', 'Tom Berg', 'purchasing@westernls.example', '+1 415 555 0129', 'USA — CA',
    'Landscape/hardscape yards — prospective 50 lb bag channel.');

  // ---- equipment ------------------------------------------------------------
  const addEquipment = (name, type, plate, siteId, status, notes) =>
    Number(
      run(
        'INSERT INTO equipment (name, type, plate_or_serial, site_id, status, notes) VALUES (?, ?, ?, ?, ?, ?)',
        name, type, N(plate), N(siteId), status, N(notes)
      ).lastInsertRowid
    );
  const eqDryer = addEquipment('Rotary Dryer', 'dryer', 'DRY-01', siteStockton, 'operational',
    'Natural gas fired (Pacific States). Purchased — 3 payments of $9,178.50.');
  const eqScreen = addEquipment('Portable Powerscreen', 'screen', 'PS-01', siteStockton, 'operational',
    '36-month lease-to-own — $18,530/mo incl. tax.');
  const eqLoader = addEquipment('Wheel Loader', 'loader', 'LDR-01', siteStockton, 'operational',
    'Zaxis Finance lease — $5,568.69/mo, 36 months.');
  addEquipment('Conveyor #1 (LSI rental)', 'conveyor', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Conveyor #2 (LSI rental)', 'conveyor', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Bobcat Skid Steer (LSI rental)', 'skid-steer', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  const eqGen = addEquipment('Generator (LSI rental)', 'generator', null, siteStockton, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Hopper-Auger', 'other', null, siteStockton, 'operational', 'American River — purchased.');
  addEquipment('2× New Conveyors (on order)', 'conveyor', null, siteStockton, 'out_of_service',
    'On order from PA supplier — $18,000 + ~$7,000 freight. Replaces LSI rental.');
  addEquipment('Automated Bagging System (planned)', 'bagging', null, siteStockton, 'out_of_service',
    'Planned purchase — super sack + 50 lb line for the 3,000 t/mo model.');
  addEquipment('Bag House (planned)', 'other', null, siteStockton, 'out_of_service', 'Planned purchase — dust control.');

  const addMaintenance = (equipmentId, date, description, cost, performedBy) =>
    run(
      'INSERT INTO maintenance_logs (equipment_id, date, description, cost, performed_by) VALUES (?, ?, ?, ?, ?)',
      equipmentId, date, description, cost, performedBy
    );
  addMaintenance(eqDryer, daysAgo(65), 'Dryer maintenance & hopper work', 7844, 'Big Dawg Diesel');
  addMaintenance(eqScreen, daysAgo(50), 'Screen media replacement', 850, 'LSI field crew');
  addMaintenance(eqLoader, daysAgo(104), '500h service', 1200, 'Zaxis service');
  addMaintenance(eqGen, daysAgo(22), 'Oil & filter change', 310, 'Site crew');

  // ---- cargo discharges (raw aragonite onto the pad) ------------------------
  svc.createMovement({
    mineral_id: pRaw, warehouse_id: whPad, type: 'in', quantity: 7500, date: daysAgo(140),
    reference: 'Cargo 1 — vessel discharge (SSA stevedore)', notes: 'FOB + ocean freight paid down monthly',
  }, uShane.id);
  svc.createMovement({
    mineral_id: pRaw, warehouse_id: whPad, type: 'in', quantity: 7800, date: daysAgo(75),
    reference: 'Cargo 2 — vessel discharge (SSA stevedore)',
  }, uShane.id);
  svc.createMovement({
    mineral_id: pRaw, warehouse_id: whPad, type: 'adjust', quantity: -35, date: daysAgo(70),
    reference: 'Survey re-measure', notes: 'Post-discharge draft survey correction',
  }, uShane.id);

  // ---- processing history (~20 weeks): raw out of pad -> dried bulk in plant --
  // Steady ~1,500 t/mo, ramping toward the 3,000 t/mo target in recent weeks.
  const weeklyBulk = [];
  for (let week = 19; week >= 4; week--) weeklyBulk.push({ week, qty: 340 + (week % 4) * 15 });
  weeklyBulk.push({ week: 3, qty: 500 }, { week: 2, qty: 560 }, { week: 1, qty: 640 }, { week: 0, qty: 700 });
  for (const { week, qty } of weeklyBulk) {
    const date = daysAgo(2 + week * 7);
    svc.createMovement({
      mineral_id: pRaw, warehouse_id: whPad, type: 'out', quantity: Math.round(qty * 1.06), date,
      reference: 'To dryer', notes: '~6% moisture loss through drying',
    }, uShane.id);
    svc.createProduction({
      site_id: siteStockton, mineral_id: pBulk, warehouse_id: whPlant, date, quantity: qty,
      grade_note: 'Dried & screened', notes: null,
    }, uShane.id);
  }

  // ---- super sack runs (last ~11 weeks) --------------------------------------
  for (let week = 10; week >= 0; week--) {
    const date = daysAgo(4 + week * 7);
    const qty = 130 + (week % 3) * 10;
    svc.createMovement({
      mineral_id: pBulk, warehouse_id: whPlant, type: 'out', quantity: qty, date,
      reference: 'To super sack filling (LSI)',
    }, uShane.id);
    svc.createProduction({
      site_id: siteStockton, mineral_id: pSack, warehouse_id: whBagged, date, quantity: qty,
      grade_note: 'Super sacked', notes: 'LSI filling — $10/t',
    }, uShane.id);
  }

  // ---- 50 lb bag pilot runs ---------------------------------------------------
  for (const [ago, bags] of [[14, 800], [6, 700]]) {
    const date = daysAgo(ago);
    svc.createMovement({
      mineral_id: pBulk, warehouse_id: whPlant, type: 'out', quantity: Math.round(bags * 0.0227), date,
      reference: 'To 50 lb bagging pilot',
    }, uShane.id);
    svc.createProduction({
      site_id: siteStockton, mineral_id: pBag, warehouse_id: whBagged, date, quantity: bags,
      grade_note: 'Manual bagging pilot', notes: 'Automated line pending approval',
    }, uShane.id);
  }

  // ---- fines ------------------------------------------------------------------
  for (let i = 9; i >= 0; i--) {
    svc.createProduction({
      site_id: siteStockton, mineral_id: pFines, warehouse_id: whPlant, date: daysAgo(5 + i * 14), quantity: 25,
      grade_note: 'Screening byproduct',
    }, uShane.id);
  }

  // ---- GEO offtake orders (1,500 T/month) -------------------------------------
  const confirm = (orderId) => run(`UPDATE orders SET status = 'confirmed' WHERE id = ?`, orderId);
  const geoMonths = [
    { orderAgo: 135, fulfillAgo: 115, price: 240, payment: 'prepaid' },
    { orderAgo: 105, fulfillAgo: 85, price: 260, payment: 'paid' },
    { orderAgo: 75, fulfillAgo: 55, price: 260, payment: 'paid' },
    { orderAgo: 45, fulfillAgo: 25, price: 260, payment: 'partial' },
  ];
  for (const g of geoMonths) {
    const oid = svc.createOrder({
      customer_id: cGeo, warehouse_id: whPlant, order_date: daysAgo(g.orderAgo),
      notes: 'Monthly bulk offtake', items: [{ mineral_id: pBulk, quantity: 1500, unit_price: g.price }],
    }, uNick.id);
    confirm(oid);
    svc.fulfillOrder(oid, uShane.id, daysAgo(g.fulfillAgo));
    const dueDays = g.payment === 'partial' ? 20 : 30; // the partial one is already past due
    const inv = svc.createInvoiceFromOrder(oid, { issue_date: daysAgo(g.fulfillAgo), due_date: daysAgo(g.fulfillAgo - dueDays) }, uNick.id);
    if (g.payment === 'prepaid') {
      svc.addPayment(inv, { date: daysAgo(g.orderAgo), amount: 1500 * g.price, method: 'bank_transfer', reference: 'GEO prepayment' });
    } else if (g.payment === 'paid') {
      svc.addPayment(inv, { date: daysAgo(g.fulfillAgo - 12), amount: 1500 * g.price, method: 'bank_transfer', reference: 'GEO settlement' });
    } else {
      svc.addPayment(inv, { date: daysAgo(g.fulfillAgo - 15), amount: 200000, method: 'bank_transfer', reference: 'GEO partial' });
    }
    const ship = svc.createShipment({
      order_id: oid, destination: 'GEO — bulk loadout', carrier: 'LSI (Transhold) Trucking — $155/hr',
      scheduled_date: daysAgo(g.fulfillAgo), tonnage: 1500,
    }, uShane.id);
    svc.setShipmentStatus(ship, 'in_transit', daysAgo(g.fulfillAgo));
    svc.setShipmentStatus(ship, 'delivered', daysAgo(g.fulfillAgo - 1));
  }

  // Current month GEO order — confirmed, awaiting fulfillment.
  const oGeoNow = svc.createOrder({
    customer_id: cGeo, warehouse_id: whPlant, order_date: daysAgo(8),
    notes: 'Monthly bulk offtake', items: [{ mineral_id: pBulk, quantity: 1500, unit_price: 260 }],
  }, uNick.id);
  confirm(oGeoNow);
  svc.createShipment({
    order_id: oGeoNow, destination: 'GEO — bulk loadout', carrier: 'LSI (Transhold) Trucking — $155/hr',
    scheduled_date: daysAhead(5), tonnage: 1500,
  }, uShane.id);

  // ---- pilot & prospect orders ------------------------------------------------
  const oAqua = svc.createOrder({
    customer_id: cAqua, warehouse_id: whBagged, order_date: daysAgo(6),
    notes: '50 lb bag pilot order + super sack sample',
    items: [
      { mineral_id: pBag, quantity: 300, unit_price: 9.5 },
      { mineral_id: pSack, quantity: 20, unit_price: 280 },
    ],
  }, uNick.id);
  confirm(oAqua);
  svc.fulfillOrder(oAqua, uShane.id, daysAgo(4));
  svc.createInvoiceFromOrder(oAqua, { issue_date: daysAgo(4), due_date: daysAhead(26) }, uNick.id);
  const shipAqua = svc.createShipment({
    order_id: oAqua, destination: 'Pacific Aquascape DC — Oakland, CA', carrier: 'LSI (Transhold) Trucking',
    scheduled_date: daysAgo(3), tonnage: 27,
  }, uShane.id);
  svc.setShipmentStatus(shipAqua, 'in_transit', daysAgo(3));
  svc.setShipmentStatus(shipAqua, 'delivered', daysAgo(3));

  svc.createOrder({
    customer_id: cOrganics, warehouse_id: whPlant, order_date: daysAgo(2),
    notes: 'Fines trial — pending OMRI listing', items: [{ mineral_id: pFines, quantity: 40, unit_price: 45 }],
  }, uNick.id);

  const oWater = svc.createOrder({
    customer_id: cWater, warehouse_id: whBagged, order_date: daysAgo(3),
    items: [{ mineral_id: pSack, quantity: 60, unit_price: 280 }],
  }, uNick.id);
  confirm(oWater);

  // ---- monthly budgets (policy §7) -------------------------------------------
  // Caps per the operating model: Equipment $50,000 (placeholder pending S2);
  // FOB & Freight $215,389 = CEILING(($5,319,323 − $150,000 paid) / 24 months);
  // Marketing $5,000 = the model's proposed commercial planning allowance
  // (only $312.25/mo is evidenced spend — budget needs management approval).
  // Processing Supplies / T&E / Other Operating remain management-set estimates.
  const BUDGETS = [
    ['Equipment', 50000], ['FOB & Freight', 215389], ['Processing Supplies', 35000],
    ['Marketing', 5000], ['Travel & Entertainment', 5000], ['Other Operating', 60000],
  ];
  for (const offset of [0, -1, -2]) {
    for (const [category, amount] of BUDGETS) {
      run('INSERT INTO budgets (category, month, amount) VALUES (?, ?, ?)', category, monthOffset(offset), amount);
    }
  }

  // ---- expenses (mirroring the July actual payment schedule) ------------------
  const expense = (submitter, ago, vendor, category, amount, purpose, receipt, approvers = [], reject = null) => {
    const id = svc.createExpense(
      { date: daysAgo(ago), vendor, category, amount, purpose, site_code: 'CA-STK-01', receipt_ref: receipt },
      submitter.id
    );
    for (const a of approvers) svc.decideExpense(id, a, 'approved', null);
    if (reject) svc.decideExpense(id, reject.by, 'rejected', reject.comment);
    return id;
  };
  const EXEC3 = [uDonald, uAmit, uNick];

  // Approved — this month's recurring operating run-rate
  expense(uShane, 19, 'SSA Stevedore', 'FOB & Freight', 109000, 'Cargo offload — partial payment per discharge schedule', 'SSA-0819', EXEC3);
  expense(uShane, 19, 'Cargo Supplier', 'FOB & Freight', 110000, 'FOB cargo cost — monthly paydown of $3,077,040 total', 'FOB-0819', EXEC3);
  expense(uShane, 23, 'LSI (Transhold)', 'Other Operating', 22215.6, 'Concrete pad & warehouse lease — monthly', 'LSI-LEASE-08', EXEC3);
  expense(uShane, 23, 'Working People', 'Other Operating', 13000, 'Porters & engineer — monthly labor', 'WP-08', EXEC3);
  expense(uShane, 21, 'Powerscreen', 'Equipment', 18530, 'Portable Powerscreen rental incl. tax — month 5 of 36-month lease-to-own supporting 3,000 t/mo model', 'PS-08', EXEC3);
  expense(uShane, 21, 'Zaxis Finance', 'Equipment', 5568.69, 'Wheel loader lease — month 5 of 36-month term, core processing equipment for operating model', 'ZX-08', EXEC3);
  expense(uShane, 20, 'LSI (Transhold)', 'Equipment', 6000, 'Rental of two conveyors, Bobcat and generator — monthly, to be replaced by owned conveyors on order', 'LSI-RENT-08', EXEC3);
  expense(uAndrew, 16, 'Pacific States Natural Gas', 'Processing Supplies', 3321.27, 'Natural gas for the dryer — monthly', 'PSNG-08', [uShane, uNick]);
  expense(uAndrew, 16, 'LSI (Transhold)', 'Processing Supplies', 3505.85, 'Diesel — loader, screen & generator', 'LSI-FUEL-08', [uShane, uNick]);
  expense(uShane, 12, 'LSI (Transhold)', 'Processing Supplies', 5760, 'Super sack filling — $10/t × 576 t', 'LSI-SS-08', [uNick, uDonald]);
  expense(uAndrew, 15, 'DP Engineering', 'Processing Supplies', 800, 'Material lab — glass-grade samples', 'DPE-08', [uShane]);
  expense(uShane, 23, 'Insurer', 'Other Operating', 1949, 'Monthly insurance installment ($60,000 annual)', 'INS-08', [uNick]);
  expense(uShane, 22, 'Office & IT vendors', 'Other Operating', 3700, 'Office, computer & software systems — monthly', 'OFF-08', [uNick, uDonald]);
  expense(uNick, 17, 'Cargo Insurer', 'Other Operating', 5300, 'Cargo insurance premium — quarterly ($1,767/mo accrual)', 'CINS-Q3', [uDonald, uAmit]);
  expense(uNick, 23, 'Shane', 'Other Operating', 10000, 'Site lead compensation — in lieu of BRS processing fee', 'SH-08', [uDonald, uAmit]);
  expense(uAndrew, 18, 'Andrew', 'Marketing', 312.25, 'Sample shipping & collateral', 'AND-08', []); // auto-approved (<$500)

  // Prior-month history
  expense(uShane, 48, 'Pacific States Natural Gas', 'Processing Supplies', 3783.37, 'Natural gas for the dryer — monthly', 'PSNG-07', [uNick, uDonald]);
  expense(uShane, 52, 'LSI (Transhold)', 'Other Operating', 22215.6, 'Concrete pad & warehouse lease — monthly', 'LSI-LEASE-07', EXEC3);
  expense(uAndrew, 35, 'OMRI', 'Marketing', 1480, 'OMRI application fee — organic listing for fines', 'OMRI-01', [uShane]);

  // Pending — the live approval queue
  expense(uShane, 4, 'PA Conveyor Supplier', 'Equipment', 18000,
    'Two new conveyors to replace the $6,000/mo LSI rental — pays back in 4 months and supports the 3,000 t/mo buildout', 'CONV-Q1', [uDonald]);
  expense(uShane, 4, 'Freight Carrier', 'FOB & Freight', 7000,
    'Freight for two conveyors from PA supplier (estimate)', 'CONV-FRT', [uNick]);
  expense(uShane, 2, 'Bagging Systems Inc.', 'Equipment', 25000,
    'Deposit on automated bagging system (super sacks + 50 lb line) — required for retail channel in the 3,000 t/mo model', 'BAG-DEP-1', []);
  expense(uAndrew, 3, 'Aquatic Trade Expo', 'Marketing', 2800,
    'Booth at West Coast aquarium trade show — 50 lb bag channel launch', null, []);

  // Rejected — disputed vendor charge (invoice being revised by LSI)
  expense(uShane, 9, 'LSI (Transhold)', 'Other Operating', 9115.2,
    'LSI "other" charges from July invoice', 'LSI-OTH-08', [],
    { by: uNick, comment: 'Disputed — LSI is revising the invoice to remove $7,963.20 and re-itemize each charge. Resubmit against the corrected invoice.' });

  return true;
}

// Go-live seed: only what is documented in the source materials (payment
// schedules + operating model). Real accounts and the master-data registry;
// NO stock, transactions, or history — opening balances must be entered from
// a physical count, and operational records accrue from real use.
function seedRealMasterData() {
  const addUser = (username, password, fullName, role) =>
    Number(
      run(
        'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
        username, hashPassword(password), fullName, role
      ).lastInsertRowid
    );
  // Temporary passwords — the deploy pipeline replaces every hash with a
  // per-account random password immediately after import.
  addUser('admin', 'admin123', 'System Administrator', 'admin');
  addUser('donald', 'donald123', 'Donald', 'admin');
  addUser('amit', 'amit123', 'Amit', 'admin');
  addUser('shane', 'shane123', 'Shane', 'manager');
  addUser('nick', 'nick123', 'Nick', 'manager');
  addUser('andrew', 'andrew123', 'Andrew', 'staff');

  const addMineral = (name, code, grade, unit, price, minStock, description) =>
    run(
      'INSERT INTO minerals (name, code, grade, unit, price_per_unit, min_stock, description) VALUES (?, ?, ?, ?, ?, ?, ?)',
      name, code, grade, unit, price, minStock, description
    );
  addMineral('Aragonite — Raw Cargo', 'ARG-RAW', 'As-discharged, moist', 't', 161.94, 0,
    'Marine oolitic aragonite as discharged. Valued at landed cost: $5,319,323 obligation over ~32,850 t = $161.94/t (operating model, Site Inputs E).');
  addMineral('Aragonite — Bulk', 'ARG-B', 'Dried & screened, oolitic', 't', 260, 0,
    'Processed bulk aragonite. $260/t is the evidenced GEO price (INV 2026005/06; April was $240/t).');
  addMineral('Aragonite — Super Sacks', 'ARG-SS', 'Dried & screened, ~1 t sacks', 't', 270, 0,
    'Cost-basis estimate only: bulk $260 + $10/t LSI filling. NO evidenced sack sales price — confirm before quoting.');
  addMineral('Aragonite — 50 lb Bags', 'ARG-50', 'Retail-grade, 50 lb poly bags', 'bag', 7.5, 0,
    'PRICE UNVERIFIED — $7.50/bag equals the operating model\'s $300/t upside case; no quoted bag price exists yet. 40 bags = 1 short ton.');
  addMineral('Aragonite — Fines', 'ARG-F', 'Screening byproduct', 't', 45, 0,
    'Estimate — no evidenced fines price. Soil amendment market; OMRI application filed (fee paid April).');

  run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)',
    'Port of Stockton — Pad', 'Concrete pad & laydown, Port of Stockton, CA', 20000, 'Leased from LSI (Transhold), $22,215.60/mo with warehouse. Capacity is a planning estimate.');
  run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)',
    'Stockton Plant Warehouse', 'Leased warehouse — dryer & screening line', 6000, 'Capacity is a planning estimate.');
  run('INSERT INTO warehouses (name, location, capacity, notes) VALUES (?, ?, ?, ?)',
    'Bagged Goods Store', 'Finished super sacks and 50 lb bags', 2500, 'Capacity is a planning estimate.');

  const addSite = (name, location, status, manager, notes) =>
    run('INSERT INTO mine_sites (name, location, status, manager_name, notes) VALUES (?, ?, ?, ?, ?)', name, location, status, N(manager), N(notes));
  addSite('Stockton Processing Facility', 'Port of Stockton, California', 'active', 'Shane',
    'Site code CA-STK-01. Dryer + portable Powerscreen line. Current ~1,500 t/mo; target 3,000 t/mo.');
  addSite('Ocean Source — Marine Aragonite', 'Offshore dredge source (cargo by bulk vessel)', 'active', null,
    'Raw material source. Landed obligation $5,319,323 (FOB $3,077,040 + ocean freight $2,242,283) over ~32,850 t; $150,000 paid to date. Paid down monthly.');
  addSite('Site 2 — U.S. Expansion (planned)', 'To be selected — transferable site model', 'paused', null,
    'Second processing & sales site replicating the Stockton model.');

  run('INSERT INTO customers (name, country, notes) VALUES (?, ?, ?)',
    'GEO', 'USA',
    'Bulk offtake partner — 1,500 T/month at $260/t ($240/t in April). Currently 100% of revenue; concentration risk tracked in the operating model.');

  const stockton = get(`SELECT id FROM mine_sites WHERE name = 'Stockton Processing Facility'`).id;
  const addEquipment = (name, type, plate, status, notes) =>
    run('INSERT INTO equipment (name, type, plate_or_serial, site_id, status, notes) VALUES (?, ?, ?, ?, ?, ?)',
      name, type, N(plate), stockton, status, N(notes));
  addEquipment('Rotary Dryer', 'dryer', 'DRY-01', 'operational',
    'Natural gas fired (Pacific States). Payment count conflict in sources: "one payment to go" vs 3 × $9,178.50 — resolve with vendor amortization schedule.');
  addEquipment('Portable Powerscreen', 'screen', 'PS-01', 'operational', '36-month lease-to-own — $18,530/mo incl. tax.');
  addEquipment('Wheel Loader', 'loader', 'LDR-01', 'operational', 'Zaxis Finance lease — $5,568.69/mo, 36 months.');
  addEquipment('Conveyor #1 (LSI rental)', 'conveyor', null, 'operational', 'Part of $6,000/mo LSI rental — to be replaced by owned conveyors on order.');
  addEquipment('Conveyor #2 (LSI rental)', 'conveyor', null, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Bobcat Skid Steer (LSI rental)', 'skid-steer', null, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Generator (LSI rental)', 'generator', null, 'operational', 'Part of $6,000/mo LSI rental.');
  addEquipment('Hopper-Auger', 'other', null, 'operational', 'American River — purchased (balance settled May).');
  addEquipment('2× New Conveyors (on order)', 'conveyor', null, 'out_of_service',
    'On order from PA supplier — $18,000 + ~$7,000 freight. Pending expense approval; replaces LSI rental.');
  addEquipment('Automated Bagging System (planned)', 'bagging', null, 'out_of_service',
    'No quote yet. Determines packaged output capacity for the 3,000 t/mo model.');
  addEquipment('Bag House (planned)', 'other', null, 'out_of_service', 'No quote yet. Dust control required at higher throughput.');

  // Budgets forward from the current month (operating model / policy sheet).
  const BUDGETS = [
    ['Equipment', 50000], ['FOB & Freight', 215389], ['Processing Supplies', 35000],
    ['Marketing', 5000], ['Travel & Entertainment', 5000], ['Other Operating', 60000],
  ];
  for (const offset of [0, 1, 2]) {
    for (const [category, amount] of BUDGETS) {
      run('INSERT INTO budgets (category, month, amount) VALUES (?, ?, ?)', category, monthOffset(offset), amount);
    }
  }
}

// SEED_MODE selects the fresh-database seed: 'demo' (default), 'clean'
// (admin account only; SEED_DEMO=0 is a back-compat alias) or 'real'
// (go-live master data, no transactions).
function maybeSeed() {
  const hasUsers = get('SELECT COUNT(*) AS c FROM users').c > 0;
  if (hasUsers) return null;
  const mode = process.env.SEED_MODE || (process.env.SEED_DEMO === '0' ? 'clean' : 'demo');
  if (mode === 'clean') {
    const crypto = require('node:crypto');
    const generated = process.env.ADMIN_PASSWORD ? null : crypto.randomBytes(6).toString('hex');
    run(
      'INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
      'admin', hashPassword(process.env.ADMIN_PASSWORD || generated), 'System Administrator', 'admin'
    );
    return { mode: 'clean', generatedPassword: generated };
  }
  if (mode === 'real') {
    seedRealMasterData();
    return { mode: 'real' };
  }
  seedDemoData();
  return { mode: 'demo' };
}

module.exports = { maybeSeed };
